import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import {
  computeCodexCommandHookHash, sanitizeCodexRoleId, type CodexAppServerClient,
  type SyncedCodexRole,
} from "@eco/runtime";
import type { ProjectSubagentTurnGate } from "./project-subagent-turn-gate";

/**
 * Per-session PreToolUse, not a global role file or a developer prompt. Only an
 * exact native (thread, turn, role) can spend an in-memory grant. The local pipe
 * carries no credentials or durable approvals.
 */
type Grant = { ok: true; task?: string } | { ok: false };
type Active = {
  claim: (nativeRole: string, toolUseId: string) => Grant;
  gate: ProjectSubagentTurnGate;
};
type HookList = {
  data?: Array<{ errors?: unknown[]; hooks?: Array<{
    enabled?: boolean; source?: string; eventName?: string; async?: boolean; trustStatus?: string;
    currentHash?: string; key?: string; matcher?: string; command?: string;
  }> }>;
};

export class CodexProjectTurnAuthority {
  private server?: Server;
  private pending: Promise<string> | undefined;
  private readonly active = new Map<string, Active>();

  bind(
    threadId: string, turnId: string, gate: ProjectSubagentTurnGate,
    forced?: (role: string, toolUseId: string) => Grant,
    recordAuthorizedSpawn?: (role: string, toolUseId: string) => boolean,
  ): () => void {
    const key = JSON.stringify([threadId, turnId]);
    if (!threadId || !turnId || this.active.has(key)) throw new Error("SubAgents 轮次绑定冲突。");
    const targets = new Map<string, string>();
    for (const roleId of gate.authorizedRoleIds) {
      const key = sanitizeCodexRoleId(roleId);
      if (targets.has(key)) throw new Error("SubAgents 的原生角色身份冲突。");
      targets.set(key, roleId);
    }
    const claim = forced ?? ((role: string) => {
      const target = targets.get(role);
      return target ? gate.claim(target) : { ok: false as const };
    });
    const claimedCalls = new Set<string>();
    const current: Active = { gate, claim: (role, call) => {
      if (claimedCalls.has(call)) return { ok: false };
      const grant = claim(role, call);
      if (grant.ok && recordAuthorizedSpawn?.(role, call) === false) return { ok: false };
      if (grant.ok) claimedCalls.add(call);
      return grant;
    } };
    this.active.set(key, current);
    return () => {
      if (this.active.get(key) === current) this.active.delete(key);
      gate.close();
    };
  }

  hasTurn(sessionId: string, turnId: string): boolean {
    return this.active.has(JSON.stringify([sessionId, turnId]));
  }

  private handle(socket: Socket) {
    socket.setTimeout(3000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.setEncoding("utf8");
    let raw = "";
    socket.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 4096) socket.destroy();
    });
    socket.once("end", () => {
      let reply: Grant = { ok: false };
      try {
        const record = JSON.parse(raw);
        const { session, turn, role, call } = record;
        if ([session, turn, role, call].every(x => typeof x === "string" && x.length > 0 && x.length < 512)) {
          const grant = this.active.get(JSON.stringify([session, turn]))?.claim(role, call);
          if (grant?.ok) reply = grant;
        }
      } catch { /* Unavailable/changed bindings deny, never fall back to the old hook. */ }
      socket.end(JSON.stringify(reply));
    });
  }

  private endpoint(): Promise<string> {
    if (this.pending) return this.pending;
    this.pending = new Promise<string>((resolve, reject) => {
      const name = "mori-subagents-" + randomUUID();
      const endpoint = process.platform === "win32" ? "\\\\.\\pipe\\" + name : "/tmp/" + name + ".sock";
      const server = createServer({ allowHalfOpen: true }, socket => this.handle(socket));
      this.server = server;
      server.once("error", reject);
      server.listen(endpoint, async () => {
        try {
          if (process.platform !== "win32") await fs.chmod(endpoint, 0o600);
          server.unref();
          resolve(endpoint);
        } catch (error) {
          server.close();
          reject(error);
        }
      });
    }).catch(error => { this.pending = undefined; throw error; });
    return this.pending;
  }

  close() {
    for (const { gate } of this.active.values()) gate.close();
    this.active.clear();
    this.server?.close();
    this.pending = undefined;
  }

  async prepare(home: string, roles: readonly SyncedCodexRole[]) {
    await fs.mkdir(home, { recursive: true, mode: 0o700 });
    const canonicalHome = await fs.realpath(home);
    const dir = path.join(canonicalHome, "hooks");
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    // Codex's native V1/V2 child inherits the live parent's sandbox. Its
    // role TOML cannot enforce an independent sandbox, so the gate must use
    // the configured role ceiling even if a caller hands us a wider policy.
    const restrictions = Object.fromEntries(roles.map(role => [role.roleId,
      role.sandboxMode === "read-only" || role.toolPolicy.sandboxMode === "read-only",
    ]));
    const source = "const endpoint = " + JSON.stringify(await this.endpoint()) + ";\n" +
      "const restricted = " + JSON.stringify(restrictions) + ";\n" + projectPreToolUse;
    const digest = createHash("sha256").update(source).digest("hex").slice(0, 32);
    const scriptPath = path.join(dir, "mori-project-" + digest + ".mjs");
    try { await fs.writeFile(scriptPath, source, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || await fs.readFile(scriptPath, "utf8") !== source) throw error;
    }
    const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
    // A Finder-launched Mac app need not have a developer's Node on PATH.
    const command = process.platform === "win32" ? "node " + JSON.stringify(scriptPath) :
      (process.versions.electron ? "ELECTRON_RUN_AS_NODE=1 " + quote(process.execPath) : "node") + " " + quote(scriptPath);
    const statusMessage = "Mori: verify SubAgents turn";
    const matcher = ".*";
    const hash = await computeCodexCommandHookHash({ eventName: "pre_tool_use", matcher, command, statusMessage, onFailure: "block" });
    const key = process.platform === "win32" ? "C:\\<session-flags>\\config.toml:pre_tool_use:0:0" :
      "/<session-flags>/config.toml:pre_tool_use:0:0";
    // Disable only Mori's legacy spawn rewriter in THIS thread: concurrent legacy
    // plans must not be consumed or overwrite the task of a project role.
    const legacy = path.join(canonicalHome, "hooks.json") + ":pre_tool_use:0:0";
    const hooks = {
      state: { [key]: { trusted_hash: hash }, [legacy]: { enabled: false } },
      PreToolUse: [{ matcher, hooks: [{ type: "command", command, statusMessage, onFailure: "block" }] }],
    };
    const verify = async (client: Pick<CodexAppServerClient, "request">, threadId: string) => {
      const result = await client.request<HookList>("hooks/list", { threadId });
      const enabled = result.data?.flatMap(x => x.hooks ?? [])
        .filter(x => x.enabled && x.eventName === "preToolUse");
      const gate = enabled?.[0];
      if (result.data?.some(item => item.errors?.length) || enabled?.length !== 1 ||
          !gate || gate.key !== key || gate.command !== command || gate.matcher !== matcher ||
          gate.async !== false || gate.source !== "sessionFlags" || gate.trustStatus !== "trusted" ||
          gate.currentHash !== hash || await fs.readFile(scriptPath, "utf8") !== source) {
        throw new Error("无法核验 Codex 的 SubAgents 调用权限。请新建对话或取消勾选；本轮没有发送。");
      }
    };
    return { hooks, verify };
  }
}

export const codexProjectTurnAuthority = new CodexProjectTurnAuthority();

// Generated file is immutable and contains only local IPC routing and role keys.
// The application registers this hook on the native thread, not in the repository.
const projectPreToolUse = String.raw`
import net from "node:net";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function finish(result) {
  process.stdout.write(JSON.stringify(result));
  process.exitCode = 0;
}
function deny(reason = "Mori: 此 SubAgent 当前不可调用（未开启、轮次已经结束或工具请求已处理）。") {
  finish({hookSpecificOutput: {hookEventName:"PreToolUse", permissionDecision:"deny",
    permissionDecisionReason:reason}});
}
async function run() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const p = JSON.parse(input);
  if (p.hook_event_name !== "PreToolUse" || !p.session_id || !p.turn_id || !p.tool_name) return deny();
  const name = p.tool_name.toLowerCase().replaceAll("_", "");
  const action = name.replace(/^(?:collaboration|multiagentv1|multiagentv2)/, "");
  const spawn = action === "spawnagent";
  if (action.startsWith("spawnagents") || ["sendinput","resumeagent","followuptask","sendmessage"].includes(action)) return deny();
  if (p.agent_id || p.agent_type) {
    // A native child cannot create more children or borrow its parent's MCP
    // credentials. A read-only role cannot run arbitrary shell/patch tools.
    if (spawn || !Object.hasOwn(restricted, p.agent_type) || name.startsWith("mcp")) return deny();
    if (restricted[p.agent_type] && !["viewimage","read","readfile","glob","grep","ls","listdir"].includes(name)) {
      return deny("Mori: 此 SubAgent 只读，不能运行 Shell、修改文件或申请扩大权限。");
    }
    return finish({});
  }
  if (!spawn) return finish({});
  const args = typeof p.tool_input === "string" ? JSON.parse(p.tool_input) : p.tool_input;
  if (!args || (args.agent_type != null && typeof args.agent_type !== "string") ||
      typeof args.message !== "string" || !args.message.trim() || !p.tool_use_id) return deny();
  // Codex 0.177.4 V1/V2 deserialize Option<String>, trim and treat an
  // empty name as omitted. Use the Rust whitespace set, not JS .trim().
  const role = args.agent_type?.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") || "default";
  if (!Object.hasOwn(restricted, role)) return deny();
  const claim = {session:p.session_id,turn:p.turn_id,role,call:p.tool_use_id};
  const raw = await new Promise((resolve,reject) => {
    const peer = net.createConnection(endpoint);
    peer.setTimeout(3000, () => peer.destroy(new Error("timeout")));
    let result = "";
    peer.once("connect", () => peer.end(JSON.stringify(claim)));
    peer.setEncoding("utf8");
    peer.on("data", chunk => { result += chunk; });
    peer.once("error", reject);
    peer.once("end", () => resolve(result));
  });
  const claimResult = JSON.parse(raw);
  if (claimResult.ok !== true) return deny();
  // Positive allowlist: remove any attempt to override model, service tier,
  // reasoning, role, parent history or workspace in the call arguments.
  const next = {agent_type:role, message:claimResult.task ?? args.message, fork_turns:"none"};
  if (typeof args.task_name === "string" && args.task_name.trim()) next.task_name = args.task_name;
  const queue = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "eco-pending-spawns");
  fs.mkdirSync(queue, {recursive:true, mode:0o700});
  const filename = "project." + createHash("sha256").update(JSON.stringify([claim.session, claim.turn, claim.call])).digest("hex") + ".json";
  fs.writeFileSync(path.join(queue, filename), JSON.stringify({agentRole:next.agent_type,
    message:next.message,task_name:next.task_name ?? next.agent_type,tool_use_id:claim.call,
    session_id:claim.session,turn_id:claim.turn,at:Date.now()}),
    {flag:"wx", mode:0o600});
  finish({hookSpecificOutput:{hookEventName:"PreToolUse", permissionDecision:"allow",updatedInput:next}});
}
try { await run(); } catch { deny(); }
`;
