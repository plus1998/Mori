import { describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { getRemoteCommandDefinition, isRemoteCommandChannel } from "@eco/shared";
import { DesktopEventCenter } from "../src/main/event-center";
import { dispatchRemoteRequest } from "../src/main/remote-control";
import { ProjectSubagentSettingsStore } from "../src/main/project-subagent-settings-store";
import { createThreadSubagentSettingsRpc, threadSubagentApiChoices } from "../src/main/thread-subagent-settings-rpc";
import { IPC_CHANNELS } from "../src/shared/ipc";
import type { ProjectSubagentSettingsRequest } from "../src/shared/project-subagent-settings";

const id = "fixture-role/reviewer";
const a = { threadId: "session-a", workspacePath: "/fixture/project", coreKind: "pi" as const };
const b = { ...a, threadId: "session-b" };
const draft = { workspacePath: a.workspacePath, coreKind: a.coreKind };
const role = { roleId: id, enabled: true, selection: { mode: "follow-main" as const } };

function createFixture() {
  const db = new DatabaseSync(":memory:");
  const store = new ProjectSubagentSettingsStore(db);
  store.initialize();
  for (const scope of [a, b, draft]) store.save(scope, [], 0);
  const threads = new Map<string, {id: string; workspacePath: string; coreKind: "pi" | "acp"}>([
    ...[a, b].map((scope) => [scope.threadId, { id: scope.threadId, workspacePath: scope.workspacePath, coreKind: scope.coreKind }] as const),
    ["agy-fixture", { id: "agy-fixture", workspacePath: a.workspacePath, coreKind: "acp" }] as const,
  ]);
  const read = async (scope: ProjectSubagentSettingsRequest) => {
    const saved = store.get(scope)!;
    return {
      ...scope, revision: saved.revision, roles: saved.roles, issues: [],
      definitions: [{ roleId: id, agentKey: "reviewer", name: "Reviewer",
        templateId: "fixture-role", prompt: "Role instructions are local." }],
      capability: { canEditModels: true, canDispatch: true },
    };
  };
  const seenScopes: ProjectSubagentSettingsRequest[] = [];
  const mobile = createThreadSubagentSettingsRpc({
    getThread: id => threads.get(id),
    isBusy: () => false,
    get: read,
    async save(update) {
      seenScopes.push(update);
      store.save(update, update.roles, update.expectedRevision);
      return read(update);
    },
  });
  const center = new DesktopEventCenter();
  center.registerCommand(IPC_CHANNELS.threadSubagentSettingsGet, ([arg]) => mobile.get(arg));
  center.registerCommand(IPC_CHANNELS.threadSubagentSettingsSave, ([arg]) => mobile.save(arg));
  let message = 0;
  const send = (
    channel: string, args: unknown[], capabilities: string[] = ["rpc:invoke"], desktopDeviceId = "host",
  ) => dispatchRemoteRequest(center, "host", capabilities, {
    jsonrpc: "2.0", method: "eco.invoke", id: ++message,
    params: { channel, desktopDeviceId, args },
  });
  return { db, store, send, seenScopes };
}

describe("paired thread SubAgents settings", () => {
  test("scopes remote commands to a host-known thread; never registers project-wide writes", async () => {
    const { db, send, seenScopes } = createFixture();
    try {
      expect(getRemoteCommandDefinition(IPC_CHANNELS.threadSubagentSettingsSave)?.risk).toBe("write_safe");
      expect(isRemoteCommandChannel(IPC_CHANNELS.projectSubagentSettingsSave)).toBe(false);
      expect(await send(IPC_CHANNELS.threadSubagentSettingsGet, [{threadId: a.threadId}], [])).toHaveProperty("error");
      expect(await send(IPC_CHANNELS.threadSubagentSettingsGet, [{threadId: a.threadId}], ["rpc:invoke"], "different-host"))
        .toHaveProperty("error");
      expect(await send(IPC_CHANNELS.threadSubagentSettingsSave, [{expectedRevision: 1, roles: [role]}])).toHaveProperty("error");
      expect(await send(IPC_CHANNELS.threadSubagentSettingsSave, [{
        threadId: a.threadId, expectedRevision: 1, roles: [role], workspacePath: draft.workspacePath,
      }])).toHaveProperty("error");
      expect(await send(IPC_CHANNELS.threadSubagentSettingsGet, [{ threadId: "missing" }])).toHaveProperty("error");
      expect(await send(IPC_CHANNELS.threadSubagentSettingsGet, [{ threadId: "agy-fixture" }])).toMatchObject({
        result: { result: { supported: false, coreKind: "acp" } },
      });
      expect(await send(IPC_CHANNELS.threadSubagentSettingsSave, [{
        threadId: "agy-fixture", expectedRevision: 0, roles: [],
      }])).toHaveProperty("error");
      expect(seenScopes).toEqual([]);
    } finally { db.close(); }
  });

  test("shares the real SQLite revision between desktop and phone while B and defaults stay untouched", async () => {
    const { db, send, store, seenScopes } = createFixture();
    try {
      const load = await send(IPC_CHANNELS.threadSubagentSettingsGet, [{ threadId: a.threadId }]);
      expect(load).toMatchObject({result:{result:{threadId:a.threadId, revision:1, roles:[]}}});
      expect(JSON.stringify(load)).not.toContain("Role instructions are local");
      expect(JSON.stringify(load)).not.toContain("workspacePath");
      // The desktop and mobile editors share this store and its version check.
      store.save(a, [role], 1);
      const stale = await send(IPC_CHANNELS.threadSubagentSettingsSave, [{
        threadId: a.threadId, expectedRevision: 1, roles: [{...role, enabled:false}],
      }]);
      expect(stale).toHaveProperty("error");
      expect(store.get(a)).toEqual({revision:2, roles:[role]});
      const next = await send(IPC_CHANNELS.threadSubagentSettingsSave, [{
        threadId: a.threadId, expectedRevision: 2, roles: [{...role, enabled:false}],
      }]);
      expect(next).toMatchObject({result:{result:{revision:3, roles:[{...role, enabled:false}]}}});
      expect(seenScopes.map(scope => [scope.threadId, scope.workspacePath, scope.coreKind]))
        .toEqual([[a.threadId,a.workspacePath,a.coreKind], [a.threadId,a.workspacePath,a.coreKind]]);
      expect(store.get(b)).toEqual({revision:1,roles:[]});
      expect(store.get(draft)).toEqual({revision:1,roles:[]});
    } finally { db.close(); }
  });

  test("only host-eligible exact candidate references and display labels enter the API model picker", () => {
    const provider = {
      id:"provider", name:"Fixture", baseUrl:"https://fixture.invalid", requestPath:"", version:"v1",
      apiCompat:"anthropic" as const, tokenCountMode:"local" as const, defaultModel:"worker",
      enabled:true, hasApiKey:true, createdAt:"", updatedAt:"",
      endpoints:[{id:"messages",name:"Messages",requestPath:"",version:"v1",apiCompat:"anthropic" as const}],
    };
    const candidate = {providerId:provider.id,modelId:"worker",endpointId:"messages",
      baseUrl:provider.baseUrl,sortOrder:0,createdAt:"",updatedAt:""};
    expect(threadSubagentApiChoices([
      {...candidate,id:"approved"}, {...candidate,id:"same-model-wrong-route",endpointId:"other"},
    ], ["approved"], [provider])).toEqual([
      {label:"worker",group:"Fixture · Messages",model:{providerId:provider.id,modelId:"worker",candidateModelId:"approved"}},
    ]);
  });
});
