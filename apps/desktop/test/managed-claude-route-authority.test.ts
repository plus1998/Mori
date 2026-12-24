import { expect, test } from "bun:test";
import { ManagedClaudeRouteAuthority } from "../src/main/managed-claude-route-authority";

function headers(session: string, kind: string, agent?: string) {
  return new Headers({
    "x-claude-code-session-id": session,
    "x-claude-code-request-class": kind,
    ...(agent && { "x-claude-code-agent-id": agent }),
  });
}
const started = (session_id: string, task_id: string, tool_use_id: string, subagent_type?: string) =>
  ({ type: "system", subtype: "task_started", session_id, task_id, tool_use_id, subagent_type });
const completed = (session_id: string, task_id: string) =>
  ({ type: "system", subtype: "task_notification", session_id, task_id, status: "completed" });

test("bounded wait joins exact late native events without taking the first available instance", async () => {
  const authority = new ManagedClaudeRouteAuthority(250);
  const query = authority.openSession("run-a", new AbortController().signal);
  expect(query.authorizeSpawn("run-a", "call-a", "eco_read")).toBe(true);
  expect(query.authorizeSpawn("run-a", "call-b", "eco_read")).toBe(true);
  const first = authority.admit(headers("run-a", "subagent", "worker-a"), "eco_read");
  const second = authority.admit(headers("run-a", "compaction", "worker-b"), "eco_read");
  let firstSettled = false;
  void first.then(() => { firstSettled = true; });
  query.noteSubagentStart("run-a", "worker-b", "eco_read");
  query.noteSdkMessage(started("other-session", "worker-a", "call-b", "eco_read"));
  query.noteSdkMessage(started("run-a", "worker-b", "call-b"));
  await expect(second).resolves.toEqual({
    sessionId: "run-a", requestClass: "compaction", agentId: "worker-b", parentToolUseId: "call-b",
  });
  expect(firstSettled).toBe(false);
  query.noteSdkMessage(started("run-a", "worker-a", "call-a", "eco_read"));
  query.noteSubagentStart("run-a", "worker-a", "eco_read");
  await expect(first).resolves.toMatchObject({ agentId: "worker-a", parentToolUseId: "call-a" });
  query.noteSdkMessage(completed("run-a", "worker-a"));
  await expect(authority.admit(headers("run-a", "subagent", "worker-a"), "eco_read"))
    .rejects.toMatchObject({ code: "claude_route_identity_conflict" });
  query.close();
});

test("kind, session, role and conflicting launch IDs fail closed without poisoning a new resume", async () => {
  const authority = new ManagedClaudeRouteAuthority(25);
  const query = authority.openSession("session", new AbortController().signal);
  await expect(authority.admit(headers("session", "main"), undefined))
    .resolves.toEqual({ sessionId: "session", requestClass: "main" });
  for (const [wire, role] of [
    [headers("session", "subagent"), undefined],
    [headers("session", "compaction"), "eco_read"],
    [headers("wrong-session", "main"), undefined],
    [headers("session", "auxiliary"), undefined],
    [headers("session", "main", "worker"), undefined],
  ] as const) {
    await expect(authority.admit(wire, role)).rejects.toMatchObject({ code: "claude_route_identity_conflict" });
  }
  expect(query.authorizeSpawn("session", "call-conflict", "eco_read")).toBe(true);
  query.noteSdkMessage(started("session", "actor", "call-conflict", "eco_read"));
  query.noteSubagentStart("session", "actor", "eco_other");
  await expect(authority.admit(headers("session", "subagent", "actor"), "eco_read"))
    .rejects.toMatchObject({ code: "claude_route_identity_conflict" });
  expect(query.authorizeSpawn("session", "call-conflict", "eco_other")).toBe(false);
  expect(query.authorizeSpawn("session", "call-conflict", "eco_read")).toBe(false);
  expect(query.authorizeSpawn("session", "call-double", "eco_read")).toBe(true);
  for (const agent of ["worker-one", "worker-two"]) {
    query.noteSdkMessage(started("session", agent, "call-double"));
    query.noteSubagentStart("session", agent, "eco_read");
  }
  for (const agent of ["worker-one", "worker-two"]) {
    await expect(authority.admit(headers("session", "subagent", agent), "eco_read"))
      .rejects.toMatchObject({ code: "claude_route_identity_conflict" });
  }
  query.close();
  const resumed = authority.openSession("session", new AbortController().signal);
  expect(resumed.authorizeSpawn("session", "call-conflict", "eco_new")).toBe(true);
  resumed.noteSdkMessage(started("session", "fresh-agent", "call-conflict"));
  resumed.noteSubagentStart("session", "fresh-agent", "eco_new");
  await expect(authority.admit(headers("session", "subagent", "fresh-agent"), "eco_new"))
    .resolves.toMatchObject({ agentId: "fresh-agent" });
  await expect(authority.admit(headers("session", "subagent", "actor"), "eco_read"))
    .rejects.toMatchObject({ code: "claude_route_unverified" });
  authority.close();
});

test("unproved identity times out, request-level and query-level abort wake waits", async () => {
  const authority = new ManagedClaudeRouteAuthority(30);
  const controller = new AbortController();
  authority.openSession("run", controller.signal);
  await expect(authority.admit(headers("run", "subagent", "unproved"), "eco_read"))
    .rejects.toMatchObject({ code: "claude_route_unverified" });
  const request = new AbortController();
  const first = authority.admit(headers("run", "subagent", "actor"), "eco_read", request.signal);
  request.abort();
  await expect(first).rejects.toMatchObject({ code: "claude_route_session_closed" });
  const second = authority.admit(headers("run", "subagent", "actor"), "eco_read");
  controller.abort();
  await expect(second).rejects.toMatchObject({ code: "claude_route_session_closed" });
});

test("inherited main alias requires an enabled built-in with matching native task evidence", async () => {
  const authority = new ManagedClaudeRouteAuthority(100);
  const scope = authority.openSession("session", new AbortController().signal);
  for (const role of ["Explore", "Plan", "eco_reader"]) {
    const wire = headers("session", "subagent", role);
    const pending = authority.admit(wire, undefined, undefined, ["Explore"]);
    scope.authorizeSpawn("session", "call-" + role, role);
    scope.noteSubagentStart("session", role, role);
    scope.noteSdkMessage(started("session", role, "call-" + role, role));
    if (role === "Explore") await expect(pending).resolves.toMatchObject({ inheritedRole: role, agentId: role });
    else await expect(pending).rejects.toMatchObject({ code: "claude_route_identity_conflict" });
  }
  scope.close();
});
