/**
 * Real isolated macOS Electron app, not a mock renderer. Run with Bun after build:main + build:preload.
 * Default: isolated seeded card/restart checks. --native-rounds: empty database + real composer/IPC/bus
 * driving a synthetic Codex stdio process. --project-origin: same real entry plus an original project,
 * shared goal CAS and actual consumed native follow-up. No external hosts or accounts.
 */
import { runCustomizationScenario } from "./topic-customization-dev-scenario";
import { runNativeTopicScenario } from "./topic-native-dev-scenario";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron, expect } from "@playwright/test";
import { MoriAssistantStore } from "../src/main/mori-assistant-store";
import { ConversationStore } from "../src/main/conversation-store";
import { OperatorStore } from "../src/main/operator-store";
import type { TopicAuthority } from "../src/shared/mori-topic";

if (process.platform !== "darwin") throw new Error("This smoke test requires the macOS dev desktop.");
const desktop = path.resolve(import.meta.dir, "..");
const executable = String(require("electron"));
const root = await fs.realpath(await fs.mkdtemp("/tmp/mori-topic-ui-dev-"));
const home = path.join(root, "home");
const base = path.join(root, "profile");
const suffix = "TopicUi" + randomUUID().replaceAll("-", "").slice(0, 10);
const profile = base + suffix;
const workspace = path.join(home, "Mori Workspace " + suffix);
const shellQuote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
const sbQuote = (s: string) => JSON.stringify(s);
const out = (s: string) => process.stdout.write(s + "\n");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
out("Isolated smoke root: " + root);
await Promise.all(
  [home, base, profile, workspace, "logs", "appData", "tmp", "codex", "pi", "xdg"].map((d) =>
    fs.mkdir(path.isAbsolute(d) ? d : path.join(root, d), { recursive: true }),
  ),
);
const projectOrigin = process.argv.includes("--project-origin");
const dockOverlap = process.argv.includes("--dock-overlap");
const modelComposer=process.argv.includes("--composer-model");
const nativeRounds = projectOrigin || modelComposer || process.argv.includes("--native-rounds");
const threadId = "topic-fixture-" + randomUUID();
const otherThreadId="topic-other-"+randomUUID(), otherHistoryId="topic-history-"+randomUUID();
async function seedCards() {
  const now = new Date().toISOString();
  const state = new MoriAssistantStore(path.join(profile, "mori-assistant.json"));
  state.state.settings = {
    ...state.state.settings,
    enabled: true,
    projectScopeMode: "allowlist",
    name: "Mori",
    backgroundEnabled: false,
    builtInBrowserEnabled: false,
    computerUseEnabled: false,
    wechatEnabled: false,
    floatingEnabled: false,
  };
  state.state.sessions = [{ threadId, title: "春季行程计划", createdAt: now },
    {threadId:otherThreadId,title:"采购核对后续",createdAt:now},
    {threadId:otherHistoryId,title:"采购最初记录",createdAt:now},
  ];
  state.state.currentThreadId = threadId;
  await state.save();
  const convDb = new DatabaseSync(path.join(profile, "eco-coding.sqlite"));
  const conv = new ConversationStore(convDb, { freshStorageMode: "v2_only" });
  conv.initialize();
  conv.saveThread({
    id: threadId,
    title: "春季行程计划",
    prompt: "准备周末的行程清单",
    workspacePath: workspace,
    status: "completed",
    message: "",
    createdAt: now,
    updatedAt: now,
    coreKind: "codex",
  } as Parameters<typeof conv.saveThread>[0]);
  for(const [id,title] of [[otherThreadId,"采购核对后续"],[otherHistoryId,"采购最初记录"]])
    conv.saveThread({id:id!,title:title!,prompt:"核对隔离测试采购",workspacePath:workspace,status:"completed",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
  convDb.close();
  const settings = state.state.settings;
  const version = createHash("sha256")
    .update(
      JSON.stringify([
        settings.enabled,
        settings.projectScopeMode,
        settings.skillKeys,
        settings.mcpServerIds,
        settings.computerUseEnabled,
        settings.builtInBrowserEnabled,
        [],
      ]),
    )
    .digest("hex");
  const sqlite = path.join(profile, "mori-personal.sqlite");
  const db = new DatabaseSync(sqlite);
  const op = new OperatorStore(db, {
    isAvailable: () => false,
    encrypt() {
      throw Error("no credentials in this test");
    },
    decrypt() {
      throw Error("no credentials in this test");
    },
  });
  const topics = op.topics;
  const scope = topics.resolveScope({
    platform: "desktop",
    channelId: "personal",
    chatId: threadId,
    threadKey: threadId,
    chatType: "local",
    principalId: "owner",
    authorityVersion: version,
  });
  const auth: TopicAuthority = {
    scopeId: scope.id,
    principalId: "owner",
    authorityVersion: version,
    contextFingerprint: version,
    isOwner: true,
  };
  const source = topics.createTopic({
    scopeId: scope.id,
    title: "周末出行",
    summary: "准备行程与住宿",
    auth,
  });
  const target = topics.createTopic({ scopeId: scope.id, title: "出行预算", summary: "核对预计支出", auth });
  topics.bindSession({ topicId: source.id, threadId, auth });
  const otherScope=topics.resolveScope({platform:"desktop",channelId:"personal",chatId:otherHistoryId,threadKey:otherHistoryId,chatType:"local",principalId:"owner",authorityVersion:version});
  const otherAuth={...auth,scopeId:otherScope.id};
  const other=topics.createTopic({scopeId:otherScope.id,title:"独立采购主题",auth:otherAuth});
  topics.bindSession({topicId:other.id,threadId:otherHistoryId,auth:otherAuth});
  topics.bindSession({topicId:other.id,threadId:otherThreadId,auth:otherAuth});

  function add(
    title: string,
    stage: "received" | "queued" | "running" | "decision" | "review" | "done",
    schedule = false,
  ) {
    const data = op.saveWorkItem({
      kind: "item",
      title,
      objective: title + "，保留核对记录",
      ...(stage === "decision" ? { status: "waiting_owner", waitingOnType: "owner" } : {}),
      ...(schedule ? { nextFollowUpAt: "2099-12-31T03:00:00.000Z" } : {}),
    });
    const item = topics.bindWorkItem({ itemId: data.id, topicId: source.id, auth });
    if (stage !== "received" && stage !== "decision") {
      const id = "fixture-" + randomUUID(),
        common = {
          itemId: item.id,
          topicId: source.id,
          specRevision: item.specRevision,
          attempt: "once",
          executionKey: id,
          auth,
        };
      topics.registerExecution({
        ...common,
        execution: { key: id, subtaskId: "S-e2e0001", status: "queued" },
      });
      if (stage !== "queued") topics.recordExecution({ ...common, state: "running" });
      if (stage === "review" || stage === "done")
        topics.recordExecution({ ...common, state: "succeeded", receipt: { confirmed: true } });
      if (stage === "done")
        topics.reviewWorkItem({
          itemId: item.id,
          topicId: source.id,
          expectedSpecRevision: item.specRevision,
          state: "accepted",
          evidence: { summary: "两份公开行程清单已核对。" },
          auth,
        });
    }
    return item;
  }
  const selected = add("核对车票费用", "running", true);
  add("准备备选路线", "received");
  add("整理住宿地址", "queued");
  add("确认住宿预算", "decision");
  add("检查交通方案", "review");
  add("核对行李清单", "done");
  const subscription = topics.subscribeReply({
    itemId: selected.id,
    topicId: source.id,
    requestRef: "private-origin",
    address: { platform: "desktop", channelId: "personal", chatId: threadId, threadKey: threadId },
    auth,
  });
  db.close();
  return { selected, target, source, subscription, sqlite };
}
const cards = nativeRounds ? undefined : await seedCards();
const fake = path.join(root, "codex-fixture.cjs");
if (nativeRounds) {
  await fs.copyFile(path.join(desktop, "test/fixtures/mori-topic-codex-gui.cjs"), fake);
  await fs.chmod(fake, 0o700);
}
async function allocatePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject).listen(0, "127.0.0.1", () => {
      const address = s.address();
      s.close(() =>
        address && typeof address === "object" ? resolve(address.port) : reject(Error("no port")),
      );
    });
  });
}
const rendererPort = await allocatePort(),
  gatewayPort = await allocatePort(),
  cdpPort = await allocatePort();
const url = "http://127.0.0.1:" + rendererPort + "/";
const env: Record<string, string> = {
  PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin",
  ...(nativeRounds ? { CODEX_EXECUTABLE: fake } : {}),
  HOME: home,
  CFFIXED_USER_HOME: home,
  TMPDIR: path.join(root, "tmp"),
  CODEX_HOME: path.join(root, "codex"),
  PI_CODING_AGENT_DIR: path.join(root, "pi"),
  XDG_CONFIG_HOME: path.join(root, "xdg"),
  LANG: "zh_CN.UTF-8",
  ECO_E2E: "1",
  ECO_DEV_USER_DATA_SUFFIX: suffix,
  ECO_RENDERER_PORT: String(rendererPort),
  ECO_GATEWAY_PORT: String(gatewayPort),
  ECO_DEV_CDP_PORT: String(cdpPort),
  ECO_DEV_CDP: "1",
  VITE_DEV_SERVER_URL: url,
  ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
};
const boot = path.join(root, "boot.cjs"),
  wrapper = path.join(root, "electron"),
  sandbox = path.join(root, "smoke.sb");
await fs.writeFile(
  boot,
  `const {app}=require("electron");app.setPath("home",${JSON.stringify(home)});app.setPath("appData",${JSON.stringify(path.join(root, "appData"))});app.setPath("userData",${JSON.stringify(base)});app.setAppLogsPath(${JSON.stringify(path.join(root, "logs"))});app.setAppPath(${JSON.stringify(desktop)});require(${JSON.stringify(path.join(desktop, "dist/main/index.js"))});`,
);
// Real user credentials/profile cannot be read even if an optional integration attempts auto-discovery.
const userHome = os.homedir();
const guarded = [
  ".codex",
  ".claude",
  ".config",
  ".ssh",
  ".pi",
  ".openclaw",
  "Library/Keychains",
  "Library/Application Support",
  "Library/Preferences/com.eco.coding.plist",
  "Mori Workspace",
].map((p) => path.join(userHome, p));
await fs.writeFile(
  sandbox,
  '(version 1)\n(allow default)\n(deny network-outbound)\n(allow network-outbound (remote ip "localhost:*") (remote unix-socket))\n' +
    "(deny file-read* file-write* " +
    guarded.map((p) => "(subpath " + sbQuote(p) + ")").join(" ") +
    ")\n" +
    '(deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.securityd.xpc"))\n',
);
await fs.writeFile(
  wrapper,
  "#!/bin/sh\nexec /usr/bin/sandbox-exec -f " +
    shellQuote(sandbox) +
    " " +
    shellQuote(executable) +
    ' "$@"\n',
  { mode: 0o700 },
);
const devLog = await fs.open(path.join(root, "vite.log"), "w");
const vite = spawn(
  process.execPath,
  [
    path.join(desktop, "node_modules/vite/bin/vite.js"),
    "--host",
    "127.0.0.1",
    "--port",
    String(rendererPort),
    "--strictPort",
  ],
  { cwd: desktop, env, stdio: ["ignore", devLog.fd, devLog.fd] },
);
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
async function openRealDesktop() {
  app = await electron.launch({
    cwd: desktop,
    executablePath: wrapper,
    args: [
      boot,
      // Darwin forbids layering the Chromium seatbelt over our stricter, already active
      // OS test profile. Keep the OS sandbox, which includes every child and forbids WAN/credentials.
      "--no-sandbox",
      "--disable-gpu",
      "--use-mock-keychain",
      "--password-store=basic",
      "--disable-background-networking",
      "--lang=zh-CN",
      "--user-data-dir=" + base,
    ],
    env,
    timeout: 65_000,
  });
  const e = app;
  e.process().stderr?.on("data", (data) => void fs.appendFile(path.join(root, "electron-stderr.log"), data));
  e.process().on("exit", (code, signal) =>
    out("Dev Electron exited: " + String(code) + " " + String(signal)),
  );
  const paths = await e.evaluate(({ app }) => [
    app.getPath("userData"),
    app.getPath("home"),
    app.getPath("logs"),
  ]);
  if (paths[0] !== profile || paths[1] !== home || !paths[2]?.startsWith(root + "/"))
    throw Error("Isolation guard failed");
  let page = e.windows().find((p) => p.url().startsWith(url));
  for (let i = 0; i < 180 && !page; i++) {
    await sleep(300);
    page = e.windows().find((p) => p.url().startsWith(url));
  }
  if (!page)
    throw Error(
      "The real main renderer did not open: " +
        e
          .windows()
          .map((p) => p.url().slice(0, 90))
          .join(", "),
    );
  page.on("pageerror", (err) => out("Renderer: " + err.message.slice(0, 260)));
  await page.waitForFunction(() => !!window.eco?.moriAssistantSnapshot, undefined, { timeout: 60_000 });
  const snap = await page.evaluate(async () => {
    await window.eco.setLocalePreference("zh-CN");
    return await window.eco.moriAssistantSnapshot(undefined, false, "personal");
  });
  out(
    nativeRounds
      ? "Opened real isolated desktop with an unseeded database."
      : "Opened real desktop; restored original selected conversation: " +
          String(snap.currentThreadId === threadId),
  );
  await page.getByRole("button", { name: "Mori", exact: true }).click({ timeout: 30_000 });
  if (!nativeRounds)
    await page.evaluate(async (thread) => {
      await window.eco.moriAssistantSelectSession(thread, "personal");
    }, threadId);
  return page;
}
try {
  let up = false;
  for (let i = 0; i < 120; i++) {
    if (vite.exitCode !== null) break;
    try {
      up = (await fetch(url)).ok;
    } catch {}
    if (up) break;
    await sleep(250);
  }
  if (!up) throw Error("Isolated renderer failed to start: " + path.join(root, "vite.log"));
  const page = await openRealDesktop();
  if (process.argv.includes("--customization")) {
    await runCustomizationScenario(page, root, threadId);
  } else if(dockOverlap){
    await page.evaluate(()=>localStorage.setItem("eco.app-theme","light"));
    await page.reload();
    await page.waitForFunction(()=>!!window.eco?.moriAssistantSnapshot,undefined,{timeout:30000});
    if(!await page.locator(".mori-empty").isVisible())await page.getByRole("button",{name:"Mori",exact:true}).click({timeout:30000});
    if(await page.locator(".mori-codex-sidebar").isVisible())await page.getByRole("button",{name:"收起工作区卡片"}).click();
    await expect(page.locator(".mori-assistant-dock")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme","light");
    const rect=async()=>page.evaluate(()=>{
      const box=(selector:string)=>{const e=document.querySelector(selector);if(!e)return null;const r=e.getBoundingClientRect();const css=getComputedStyle(e);return {x:r.x,y:r.y,w:r.width,h:r.height,paddingTop:css.paddingTop,overflow:css.overflow};};
      const scroll=document.querySelector(".mori-messages") as HTMLElement;
      return {dock:box(".mori-assistant-dock"),figure:box(".mori-dock-figure"),pill:box(".mori-dock-pill"),welcome:box(".mori-empty .mori-mark"),feed:box(".mori-messages"),scrollTop:scroll.scrollTop,scrollHeight:scroll.scrollHeight,clientHeight:scroll.clientHeight};
    });
    const original=await rect(); out("Dock geometry "+JSON.stringify(original));
    await page.screenshot({path:path.join(root,"dock-normal.png")});
    const testApp=app!;
    await testApp.evaluate(({BrowserWindow})=>{const main=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"));main?.setContentSize(1050,620);});
    await sleep(350);
    const compact=await rect(); out("Dock compact "+JSON.stringify(compact));
    await page.screenshot({path:path.join(root,"dock-compact.png")});
    await page.locator(".mori-messages").evaluate(e=>{e.scrollTop=e.scrollHeight});
    await sleep(300);
    const scrolled=await rect(); out("Dock scrolled "+JSON.stringify(scrolled));
    await page.screenshot({path:path.join(root,"dock-scroll.png")});
    await fs.writeFile(path.join(root,"dock-reconciliation.json"),JSON.stringify({original,compact,scrolled},null,2));
    for(const geometry of [original,compact,scrolled]){
      expect(geometry.dock).not.toBeNull();expect(geometry.welcome).not.toBeNull();expect(geometry.feed).not.toBeNull();
      // The welcome may scroll partially out of its own clipping viewport, but visible
      // pixels can never enter the separate permanent dock and name-pill area.
      expect(geometry.feed!.y).toBeGreaterThanOrEqual(geometry.dock!.y+geometry.dock!.h);
      expect(Math.max(geometry.welcome!.y,geometry.feed!.y)).toBeGreaterThanOrEqual(geometry.pill!.y+geometry.pill!.h);
    }
    out("PASS real Mori welcome portrait and dock stay separated in normal, compact and scrolled viewport.");

  } else if (nativeRounds) {
    await runNativeTopicScenario(page, root, profile, await allocatePort(), projectOrigin,modelComposer);
  } else {
    const { selected, target, source, subscription, sqlite } = cards!;
    const sidebar=page.locator(".mori-codex-sidebar");
    if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
    await expect(sidebar.getByRole("tab",{name:"活动",exact:true})).toBeVisible();
    await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
    await expect(sidebar.getByRole("tab",{name:"对话",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("tab",{name:"主题",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("button",{name:"新建对话",exact:true})).toBeVisible();
    await sidebar.getByRole("button",{name:/周末出行/}).click({timeout:20000});
    await expect(sidebar.getByText("关联会话",{exact:true})).toBeVisible();
    await expect(sidebar.getByRole("button",{name:"春季行程计划",exact:true})).toBeVisible();
    await expect(sidebar.getByText("事项进度",{exact:true})).toBeVisible();
    await expect(sidebar.getByText("执行中",{exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,"topic-sidebar-expanded.png")});
    await sidebar.getByRole("button",{name:/独立采购主题/}).click();
    await expect(sidebar.getByRole("button",{name:/采购最初记录/})).toBeVisible();
    await sidebar.getByRole("button",{name:/采购最初记录/}).click();
    await expect.poll(()=>page.evaluate(async()=> (await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).currentThreadId)).toBe(otherHistoryId);
    await expect(sidebar.getByRole("button",{name:/采购最初记录/})).toHaveClass(/is-active/);
    await page.screenshot({path:path.join(root,"topic-sidebar-history.png")});
    await sidebar.getByRole("button",{name:"春季行程计划",exact:true}).click();
    await expect.poll(()=>page.evaluate(async()=> (await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).currentThreadId)).toBe(threadId);
    await sidebar.getByRole("button",{name:/出行预算/}).click();
    await expect(sidebar.getByText("暂无可打开的关联会话",{exact:true})).toBeVisible();
    await page.getByRole("button",{name:"收起工作区卡片"}).click();
    const panel = page.locator(".ma-panel");
    const toggle = panel.getByRole("button", { name: /话题与事项|Topics and work/ });
    await expect(toggle).toBeVisible({ timeout: 35_000 });
    await toggle.click();
    await expect(panel.locator(".ma-topic")).toHaveCount(2);

    for (const stage of ["received", "queued", "running", "decision", "review", "done"])
      await expect(panel.locator('[data-stage="' + stage + '"]')).toHaveCount(1);
    await expect(panel.getByText("出行预算", { exact: true })).toBeVisible();
    const body = await panel.innerText();
    if (/S-e2e0001|\bW-\d+\b|topic-fixture-|分身|Harness/.test(body))
      throw Error("Internal execution detail in user-visible UI");
    await page.screenshot({ path: path.join(root, "topic-progress.png") });
    await panel.getByRole("button", { name: /核对行李清单/ }).click();
    await expect(panel.getByText("两份公开行程清单已核对。")).toBeVisible();
    await panel.getByRole("button", { name: /核对车票费用/ }).click();
    await panel
      .getByRole("article")
      .filter({ hasText: "核对车票费用" })
      .getByRole("button", { name: "更正所属话题", exact: true })
      .click();
    await panel.getByRole("combobox").click();
    await page.getByRole("option", { name: "出行预算", exact: true }).click();
    await panel.getByRole("button", { name: "确认", exact: true }).click();
    const moved = panel
      .getByRole("region", { name: "出行预算" })
      .getByRole("article")
      .filter({ hasText: "核对车票费用" });
    await expect(moved).toHaveAttribute("data-stage", "running");
    await moved.getByRole("button", { name: /核对车票费用/ }).click();
    await moved.getByRole("button", { name: "取消后续跟进", exact: true }).click();
    await expect(moved.getByText(/正在进行的工作不会因此停止/)).toBeVisible();
    await moved.getByRole("button", { name: "确认", exact: true }).click();
    await expect(moved.getByRole("button", { name: "取消后续跟进", exact: true })).toHaveCount(0);
    await expect(moved).toHaveAttribute("data-stage", "running");
    await page.screenshot({ path: path.join(root, "topic-moved.png") });
    const verify = new DatabaseSync(sqlite, { readOnly: true });
    const record = verify
      .prepare("SELECT topic_id,next_follow_up_at FROM assistant_work_items WHERE id=?")
      .get(selected.id);
    const reply = verify
      .prepare("SELECT * FROM assistant_reply_subscriptions WHERE id=?")
      .get(subscription.id);
    if (
      record?.topic_id !== target.id ||
      record.next_follow_up_at !== null ||
      reply?.topic_id !== source.id ||
      reply.status !== "active" ||
      JSON.parse(String(reply.address_json)).threadKey !== threadId ||
      JSON.parse(String(reply.address_json)).chatId !== threadId ||
      reply.request_ref !== "private-origin"
    )
      throw Error("Persisted result or original subscribed address changed unexpectedly.");
    verify.close();
    await app!.close();
    app = undefined;
    const reopened = await openRealDesktop();
    const restored = reopened.locator(".ma-panel");
    await restored.getByRole("button", { name: /话题与事项/ }).click();
    await expect(restored.locator(".ma-topic")).toHaveCount(2);
    const restoredItem = restored
      .getByRole("region", { name: "出行预算" })
      .getByRole("article")
      .filter({ hasText: "核对车票费用" });
    await expect(restoredItem).toHaveAttribute("data-stage", "running");
    await restoredItem.getByRole("button", { name: /核对车票费用/ }).click();
    await expect(restoredItem.getByRole("button", { name: "取消后续跟进", exact: true })).toHaveCount(0);
    await expect(restored.getByRole("region", { name: "周末出行" }).getByRole("article")).toHaveCount(5);
    await reopened.screenshot({ path: path.join(root, "topic-reopened.png") });
    out(
      "PASS real Electron: six factual stages, accepted review result, source correction, future-only cancellation, unchanged current execution and original subscription, same authorized rows after a real app restart.",
    );
  }
} finally {
  if (app) {
    const dev = app;
    const p = dev.process();
    // Some normal project windows delay the graceful quit dialog. Only ever terminate the process
    // launched by this test (unique disposable --user-data-dir verified in openRealDesktop).
    const killTimer = setTimeout(() => {
      if (p.exitCode === null && p.spawnargs.some((arg) => arg === boot)) p.kill("SIGTERM");
    }, 4_000);
    const lastResort = setTimeout(() => {
      if (p.exitCode === null && p.spawnargs.some((arg) => arg === boot)) p.kill("SIGKILL");
    }, 8_000);
    try {
      await dev.close().catch(() => {});
    } finally {
      clearTimeout(killTimer);
      clearTimeout(lastResort);
    }
  }
  vite.kill();
  await devLog.close();
}
