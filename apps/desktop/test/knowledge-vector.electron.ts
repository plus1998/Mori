// Bundle beside knowledge-vector-worker.js and run with ELECTRON_RUN_AS_NODE=1.
// A deterministic provider exercises the real SQL, Worker and embedding adapter offline.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { OperatorStore } from "../src/main/operator-store";
import { OperatorKnowledgeService } from "../src/main/operator-knowledge-service";

async function verify() {
  const dir = mkdtempSync(path.join(tmpdir(), "mori-kb-"));
  const open = () =>
    new OperatorStore(path.join(dir, "test.sqlite"), {
      isAvailable: () => false,
      encrypt() {
        throw Error();
      },
      decrypt() {
        throw Error();
      },
    }, false, (id, model, baseURL) => {
      assert.ok(["candidate-a", "candidate-b"].includes(id));
      assert.equal(model, "new");
      assert.equal(baseURL, "https://example.invalid/v1");
      return { apiKey: "mock-" + id, proxyUrl: undefined };
    });
  let store = open();
  let kb = new OperatorKnowledgeService({
    store,
    dataDir: dir,
    fetchFeishuDocument: async () => {
      throw Error();
    },
  });
  const calls: string[] = [];
  const original = globalThis.fetch;
  let fail = false;
  let changedDimension = false;
  let delay: (() => Promise<void>) | undefined;
  globalThis.fetch = async (_, options) => {
    const { input } = JSON.parse(String(options?.body));
    const texts: string[] = Array.isArray(input) ? input : [input];
    calls.push(...texts);
    if (delay) await delay();
    if (fail) return new Response(null, { status: 400 });
    const data = texts.map((t, index) => ({
      index,
      embedding: changedDimension ? [1, 0, 0, 0] : t.includes("退回") ? [1, 0.12, 0] : [1, 0, 0],
    }));
    return Response.json({ data });
  };
  async function until(check: () => boolean) {
    for (let i = 0; i < 300; i++) {
      if (check()) return;
      if (kb.status().error && !kb.status().error?.includes("400")) throw Error(kb.status().error);
      await new Promise((r) => setTimeout(r, 10));
    }
    throw Error(JSON.stringify(kb.status()));
  }
  const cfg = { baseURL: "https://example.invalid/v1", model: "mock" };
  const enable = () => kb.vectors.configure(true, { endpoint: cfg.baseURL, model: cfg.model });
  try {
    const guest = store.resolveOrCreatePrincipalForInbound("test", "feishu", "abc");
    const doc = kb.saveLocalDoc({
      title: "退款",
      markdownContent: "货款将在五个工作日内退回原账户。",
      visibilityScope: "external_safe",
    });
    const local = kb.saveLocalDoc({ title: "本机", markdownContent: "本机绝密" });
    kb.updateDocMeta({ id: local.id, localOnly: true });
    for (let i = 0; i < 80; i++)
      kb.saveLocalDoc({ title: "私有" + i, markdownContent: "比公开文档更近的私有资料" });
    assert.deepEqual(await kb.recallForTriage(guest.id, "钱几天能到账？"), []);
    assert.equal(calls.length, 0);
    await store.mem0.configure(cfg);
    assert.deepEqual(await kb.recallForTriage(guest.id, "钱几天能到账？"), []);
    assert.deepEqual(calls, ["Mori"]);
    enable();
    await until(() => kb.status().pending === 0);
    assert.ok(!calls.some((t) => t.includes("本机绝密")));
    const hits = await kb.recallForTriage(guest.id, "钱几天能到账？");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.docId, doc.id);
    assert.match(hits[0]!.snippet, /五个工作日/);
    const count = calls.length;
    kb.updateDocMeta({ id: doc.id, visibilityScope: "owner_only" });
    assert.deepEqual(await kb.recallForTriage(guest.id, "钱几天能到账？"), []);
    assert.equal(calls.length, count);
    kb.updateDocMeta({ id: doc.id, visibilityScope: "external_safe" });
    let release!: () => void;
    delay = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const pending = kb.recallForTriage(guest.id, "钱几天能到账？");
    await until(() => !!release);
    kb.deleteDoc(doc.id);
    delay = undefined;
    release();
    assert.deepEqual(await pending, []);
    fail = true;
    assert.equal((await kb.search("owner", { query: "私有资料" })).mode, "partial");
    assert.match(kb.status().error!, /400/);
    fail = false;
    kb.vectors.schedule(true);
    await until(() => !kb.status().error);
    // A returned embedding must not resurrect an edited or removed chunk.
    let resume: (() => void) | undefined;
    delay = () =>
      new Promise<void>((r) => {
        resume = r;
      });
    const late = kb.saveLocalDoc({
      title: "处理中",
      markdownContent: "迟到的旧片段",
      visibilityScope: "external_safe",
    });
    await until(() => !!resume);
    kb.deleteDoc(late.id);
    delay = undefined;
    resume!();
    const countBeforeRestart = calls.length;
    store.close();
    store = open();
    kb = new OperatorKnowledgeService({
      store,
      dataDir: dir,
      fetchFeishuDocument: async () => {
        throw Error();
      },
    });
    await until(() => kb.status().pending === 0);
    await until(() => kb.vectors.available);
    assert.equal(calls.length, countBeforeRestart);
    assert.equal((await kb.search("owner", { query: "私有资料" })).mode, "hybrid");
    assert.equal((await kb.search(guest.id, { query: "迟到的旧片段" })).total, 0);
    changedDimension = true;
    await store.mem0.configure({ ...cfg, model: "new" });
    kb.vectors.settingsChanged();
    await until(
      () =>
        !store.knowledgeIndex.db
          .prepare("SELECT 1 FROM sqlite_master WHERE name GLOB 'operator_knowledge_vec_[0-9]*'")
          .get(),
    );
    assert.equal(kb.status().enabled, false);
    assert.throws(enable, /重新确认/);
    kb.vectors.configure(true, { endpoint: cfg.baseURL, model: "new" });
    await until(() => kb.status().pending === 0);
    assert.equal((await kb.search("owner", { query: "私有资料" })).mode, "hybrid");
    // A different provider account can expose exactly the same address, name and dimension.
    // Its knowledge grant must not be inherited from the previous candidate or a manual configuration.
    const signed = { ...cfg, model: "new", candidateModelId: "candidate-a" };
    await store.mem0.configure(signed);
    kb.vectors.settingsChanged();
    assert.equal(kb.status().enabled, false);
    const grant = { endpoint: cfg.baseURL, model: "new", candidateModelId: "candidate-a", dimension: 4 };
    assert.throws(() => kb.vectors.configure(true, { ...grant, dimension: 3 }), /重新确认/);
    kb.vectors.configure(true, grant);
    await until(() => kb.status().pending === 0);
    const beforeSwitch = calls.length;
    await store.mem0.configure({ ...signed, candidateModelId: "candidate-b" });
    kb.vectors.settingsChanged();
    assert.equal(kb.status().enabled, false);
    assert.throws(() => kb.vectors.configure(true, grant), /重新确认/);
    assert.deepEqual(calls.slice(beforeSwitch), ["Mori"]);
    assert.ok(!calls.some((t) => t.includes("本机绝密")));
    kb.vectors.configure(false);
    await until(
      () =>
        !store.knowledgeIndex.db
          .prepare("SELECT 1 FROM sqlite_master WHERE name GLOB 'operator_knowledge_vec_[0-9]*'")
          .get(),
    );
    assert.ok(kb.searchLocal({ query: "私有资料" }).length > 0);
    console.log("knowledge sqlite-vec integration OK");
  } finally {
    globalThis.fetch = original;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
void verify();
