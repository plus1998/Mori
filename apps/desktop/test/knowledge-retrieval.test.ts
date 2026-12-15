import { describe, test, expect, afterEach } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OperatorStore } from "../src/main/operator-store";
import { OperatorKnowledgeService, knowledgeLines } from "../src/main/operator-knowledge-service";

const clean: Array<() => void> = [];
afterEach(() => {
  for (const close of clean.splice(0)) close();
});
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mori-knowledge-"));
  const codec = {
    isAvailable: () => false,
    encrypt() {
      throw Error();
    },
    decrypt() {
      throw Error();
    },
  };
  const store = new OperatorStore(path.join(root, "store.db"), codec);
  const deps = {
    dataDir: root,
    store,
    fetchFeishuDocument: async () => {
      throw Error("no remote");
    },
  };
  const kb = new OperatorKnowledgeService(deps);
  clean.push(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { store, kb, deps };
}

describe("knowledge retrieval", () => {
  test("untruncated original, sentence, code, table headers and references", async () => {
    const { kb } = setup();
    const body = [
      "前言。".repeat(22000),
      "## 发布\n出现 ROLLBACK_X731 请暂停灰度并切换上一版本。",
      "## 连接\n```sh\nMORI_POOL_MAX=68\n```",
      "## 清算时限\n节假日的对账回执顺延至下一个工作日 11:30。",
      "## 配额\n|套餐|可用席位|\n|---|---|\n|紫杉版|37 人|",
    ].join("\n\n");
    const doc = kb.saveLocalDoc({ title: "操作手册", markdownContent: body });
    for (const [query, answer] of [
      ["ROLLBACK_X731", "上一版本"],
      ["MORI_POOL_MAX", "68"],
      ["节假日的对账回执几点出？", "11:30"],
      ["紫杉版有多少席位？", "37 人"],
    ]) {
      const hits = await kb.recallForTriage("owner", query!);
      expect(hits).toHaveLength(1);
      const hit = hits[0]!;
      expect(hit.snippet).toContain(answer!);
      if (answer === "37 人") expect(hit.snippet).toContain("可用席位");
      const original = kb.read("owner", { reference: hit.reference! });
      expect(original.start).toBeGreaterThan(60_000);
      expect(body.slice(original.start, original.end)).toContain(answer!);
      expect(original.content).toContain(answer!);
      expect(original.content).not.toContain("remoteToken");
    }
    kb.saveLocalDoc({
      title: "时限",
      markdownContent: "## 退款时限\n正常退款三天内到账。\n\n节假日不计入。",
    });
    expect((await kb.recallForTriage("owner", "退款时限"))[0]!.snippet).toContain("不计入");
    expect(await kb.recallForTriage("owner", "天气预报")).toEqual([]);
    const ref = (await kb.recallForTriage("owner", "MORI_POOL_MAX"))[0]!.reference!;
    expect(kb.bindCitation("answer1", ref)).toContain("连接");
    expect(kb.openCitation("answer1", ref).content).toContain("68");
    expect(() => kb.openCitation("answer2", ref)).toThrow(/失效/);
    expect(() => setup().kb.openCitation("answer1", ref)).toThrow(/失效/);
    kb.saveLocalDoc({ id: doc.id, title: "新版", markdownContent: "取消对账。" });
    expect(() => kb.openCitation("answer1", ref)).toThrow(/失效/);
    expect(kb.searchLocal({ query: "MORI_POOL_MAX" })).toHaveLength(0);
  });

  test("ACL before pagination, explicit scope, read and revocation", async () => {
    const { store, kb } = setup();
    const guest = store.resolveOrCreatePrincipalForInbound("test", "feishu", "g");
    const publicDoc = kb.saveLocalDoc({
      title: "公开",
      markdownContent: "ERR_731",
      visibilityScope: "external_safe",
    });
    for (let i = 0; i < 105; i++) kb.saveLocalDoc({ title: "私有" + i, markdownContent: "ERR_731" });
    for (const projectPath of ["/work/pay", "/work/other"])
      kb.saveLocalDoc({
        title: "项目",
        projectPath,
        markdownContent: "ERR_731",
        visibilityScope: "project_shared",
      });
    const actor = { channelId: "test", senderPlatformId: "g", expectedPrincipalId: guest.id };
    for (const query of ["", "ERR_731"]) {
      const page = await kb.search(actor, { query, principalId: "owner", limit: 1 });
      expect(page.total).toBe(1);
      expect(page.docs[0]?.id).toBe(publicDoc.id);
      expect((await kb.search("owner", { query, projectPath: "/work/pay" })).total).toBe(1);
      expect((await kb.search("owner", { query, cursor: 100 })).docs).toHaveLength(8);
    }
    const project = kb.searchLocal({ query: "", projectPath: "/work/pay" })[0]!;
    expect(() => kb.read(actor, { docId: project.id })).toThrow(/无权/);
    expect(() => kb.requireOwner(actor)).toThrow();
    expect(() => kb.requireOwner({ ...actor, expectedPrincipalId: "owner" })).toThrow(/变更/);
    const hits = await kb.recallForTriage(actor, "ERR_731");
    kb.updateDocMeta({ id: publicDoc.id, visibilityScope: "owner_only" });
    expect(() => kb.verify(actor, hits)).toThrow();
    expect(() => kb.read(actor, { reference: hits[0]!.reference! })).toThrow();
    expect(kb.status().total).toBe(108);
  });

  test("weak topic overlap and explicit source constraints", async () => {
    const { kb } = setup();
    kb.saveLocalDoc({ title: "酒店预订", markdownContent: "标准房退房时间是中午十二点。" });
    kb.saveLocalDoc({ title: "套餐说明", markdownContent: "紫杉版可用席位为 37 人。" });
    expect(await kb.recallForTriage("owner", "标准房能否携带宠物？")).toEqual([]);
    expect(await kb.recallForTriage("owner", "紫杉版支持离线部署吗？")).toEqual([]);
    expect(await kb.recallForTriage("owner", "《不存在》标准房退房时间")).toEqual([]);
    expect((await kb.recallForTriage("owner", "《酒店预订》标准房退房时间"))[0]!.snippet).toContain("十二点");
  });

  test("role and binding change during search do not reuse authorized results", async () => {
    const { store, kb } = setup();
    const guest = store.resolveOrCreatePrincipalForInbound("test", "feishu", "g");
    const actor = { channelId: "test", senderPlatformId: "g", expectedPrincipalId: guest.id };
    kb.saveLocalDoc({ title: "公开", markdownContent: "ERR_731", visibilityScope: "external_safe" });
    const pending = kb.search(actor, { query: "ERR_731" });
    store.updatePrincipal({ id: guest.id, role: "colleague" });
    await expect(pending).rejects.toThrow(/权限已变更/);
  });

  test("bounded automatic recall and no query for chat or emoji", async () => {
    const { kb } = setup();
    for (let i = 0; i < 6; i++)
      kb.saveLocalDoc({
        title: "🚀".repeat(80) + i,
        markdownContent: "## 注意事项\n" + "操作手册请勿删除。".repeat(5) + "\n\n操作手册",
      });
    let count = 0;
    const original = kb.vectors.search.bind(kb.vectors);
    kb.vectors.search = (...args) => {
      count++;
      return original(...args);
    };
    for (const text of ["谢谢", "好的！", "👌", "ok", "知道了"])
      expect(await kb.recallForTriage("owner", text)).toEqual([]);
    expect(count).toBe(0);
    const hits = await kb.recallForTriage("owner", "操作手册");
    expect(hits).toHaveLength(3);
    expect(new Set(hits.map((h) => h.docId)).size).toBe(3);
    expect(hits.every((h) => Array.from(h.snippet).length <= 120)).toBe(true);
    expect(Array.from(knowledgeLines(hits).join("\n")).length).toBeLessThanOrEqual(555);
    expect(count).toBe(1);
  });

  test("existing Markdown migration, missing file is visible and can be retried", async () => {
    const { kb, store, deps } = setup();
    const one = kb.saveLocalDoc({ title: "旧资料", markdownContent: "版本 v3.8.1" });
    const two = kb.saveLocalDoc({ title: "待恢复", markdownContent: "原始资料" });
    const db = store.knowledgeIndex.db;
    db.exec("DELETE FROM operator_knowledge_chunks; DELETE FROM operator_knowledge_versions");
    fs.unlinkSync(two.localMarkdownPath);
    const upgraded = new OperatorKnowledgeService(deps);
    await new Promise((r) => setImmediate(r));
    expect(upgraded.status().failed).toEqual(["待恢复"]);
    expect(upgraded.status().indexed).toBe(1);
    expect(upgraded.searchLocal({ query: "v3.8.1" })[0]!.id).toBe(one.id);
    fs.writeFileSync(two.localMarkdownPath, two.markdownContent);
    upgraded.migrate();
    await new Promise((r) => setImmediate(r));
    expect(upgraded.status().indexed).toBe(2);
    expect(upgraded.status().failed).toEqual([]);
    expect(db.prepare("SELECT count(*) n FROM operator_knowledge_fts").get()!.n).toBe(2);
  });
});
