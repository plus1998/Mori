import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { CodexProjectTurnAuthority } from "../src/main/codex-project-subagents";
import { createProjectSubagentTurnGate } from "../src/main/project-subagent-turn-gate";
import type { SyncedCodexRole } from "@eco/runtime";

const roles = [
  { roleId: "review", toolPolicy: { sandboxMode: "read-only" } },
  { roleId: "code", toolPolicy: { sandboxMode: "workspace-write" } },
] as SyncedCodexRole[];

const use = (nativeThread: string, nativeTurn: string, tool: string, role: string, call: string) => ({
  hook_event_name: "PreToolUse", session_id: nativeThread, turn_id: nativeTurn,
  tool_name: tool, tool_use_id: call, tool_input: { agent_type: role, message: "read fixture", model: "not-allowed" },
});

async function readHook(command: string, input: object) {
  const child = spawn(command, { shell: true, stdio: ["pipe", "pipe", "pipe"] });
  const completion = new Promise<string>((resolve, reject) => {
    let text = "";
    let errors = "";
    child.stdout.on("data", data => { text += data.toString(); });
    child.stderr.on("data", data => { errors += data.toString(); });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve(text) : reject(new Error(errors)));
  });
  child.stdin.end(JSON.stringify(input));
  const parsed = JSON.parse(await completion);
  return parsed.hookSpecificOutput as {
    permissionDecision: string; permissionDecisionReason?: string; updatedInput?: unknown;
  } | undefined;
}

test("Codex asks the native thread + turn authority and cannot reuse a grant", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "mori-project-subagent-gate-"));
  const authority = new CodexProjectTurnAuthority();
  try {
    const { hooks } = await authority.prepare(home, roles);
    const command = hooks.PreToolUse[0]!.hooks[0]!.command;
    const gate = createProjectSubagentTurnGate({ userText: "Use SubAgents「Review」: read fixture", roles: [
      { roleId: "review", names: ["Review"] }, { roleId: "code", names: ["Code"] },
    ] });
    const release = authority.bind("native-authorized", "turn-once", gate);
    for (const input of [
      use("another-thread", "turn-once", "collaborationspawn_agent", "review", "01"),
      use("native-authorized", "prior-turn", "spawn_agent", "review", "02"),
      use("native-authorized", "turn-once", "spawn_agent", "code", "03"),
      use("native-authorized", "turn-once", "collaborationsend_message", "review", "04"),
      use("native-authorized", "turn-once", "collaborationfollowup_task", "review", "05"),
      use("native-authorized", "turn-once", "multi_agent_v1send_input", "review", "06"),
      use("native-authorized", "turn-once", "multi_agent_v1resume_agent", "review", "07"),
    ]) {
      expect((await readHook(command, input))?.permissionDecision).toBe("deny");
    }
    expect(await readHook(command, use("native-authorized", "turn-once", "collaborationspawn_agent", "review", "08"))).toMatchObject({
      permissionDecision: "allow", updatedInput: { agent_type: "review", message: "read fixture", fork_turns: "none" },
    });
    expect((await readHook(command, use("native-authorized", "turn-once", "spawn_agent", "review", "09")))?.permissionDecision).toBe("deny");
    release();
    expect((await readHook(command, use("native-authorized", "turn-once", "spawn_agent", "review", "10")))?.permissionDecision).toBe("deny");
  } finally {
    authority.close();
    await rm(home, { recursive: true, force: true });
  }
}, 15000);

test("Codex's optional default role still requires the exact enabled, one-time grant", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "mori-project-subagent-default-"));
  const authority = new CodexProjectTurnAuthority();
  const configured = [{ roleId: "default", toolPolicy: { sandboxMode: "workspace-write" } }, ...roles] as SyncedCodexRole[];
  const turnRoles = configured.map(role => ({ roleId: role.roleId, selectionId: "fixture-" + role.roleId }));
  const makeGate = (role?: string) => createProjectSubagentTurnGate({
    userText: role ? `Use SubAgents「${role}」: read fixture?` : "Check the fixture",
    roles: turnRoles,
    ...(role ? { pickedRoleId: "fixture-" + role } : {}),
  });
  const spawnWith = (turn: string, call: string, agentType?: unknown) => {
    const input = use("native-fixture", turn, "spawn_agent", "", call);
    return { ...input, tool_input: {
      message: "read fixture",
      ...(agentType !== undefined ? { agent_type: agentType } : {}),
    } };
  };
  try {
    const { hooks } = await authority.prepare(home, configured);
    const command = hooks.PreToolUse[0]!.hooks[0]!.command;
    const emitted: Array<{ role: string; call: string }> = [];
    const recordGrant = (role: string, call: string) => { emitted.push({ role, call }); return true; };
    for (const [index, name] of [undefined, null, "", " \t ", "default", "\u0085 default \u0085"].entries()) {
      const turn = "allowed-" + index;
      const release = authority.bind("native-fixture", turn, makeGate("default"), undefined, recordGrant);
      expect(await readHook(command, spawnWith(turn, turn + "-first", name))).toMatchObject({
        permissionDecision: "allow", updatedInput: { agent_type: "default", message: "read fixture", fork_turns: "none" },
      });
      expect(emitted.at(-1)).toEqual({ call: turn + "-first", role: "default" });
      expect((await readHook(command, spawnWith(turn, turn + "-again", name)))?.permissionDecision).toBe("deny");
      expect(emitted).toHaveLength(index + 1);
      release();
    }

    const releaseStrict = authority.bind("native-fixture", "strict", makeGate("default"), undefined, recordGrant);
    for (const [index, invalid] of [false, 0, [], {}, "unknown", "DEFAULT", "review", "\ufeffdefault"].entries()) {
      const id = "invalid-" + index;
      expect((await readHook(command, spawnWith("strict", id, invalid)))?.permissionDecision).toBe("deny");
      expect(emitted.some(grant => grant.call === id)).toBe(false);
    }
    // Invalid or mismatched inputs didn't spend the intended grant.
    expect((await readHook(command, spawnWith("strict", "strict-valid")))?.permissionDecision).toBe("allow");
    releaseStrict();

    const releaseRevoked = authority.bind("native-fixture", "revoked-route", makeGate("default"), undefined, () => false);
    expect((await readHook(command, spawnWith("revoked-route", "no-valid-route")))?.permissionDecision).toBe("deny");
    releaseRevoked();

    const releaseOther = authority.bind("native-fixture", "review-only", makeGate("review"));
    expect((await readHook(command, spawnWith("review-only", "wrong-default")))?.permissionDecision).toBe("deny");
    expect(await readHook(command, spawnWith("review-only", "explicit-review", " review "))).toMatchObject({
      permissionDecision: "allow", updatedInput: { agent_type: "review" },
    });
    releaseOther();

    const releaseEmpty = authority.bind("native-fixture", "unmentioned", makeGate());
    expect((await readHook(command, spawnWith("unmentioned", "no-opt-in")))?.permissionDecision).toBe("deny");
    releaseEmpty();
  } finally {
    authority.close();
    await rm(home, { recursive: true, force: true });
  }
}, 15000);

test("the native role gate respects its configured read-only ceiling, not the parent approval mode", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "mori-project-subagent-readonly-"));
  const authority = new CodexProjectTurnAuthority();
  try {
    const { hooks } = await authority.prepare(home, [
      { roleId: "review", sandboxMode: "read-only", toolPolicy: { sandboxMode: "danger-full-access" } },
      { roleId: "code", sandboxMode: "workspace-write", toolPolicy: { sandboxMode: "workspace-write" } },
    ] as SyncedCodexRole[]);
    const command = hooks.PreToolUse[0]!.hooks[0]!.command;
    const childTool = (tool: string, role: string) => ({
      hook_event_name: "PreToolUse", session_id: "child-fixture", turn_id: "child-turn",
      tool_name: tool, agent_id: "child-fixture", agent_type: role,
    });
    for (const tool of ["exec_command", "write_stdin", "apply_patch", "request_permissions"]) {
      expect(await readHook(command, childTool(tool, "review"))).toMatchObject({
        permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("只读"),
      });
    }
    expect(await readHook(command, childTool("view_image", "review"))).toBeUndefined();
    expect(await readHook(command, childTool("read_file", "review"))).toBeUndefined();
    expect(await readHook(command, childTool("apply_patch", "code"))).toBeUndefined();
    expect(await readHook(command, childTool("read_file", "unknown"))).toMatchObject({ permissionDecision: "deny" });
  } finally {
    authority.close();
    await rm(home, { recursive: true, force: true });
  }
}, 15000);
