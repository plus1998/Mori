import { Worker } from "node:worker_threads";
import type { KnowledgeIndexStatus } from "../shared/im-operator";
import { digest, embeddingInput } from "./knowledge-chunks";
import type { KnowledgeScope, VectorHit } from "./knowledge-index";
import type { VectorJob } from "./knowledge-vector-worker";
import type { OperatorStore } from "./operator-store";
import { detectMemorySecretViolation } from "./operator-memory-service";

type Generation = Pick<VectorJob, "fingerprint" | "generation" | "dimension">;
type Failure = { error: string };

export class KnowledgeVectors {
  private worker?: Worker | undefined;
  private seq = 0;
  private requests = new Map<number, (result: VectorHit[] | Failure) => void>();
  private abort = new AbortController();
  private running = false;
  private dirty = false;
  private ready = false;
  private get db() {
    return this.store.knowledgeIndex.db;
  }
  constructor(
    private store: OperatorStore,
    private changed: () => void,
  ) {
    store.onClosing.signal.addEventListener("abort", () => {
      this.abort.abort();
      void this.worker?.terminate();
    });
    this.settingsChanged();
  }

  get available() {
    return this.ready && !this.abort.signal.aborted;
  }

  private state() {
    return this.db.prepare("SELECT * FROM operator_knowledge_index_state WHERE id=1").get() as {
      generation: number;
      fingerprint: string;
      error: string | null;
    };
  }

  private target() {
    const { baseURL, model, dimension, candidateModelId } = this.store.mem0.settings();
    // Manual bindings keep their v1 fingerprint. A different candidate at the same URL may be another account.
    const identity = candidateModelId ? [baseURL, model, dimension, candidateModelId] : [baseURL, model, dimension];
    return { fingerprint: baseURL ? digest(JSON.stringify(identity)) : "", dimension };
  }

  private current(): Generation {
    const { generation, fingerprint } = this.state();
    const target = this.target();
    if (fingerprint && fingerprint !== target.fingerprint) throw new Error("请重新授权知识库 Embedding。");
    return { generation, fingerprint, dimension: target.dimension };
  }

  status(failed: string[]): KnowledgeIndexStatus {
    const { fingerprint, generation, error } = this.state();
    const { baseURL, model, candidateModelId, dimension } = this.store.mem0.settings();
    const total = Number(this.db.prepare("SELECT count(*) n FROM operator_knowledge_docs").get()!.n);
    const row = this.db
      .prepare(`SELECT count(*) n,count(*) FILTER(WHERE c.generation<>?) pending
      FROM operator_knowledge_chunks c JOIN operator_knowledge_versions v ON v.doc_id=c.doc_id WHERE v.local_only=0`)
      .get(generation)!;
    return {
      total,
      indexed: total - this.store.knowledgeIndex.pendingDocs().length,
      failed,
      enabled: Boolean(fingerprint),
      pending: fingerprint ? Number(row.pending) : 0,
      chunks: Number(row.n),
      ...(error ? { error } : {}),
      ...(baseURL ? { endpoint: baseURL, model, dimension } : {}),
      ...(candidateModelId ? { candidateModelId } : {}),
    };
  }

  settingsChanged() {
    const { fingerprint } = this.state();
    if (fingerprint && fingerprint !== this.target().fingerprint) this.configure(false);
    else if (
      fingerprint ||
      this.db.prepare("SELECT 1 FROM sqlite_master WHERE name GLOB 'operator_knowledge_vec_[0-9]*'").get()
    )
      this.schedule(true);
  }

  configure(enable: boolean, expected?: { endpoint: string; model: string; dimension?: number; candidateModelId?: string }) {
    const target = this.target();
    const { baseURL, model, candidateModelId, dimension } = this.store.mem0.settings();
    if (enable && (!target.fingerprint || expected?.endpoint !== baseURL || expected.model !== model ||
        expected.candidateModelId !== candidateModelId ||
        ((candidateModelId || expected.dimension !== undefined) && expected.dimension !== dimension)))
      throw new Error("Embedding 配置已变化，请重新确认。");
    this.abort.abort();
    this.abort = new AbortController();
    this.ready = false;
    this.db
      .prepare(
        "UPDATE operator_knowledge_index_state SET generation=generation+1,fingerprint=?,error=NULL WHERE id=1",
      )
      .run(enable ? target.fingerprint : "");
    this.schedule(true);
  }

  private async run(job: VectorJob): Promise<VectorHit[]> {
    if (!this.worker) {
      if (!this.store.knowledgeDbPath) throw new Error("知识库向量需要文件数据库。");
      const worker = (this.worker = new Worker(new URL("./knowledge-vector-worker.js", import.meta.url), {
        workerData: { file: this.store.knowledgeDbPath },
      }));
      const stop = () => {
        if (this.worker !== worker) return;
        this.worker = undefined;
        this.ready = false;
        for (const resolve of this.requests.values())
          resolve({ error: "加载 sqlite-vec 失败或索引进程退出，请检查安装包。" });
        this.requests.clear();
      };
      worker
        .on("error", stop)
        .on("exit", stop)
        .on("message", ({ id, result, error }) => {
          this.requests.get(id)?.(error ? { error } : result);
          this.requests.delete(id);
        });
    }
    const id = ++this.seq;
    const data = await new Promise<VectorHit[] | Failure>((resolve) => {
      this.requests.set(id, resolve);
      this.worker!.postMessage({ id, job });
    });
    if ("error" in data) throw new Error(data.error);
    return data;
  }

  private fail(error: unknown, signal: AbortSignal) {
    if (signal.aborted) return;
    const message =
      error instanceof Error && /^(Embedding |加载 sqlite-vec|向量|知识库|请重新授权)/u.test(error.message)
        ? error.message
        : "知识库语义检索失败，请检查网络和服务配置。";
    this.db.prepare("UPDATE operator_knowledge_index_state SET error=? WHERE id=1").run(message);
    this.changed();
  }

  schedule(force = false) {
    if (this.abort.signal.aborted || (!force && !this.state().fingerprint && !this.state().error)) return;
    this.dirty = true;
    if (!this.running) void this.sync();
  }

  private async sync() {
    this.running = true;
    const { signal } = this.abort;
    this.dirty = false;
    try {
      const job = this.current();
      await this.run(job);
      signal.throwIfAborted();
      this.ready = Boolean(job.fingerprint);
      this.db.exec("UPDATE operator_knowledge_index_state SET error=NULL WHERE id=1");
      if (!job.fingerprint) {
        const old = this.worker;
        this.worker = undefined;
        await old?.terminate();
        return;
      }
      const client = this.store.mem0.embeddingClient(signal);
      let last = 0;
      while (!signal.aborted) {
        const rows = this.db
          .prepare(`SELECT c.id,c.hash,d.title,c.heading,c.context,c.text
          FROM operator_knowledge_chunks c JOIN operator_knowledge_docs d ON d.id=c.doc_id
          JOIN operator_knowledge_versions v ON v.doc_id=d.id AND v.revision=c.revision
          WHERE v.file=d.local_markdown_path AND v.stamp=d.updated_at AND v.local_only=0 AND c.generation<>? AND c.id>?
          ORDER BY c.id LIMIT ?`)
          .all(job.generation, last, client.batchSize) as {
          id: number;
          hash: string;
          title: string;
          heading: string;
          context: string;
          text: string;
        }[];
        if (!rows.length) return;
        last = rows.at(-1)!.id;
        const texts = rows.map((r) => embeddingInput(r.title, r.heading, r.context, r.text));
        if (texts.some((t) => detectMemorySecretViolation(t)))
          throw new Error("知识库内容疑似含凭据，请移除凭据或将对应文档设为仅本机。");
        if (this.current().generation !== job.generation) return;
        const embeddings = await client.embedDocuments(texts);
        signal.throwIfAborted();
        await this.run({
          ...job,
          rows: rows.map(({ id, hash }, i) => ({ id, hash, vector: new Float32Array(embeddings[i]!) })),
        });
        signal.throwIfAborted();
        this.changed();
      }
    } catch (error) {
      this.fail(error, signal);
    } finally {
      this.running = false;
      if (!this.abort.signal.aborted) {
        this.changed();
        if (this.dirty) void this.sync();
      }
    }
  }

  async search(text: string, scope: KnowledgeScope, k: number) {
    const { signal } = this.abort;
    const state = this.state();
    if (!state.fingerprint || !text || signal.aborted) return { hits: [], mode: "fulltext" } as const;
    const partial = { hits: [] as VectorHit[], mode: "partial" as const };
    if (!this.available || state.error) return partial;
    try {
      const job = this.current();
      if (
        !this.db
          .prepare(`SELECT 1 FROM operator_knowledge_chunks c JOIN operator_knowledge_docs d ON d.id=c.doc_id
        JOIN operator_knowledge_versions v ON v.doc_id=d.id WHERE v.local_only=0 AND c.generation=? AND ${scope.clause} LIMIT 1`)
          .get(job.generation, ...scope.params)
      )
        return partial;
      if (detectMemorySecretViolation(text)) return partial;
      const vector = new Float32Array(
        await this.store.mem0.embeddingClient(signal).embedQuery(text.slice(0, 1500)),
      );
      signal.throwIfAborted();
      const hits = await this.run({ ...job, query: { scope, vector, k: Math.min(4096, Math.max(48, k)) } });
      signal.throwIfAborted();
      if (this.current().generation !== job.generation) return partial;
      const pending = this.db
        .prepare(`SELECT 1 FROM operator_knowledge_chunks c JOIN operator_knowledge_versions v ON v.doc_id=c.doc_id
         WHERE v.local_only=0 AND c.generation<>? LIMIT 1`)
        .get(job.generation);
      return { hits, mode: pending ? ("partial" as const) : ("hybrid" as const) };
    } catch (error) {
      this.fail(error, signal);
      return partial;
    }
  }
}
