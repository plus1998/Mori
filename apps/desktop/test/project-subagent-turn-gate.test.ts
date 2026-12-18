import { describe, expect, test } from "bun:test";
import { createProjectSubagentTurnGate } from "../src/main/project-subagent-turn-gate";
import { insertExplicitSubagentDraft } from "../src/shared/mori-subagent-mention";

const roles = [{ roleId: "review", names: ["代码复核"] }, { roleId: "test", names: ["测试"] }];
describe("project subagent turn gate", () => {
  test("only the identified role may start, only once", () => {
    const gate = createProjectSubagentTurnGate({ userText: "请用子 Agent「代码复核」检查变更", roles });
    expect(gate.authorizedRoleIds).toEqual(["review"]);
    expect(gate.claim("test").ok).toBe(false);
    expect(gate.claim("review").ok).toBe(true);
    expect(gate.claim("review").ok).toBe(false);
  });

  test.each(["请用SubAgents「代码复核」检查", "请用 SubAgents「代码复核」检查"])(
    "recognizes explicit branded command %s for this turn only", (userText) => {
      const gate = createProjectSubagentTurnGate({ userText, roles });
      expect(gate.claim("review").ok).toBe(true);
      expect(gate.claim("review").ok).toBe(false);
      expect(createProjectSubagentTurnGate({ userText: "继续", roles }).claim("review").ok).toBe(false);
    });

  test.each([
    "不要用 SubAgents「代码复核」",
    "示例：请用 SubAgents「代码复核」检查",
    "请用 SubAgents「代码复核」：假设这只是示例",
    "请用 SubAgents「代码复核」检查\n但不要用 SubAgents",
    "整理要点",
    "不要用子 Agent「代码复核」",
    "请翻译『使用子 Agent「代码复核」』",
    "举例：请用子 Agent「代码复核」",
    "请用子 Agent「代码复核」：这只是示例",
    "请用子 Agent「代码复核」检查变更可以吗？",
    "> 请用子 Agent「代码复核」",
    "请用子 Agent「代码复核」\n但不要用任何子代理",
    "请用子 Agent",
    "请用子 Agent「未勾选」",
  ])("denies %s", (userText) => {
    const gate = createProjectSubagentTurnGate({ userText, roles });
    expect(gate.authorizedRoleIds).toEqual([]);
    expect(gate.claim("review").ok).toBe(false);
  });

  test("cancel, close and the next turn do not inherit permission", () => {
    const controller = new AbortController();
    const gate = createProjectSubagentTurnGate({ userText: "调用子代理「测试」", roles, signal: controller.signal });
    expect(gate.authorizedRoleIds).toEqual(["test"]);
    controller.abort();
    expect(gate.claim("test").ok).toBe(false);
    const fresh = createProjectSubagentTurnGate({ userText: "调用子代理「测试」", roles });
    fresh.close();
    expect(fresh.claim("test").ok).toBe(false);
    expect(createProjectSubagentTurnGate({ userText: "继续", roles }).claim("test").ok).toBe(false);
  });

  test("the point-to-draft action preserves work, opts in only on the sent turn and can replace the nominated role", () => {
    const draft = "Inspect the change.\nDo not edit the workspace.";
    const zh = insertExplicitSubagentDraft("代码复核", draft, true);
    expect(zh).toBe(`请用 SubAgents「代码复核」：${draft}`);
    const en = insertExplicitSubagentDraft("测试", zh!, false);
    expect(en).toBe(`Use SubAgents「测试」: ${draft}`);
    const gate = createProjectSubagentTurnGate({ userText: en!, roles });
    expect(gate.authorizedRoleIds).toEqual(["test"]);
    expect(gate.claim("review").ok).toBe(false);
    expect(gate.claim("test").ok).toBe(true);
    expect(createProjectSubagentTurnGate({ userText: draft, roles }).authorizedRoleIds).toEqual([]);
    expect(insertExplicitSubagentDraft("prefix」: arbitrary", draft, false)).toBeUndefined();
  });

  test.each([
    "Example: Use SubAgents「测试」: run an example",
    "Use SubAgents「测试」: this is just an example",
    "> Use SubAgents「测试」: run an example",
    "Use SubAgents「测试」: check output\nDo not use SubAgents.",
  ])("denies English demonstration or negation: %s", (userText) => {
    expect(createProjectSubagentTurnGate({ userText, roles }).authorizedRoleIds).toEqual([]);
  });

  test("ambiguous aliases do not authorize either role", () => {
    const gate = createProjectSubagentTurnGate({
      userText: "调用子代理「测试」",
      roles: [...roles, { roleId: "duplicate", names: ["测试"] }],
    });
    expect(gate.authorizedRoleIds).toEqual([]);
  });
});

test("Pi's actual host dispatch requires the current turn permit before looking up routes", async () => {
  const { createPiSubagentSpawnHandler } = await import("../src/main/pi-subagent-host");
  const gate = createProjectSubagentTurnGate({ userText: "调用子代理「review」", roles });
  let lookups = 0;
  const tools = { allowed: [], disallowed: [] };
  const spawn = createPiSubagentSpawnHandler({
    threadId: "mori-turn-gate-test", ecoDataDir: "/tmp",
    conversationStore: {} as never,
    toolPermissionHandler: async () => { throw new Error("no external callers in this test"); },
    getIntegratedWebSearchRuntime: () => { throw new Error("no external callers in this test"); },
    getArmedBinding: () => { lookups += 1; return undefined; },
    assertSubagentLaunchAllowed: () => {},
    projectSubagentTurnGate: gate,
    registry: {
      templates: [{
        id: "template", name: "Template", description: "", prompt: "", whenToUse: "",
        defaultTools: tools, mcpServers: [], skills: [], allowDelegation: false,
        builtIn: true, source: "built_in", updatedAt: "2026-01-01",
      }],
      orchestration: {
        mainAgent: {
          agentKey: "main", name: "Main", systemPromptPreset: "core_native", prompt: "",
          modelRef: { providerId: "mock", modelId: "mock" }, tools, skills: [],
        },
        agents: ["review", "test"].map((roleId) => ({
          agentKey: roleId, templateId: "template", modelRef: { providerId: "mock", modelId: "mock" },
          tools, mcpServers: [], skills: [], enabled: true,
        })),
      },
    } as never,
  });
  const call = (agentKey: string, callId: string) => spawn({
    threadId: "mori-turn-gate-test", parentToolUseId: callId, agentKey,
    task: "synthetic", emitEvent() {},
  });
  await expect(call("test", "wrong-role-call")).rejects.toThrow("本轮未明确授权");
  expect(lookups).toBe(0);
  await expect(call("review", "armed-call")).rejects.toThrow("binding is not armed");
  expect(lookups).toBe(1);
  await expect(call("review", "armed-call")).rejects.toThrow("已经处理");
  await expect(call("review", "new-call")).rejects.toThrow("本轮未明确授权");
  expect(lookups).toBe(1);
});

test("same-name picker grants the chosen stable role only if the current text names it", () => {
  const duplicates = [
    { roleId: "frontend", selectionId: "mori/f1", names: ["Review"] },
    { roleId: "storage", selectionId: "mori/s1", names: ["Review"] },
  ];
  const command = "Use SubAgents「Review」: read this code";
  expect(createProjectSubagentTurnGate({ userText: command, roles: duplicates }).authorizedRoleIds).toEqual([]);
  const gate = createProjectSubagentTurnGate({ userText: command, roles: duplicates, pickedRoleId: "mori/s1" });
  expect(gate.claim("frontend").ok).toBe(false);
  expect(gate.claim("storage").ok).toBe(true);
  expect(gate.claim("storage").ok).toBe(false);
  for (const [text, id] of [["Just explain Review.", "mori/s1"], ["Use SubAgents「Review」: example only", "mori/s1"], [command, "mori/deleted"]] as const) {
    expect(createProjectSubagentTurnGate({ userText: text, roles: duplicates, pickedRoleId: id }).authorizedRoleIds).toEqual([]);
  }
});

test("a selected @ chip preserves stable identity through draft roundtrip but sends ordinary words", async () => {
  const { insertPickedSubagentDraft, readPickedSubagentDraft } = await import("../src/shared/mori-subagent-mention");
  const draft = "前文 @Co 后面的任务";
  const role = { id: "local.custom/coder", label: "Coder", detail: "迁移" };
  const at = draft.indexOf("@");
  const picked = insertPickedSubagentDraft(role, draft, true, { start: at, end: at + 3 })!;
  expect(picked.prompt).toContain("@subagent{");
  expect(readPickedSubagentDraft(JSON.parse(JSON.stringify(picked.prompt)))).toMatchObject({
    role, prompt: "请用 SubAgents「Coder」：前文  后面的任务",
  });
  expect(readPickedSubagentDraft("例如 " + picked.prompt)).toBeUndefined();
  const exact = readPickedSubagentDraft(picked.prompt)!;
  const gate = createProjectSubagentTurnGate({ userText: exact.prompt, pickedRoleId: exact.role.id, roles: [
    { roleId: "builtin", selectionId: "default/coder", names: ["Coder"] },
    { roleId: "custom", selectionId: role.id, names: ["Coder"] },
  ] });
  expect(gate.claim("builtin").ok).toBe(false);
  expect(gate.claim("custom").ok).toBe(true);
  expect(gate.claim("custom").ok).toBe(false);
  expect(readPickedSubagentDraft(insertPickedSubagentDraft({ ...role, id: "replaced" }, picked.prompt, false)!.prompt)?.prompt)
    .toBe("Use SubAgents「Coder」: 前文  后面的任务");
});

test("matching explicit Codex turns for the queue rejects references, ambiguous names and a different stable id", async () => {
  const { matchExplicitProjectSubagent, readPickedSubagentDraft, insertPickedSubagentDraft } =
    await import("../src/shared/mori-subagent-mention");
  const selection = [
    { roleId: "native-first", selectionId: "fixture/A", names: ["Coder"] },
    { roleId: "native-second", selectionId: "fixture/B", names: ["Coder"] },
  ];
  const draft = insertPickedSubagentDraft({ id: "fixture/B", label: "Coder", detail: "Custom project role" }, "Review\n这段多行任务", true)!;
  const rescued = readPickedSubagentDraft(draft.prompt)!;
  expect(matchExplicitProjectSubagent(rescued.prompt, selection, rescued.role.id)).toBe("native-second");
  expect(matchExplicitProjectSubagent(rescued.prompt, selection, "unrelated")).toBeUndefined();
  expect(matchExplicitProjectSubagent(rescued.prompt, selection)).toBeUndefined();
  expect(matchExplicitProjectSubagent("文章里有 @Coder", selection, rescued.role.id)).toBeUndefined();
  expect(matchExplicitProjectSubagent(`> ${rescued.prompt}`, selection, rescued.role.id)).toBeUndefined();
  expect(matchExplicitProjectSubagent("请用 SubAgents「Coder」：这只是示例", selection, rescued.role.id)).toBeUndefined();
});

test("a verified menu pick still delegates a question once, without upgrading a prose question or another role", async () => {
  const { insertPickedSubagentDraft, readPickedSubagentDraft } = await import("../src/shared/mori-subagent-mention");
  const roles = [
    { roleId: "a", selectionId: "builtin-coder", names: ["Coder"] },
    { roleId: "b", selectionId: "custom-coder", names: ["Coder"] },
  ];
  for (const [zh, question] of [[true, "能先看看这里为什么报错吗？"], [false, "Could you check this for me?"]] as const) {
    const selected = insertPickedSubagentDraft({ id: "custom-coder", label: "Coder", detail: "Selected role" }, question, zh)!;
    const picked = readPickedSubagentDraft(selected.prompt)!;
    const exact = createProjectSubagentTurnGate({ userText: picked.prompt, roles, pickedRoleId: picked.role.id });
    expect(exact.authorizedRoleIds).toEqual(["b"]);
    expect(exact.claim("a").ok).toBe(false);
    expect(exact.claim("b").ok).toBe(true);
    expect(exact.claim("b").ok).toBe(false);
    expect(createProjectSubagentTurnGate({ userText: picked.prompt, roles: [roles[1]!] }).authorizedRoleIds).toEqual([]);
    const noLongerEnabled = createProjectSubagentTurnGate({ userText: picked.prompt, roles: [roles[0]!], pickedRoleId: picked.role.id });
    expect(noLongerEnabled.authorizedRoleIds).toEqual([]);
    const mismatched = createProjectSubagentTurnGate({ userText: picked.prompt.replace("Coder", "Reviewer"),
      roles, pickedRoleId: picked.role.id });
    expect(mismatched.authorizedRoleIds).toEqual([]);
    expect(createProjectSubagentTurnGate({ userText: "> " + picked.prompt, roles, pickedRoleId: picked.role.id })
      .authorizedRoleIds).toEqual([]);
    expect(createProjectSubagentTurnGate({ userText: picked.prompt.replace(question, zh ? "这只是示例吗？" : "Example only?"),
      roles, pickedRoleId: picked.role.id }).authorizedRoleIds).toEqual([]);
  }
  const noDispatch = "请用 SubAgents「Coder」：不要真的派子代理去做？";
  expect(createProjectSubagentTurnGate({ userText: noDispatch, roles, pickedRoleId: "custom-coder" })
    .authorizedRoleIds).toEqual([]);
});
