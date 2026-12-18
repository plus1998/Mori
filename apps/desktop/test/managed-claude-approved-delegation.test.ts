import { expect, test } from "bun:test";
import { createProjectSubagentTurnPreToolHook } from "../../../packages/runtime/src/eco-sdk-hooks";
import { ForcedPlanDelegationStore } from "../src/main/forced-plan-delegation-store";
import { createPiProjectSubagentTurnGate } from "../src/main/pi-project-subagent-roster";

test("an approved Claude role keeps its one launch when route registration fails", async () => {
  const threadId = "fixture-plan";
  const store = new ForcedPlanDelegationStore();
  store.arm({ threadId, coreKind: "claude", agentKey: "reader", canonicalTask: "Review the approved plan" });
  const gate = createPiProjectSubagentTurnGate({
    keys: ["reader"], freshInteractiveExecution: false, approvedRoleKey: "reader",
    harnessLabel: "Claude", stillValid: () => true,
  });
  let routeReady = false;
  const run = createProjectSubagentTurnPreToolHook(
    () => ({ ...gate, managedClaudeRoster: true }),
    () => ({
      agentKey: "reader",
      canonicalTask: "Review the approved plan",
      claimSpawn: input => store.claimSpawn({ threadId, ...input }),
      releaseUnstartedSpawn: ({ toolUseId }) => {
        if (store.get(threadId)?.spawnToolUseId === toolUseId) store.resetUnstartedClaim(threadId);
      },
    }),
    { eco_reader: ["Read"] },
    {
      close() {},
      authorizeSpawn: (_session, _tool, role) => {
        expect(role).toBe("eco_reader");
        return routeReady;
      },
      noteSubagentStart() {},
      noteSdkMessage() {},
    },
  )!;
  const call = (toolUseId: string) => run({
    hook_event_name: "PreToolUse", session_id: "local",
    transcript_path: "/tmp/fixture.jsonl", cwd: "/tmp",
    tool_name: "Agent", tool_use_id: toolUseId, tool_input: { subagent_type: "eco_reader" },
  }, toolUseId, { signal: new AbortController().signal });
  expect(await call("unavailable")).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  expect(store.get(threadId)?.status).toBe("armed");
  routeReady = true;
  expect(await call("registered")).toMatchObject({
    hookSpecificOutput: { updatedInput: { subagent_type: "eco_reader", prompt: "Review the approved plan" } },
  });
  expect(store.get(threadId)?.spawnToolUseId).toBe("registered");
  expect(await call("duplicate")).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  expect(store.get(threadId)?.status).toBe("claimed");
});
