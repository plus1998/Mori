import type { DatabaseSync } from "node:sqlite";
import type { Memory } from "mem0ai/oss";
import type { Mem0Settings, OperatorMemoryRecord, SaveMem0SettingsInput } from "../shared/im-operator";
import { detectMemorySecretViolation, memoryReadScope, type MemoryReader, type MemoryFilters } from "./operator-memory-service";
import type { OperatorSecretCodec } from "./operator-store";

interface Config {
  baseURL: string;
  model: string;
  dimension: number;
  encryptedKey?: string;
}

function normalizeEndpoint(raw: string): string {
  const url = new URL(raw.trim());
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("请填写 Embedding 服务的 Base URL，不要包含凭据、查询参数或片段。");
  return url.href.replace(/\/+$/, "").replace(/\/embeddings$/, "");
}

function embeddingEndpoint({ baseURL, model }: Config) {
  const { origin, hostname, pathname } = new URL(baseURL);
  const bailian = (hostname.endsWith(".maas.aliyuncs.com") ||
    /^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(hostname)) &&
    ["/compatible-mode/v1", "/api/v1"].includes(pathname);
  // Only select the native protocol for official endpoints. Never redirect a
  // configured gateway's credentials or try another service after an error.
  if (bailian && /^tongyi-embedding-vision-(flash|plus)(?:-2026-03-06)?$/.test(model)) {
    return {
      url: origin + "/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding",
      multimodal: true,
      batchSize: 20,
    };
  }
  return {
    url: (bailian ? origin + "/compatible-mode/v1" : baseURL) + "/embeddings",
    multimodal: false,
    batchSize: bailian ? 10 : 32,
  };
}

type EmbeddingRow = { index: number; embedding: number[] };

// The SDK's LangChain adapter accepts these two methods. Use fetch so a local
// endpoint needs no dummy authorization and cannot inherit OPENAI_API_KEY.
function embeddings(config: Config, key: string, signal: AbortSignal) {
  const endpoint = embeddingEndpoint(config);
  async function embed(input: string | string[]): Promise<number[][]> {
    const texts = Array.isArray(input) ? input : [input];
    const body = endpoint.multimodal
      ? { model: config.model, input: { contents: texts.map(text => ({ text })) } }
      : { model: config.model, input, encoding_format: "float" };
    const response = await fetch(endpoint.url, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: "Bearer " + key } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok) {
      // Error messages may echo the submitted memory or API key.
      const error = await response.json().catch(() => null) as { code?: unknown; error?: { code?: unknown } } | null;
      const code = error?.code ?? error?.error?.code;
      const detail = typeof code === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(code) && !code.startsWith("sk-")
        ? ` · ${code}` : "";
      throw new Error(`Embedding 请求失败（HTTP ${response.status}${detail}）`);
    }
    const result = (await response.json().catch(() => {
      throw new Error("Embedding 服务未返回有效 JSON。");
    })) as { data?: EmbeddingRow[]; output?: { embeddings?: EmbeddingRow[] } };
    const data = endpoint.multimodal ? result?.output?.embeddings : result?.data;
    if (!Array.isArray(data) || data.length !== texts.length)
      throw new Error("Embedding 服务返回的向量数量异常。");
    return data
      .sort((a, b) => a.index - b.index)
      .map(({ index, embedding: vector }, i) => {
        if (data.length > 1 && index !== i) throw new Error("Embedding 服务返回的向量序号异常。");
        if (!Array.isArray(vector) || !vector.every(Number.isFinite) || !vector.some((n) => n !== 0))
          throw new Error("Embedding 服务返回了无效向量。");
        if (config.dimension && vector.length !== config.dimension)
          throw new Error("向量维度已变化，请重新保存 Mem0 配置以重建索引。");
        return vector;
      });
  }
  // Mem0 infer:false adds one item at a time. Pre-embed a small batch during
  // migration while retaining a distinct Mori ID and metadata per add.
  const batch = new Map<string, number[]>();
  return {
    batchSize: endpoint.batchSize,
    async withBatch(texts: string[], write: () => Promise<void>) {
      if (texts.length > 1) {
        const vectors = await embed(texts);
        texts.forEach((text, i) => batch.set(text, vectors[i]!));
      }
      try {
        await write();
      } finally {
        batch.clear();
      }
    },
    embedQuery: async (text: string) => batch.get(text) ?? (await embed(text))[0]!,
    embedDocuments: (texts: string[]) => embed(texts),
  };
}

/**
 * Mem0 owns the derived vector index. Mori owns IDs, access control and edits.
 * The pinned SDK patch lets its SQLite provider share the assistant's node:sqlite
 * connection, so invalidation commits atomically with edits, merges and deletes.
 */
export class Mem0Index {
  private config: Config | undefined;
  private sdk: { memory: Memory; embedder: ReturnType<typeof embeddings> } | undefined;
  private readonly abort = new AbortController();
  private pending = Promise.resolve();
  private error: string | undefined;
  private skippedCredentials = 0;

  constructor(
    private db: DatabaseSync,
    private codec: OperatorSecretCodec,
  ) {
    // Copy ACL metadata in the same transaction as the index or record change.
    // Scope edits never need to send the text back to the embedding provider.
    const syncVisibility = `UPDATE vectors SET payload = json_patch(payload, (
      SELECT json_object(
        'moriScope', m.visibility_scope,
        'moriProject', m.project_path,
        'moriSelf', CASE WHEN m.layer = 'fact' AND m.visibility_scope != 'owner_only'
          AND g.principal_id = m.subject_principal_id THEN g.principal_id END
      ) FROM operator_memories m LEFT JOIN operator_memory_self_grants g ON g.memory_id = m.id
      WHERE m.id = json_extract(vectors.payload, '$.moriId')
    ))`;
    db.exec(`
      CREATE TABLE IF NOT EXISTS vectors(id TEXT PRIMARY KEY, vector BLOB NOT NULL, payload TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS mem0_mori_id ON vectors(json_extract(payload, '$.moriId'));
      CREATE TRIGGER IF NOT EXISTS mem0_delete AFTER DELETE ON operator_memories BEGIN
        DELETE FROM vectors WHERE json_extract(payload, '$.moriId') = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS mem0_change AFTER UPDATE OF title, content, layer ON operator_memories
      WHEN NEW.title != OLD.title OR NEW.content != OLD.content OR NEW.layer != OLD.layer BEGIN
        DELETE FROM vectors WHERE json_extract(payload, '$.moriId') = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS mem0_insert_visibility AFTER INSERT ON vectors BEGIN
        ${syncVisibility} WHERE id = NEW.id;
      END;
      CREATE TRIGGER IF NOT EXISTS mem0_change_visibility
      AFTER UPDATE OF visibility_scope, project_path, subject_principal_id ON operator_memories
      WHEN NEW.visibility_scope != OLD.visibility_scope OR NEW.project_path IS NOT OLD.project_path
        OR NEW.subject_principal_id IS NOT OLD.subject_principal_id BEGIN
        ${syncVisibility} WHERE json_extract(payload, '$.moriId') = NEW.id;
      END;
      -- Existing Mem0 indexes predate visibility metadata.
      ${syncVisibility} WHERE json_extract(payload, '$.moriScope') IS NULL;
      -- A user may edit or forget a memory while the embedding request is in flight.
      CREATE TRIGGER IF NOT EXISTS mem0_check BEFORE INSERT ON vectors
      WHEN NOT EXISTS (SELECT 1 FROM operator_memories WHERE id = json_extract(NEW.payload, '$.moriId')
        AND updated_at = json_extract(NEW.payload, '$.revision')
        AND title || '：' || content = json_extract(NEW.payload, '$.data')) BEGIN
        SELECT RAISE(IGNORE);
      END;
    `);
    const row = db.prepare("SELECT value_json FROM operator_meta WHERE key='mem0'").get();
    if (row) this.config = JSON.parse(String(row.value_json));
  }

  close(): void {
    this.abort.abort();
  }

  settings(): Mem0Settings {
    const error =
      this.error ??
      (this.skippedCredentials
        ? `${this.skippedCredentials} 条记忆疑似包含凭据，未发送到 Embedding 服务，请编辑或移除。`
        : undefined);
    return {
      baseURL: this.config?.baseURL ?? "",
      model: this.config?.model ?? "",
      hasApiKey: Boolean(this.config?.encryptedKey),
      dimension: this.config?.dimension ?? 0,
      indexed: Number(this.db.prepare("SELECT COUNT(*) AS n FROM vectors").get()!.n),
      ...(error ? { error } : {}),
    };
  }

  get configured() {
    return Boolean(this.config);
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      this.abort.signal.throwIfAborted();
      try {
        const value = await fn();
        this.error = undefined;
        return value;
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
        throw err;
      }
    });
    this.pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private key(config: Config): string {
    if (!config.encryptedKey) return "";
    if (!this.codec.isAvailable()) throw new Error("系统安全存储不可用，无法读取 Embedding API Key。");
    return this.codec.decrypt(config.encryptedKey);
  }

  configure(input: SaveMem0SettingsInput): Promise<void> {
    return this.serialize(async () => {
      const baseURL = input.baseURL.trim() ? normalizeEndpoint(input.baseURL) : "";
      const model = input.model.trim();
      if (!!baseURL !== !!model) throw new Error("请同时填写 Embedding 地址和模型，或同时清空以停用。");
      let next: Config | undefined;
      if (baseURL) {
        next = { baseURL, model, dimension: 0 };
        if (input.apiKey?.trim()) {
          if (!this.codec.isAvailable()) throw new Error("系统安全存储不可用，无法保存 API Key。");
          next.encryptedKey = this.codec.encrypt(input.apiKey.trim());
        } else if (
          input.apiKey === undefined &&
          this.config?.baseURL === baseURL &&
          this.config.encryptedKey
        ) {
          next.encryptedKey = this.config.encryptedKey;
        }
        const probe = await embeddings(next, this.key(next), this.abort.signal).embedQuery("Mori");
        next.dimension = probe.length;
      }
      this.db.exec("SAVEPOINT mem0_settings");
      try {
        if (next) {
          this.db
            .prepare("INSERT OR REPLACE INTO operator_meta VALUES ('mem0', ?, ?)")
            .run(JSON.stringify(next), new Date().toISOString());
        } else this.db.exec("DELETE FROM operator_meta WHERE key='mem0'");
        if (
          !next ||
          next.baseURL !== this.config?.baseURL ||
          next.model !== this.config.model ||
          next.dimension !== this.config.dimension
        )
          this.db.exec("DELETE FROM vectors");
        this.db.exec("RELEASE mem0_settings");
      } catch (err) {
        this.db.exec("ROLLBACK TO mem0_settings; RELEASE mem0_settings");
        throw err;
      }
      this.config = next;
      this.skippedCredentials = 0;
      this.sdk = undefined;
    });
  }

  private async client() {
    if (this.sdk) return this.sdk;
    if (!this.config) throw new Error("请先在当前助理的记忆页配置 Mem0 Embedding 服务。");
    const { Memory } = await import("mem0ai/oss");
    const embedder = embeddings(this.config, this.key(this.config), this.abort.signal);
    const memory = new Memory({
      disableHistory: true,
      embedder: { provider: "langchain", config: { model: embedder } },
      vectorStore: {
        provider: "memory",
        config: { dbPath: ":memory:", client: this.db, dimension: this.config.dimension },
      },
      // No provider credentials or LLM inference. Writing is the agent's decision.
      llm: {
        provider: "langchain",
        config: {
          model: {
            invoke() {
              throw new Error("Mori 不启用 Mem0 自动提取。");
            },
          },
        },
      },
    });
    this.sdk = { memory, embedder };
    return this.sdk;
  }

  private async sync({ memory, embedder }: NonNullable<Mem0Index["sdk"]>): Promise<void> {
    const pending = this.db
      .prepare(`SELECT id, title, content, updated_at, layer FROM operator_memories m
      WHERE NOT EXISTS (SELECT 1 FROM vectors v WHERE json_extract(v.payload, '$.moriId') = m.id)`)
      .all();
    // Older installations may predate today's credential guard.
    const rows = pending.filter((row) => !detectMemorySecretViolation(`${row.title}：${row.content}`));
    this.skippedCredentials = pending.length - rows.length;
    const { batchSize } = embedder;
    for (let i = 0; i < rows.length; i += batchSize) {
      this.abort.signal.throwIfAborted();
      const batch = rows.slice(i, i + batchSize);
      const texts = batch.map((row) => `${row.title}：${row.content}`);
      await embedder.withBatch(texts, async () => {
        for (const [index, row] of batch.entries()) {
          this.abort.signal.throwIfAborted();
          await memory.add(texts[index]!, {
            userId: "mori",
            infer: false,
            metadata: { moriId: row.id, revision: row.updated_at, type: row.layer },
          });
        }
      });
    }
  }

  syncPending(): Promise<void> {
    return this.serialize(async () => {
      if (this.config) await this.sync(await this.client());
    });
  }

  search(
    query: string,
    options: {
      topK: number;
      filters: MemoryFilters;
      reader: () => MemoryReader;
      visible: (ids: string[]) => OperatorMemoryRecord[];
    },
  ): Promise<OperatorMemoryRecord[]> {
    return this.serialize(async () => {
      const sdk = await this.client();
      await this.sync(sdk);
      const { type, projectPath } = options.filters;
      const scope = memoryReadScope(options.reader());
      const filters: Record<string, unknown> = { user_id: "mori" };
      if (type) filters.type = type;
      if (projectPath) filters.moriProject = { eq: projectPath };
      if (!scope.all) {
        filters.OR = [
          { moriScope: "external_safe" },
          ...(scope.projects.length
            ? [{ moriScope: "project_shared", moriProject: { in: scope.projects } }]
            : []),
          ...(scope.self ? [{ moriSelf: { eq: scope.self } }] : []),
        ];
      }
      const { results } = await sdk.memory.search(query, {
        filters,
        topK: options.topK,
        threshold: 0.35,
      });
      // Re-check the live ACL and text after awaiting the network.
      const ids = results.map(hit => hit.metadata?.moriId).filter((id): id is string => typeof id === "string");
      const current = new Map(options.visible(ids).map((m) => [m.id, m]));
      return results.flatMap((hit) => {
        const record = current.get(hit.metadata?.moriId);
        return record && hit.memory === `${record.title}：${record.content}` ? [record] : [];
      });
    });
  }
}
