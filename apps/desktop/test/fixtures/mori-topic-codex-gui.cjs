#!/usr/bin/env node
// Test transport only. Reads synthetic inputs from stdin and calls the genuine allowlisted Mori MCP endpoint.
// It never edits a Mori source, database, receipt or application state. The outer OS sandbox denies WAN/credentials.
const fs = require("node:fs"),
  path = require("node:path"),
  rl = require("node:readline"),
  { randomUUID } = require("node:crypto");
const root = __dirname,
  logFile = path.join(root, "native-facts.jsonl");
if (!root.includes("/mori-topic-ui-dev-")) throw Error("Run only in a disposable Mori dev fixture");
const names = ["Codex", "Claude", "Pi"],
  title = (x) => x + " 命令行调研";
const send = (v) => process.stdout.write(JSON.stringify(v) + "\n");
const pendingDynamic = new Map();
function callDynamic(tool, args) {
  const id = "dynamic-" + randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingDynamic.delete(id);
      reject(Error("Native desktop action did not return"));
    }, 18000);
    pendingDynamic.set(id, (m) => {
      clearTimeout(timer);
      if (m.error || !m.result?.success)
        reject(Error("Desktop action failed: " + small(JSON.stringify(m.error || m.result))));
      else resolve(m.result);
    });
    send({ id, method: "item/tool/call", params: { threadId: thread, callId: id, tool, arguments: args } });
  });
}
const log = (kind, fields = {}) =>
  fs.appendFileSync(logFile, JSON.stringify({ kind, ...fields, at: Date.now() }) + "\n");
const argv = process.argv.slice(2);
if (argv.includes("--version")) {
  console.log("codex-cli 0.148.0");
  process.exit(0);
}
if (argv[0] === "debug" && argv[1] === "models") {
  console.log(
    JSON.stringify({
      models: [
        {
          slug: "topic-fixture-model",
          display_name: "Local project fixture",
          priority: 1,
          visibility: "list",
          supported_in_api: true,
          apply_patch_tool_type: "freeform",
          shell_type: "shell_command",
          context_window: 32768,
          max_context_window: 32768,
          default_reasoning_level: "high",
          supported_reasoning_levels: [{ effort: "high", description: "Fixture" }],
          input_modalities: ["text"],
        },
      ],
    }),
  );
  process.exit(0);
}
const processId = randomUUID();
let thread = processId,
  seq = 0,
  active,
  tools,
  binding;
// A real app-server can inspect a persisted native session before thread/resume, even in a
// fresh process. Preserve the actual independently observed start binding, never invent one.
function bindingFile(id) {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) return;
  return path.join(root, "native-binding-" + id + ".json");
}
function savedBinding(id) {
  const file = bindingFile(id);
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
}
async function call(name, args) {
  const u = new URL(tools.url);
  if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost" && u.hostname !== "[::1]")
    throw Error("Unexpected MCP host");
  const headers = {
    ...tools.http_headers,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const rpc = async (body) =>
    fetch(u, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      signal: AbortSignal.timeout(20_000),
    });
  const init = await rpc({
    id: "init",
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "mori-e2e", version: "1" },
    },
  });
  const session = init.headers.get("mcp-session-id");
  if (session) headers["Mcp-Session-Id"] = session;
  await rpc({ method: "notifications/initialized" });
  const response = await rpc({ id: randomUUID(), method: "tools/call", params: { name, arguments: args } });
  if (!response.ok) throw Error("MCP " + name + " HTTP " + response.status);
  const result = await response.json();
  const payload = result.result,
    text = payload?.content?.[0]?.text;
  if (result.error || payload?.isError) {
    log("tool_error", { name, worker:active?.worker, reason: String(result.error?.message ?? text).slice(0, 255) });
    throw Error(name + ": " + (result.error?.message ?? text));
  }
  let value = payload?.structuredContent;
  if (value === undefined && typeof text === "string") {
    try {
      value = JSON.parse(text);
    } catch {
      value = text;
    }
  }
  // This fixture emits only controlled synthetic tool facts, never headers/ports/keys.
  log("tool", {
    name,
    tag: Array.isArray(value) ? "array" : typeof value,
    fields: Object.keys(value ?? {}).slice(0, 12),
  });
  return value;
}
const small = (s) => String(s || "").slice(0, 340);
function finish(turn, answer, failed = false) {
  if (active !== turn || turn.closed) return;
  turn.closed = true;
  if (turn.timer) clearInterval(turn.timer);
  const id = "answer-" + turn.id;
  if (!failed) {
    send({ method: "item/agentMessage/delta", params: { threadId: thread, itemId: id, delta: answer } });
    send({
      method: "item/completed",
      params: { threadId: thread, item: { id, type: "agentMessage", text: answer } },
    });
  }
  send({
    method: "turn/completed",
    params: {
      threadId: thread,
      turn: {
        id: turn.id,
        status: failed ? "failed" : "completed",
        ...(failed ? { error: { message: answer } } : {}),
      },
    },
  });
  log(failed ? "turn_error" : "completed", {
    worker: turn.worker,
    answer: small(answer),
    thread,
    turn: turn.id,
  });
}
async function run(turn, text) {
  if (text.includes("[本体内部验收]") && tools) {
    const line = text.split("\n").find((part) => part.startsWith('{"topicId":'));
    if (!line) throw Error("Missing exact internal review input");
    const snapshot = JSON.parse(line);
    if (snapshot.evidenceTruncated || !snapshot.executions?.length || snapshot.executions.some((e) => e.state !== "succeeded" && e.state !== "cancelled"))
      throw Error("Review did not receive complete actual terminal evidence");
    // The project-origin scenario deliberately leaves a model decision absent,
    // so real native completion remains reviewing (never auto-accepted).
    if (snapshot.title === "核对提示") {
      log("internal_review_deferred", {text:snapshot.title,thread,turn:turn.id});
      finish(turn,"原项目实际回执已保存，仍由助理核对。");
      return;
    }
    if (snapshot.title==="直接执行事项") {
      log("direct_review_started",{thread,turn:turn.id});
      turn.timer=setInterval(()=>{
        if(fs.existsSync(path.join(root,"release-direct-review")))finish(turn,"原直接结果仍需进一步核对。");
      },80);
      return;
    }
    if (snapshot.title.startsWith("并行核对事项")) {
      log("parallel_review_deferred",{text:snapshot.title,thread,turn:turn.id});
      finish(turn,"已保留各项实际回执。");
      return;
    }
    const worker = ["Codex", "Claude"].find((name) => snapshot.title === title(name));
    const revision = worker === "Codex" ? 2 : 1;
    if (!worker || snapshot.specRevision !== revision ||
        !snapshot.executions.some((e) => e.state === "succeeded" && e.specRevision === revision &&
          JSON.parse(e.receipt).result?.includes(worker + " 调研样本已核对")))
      throw Error("Internal review missing the exact current worker result");
    const latest=await call("mori_topic_review_state",{
      topicId:snapshot.topicId,itemId:snapshot.itemId,expectedSpecRevision:snapshot.specRevision,
    });
    if(latest.specRevision!==snapshot.specRevision||!Number.isSafeInteger(latest.revision))throw Error("Missing current review revision");
    const reviewed=await call("mori_topic_review", {
      topicId: snapshot.topicId,
      itemId: snapshot.itemId,
      expectedRevision:latest.revision,
      expectedSpecRevision: snapshot.specRevision,
      decision: "accepted",
      evidence: worker + "的当前原生调研回执与目标一致。" + (worker === "Codex" ? "已核对补充说明。" : ""),
      actionKey: "verify-exact-result",
    });
    log("internal_review_accepted",{worker,value:String(snapshot.specRevision),thread,turn:turn.id});
    finish(turn,"已核对原事项的执行证据。");
    return;
  }
  if(text.includes("直接执行分组样本")&&tools){
    const topic=await call("mori_topic_select",{title:"直接处理活动",summary:"直接工作只显示真实执行。",actionKey:"direct-group-topic"});
    const item=await call("mori_topic_create_item",{topicId:topic.id,title:"直接执行事项",objective:"直接核对合成文字",actionKey:"direct-group-item"});
    await call("mori_topic_begin_direct",{topicId:topic.id,itemId:item.id,expectedSpecRevision:item.specRevision,actionKey:"direct-group-start"});
    log("direct_group_started",{thread,turn:turn.id});
    const wait=()=>new Promise(resolve=>{turn.timer=setInterval(()=>{if(fs.existsSync(path.join(root,"release-direct-group"))){clearInterval(turn.timer);resolve();}},80);});
    await wait();
    await call("mori_topic_complete_direct",{topicId:topic.id,itemId:item.id,expectedSpecRevision:item.specRevision,evidence:"实际直接核对合成文字完成。",actionKey:"direct-group-complete"});
    finish(turn,"真正的直接工作结果。");
    return;
  }
  if(text.startsWith("并行授权分支样本：")){
    turn.worker="approval-"+text.slice(-1);
    log("parallel_worker_started",{worker:turn.worker,thread,turn:turn.id});
    // Genuine worker tool approval and one harmless synthetic local shell action.
    // No secret is supplied to or returned by the fake app-server.
    const result=await call("mori_run_project_bash",{command:"printf '并行授权工作已核对'",vaultKeys:["branch-fixture"]});
    log("parallel_approval_resolved",{worker:turn.worker,thread,turn:turn.id});
    finish(turn,"实际授权分支已核对："+(result?.exitCode===0?"命令正常结束":"已收到原真实工具回执"));
    return;
  }
  if(text.startsWith("并行持续分支样本：")){
    turn.worker="running-"+text.slice(-1);
    log("parallel_worker_started",{worker:turn.worker,thread,turn:turn.id});
    turn.timer=setInterval(()=>{},80);
    return;
  }
  if(text.includes("请并行核对样本")&&tools){
    const n=text.includes("样本二")?"二":"一";
    const topic=await call("mori_topic_select",{title:"并行核对"+n,summary:"原始业务摘要："+n,actionKey:"parallel-topic-"+n});
    const item=await call("mori_topic_create_item",{topicId:topic.id,title:"并行核对事项"+n,objective:"两项独立执行；需要真实核对。",actionKey:"parallel-item-"+n});
    await call("mori_start_subtask",{key:"early-"+n,title:"较早需授权"+n,prompt:"并行授权分支样本："+n,workItemId:item.id});
    await call("mori_start_subtask",{key:"later-"+n,title:"较晚在执行"+n,prompt:"并行持续分支样本："+n,workItemId:item.id});
    finish(turn,"两项已安排，分别核对实际进度。");
    return;
  }
  const worker = text.match(/样本调研分支：(Codex|Claude|Pi)/)?.[1];
  if (worker) {
    turn.worker = worker;
    log("worker_started", {
      worker,
      thread,
      turn: turn.id,
      model: binding?.model,
      provider: binding?.modelProvider,
      effort: binding?.effort,
    });
    turn.timer = setInterval(() => {
      if (fs.existsSync(path.join(root, "release-" + worker))) {
        const answer = worker + " 调研样本已核对。" + (turn.extra ? "已处理补充：" + turn.extra : "");
        finish(turn, answer);
      }
    }, 80);
    return;
  }
  const catalog = async () => {
    const x = await call("mori_topic_catalog", {});
    return Array.isArray(x) ? x : (x?.items ?? x?.topics ?? []);
  };
  if (text.includes("在已打开的样例项目里核对本地提示") && tools) {
    const projects = await call("mori_list_projects", {});
    const project = (projects.projects || []).find(
      (x) => typeof x === "string" && x.endsWith("/topic-project-fixture"),
    );
    if (!project) throw Error("Authorized local project not found");
    const t = await call("mori_topic_select", {
      title: "样例项目",
      summary: "核对本地提示",
      actionKey: "choose-project",
    });
    const i = await call("mori_topic_create_item", {
      topicId: t.id,
      title: "核对提示",
      objective: "核对当前本地提示",
      actionKey: "project-goal",
    });
    const ack = await call("mori_start_task", {
      workItemId: i.id,
      actionKey: "native-project",
      projectPath: project,
      prompt: "原项目样例：核对当前本地提示",
      coreKind: "codex",
      providerId: "mori-topic-fixture",
      modelId: "topic-fixture-model",
    });
    if (!ack.nativeId) throw Error("No native project receipt: " + small(JSON.stringify(ack)));
    await callDynamic("mori_open_thread", { threadId: ack.nativeId });
    log("project_open", { native: ack.nativeId });
    finish(turn, "已打开样例项目，可以在原事项修改目标。");
    return;
  }
  if (text.includes("原项目样例：核对当前本地提示") && !text.includes("已绑定执行会话")) {
    log("project_native_started", { thread, turn: turn.id });
    turn.timer = setInterval(() => {
      if (fs.existsSync(path.join(root, "release-project"))) finish(turn, "已核对原来要求的本地提示。");
    }, 100);
    return;
  }
  if (
    text.includes("同时核对英文提示") &&
    !text.includes("已绑定执行会话") &&
    !text.includes("当前授权话题与事项候选")
  ) {
    log("project_amendment_consumed", { thread, turn: turn.id });
    finish(turn, "英文提示已一并核对。");
    return;
  }
  if (text.includes("一起研究 Codex、Claude 和 Pi") && tools) {
    const t = await call("mori_topic_select", {
      title: "命令行工具调研",
      summary: "分别整理三种命令行工具的能力",
      actionKey: "choose-research",
    });
    if (!t?.id) throw Error("No selected topic id: " + small(JSON.stringify(t)));
    for (const n of names) {
      let item = await call("mori_topic_create_item", {
        topicId: t.id,
        title: title(n),
        objective: "调查 " + n + " 的命令行能力",
        actionKey: "item-" + n,
      });
      if (!item?.id) throw Error("No WorkItem id: " + small(JSON.stringify(item)));
      await call("mori_start_subtask", {
        key: "start-" + n,
        title: title(n),
        prompt: "样本调研分支：" + n + "。核对本地合成说明，等待指定的补充或提交时机。",
        workItemId: item.id,
      });
    }
    finish(turn, "三项调研都已接单，进度可分别查看。");
    return;
  }
  if (text.includes("Codex 那项请补充 CLI Dot") && tools) {
    const all = await catalog(),
      chosen = all.find((x) => x.topic.title === "命令行工具调研"),
      item = chosen?.items.find((x) => x.title === title("Codex"));
    if (!item) throw Error("Original work item not available in this scope");
    await call("mori_topic_select", { topicId: chosen.topic.id, actionKey: "choose-original" });
    await call("mori_topic_revise_item", {
      topicId: chosen.topic.id,
      itemId: item.id,
      expectedSpecRevision: item.specRevision,
      objective: "调查 Codex 命令行并核对 CLI Dot 的说明",
      actionKey: "revise-codex",
    });
    const rows = await call("mori_list_subtasks", {}),
      task = (Array.isArray(rows) ? rows : (rows.tasks ?? [])).find((x) => x.title === title("Codex"));
    if (!task)
      throw Error("No original native work in the selected authorized topic: " + small(JSON.stringify(rows)));
    const r = await call("mori_steer_subtask", {
      taskId: task.taskId,
      runId: task.runId,
      text: "只补充 CLI Dot 的说明",
    });
    log("followup_receipt", { value: small(JSON.stringify(r)) });
    finish(turn, "已为 Codex 调研补充 CLI Dot 要求，其他两项不变。");
    return;
  }
  log("other_turn", { text: small(text), available: tools?.enabled_tools?.slice(0, 4) });
  finish(turn, "已收到该事项的更新；等待按最新目标验收。");
}
rl.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (!m.method && pendingDynamic.has(m.id)) {
    const done = pendingDynamic.get(m.id);
    pendingDynamic.delete(m.id);
    done(m);
    return;
  }
  if (!m.method || m.method === "initialized") return;
  let r = {};
  if (m.method === "skills/list")
    r = { data: (m.params?.cwds ?? []).map((cwd) => ({ cwd, skills: [], errors: [] })) };
  if (m.method === "model/list")
    r = {
      data: [
        {
          id: "topic-fixture-model",
          model: "topic-fixture-model",
          displayName: "Local fixture",
          description: "Local integration fixture",
          defaultReasoningEffort: "high",
          supportedReasoningEfforts: [{ reasoningEffort: "high", description: "Local" }],
          isDefault: true,
        },
      ],
      nextCursor: null,
    };
  if (m.method === "thread/start" || m.method === "thread/resume") {
    thread = m.params.threadId || thread;
    const previous = savedBinding(thread);
    binding = {
      model: m.params.model ?? previous?.model,
      modelProvider: m.params.modelProvider ?? previous?.modelProvider,
      effort: m.params.config?.model_reasoning_effort ?? previous?.effort,
    };
    const file = bindingFile(thread);
    if (file) fs.writeFileSync(file, JSON.stringify(binding));
    tools = m.params.config?.mcp_servers?.mori_tasks;
    if (tools)
      send({
        method: "mcpServer/startupStatus/updated",
        params: { threadId: thread, name: "mori_tasks", status: "ready" },
      });
    r = { thread: { id: thread }, model: binding.model, modelProvider: binding.modelProvider };
    log("thread", { thread, ...binding, tools: !!tools });
  }
  if (m.method === "thread/loaded/list") r = { data: binding ? [thread] : [], nextCursor: null };
  if (m.method === "thread/read")
    r = {
      thread: {
        id: m.params.threadId,
        status: { type: "notLoaded" },
        modelProvider: savedBinding(m.params.threadId)?.modelProvider,
      },
    };
  if (m.method === "turn/start") {
    const text = (m.params.input ?? []).map((x) => x.text || "").join("\n");
    const turn = { id: "turn-" + processId + "-" + ++seq, closed: false };
    active = turn;
    send({ id: m.id, result: { turn: { id: turn.id, items: [], status: "inProgress" } } });
    log("turn_start", { thread, text: small(text), effort: m.params.effort });
    run(turn, text).catch((err) => finish(turn, String(err.message), true));
    return;
  }
  if (m.method === "turn/steer") {
    const turn = active;
    if (!turn || turn.closed) {
      send({ id: m.id, error: { code: -32000, message: "no active turn to steer" } });
      return;
    }
    const text = (m.params.input ?? []).map((x) => x.text || "").join("\n");
    turn.extra = text;
    send({ id: m.id, result: { turnId: turn.id } });
    send({
      method: "item/completed",
      params: {
        threadId: thread,
        item: {
          id: "steer-" + randomUUID(),
          type: "userMessage",
          clientId: m.params.clientUserMessageId || null,
          content: [{ type: "text", text }],
        },
      },
    });
    log("steer_consumed", { worker: turn.worker, text: small(text), thread, turn: turn.id });
    return;
  }
  if (m.method === "turn/interrupt" && active && !active.closed) {
    const turn = active;
    turn.closed = true;
    clearInterval(turn.timer);
    send({ id: m.id, result: {} });
    send({
      method: "turn/completed",
      params: { threadId: thread, turn: { id: turn.id, status: "interrupted" } },
    });
    log("interrupted", { thread, turn: turn.id, worker: turn.worker });
    return;
  }
  if (m.id !== undefined) send({ id: m.id, result: r });
});
