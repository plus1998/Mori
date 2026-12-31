import {runCodexLoginProxyScenario} from "./topic-codex-login-proxy-dev-scenario";
import {runQuickConnectionScenario} from "./topic-quick-connection-dev-scenario";
import {runFirstRunScenario} from "./first-run-dev-scenario";
import {runAssistantBilingualScenario} from "./topic-assistant-bilingual-dev-scenario";
/**
 * Real isolated macOS Electron app, not a mock renderer. Run with Bun after build:main + build:preload.
 * Default: isolated seeded card/restart checks. --native-rounds: empty database + real composer/IPC/bus
 * driving a synthetic Codex stdio process. --project-origin: same real entry plus an original project,
 * shared goal CAS and actual consumed native follow-up. No external hosts or accounts.
 */
import { verifyTopicPanelSurface } from "./topic-panel-style-dev-scenario";
import { runWebSidebarScenario } from "./topic-web-sidebar-dev-scenario";
import {seedPendingSteadyFixture,runPendingSteadyScenario} from "./topic-pending-steady-dev-scenario";
import { runCustomizationScenario } from "./topic-customization-dev-scenario";
import { assertSidebarHeaderPinned } from "./topic-sidebar-scroll-dev-scenario";
import { runNativeTopicScenario } from "./topic-native-dev-scenario";
import {seedWorkGroupFixture,runWorkGroupScenario} from "./topic-work-group-dev-scenario";
import {runTrayPrimaryScenario,trayPrimaryReadGate} from "./topic-tray-primary-dev-scenario";
import {initialLoadGate,seedInitialLoad,runInitialLoadScenario} from "./topic-initial-loading-dev-scenario";
import {runGlobalLocaleScenario} from "./global-locale-dev-scenario";
import {runActivityNavigationScenario} from "./topic-activity-navigation-dev-scenario";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron, expect } from "@playwright/test";
import { MoriAssistantStore } from "../src/main/mori-assistant-store";
import { ConversationStore } from "../src/main/conversation-store";
import { OperatorStore } from "../src/main/operator-store";
import { MoriPets } from "../src/main/mori-pets";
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
const backgroundFixture=process.argv.includes("--background");
const codexLoginProxyMode=process.argv.includes("--codex-login-proxy");
const firstRunMode=codexLoginProxyMode||process.argv.includes("--first-run-fresh")||process.argv.includes("--first-run-skip")||process.argv.includes("--first-run-unconfigured");
const projectOrigin = process.argv.includes("--project-origin");
const dockOverlap = process.argv.includes("--dock-overlap");
const modelComposer=process.argv.includes("--composer-model");
const quickConnectionMode=process.argv.includes("--quick-connection");
const assistantBilingualMode=process.argv.includes("--assistant-bilingual");
const workGroupMode=process.argv.includes("--work-group")||assistantBilingualMode;
const trayPrimaryMode=process.argv.includes("--tray-primary");
const activityNavigationMode=process.argv.includes("--activity-navigation");
const globalLocaleMode=process.argv.includes("--global-locale");
const initialLoadingMode=process.argv.includes("--initial-loading");
const webSidebarMode=process.argv.includes("--web-sidebar");
const topicOverlayMode=process.argv.includes("--topic-overlay");
const branchControls=process.argv.includes("--branch-controls");
const nativeRounds = projectOrigin || modelComposer || branchControls || process.argv.includes("--native-rounds");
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
  state.state.primaryDesktopThreadId=threadId;
  state.state.primaryDesktopEntryVersion=1;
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
  const v2=conv.conversationV2();
  for(let i=1;i<=35;i++){
    const suffix=String(i).padStart(2,"0"),id="history-user-"+suffix,run="history-run-"+suffix;
    v2.sendMessage({principalId:"mori-assistant",conversationId:otherHistoryId,clientCommandId:id,messageId:id,turnId:run,text:"历史原请求 "+suffix});
    state.state.sourceByMessage[id]="desktop";
    const at=new Date().toISOString();
    const event={conversationId:otherHistoryId,runId:run,turnId:run,occurredAt:at};
    v2.appendRuntime({...event,eventId:randomUUID(),type:"run.started",payload:{status:"running"}});
    v2.appendRuntime({...event,eventId:randomUUID(),type:"message.finalized",messageId:id,payload:{status:"final"}});
    v2.appendRuntime({...event,eventId:randomUUID(),type:"message.created",messageId:"history-reply-"+suffix,payload:{role:"assistant",channel:"answer",status:"final",body:"历史原回复 "+suffix}});
    v2.appendRuntime({...event,eventId:randomUUID(),type:"run.completed",payload:{status:"completed"}});
  }
  if(topicOverlayMode){
    // Real persisted desktop messages and terminal native rounds provide a long
    // reading area. They contain only synthetic text and never run a model.
    for(let i=1;i<=24;i++){
      const suffix=String(i).padStart(2,"0"),id="mori-user-overlay-history-"+suffix,turnId="mori-run-overlay-history-"+suffix;
      const occurredAt=new Date(Date.now()-24*3600*1000+i*1000).toISOString();
      const event={conversationId:threadId,runId:turnId,turnId,occurredAt};
      v2.appendRuntime({...event,eventId:randomUUID(),messageId:id,type:"message.created",payload:{role:"user",channel:"answer",body:"普通桌面历史请求 "+suffix,status:"final"}});
      state.state.sourceByMessage[id]="desktop";
      v2.appendRuntime({...event,eventId:randomUUID(),type:"run.started",payload:{status:"running"}});
      v2.appendRuntime({...event,eventId:randomUUID(),messageId:"overlay-history-answer-"+suffix,type:"message.created",payload:{role:"assistant",channel:"answer",status:"final",body:("实际底层普通聊天历史 "+suffix+"：这是用于确认悬浮卡周边可见的完整记录，文字应在左侧与右侧继续显示，而非被扩大白色区域剪断。该记录保留原内容并始终可滚动查看。\n").repeat(9)}});
      v2.appendRuntime({...event,eventId:randomUUID(),type:"run.completed",payload:{status:"completed"}});
    }
    await state.save();
  }
  await state.save();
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
  // 24 explicitly accepted synthetic historical Topics in another authorized scope.
  // Their actual completed_at order differs from updated_at: a later old annotation
  // must not outrank a recent completion. No extra main-chat work items.
  for(let i=0;i<24;i++){
    const title="旧活动 "+String(i+1).padStart(2,"0"),t=topics.createTopic({scopeId:otherScope.id,title,auth:otherAuth});
    const item=op.createTopicWorkItem({topicId:t.id,title:"归档事项 "+String(i+1),objective:"核对合成记录",auth:otherAuth,sourceKey:"history-"+i,actionKey:"create"});
    const common={itemId:item.id,topicId:t.id,specRevision:1,attempt:"one",executionKey:"historical-execution-"+i,auth:otherAuth};
    topics.registerExecution({...common,execution:{key:common.executionKey,status:"queued"}});
    topics.recordExecution({...common,state:"running"});
    topics.recordExecution({...common,state:"succeeded",receipt:{synthetic:true}});
    topics.reviewWorkItem({itemId:item.id,topicId:t.id,expectedSpecRevision:1,state:"accepted",evidence:{summary:"已核对合成资料"},auth:otherAuth});
    const completed=new Date(Date.UTC(2024,0,i+1)).toISOString();
    db.prepare("UPDATE assistant_work_items SET completed_at=?,updated_at=? WHERE id=?").run(completed,i===0?"2026-12-30T00:00:00.000Z":completed,item.id);
  }
  const pendingReview=op.createTopicWorkItem({topicId:other.id,title:"独立采购验收",objective:"核对实际采购结果",auth:otherAuth,sourceKey:"pending-review-original",actionKey:"create"});
  const pendingFact={itemId:pendingReview.id,topicId:other.id,specRevision:1,attempt:"actual",executionKey:"pending-review-fact",auth:otherAuth};
  topics.registerExecution({...pendingFact,execution:{key:pendingFact.executionKey,status:"queued"}});
  topics.recordExecution({...pendingFact,state:"running"});
  topics.recordExecution({...pendingFact,state:"succeeded",receipt:{result:"原采购验收证据"}});
  const explicitPending=topics.getCurrentWorkItem(pendingReview.id,otherAuth)!;
  topics.requestOwnerReview({itemId:pendingReview.id,topicId:other.id,expectedRevision:explicitPending.revision,expectedSpecRevision:explicitPending.specRevision,
    auth:otherAuth,prompt:"请本人核对采购验收结果",sourceKey:"explicit-pending-review",actionKey:"request"});
  const oldActive=op.createTopicWorkItem({topicId:other.id,title:"独立采购后续安排",objective:"继续原采购核对",auth:otherAuth,sourceKey:"old-active-item",actionKey:"create"});
  topics.updateWorkFollowUp({itemId:oldActive.id,topicId:other.id,expectedRevision:oldActive.revision,expectedSpecRevision:oldActive.specRevision,
    nextFollowUpAt:"2099-12-30T03:00:00.000Z",sourceKey:"old-active-item",actionKey:"schedule",auth:otherAuth});
  const oldActiveFact={itemId:oldActive.id,topicId:other.id,specRevision:1,attempt:"existing",executionKey:"old-active-fact",auth:otherAuth};
  topics.registerExecution({...oldActiveFact,execution:{key:oldActiveFact.executionKey,status:"queued"}});
  topics.recordExecution({...oldActiveFact,state:"running"});
  op.saveMemoryProposal({id:"fixture-memory-pending",type:"fact",visibilityScope:"owner_only",title:"待确认合成记忆",content:"这是一条离线验收提议",importance:.5,pinned:false,proposalKind:"ordinary",reason:"用户尚未决定",status:"pending_owner",createdAt:now,updatedAt:now});
  const unknownTopic=topics.createTopic({scopeId:otherScope.id,title:"仍需核对的活动",auth:otherAuth});
  const unresolved=op.createTopicWorkItem({topicId:unknownTopic.id,title:"核对未确认结果",objective:"不可假装完成",auth:otherAuth,sourceKey:"unknown",actionKey:"create"});
  const unknownFact={itemId:unresolved.id,topicId:unknownTopic.id,specRevision:1,attempt:"one",executionKey:"fixture-uncertain",auth:otherAuth};
  topics.registerExecution({...unknownFact,execution:{key:unknownFact.executionKey,status:"queued"}});
  topics.updateWorkFollowUp({itemId:unresolved.id,topicId:unknownTopic.id,expectedRevision:op.getWorkItem(unresolved.id)!.revision,expectedSpecRevision:unresolved.specRevision,
    nextFollowUpAt:"2099-12-28T03:00:00.000Z",sourceKey:"unknown-schedule",actionKey:"schedule",auth:otherAuth});
  topics.recordExecution({...unknownFact,state:"unknown"});
  const legacy=op.saveWorkItem({title:"原历史跟进记录",objective:"原本地旧记录",nextFollowUpAt:"2099-12-26T03:00:00.000Z",notifyChannel:"desktop",visibilityScope:"owner_only"});
  for(let i=1;i<=6;i++)op.saveWorkItem({title:`已关闭旧跟进 ${i}`,objective:"保留已有本地记录",status:"done",notifyChannel:"desktop",visibilityScope:"owner_only"});
  db.close();
  return { selected, target, source, subscription, sqlite,pendingReview,oldActive,legacy };
}
const pendingFixture=process.argv.includes("--pending-steady")?await seedPendingSteadyFixture(profile,workspace,threadId):undefined;
const cards = firstRunMode||nativeRounds||pendingFixture ? undefined : await seedCards();
if(nativeRounds&&!firstRunMode)await fs.writeFile(path.join(profile,"first-run-state.json"),JSON.stringify({version:1,installation:"existing",software:"existing",assistant:"existing"}));
if(process.argv.includes("--customization")){
  // Import the real existing repository atlas through the real pet store, in this
  // disposable profile only. Never discover/read the user's own pet catalogue.
  const source=path.join(root,"avatar-pet-fixture");
  await fs.mkdir(source,{recursive:true});
  await fs.copyFile(path.join(desktop,"src/renderer/assets/mori-pet/spritesheet.png"),path.join(source,"spritesheet.png"));
  await fs.writeFile(path.join(source,"pet.json"),JSON.stringify({displayName:"隔离桌宠",spriteVersionNumber:2,spritesheetPath:"spritesheet.png"}));
  await new MoriPets(profile).import(source);
}
// Loopback-only resource probe: a malicious group message must never cause
// a real browser request, even to the otherwise permitted local network.
const markdownProbeRequests:string[]=[];
const markdownProbe=workGroupMode?createHttpServer((req,res)=>{markdownProbeRequests.push(req.url??"");res.writeHead(204);res.end();}):undefined;
if(markdownProbe){await new Promise<void>((resolve,reject)=>markdownProbe.once("error",reject).listen(0,"127.0.0.1",resolve));markdownProbe.unref();}
const markdownProbeAddress=markdownProbe?.address();
const markdownProbeUrl=markdownProbeAddress&&typeof markdownProbeAddress!=="string"?`http://127.0.0.1:${markdownProbeAddress.port}`:undefined;
const groupFixture=(workGroupMode||webSidebarMode||trayPrimaryMode||activityNavigationMode||initialLoadingMode)?await seedWorkGroupFixture(profile,home,markdownProbeUrl):undefined;
const loadingFixture=initialLoadingMode&&groupFixture?await seedInitialLoad(profile,home,threadId,groupFixture):undefined;
const fake = path.join(root, "codex-fixture.cjs");
if (nativeRounds||trayPrimaryMode||firstRunMode) {
  await fs.copyFile(path.join(desktop, codexLoginProxyMode?"test/fixtures/mori-codex-proxy-login.cjs":firstRunMode?"test/fixtures/mori-first-run-codex-login.cjs":"test/fixtures/mori-topic-codex-gui.cjs"), fake);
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
  ...(nativeRounds||trayPrimaryMode||firstRunMode ? { CODEX_EXECUTABLE: fake } : {}),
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
  `const {app,Tray,BrowserWindow}=require("electron");${backgroundFixture?'app.setActivationPolicy("accessory");app.focus=()=>{};BrowserWindow.prototype.show=function(){return this.showInactive();};BrowserWindow.prototype.focus=()=>{};':""}${firstRunMode?'const {ipcMain}=require("electron");const originalHandle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>originalHandle(channel,(event,...args)=>{if(["openai-accounts:start-login","grok-oauth:external-start","antigravity:login-start"].includes(channel)&&globalThis.__moriFirstRunFailAuth){throw Error("net::ERR_PROXY_CONNECTION_FAILED");}return listener(event,...args);});':""}${initialLoadingMode&&groupFixture?initialLoadGate(groupFixture.assistantId):""}${trayPrimaryMode?trayPrimaryReadGate()+'const on=Tray.prototype.on;Tray.prototype.on=function(event,...args){if(event==="click")globalThis.__moriIsolatedNativeTray=this;return on.call(this,event,...args);};':''}app.setPath("home",${JSON.stringify(home)});app.setPath("appData",${JSON.stringify(path.join(root, "appData"))});app.setPath("userData",${JSON.stringify(base)});app.setAppLogsPath(${JSON.stringify(path.join(root, "logs"))});app.setAppPath(${JSON.stringify(desktop)});require(${JSON.stringify(path.join(desktop, "dist/main/index.js"))});`,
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
  if(firstRunMode)return page;
  await expect.poll(()=>page.evaluate(()=>window.eco!.getFirstRunState())).toEqual({software:"existing",assistant:"existing"});
  await page.getByRole("button", { name: "Mori", exact: true }).click({ timeout: 30_000 });
  if (!nativeRounds)
    await expect.poll(async()=>page.evaluate(async()=> (await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).currentThreadId)).toBe(threadId);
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
  if(codexLoginProxyMode){
    await runCodexLoginProxyScenario(page,app!,root);
  }else if(firstRunMode){
    await runFirstRunScenario({page,app:app!,root,profile,workspace,skip:process.argv.includes("--first-run-skip")||process.argv.includes("--first-run-unconfigured"),skipModel:process.argv.includes("--first-run-unconfigured"),reopen:async()=>{await app!.close();app=undefined;return openRealDesktop();}});
  }else if(quickConnectionMode){
    await runQuickConnectionScenario(page,root);
  }else if(globalLocaleMode){
    await runGlobalLocaleScenario(app!,page,root,process.argv.includes("--native-locale"));
  }else if(assistantBilingualMode&&groupFixture){
    await runAssistantBilingualScenario(page,root,groupFixture,threadId);
  }else if(initialLoadingMode&&groupFixture&&loadingFixture){
    await runInitialLoadScenario(app!,page,root,profile,groupFixture,loadingFixture);
  }else if(activityNavigationMode&&groupFixture){
    await runActivityNavigationScenario(app!,page,root,threadId,groupFixture);
  }else if(trayPrimaryMode&&groupFixture){
    await runTrayPrimaryScenario(app!,page,root,profile,groupFixture,await allocatePort());
  }else if(pendingFixture){
    await runPendingSteadyScenario(page,root,pendingFixture);
  }else if(topicOverlayMode){
    const theme=process.argv.includes("--dark")?"dark":"light";
    await page.evaluate(value=>localStorage.setItem("eco.app-theme",value),theme);await page.reload();
    await page.waitForFunction(()=>!!window.eco?.moriAssistantSnapshot,undefined,{timeout:30000});
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    if(!await page.locator(".mori-input-overlays > .ma-panel").isVisible())await page.getByRole("button",{name:"Mori",exact:true}).click({timeout:30000});
    if(await page.locator(".mori-codex-sidebar").isVisible())await page.getByRole("button",{name:"收起工作区卡片"}).click();
    await expect(page.locator(".mori-messages .activity-feed-content")).toContainText("实际底层普通聊天历史");
    await verifyTopicPanelSurface(page,root,theme,true,{requireBehindText:true});
    // Actual owner queue IPC, paused before accepting synthetic messages. No
    // model, account or network call can execute in this isolated fixture.
    const queueIds=Array.from({length:6},(_,i)=>"overlay-queue-"+String(i+1));
    await page.evaluate(async ids=>{
      await window.eco!.moriAssistantFollowUpPause(true,"personal");
      for(const [index,id] of ids.entries())await window.eco!.moriAssistantSend("排队验收消息 "+(index+1),id,[],"queue","personal");
    },queueIds);
    await expect.poll(async()=>page.evaluate(async()=> (await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).pendingFollowUps?.length)).toBe(queueIds.length);
    await expect(page.locator(".mori-input-overlays .follow-up-queue")).toBeVisible();
    await verifyTopicPanelSurface(page,root,theme,true,{requireBehindText:true,queue:true});
    if(theme==="light"){
      // Real short native window rather than a CSS viewport mock; both stacked
      // lists remain independently scrollable and the queue header reachable.
      const testApp=app!;
      const original=await testApp.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.getContentSize());
      await testApp.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.setContentSize(1050,620));
      await expect.poll(()=>page.evaluate(()=>window.innerHeight)).toBeLessThanOrEqual(640);
      await verifyTopicPanelSurface(page,root,theme,true,{requireBehindText:true,queue:true,compact:true});
      await testApp.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.setContentSize(size[0]!,size[1]!),original);
    }
    const q=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    expect(q.followUpQueuePaused).toBe(true);expect(q.currentThreadId).toBe(threadId);
    expect(q.pendingFollowUps?.map(item=>item.id)).toEqual(queueIds);
    await fs.writeFile(path.join(root,"topic-overlay-queue-reconciliation.json"),JSON.stringify({theme,paused:true,queueCount:q.pendingFollowUps?.length,originalThread:true},null,2));
    console.log("PASS actual paused queue and Topic share the same floating overlay; no requests executed.");
  }else if(webSidebarMode&&groupFixture){
    await runWebSidebarScenario(page,root,threadId,groupFixture,process.argv.includes("--dark")?"dark":"light");
  }else if(groupFixture){
    if(await page.locator(".mori-codex-sidebar").isVisible())await page.getByRole("button",{name:"收起工作区卡片"}).click();
    await runWorkGroupScenario(page,root,groupFixture);
    expect(markdownProbeRequests).toEqual([]);
    await fs.writeFile(path.join(root,"work-group-markdown-network.json"),JSON.stringify({loopbackProbeRequests:markdownProbeRequests},null,2));
  } else if (process.argv.includes("--customization")) {
    await runCustomizationScenario(page, root, threadId);
    // Restart from a different tab. Activity is the default and the original conversation survives.
    await page.locator(".mori-codex-sidebar").getByRole("tab",{name:"自定义",exact:true}).click();
    await app!.close();
    app=undefined;
    const reopened=await openRealDesktop();
    const sidebar=reopened.locator(".mori-codex-sidebar");
    if(!await sidebar.isVisible())await reopened.getByRole("button",{name:"打开工作区卡片"}).click();
    await expect(sidebar.getByRole("tab")).toHaveCount(4);
    await expect(sidebar.getByRole("tab",{name:"活动",exact:true})).toHaveAttribute("aria-selected","true");
    await expect(sidebar.getByRole("button",{name:"新建对话",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("textbox",{name:"搜索活动或会话…"})).toHaveCount(0);
    await expect(reopened.locator(".mori-messages")).toBeVisible();
    expect((await reopened.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"))).currentThreadId).toBe(threadId);
    const persistedAvatars=await reopened.evaluate(async ()=>{
      const list=await window.eco!.moriAssistantsList();
      const work=list.find(a=>a.name==="隔离新工作助理"),image=list.find(a=>a.name==="隔离自定义图片助理");
      return {personal:(await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).settings.avatar,
        work:work?.avatar,image:image?.avatar};
    });
    expect(persistedAvatars.personal).toBe("builtin:shroom");
    expect(persistedAvatars.work).toBe("builtin:jelly");
    expect(typeof persistedAvatars.image==="string"&&persistedAvatars.image.startsWith("data:image/png;base64,")).toBe(true);
    await expect(sidebar.locator(".mori-sidebar-hero-avatar .mori-mascot-body")).toHaveAttribute("src",/shroom-body/);
    await reopened.screenshot({path:path.join(root,"activity-after-restart.png")});
    const reportPath=path.join(root,"customization-reconciliation.json");
    const report=JSON.parse(await fs.readFile(reportPath,"utf8"));
    const persistedImageSha256=createHash("sha256").update(persistedAvatars.image as string).digest("hex");
    expect(persistedImageSha256).toBe(report.customImageSha256);
    await fs.writeFile(reportPath,JSON.stringify({...report,restartDefaultActivity:true,avatarPersistenceAfterRestart:{personal:persistedAvatars.personal,work:persistedAvatars.work,customImageSha256:persistedImageSha256}},null,2));
    out("PASS real Electron restart defaults to Activity and preserves the original conversation.");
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
    await runNativeTopicScenario(page, root, profile, await allocatePort(), projectOrigin,modelComposer,branchControls);
  } else {
    const { selected, target, source, subscription, sqlite,pendingReview,oldActive,legacy } = cards!;
    const sidebar=page.locator(".mori-codex-sidebar");
    if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
    await expect(sidebar.getByRole("tab",{name:"活动",exact:true})).toBeVisible();
    await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
    await expect(sidebar.getByRole("tab",{name:"对话",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("tab",{name:"主题",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("button",{name:"新建对话",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("textbox",{name:"搜索活动或会话…"})).toHaveCount(0);
    const unfinished=sidebar.getByRole("region",{name:"未完成",exact:true});
    const history=sidebar.getByRole("region",{name:"已完成",exact:true});
    await expect(unfinished.getByRole("button",{name:/仍需核对的活动/})).toBeVisible();
    await expect(history.locator(".mori-topic-sidebar-row")).toHaveCount(24);
    const ordered=await history.locator(".mori-topic-sidebar-row strong").allTextContents();
    expect(ordered).toEqual(Array.from({length:24},(_,i)=>"旧活动 "+String(24-i).padStart(2,"0")));
    const lastActivity=history.getByRole("button",{name:/旧活动 01/});
    const testApp=app!;
    const originalSize=await testApp.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.getContentSize());
    const scrollProof=await assertSidebarHeaderPinned(page,lastActivity,root,"activity-older-scroll.png");
    const fixedHeaderGeometry=[{size:originalSize,activity:scrollProof,customize:await (async()=>{
      await sidebar.getByRole("tab",{name:"自定义",exact:true}).click();
      return assertSidebarHeaderPinned(page,sidebar.locator(".mori-customization-remove"),root,"customization-pinned-normal.png");
    })()}];
    for(const size of [[1050,620],[540,620]]){
      await testApp.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.setContentSize(size[0]!,size[1]!),size);
      await sleep(350);
      await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
      const activity=await assertSidebarHeaderPinned(page,lastActivity,root,`activity-pinned-${size[0]}.png`);
      await sidebar.getByRole("tab",{name:"自定义",exact:true}).click();
      const customize=await assertSidebarHeaderPinned(page,sidebar.locator(".mori-customization-remove"),root,`customization-pinned-${size[0]}.png`);
      fixedHeaderGeometry.push({size,activity,customize});
    }
    await testApp.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.setContentSize(size[0]!,size[1]!),originalSize);
    await sleep(350);
    await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
    await expect.poll(()=>sidebar.locator(".mori-sidebar-body").evaluate(e=>e.scrollTop)).toBe(0);
    // An actual reminder stays tied to the original conversation and is far in the future.
    const schedule=await page.evaluate(threadId=>window.eco!.createSchedule({
      kind:"assistant_action",name:"原定时提醒",prompt:"合成隔离提醒",requestId:"followups-gui-fixture",
      threadId,action:{type:"reminder"},notification:{channel:"desktop"},trigger:{type:"at",at:"2099-12-25T03:00:00.000Z"},
    }),threadId);
    const followups=sidebar.getByRole("tab",{name:"跟进",exact:true});
    await expect(followups).toBeVisible();
    const followFeed=await page.locator(".mori-messages").elementHandle();
    const followComposer=await page.locator(".mori-composer-wrap").elementHandle();
    const followBefore=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    await followups.click();
    const followPanel=sidebar.getByRole("tabpanel",{name:"跟进",exact:true});
    const followRow=(name:string)=>followPanel.locator(".mori-followup-row").filter({has:page.getByText(name,{exact:true})});
    await expect(followRow("独立采购后续安排")).toBeVisible();
    await expect(followRow("核对车票费用")).toBeVisible();
    await expect(followRow("核对未确认结果")).toContainText("待核对");
    await expect(followRow("准备备选路线")).toHaveCount(0);
    await expect(followRow("原定时提醒")).toBeVisible();
    await expect(followRow("原历史跟进记录")).toBeVisible();
    await page.screenshot({path:path.join(root,"followups-sidebar.png")});
    const newTime="2099-12-29T10:30";
    const newAbsolute=new Date(newTime).toISOString();
    await followRow("独立采购后续安排").click();
    let followDialog=page.getByRole("dialog",{name:"独立采购后续安排",exact:true});
    await expect(followDialog.getByText("执行中",{exact:true})).toBeVisible();
    await followDialog.getByRole("button",{name:"调整跟进时间",exact:true}).click();
    await followDialog.locator('input[type="datetime-local"]').fill(newTime);
    await followDialog.getByRole("button",{name:"确认",exact:true}).click();
    await expect.poll(()=>{
      const db=new DatabaseSync(sqlite,{readOnly:true});
      try { return db.prepare("SELECT next_follow_up_at FROM assistant_work_items WHERE id=?").get(oldActive.id)?.next_follow_up_at; }
      finally { db.close(); }
    }).toBe(newAbsolute);
    await expect(followDialog.getByRole("button",{name:"取消后续跟进",exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,"followups-topic-reschedule.png")});
    await followDialog.getByRole("button",{name:"取消后续跟进",exact:true}).click();
    await followDialog.getByRole("button",{name:"确认",exact:true}).click();
    await expect.poll(()=>{
      const db=new DatabaseSync(sqlite,{readOnly:true});
      try { return db.prepare("SELECT next_follow_up_at FROM assistant_work_items WHERE id=?").get(oldActive.id)?.next_follow_up_at; }
      finally { db.close(); }
    }).toBeNull();
    await expect(followDialog.getByText(/执行中.*无后续安排/)).toBeVisible();
    await followDialog.getByRole("button",{name:"关闭",exact:true}).click();
    await expect(followRow("独立采购后续安排")).toHaveCount(0);
    await followPanel.locator("button.mori-followup-group-title").filter({hasText:"历史跟进"}).click();
    await expect(followRow("独立采购后续安排")).toBeVisible();
    await expect(followRow("已关闭旧跟进 1")).toContainText("历史已关闭");
    await page.screenshot({path:path.join(root,"followups-history.png")});
    await followRow("原定时提醒").click();
    followDialog=page.getByRole("dialog",{name:"原定时提醒",exact:true});
    await followDialog.getByRole("button",{name:"调整跟进时间",exact:true}).click();
    await followDialog.locator('input[type="datetime-local"]').fill(newTime);
    await followDialog.getByRole("button",{name:"确认",exact:true}).click();
    await expect.poll(async()=>page.evaluate(async id=>(await window.eco!.listSchedules()).schedules.find(s=>s.id===id)?.nextRunAt,schedule.id)).toBe(newAbsolute);
    await expect(followDialog.getByRole("button",{name:"取消后续跟进",exact:true})).toBeVisible();
    await followDialog.getByRole("button",{name:"取消后续跟进",exact:true}).click();
    await followDialog.getByRole("button",{name:"确认",exact:true}).click();
    await expect.poll(async()=>page.evaluate(async id=>(await window.eco!.listSchedules()).schedules.some(s=>s.id===id),schedule.id)).toBe(false);
    await followDialog.getByRole("button",{name:"关闭",exact:true}).click();
    await followRow("原历史跟进记录").click();
    followDialog=page.getByRole("dialog",{name:"原历史跟进记录",exact:true});
    await followDialog.getByRole("button",{name:"编辑跟进记录",exact:true}).click();
    await followDialog.getByRole("textbox",{name:"标题",exact:true}).fill("已编辑原历史跟进");
    await followDialog.getByRole("button",{name:"确认",exact:true}).click();
    await expect.poll(()=>{
      const db=new DatabaseSync(sqlite,{readOnly:true});
      try { return db.prepare("SELECT title FROM assistant_work_items WHERE id=?").get(legacy.id)?.title; }
      finally { db.close(); }
    }).toBe("已编辑原历史跟进");
    const editedFollowDialog=page.getByRole("dialog",{name:"已编辑原历史跟进",exact:true});
    await expect(editedFollowDialog).toBeVisible();
    await editedFollowDialog.getByRole("button",{name:"关闭",exact:true}).click();
    expect(await followFeed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
    expect(await followComposer!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
    const followAfter=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    expect(followAfter.currentThreadId).toBe(followBefore.currentThreadId);
    expect(followAfter.draft).toBe(followBefore.draft);
    // The same pinned header protects the real follow-up content at compact height.
    await testApp.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.setContentSize(540,620));
    await sleep(350);
    const followGeometry=await assertSidebarHeaderPinned(page,followPanel.locator(".mori-followup-row").last(),root,"followups-pinned-540.png");
    await testApp.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.setContentSize(size[0]!,size[1]!),originalSize);
    await sleep(350);
    await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
    await expect.poll(()=>sidebar.locator(".mori-sidebar-body").evaluate(e=>e.scrollTop)).toBe(0);
    await fs.writeFile(path.join(root,"followups-reconciliation.json"),JSON.stringify({
      topicRescheduled:true,topicNextCancelled:true,topicStillRunning:true,historyPreserved:true,
      actualSchedulerRescheduled:true,actualScheduleCancelled:true,legacyRecordEdited:true,unknownNotCompleted:true,ordinaryNotFollowup:true,
      mainFeedAndComposerSameNodes:true,primaryUnchanged:true,followGeometry
    },null,2));
    const pending=sidebar.getByRole("region",{name:"待处理",exact:true});
    await fs.writeFile(path.join(root,"sidebar-fixed-header-reconciliation.json"),JSON.stringify(fixedHeaderGeometry,null,2));
    const beforePending=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    const pendingFeed=await page.locator(".mori-messages").elementHandle();
    const pendingComposer=await page.locator(".mori-composer-wrap").elementHandle();
    await expect(pending.getByRole("button",{name:/待你验收：独立采购验收/})).toBeAttached();
    await expect(pending.getByRole("button",{name:/检查交通方案/})).toHaveCount(0);
    await expect(pending.getByRole("button",{name:/待确认记忆：待确认合成记忆/})).toBeAttached();
    expect(await page.evaluate(()=>!!(document.querySelector(".mori-activity-pending")!.compareDocumentPosition(document.querySelector(".mori-sidebar-activity")!)&Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await pending.getByRole("button",{name:/待你验收：独立采购验收/}).click();
    const reviewDialog=page.getByRole("dialog",{name:"独立采购验收",exact:true});
    await expect(reviewDialog).toBeVisible();
    await expect(reviewDialog.getByRole("button",{name:"确认验收通过",exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,"activity-pending-review.png")});
    await reviewDialog.getByRole("button",{name:"确认验收通过",exact:true}).click();
    await reviewDialog.getByRole("button",{name:"确认",exact:true}).click();
    await expect.poll(()=>{
      const verify=new DatabaseSync(sqlite,{readOnly:true});
      try{return verify.prepare("SELECT topic_business_state FROM assistant_work_items WHERE id=?").get(pendingReview.id)?.topic_business_state;}
      finally{verify.close();}
    }).toBe("accepted");
    await page.locator("dialog.mori-pending-dialog[open]").getByRole("button",{name:"关闭",exact:true}).click();
    await expect(pending.getByRole("button",{name:/待你验收：独立采购验收/})).toHaveCount(0);
    await pending.getByRole("button",{name:/待确认记忆：待确认合成记忆/}).click();
    const memoryDialog=page.getByRole("dialog",{name:"待确认合成记忆",exact:true});
    await expect(memoryDialog.getByText("这是一条离线验收提议", {exact:true})).toBeVisible();
    await memoryDialog.getByRole("button",{name:"不保存",exact:true}).click();
    await memoryDialog.getByRole("button",{name:"确认",exact:true}).click();
    await expect.poll(async()=>(await page.evaluate(()=>window.eco!.moriOperatorSnapshot("personal"))).memoryProposals.find(p=>p.id==="fixture-memory-pending")?.status).toBe("rejected");
    await page.locator("dialog.mori-pending-dialog[open]").getByRole("button",{name:"关闭",exact:true}).click();
    await expect(pending.getByRole("button",{name:/待确认记忆：待确认合成记忆/})).toHaveCount(0);
    const afterPending=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    expect(afterPending.currentThreadId).toBe(threadId);expect(afterPending.draft).toBe(beforePending.draft);
    expect(await pendingFeed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
    expect(await pendingComposer!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
    await fs.writeFile(path.join(root,"activity-pending-reconciliation.json"),JSON.stringify({reviewAccepted:true,memoryRejected:true,pendingRowsRemoved:true,anchorUnchanged:true,mainFeedAndComposerSameNodes:true},null,2));
    await sidebar.getByRole("button",{name:/周末出行/}).click({timeout:20000});
    const detail=sidebar.getByRole("region",{name:"活动详情",exact:true});
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("region",{name:"关联会话",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("button",{name:"春季行程计划",exact:true})).toHaveCount(0);
    await expect(detail.getByRole("region",{name:"事项进度",exact:true})).toBeVisible();
    await expect(detail.locator(".mori-topic-timeline-status").filter({hasText:"执行中"}).first()).toBeVisible();
    await page.screenshot({path:path.join(root,"topic-sidebar-expanded.png")});
    await sidebar.getByRole("button",{name:"返回活动",exact:true}).click();
    await sidebar.getByRole("button",{name:/独立采购主题/}).click();
    await sidebar.getByRole("button",{name:/独立采购后续安排.*执行中/}).click();
    const oldScopeDialog=page.getByRole("dialog",{name:"独立采购后续安排",exact:true});
    await expect(oldScopeDialog.getByText("执行中",{exact:true})).toBeVisible();
    // The follow-up tab already cancelled this future arrangement; the activity detail
    // still has the same legitimate execution and can move/revise/append.
    await expect(oldScopeDialog.getByRole("button",{name:"取消后续跟进",exact:true})).toHaveCount(0);
    await expect(oldScopeDialog.getByRole("button",{name:/更正所属话题|更正所属活动|转移事项/})).toBeEnabled();
    await expect.poll(()=>{
      const db=new DatabaseSync(sqlite,{readOnly:true});
      try{return db.prepare("SELECT next_follow_up_at FROM assistant_work_items WHERE id=?").get(oldActive.id)?.next_follow_up_at;}
      finally{db.close();}
    }).toBeNull();
    await expect(oldScopeDialog.getByText("执行中",{exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,"activity-old-scope-item.png")});
    await oldScopeDialog.getByRole("button",{name:"关闭",exact:true}).click();
    await sidebar.getByRole("button",{name:"返回活动",exact:true}).click();
    expect((await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"))).currentThreadId).toBe(threadId);
    await expect(sidebar.getByRole("button",{name:/采购最初记录/})).toBeVisible();
    const beforeHistory=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    const mainFeed=await page.locator(".mori-messages").elementHandle();
    const mainComposer=await page.locator(".mori-composer-wrap").elementHandle();
    await sidebar.getByRole("button",{name:/采购最初记录/}).click();
    const dialog=page.getByRole("dialog",{name:"采购最初记录",exact:true});
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("历史原回复 35",{exact:true})).toBeVisible();
    await expect(dialog.getByRole("button",{name:"查看更早的消息",exact:true})).toBeVisible();
    await dialog.getByRole("button",{name:"查看更早的消息",exact:true}).click();
    await expect(dialog.getByText("历史原请求 01",{exact:true})).toBeAttached();
    await expect(dialog.locator("textarea,[contenteditable=true]")).toHaveCount(0);
    const afterOpen=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    expect(afterOpen.currentThreadId).toBe(threadId);expect(afterOpen.primaryDesktopThreadId).toBe(threadId);
    expect(afterOpen.draft).toBe(beforeHistory.draft);expect(afterOpen.sessions).toEqual(beforeHistory.sessions);
    expect(await mainFeed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
    expect(await mainComposer!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
    await page.screenshot({path:path.join(root,"topic-sidebar-history.png")});
    await dialog.getByRole("button",{name:"关闭",exact:true}).click();
    await expect(dialog).toHaveCount(0);
    const afterReturn=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    expect(afterReturn.currentThreadId).toBe(threadId);expect(afterReturn.primaryDesktopThreadId).toBe(threadId);
    expect(afterReturn.sessions).toEqual(beforeHistory.sessions);
    await expect(page.locator(".mori-conversation-harness")).toBeVisible();
    await fs.writeFile(path.join(root,"activity-reconciliation.json"),JSON.stringify({activeFirst:true,unconfirmedNotCompleted:true,completedHistoryCount:24,orderByCompletedAt:ordered,scrollProof,samePrimary:true,historyReadOnly:true,olderHistoryLoaded:true,mainFeedAndComposerSameNodes:true,unchangedSessionCatalog:true,oldScopeFutureCancelledWithoutStopping:true},null,2));
    await sidebar.getByRole("button",{name:/出行预算/}).click();
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("region",{name:"关联会话",exact:true})).toHaveCount(0);
    await page.getByRole("button",{name:"收起工作区卡片"}).click();
    const panel = page.locator(".ma-panel");
    const toggle = panel.getByRole("button", { name: /话题与事项|Topics and work/ });
    await expect(toggle).toBeVisible({ timeout: 35_000 });
    await toggle.click();
    await expect(panel.locator(".ma-topic")).toHaveCount(2);

    for (const stage of ["received", "queued", "running", "blocked", "review", "done"])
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
    for(const theme of ["light","dark"] as const){
      await reopened.evaluate(value=>localStorage.setItem("eco.app-theme",value),theme);
      await reopened.reload();
      await reopened.waitForFunction(()=>!!window.eco?.moriAssistantSnapshot,undefined,{timeout:30000});
      await expect(reopened.locator("html")).toHaveAttribute("data-theme",theme);
      if(!await reopened.locator(".mori-input-overlays > .ma-panel").isVisible())
        await reopened.getByRole("button",{name:"Mori",exact:true}).click({timeout:30000});
      await verifyTopicPanelSurface(reopened,root,theme,true);
      expect((await reopened.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"))).currentThreadId).toBe(threadId);
    }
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
  if(markdownProbe){markdownProbe.closeAllConnections();await new Promise<void>(resolve=>markdownProbe.close(()=>resolve()));}
  vite.kill();
  await devLog.close();
}
