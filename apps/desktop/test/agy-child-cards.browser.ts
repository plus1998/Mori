// End-to-end for the real Cards/detail React components, with an isolated V2 store
// and a read-only IPC double. No real account, model request, or installed Mori.
import { strict as assert } from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { agyChildActivityId } from "@eco/shared";
import { chromium, expect } from "@playwright/test";
import { ConversationV2Store } from "../src/main/conversation-v2-store";

const root = "browser-parent";
const runId = "browser-run";
const sessionA = "03bbcd00-069b-4aba-890f-ea9917262d53";
const sessionB = "03bbcd99-069b-4aba-890f-ea9917262d53";
const at = "2026-12-18T06:00:00.000Z";
const db = new DatabaseSync(":memory:");
const store = new ConversationV2Store(db);
store.initialize();
store.appendRuntime({ conversationId: root, eventId: "run-start", type: "run.started", runId,
  turnId: "browser-turn", occurredAt: at, payload: {} });
for (const [id, command] of [[sessionA, "echo agy-fixture-a"], [sessionB, "echo agy-fixture-b"]] as const) {
  store.appendRuntime({ conversationId: root, eventId: `command-${id}`, type: "tool.completed", runId,
    toolCallId: `${id}:command`, occurredAt: at,
    payload: { name: "Bash", input: { subagentConversationId: id, command }, output: "safe fixture" } });
}
store.appendRuntime({ conversationId: root, eventId: "run-end", type: "run.completed",
  turnId: "browser-turn", runId, occurredAt: at, payload: {} });
const first = agyChildActivityId(root, sessionA);
const second = agyChildActivityId(root, sessionB);
const snapshot = store.feedWindow({ conversationId: root, skeleton: true });
const pages = Object.fromEntries([first, second].map(key => [key, store.subagentPage(root, key)]));
db.close();

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-cards-"));
const desktop = path.resolve(import.meta.dir, "..");
const resolve = (id: string) => JSON.stringify(Bun.resolveSync(id, desktop));
const local = (id: string) => JSON.stringify(path.join(desktop, "src/renderer", id));
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const entry = path.join(tmp, "fixture.tsx");
  await fs.writeFile(entry, [
    'import { jsx, jsxs } from ' + resolve("react/jsx-runtime") + ';',
    'import { useState } from ' + resolve("react") + ';',
    'import { createRoot } from ' + resolve("react-dom/client") + ';',
    'import { WorkspaceFloatingCards } from ' + local("WorkspaceFloatingCards.tsx") + ';',
    'import { SubagentProjectionDetail, ObservedAcpSubagentCancellation } from ' + local("SubagentTaskDrawer.tsx") + ';',
    'import { buildConversationV2OnlyProjection } from ' + local("ActivityLogView.tsx") + ';',
    'import { buildThreadRunProjectionViewModel } from ' + local("conversation-v2-projection-view.ts") + ';',
    'import { installConversationV2Bootstrap } from ' + local("conversation-v2-renderer-state.ts") + ';',
    'import { i18n } from ' + local("i18n.ts") + ';',
    'const snapshot = ' + JSON.stringify(snapshot) + ';const pages = ' + JSON.stringify(pages) + ';',
    'const requested = []; window.requested = requested;',
    'window.eco = { async conversationV2SubagentPage(conversationId, agentInstanceId) {',
    '  requested.push({conversationId, agentInstanceId}); if (conversationId !== snapshot.conversationId || !pages[agentInstanceId]) throw new Error("Wrong detail request");',
    '  return pages[agentInstanceId];',
    '}, async listCancellableAcpSubagents() { return []; } };',
    'const projection = buildConversationV2OnlyProjection(installConversationV2Bootstrap(snapshot));',
    'const cards = buildThreadRunProjectionViewModel(projection).subagentCards;',
    'function Fixture() { const [key, select] = useState(); const card = cards.find(item => item.key === key);',
    'return jsxs("main", { children: [jsx(WorkspaceFloatingCards, { hasActiveThread: true, showAntigravityBuiltinReference: true, subagentRunCards: cards, onOpenSubagent: select }),',
    '  jsxs("article", { id: "detail", children: card ? [jsx(SubagentProjectionDetail, { key: card.key, card, projection, requestSpansById: new Map(), threadActive: false, v2Only: true }),',
    '     jsx(ObservedAcpSubagentCancellation, { live: true, threadId: snapshot.conversationId, agentId: key })] : [] })] }); }',
    'i18n.changeLanguage("zh-CN").then(() => createRoot(document.querySelector("#app")).render(jsx(Fixture, {})));',
  ].join("\n"));
  const bundle = await Bun.build({ entrypoints: [entry], outdir: path.join(tmp, "bundle"),
    format: "esm", target: "browser", define: { "process.env.NODE_ENV": '"production"' },
    // A drawer imports the lazy PDF component; PDF is not part of these cards.
    // Bun does not interpret Vite's `?url` on that unmounted worker.
    plugins: [{ name: "unused-vite-worker", setup(build) {
      build.onResolve({ filter: /pdf\.worker\.min\.mjs\?url$/ }, args => ({ path: args.path, namespace: "pdf-fixture" }));
      build.onLoad({ filter: /.*/, namespace: "pdf-fixture" }, () => ({ contents: 'export default "";', loader: "js" }));
    } }],
  });
  assert.equal(bundle.success, true);
  const chrome = process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined;
  browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const reported: string[] = [];
  page.on("pageerror", error => { reported.push(error.message); console.error(error); });
  await page.route("**/*", route => route.abort());
  // Give the real renderer a normal origin for localStorage, with zero network IO.
  await page.route("https://mori-fixture.test/", route => route.fulfill({
    contentType: "text/html", body: '<html lang="zh-CN"><body><div id="app"></div></body></html>',
  }));
  await page.goto("https://mori-fixture.test/");
  await page.addStyleTag({ content: "main {display:flex;gap:30px} article { flex: 1 }" });
  for (const css of bundle.outputs.filter(output => output.path.endsWith(".css"))) {
    await page.addStyleTag({ content: await css.text() });
  }
  const js = bundle.outputs.find(output => output.path.endsWith(".js"));
  assert.ok(js);
  await page.addScriptTag({ type: "module", content: await js.text() });
  const roster = page.getByRole("group", { name: "Agy 内置（官方参考）" });
  for (const role of ["self", "research", "image-generator"]) {
    await expect(roster.getByText(role, { exact: true })).toBeVisible();
  }
  const rows = page.locator(".workspace-subagent-run-item");
  await expect(rows).toHaveCount(2);
  const detail = page.locator("#detail");
  await rows.first().click();
  await expect(detail.getByText("echo agy-fixture-a", { exact: false })).toBeVisible();
  await expect(detail.getByText("echo agy-fixture-b", { exact: false })).toHaveCount(0);
  await expect(detail.getByText("Agy 未报告子任务结果。")).toBeVisible();
  await expect(detail.getByText("未报告模型")).toBeVisible();
  await expect(detail.getByRole("button", { name: /取消此/ })).toHaveCount(0);
  await rows.nth(1).click();
  await expect(detail.getByText("echo agy-fixture-a", { exact: false })).toHaveCount(0);
  await expect(detail.getByText("echo agy-fixture-b", { exact: false })).toBeVisible();
  const requests = await page.evaluate(() => (window as never as {requested: {agentInstanceId: string}[]}).requested);
  assert.deepEqual(requests.map(req => req.agentInstanceId), [first, second]);
  assert.deepEqual(reported, []);
  console.log("Chromium: workspace built-in reference, both child cards, exact-ID paging, no inferred result/model/stop passed.");
} finally {
  await browser?.close();
  await fs.rm(tmp, { recursive: true, force: true });
}
