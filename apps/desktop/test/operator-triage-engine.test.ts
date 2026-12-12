import { describe, expect, test } from "bun:test";
import {
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  type OperatorPolicyBundle,
  type TriageState,
} from "../src/shared/im-operator";
import type { TriageModelRoute } from "../src/main/operator-triage-model-route";
import {
  evaluateTriageGate,
  parseLlmTriageDecision,
  replayTriageRunsWithPolicy,
  runTriageOnce,
} from "../src/main/operator-triage-engine";
import { parseSystemOneNoulAnswer } from "../src/main/system-one-request";

function sampleState(overrides: Partial<TriageState> = {}): TriageState {
  return {
    policyRevision: 1,
    channel: {
      platform: "feishu",
      chatType: "group",
      chatId: "oc_test_1",
      threadKey: "om_1",
    },
    sender: {
      principalId: "owner",
      role: "owner",
      displayName: "主人",
      isExternalTenant: false,
      allowedProjects: ["/work/pay", "/work/web"],
    },
    message: {
      batchId: "batch_1",
      combinedText: "帮我修一下支付回调超时 bug",
      attachmentSummary: [],
    },
    projects: [
      {
        projectPath: "/work/pay",
        displayName: "支付中心",
        aliases: ["pay", "结算"],
        description: "负责核心支付与回调",
        techStack: "Go",
        boundToCurrentChat: true,
      },
      {
        projectPath: "/work/web",
        displayName: "官网前端",
        aliases: ["web"],
        description: "官网营销页面",
        techStack: "React",
        boundToCurrentChat: false,
      },
    ],
    candidateThreads: [
      {
        threadId: "thr_pay_1",
        projectPath: "/work/pay",
        title: "排查支付回调",
        status: "completed",
        rollingSummary: "上次定位到重试间隔偏短",
        updatedAt: "2026-12-09T07:00:00.000Z",
      },
    ],
    recalledKnowledge: [],
    recalledMemories: [],
    ...overrides,
  };
}

function makeSystemOneRoute(): TriageModelRoute {
  return {
    kind: "system_one",
    modelId: "jev-latest",
    provider: {
      id: "prov_jev",
      name: "TypeSafe Jev",
      baseUrl: "https://api.typesafe.ai",
      requestPath: "",
      version: "v1",
      apiCompat: "system_one",
      apiKey: "test-key",
      enabled: true,
      defaultModel: "jev-latest",
      authMethod: "api_key",
      createdAt: "2026-12-09T00:00:00.000Z",
      updatedAt: "2026-12-09T00:00:00.000Z",
    },
  };
}

describe("SystemOne noul contract & OperatorTriageEngine", () => {
  test("validates SystemOne noul answer strictly according to TypeSafe OpenAPI contract", () => {
    expect(parseSystemOneNoulAnswer({ type: "noul", noul: 0.92 }, "injection_risk")).toEqual({
      type: "noul",
      noul: 0.92,
    });
    expect(() => parseSystemOneNoulAnswer({ type: "noul", noul: 1.5 }, "bad")).toThrow();
    expect(() => parseSystemOneNoulAnswer({ type: "choice", noul: 0.5 }, "bad")).toThrow();
  });

  test("executes SystemOne (Jev) triage, maps project keys back to real paths, and triggers fast_dispatch_owner", async () => {
    const state = sampleState();
    let capturedBody: Record<string, unknown> | undefined;

    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          model: "jev-latest",
          answers: {
            work_scope: {
              type: "choice",
              choice: "project_agent_mutate",
              confidence: 0.95,
              probabilities: {
                operator_direct: 0.01,
                project_agent_readonly: 0.03,
                project_agent_mutate: 0.95,
                mori_personal_tool: 0.0,
                doc_ingest: 0.0,
                ignore: 0.01,
              },
            },
            target_project: {
              type: "choice",
              choice: "proj_0",
              confidence: 0.96,
              probabilities: {
                proj_0: 0.96,
                proj_1: 0.02,
                ambiguous: 0.01,
                none: 0.01,
              },
            },
            target_thread: {
              type: "choice",
              choice: "thr_0",
              confidence: 0.88,
              probabilities: {
                thr_0: 0.88,
                new_thread: 0.1,
                none: 0.02,
              },
            },
            local_knowledge_sufficient: { type: "noul", noul: 0.08 },
            needs_clarification: { type: "noul", noul: 0.05 },
            injection_risk: { type: "noul", noul: 0.01 },
          },
          usage: { input_tokens: 300, output_tokens: 24 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const run = await runTriageOnce({
      route: makeSystemOneRoute(),
      providerId: "prov_jev",
      modelId: "jev-latest",
      state,
      policy: DEFAULT_OPERATOR_POLICY_BUNDLE,
      policyRevision: 1,
      batchId: "batch_1",
      fetcher: fakeFetch,
    });

    expect(capturedBody?.model).toBe("jev-latest");
    expect(run.backend).toBe("system_one");
    expect(run.gateOutcome).toBe("fast_dispatch_owner");
    expect(run.decision?.workScope).toBe("project_agent_mutate");
    expect(run.decision?.targetProjectPath).toBe("/work/pay");
    expect(run.decision?.targetProjectProbabilities?.["/work/pay"]).toBe(0.96);
    expect(run.decision?.targetThreadId).toBe("thr_pay_1");
    expect(run.tokenUsage).toEqual({ input_tokens: 300, output_tokens: 24 });
    expect(run.rawResponseText).toContain("project_agent_mutate");
  });

  test("rejects hallucinated project paths in LLM JSON output instead of falling back silently", () => {
    const state = sampleState();
    const hallucinated = JSON.stringify({
      workScope: "project_agent_mutate",
      workScopeConfidence: 0.95,
      targetProjectPath: "/work/nonexistent-secret-repo",
      targetProjectConfidence: 0.95,
      targetThreadId: "new_thread",
      targetThreadConfidence: 0.9,
      localKnowledgeSufficient: false,
      localKnowledgeSufficientProb: 0.1,
      needsClarification: false,
      needsClarificationProb: 0.1,
      injectionRisk: false,
      injectionRiskProb: 0.01,
      rationale: "猜的",
    });

    const parsed = parseLlmTriageDecision(hallucinated, state);
    expect(parsed.ok).toBe(false);
  });

  test("evaluateTriageGate enforces injection block, non-owner project routing to operator, and replay diff detects threshold change", async () => {
    const state = sampleState();

    // High injection prob -> block_injection
    const blocked = evaluateTriageGate(
      state,
      {
        backend: "llm",
        workScope: "operator_direct",
        workScopeConfidence: 0.9,
        targetProjectPath: "none",
        targetProjectConfidence: 0.9,
        targetThreadId: "none",
        targetThreadConfidence: 0.9,
        localKnowledgeSufficient: true,
        localKnowledgeSufficientProb: 0.9,
        needsClarification: false,
        needsClarificationProb: 0.1,
        injectionRisk: false,
        injectionRiskProb: 0.85,
      },
      DEFAULT_OPERATOR_POLICY_BUNDLE,
    );
    expect(blocked.gateOutcome).toBe("block_injection");

    // Replay Diff: raising fastDispatchMinConfidence from 0.90 to 0.98 flips fast_dispatch_owner -> to_operator
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          model: "jev-latest",
          answers: {
            work_scope: {
              type: "choice",
              choice: "project_agent_mutate",
              confidence: 0.93,
              probabilities: {
                operator_direct: 0.02,
                project_agent_readonly: 0.04,
                project_agent_mutate: 0.93,
                mori_personal_tool: 0.0,
                doc_ingest: 0.0,
                ignore: 0.01,
              },
            },
            target_project: {
              type: "choice",
              choice: "proj_0",
              confidence: 0.93,
              probabilities: {
                proj_0: 0.93,
                proj_1: 0.04,
                ambiguous: 0.02,
                none: 0.01,
              },
            },
            target_thread: {
              type: "choice",
              choice: "new_thread",
              confidence: 0.85,
              probabilities: {
                thr_0: 0.1,
                new_thread: 0.85,
                none: 0.05,
              },
            },
            local_knowledge_sufficient: { type: "noul", noul: 0.1 },
            needs_clarification: { type: "noul", noul: 0.1 },
            injection_risk: { type: "noul", noul: 0.02 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const baselineRun = await runTriageOnce({
      route: makeSystemOneRoute(),
      providerId: "prov_jev",
      modelId: "jev-latest",
      state,
      policy: DEFAULT_OPERATOR_POLICY_BUNDLE,
      policyRevision: 1,
      fetcher: fakeFetch,
    });
    expect(baselineRun.gateOutcome).toBe("fast_dispatch_owner");

    const stricterPolicy: OperatorPolicyBundle = {
      ...DEFAULT_OPERATOR_POLICY_BUNDLE,
      thresholds: {
        ...DEFAULT_OPERATOR_POLICY_BUNDLE.thresholds,
        fastDispatchMinConfidence: 0.98,
      },
    };

    const diff = await replayTriageRunsWithPolicy({
      runs: [baselineRun],
      route: makeSystemOneRoute(),
      providerId: "prov_jev",
      modelId: "jev-latest",
      policy: stricterPolicy,
      policyRevision: 2,
      fetcher: fakeFetch,
    });

    expect(diff.total).toBe(1);
    expect(diff.changedCount).toBe(1);
    expect(diff.items[0]?.oldOutcome).toBe("fast_dispatch_owner");
    expect(diff.items[0]?.newOutcome).toBe("to_operator");
    expect(diff.items[0]?.changed).toBe(true);
  });

  test("does not hijack simple Q&A (operator_direct) or group ignore into clarify", () => {
    const qaState = sampleState({
      sender: {
        principalId: "prn_colleague",
        role: "colleague",
        displayName: "刘林莹",
        isExternalTenant: false,
        allowedProjects: [],
      },
      message: {
        batchId: "batch_qa",
        combinedText: "黎家亮是谁",
        attachmentSummary: [],
      },
    });

    // 1. Simple Q&A classified as operator_direct should go to Gate 2 even if needsClarificationProb >= 0.6
    const qaGate = evaluateTriageGate(
      qaState,
      {
        workScope: "operator_direct",
        workScopeConfidence: 0.72,
        targetProjectPath: "none",
        targetProjectConfidence: 1.0,
        targetThreadId: "none",
        targetThreadConfidence: 1.0,
        localKnowledgeSufficient: false,
        localKnowledgeSufficientProb: 0.04,
        needsClarification: true,
        needsClarificationProb: 0.7,
        injectionRisk: false,
        injectionRiskProb: 0.04,
      },
      DEFAULT_OPERATOR_POLICY_BUNDLE,
    );
    expect(qaGate.gateOutcome).toBe("to_operator");

    // 2. Group ignore at 77% confidence must stay drop_ignore instead of being hijacked into clarify
    const groupIgnoreGate = evaluateTriageGate(
      qaState,
      {
        workScope: "ignore",
        workScopeConfidence: 0.77,
        targetProjectPath: "none",
        targetProjectConfidence: 1.0,
        targetThreadId: "none",
        targetThreadConfidence: 1.0,
        localKnowledgeSufficient: false,
        localKnowledgeSufficientProb: 0.04,
        needsClarification: true,
        needsClarificationProb: 0.7,
        injectionRisk: false,
        injectionRiskProb: 0.04,
      },
      DEFAULT_OPERATOR_POLICY_BUNDLE,
    );
    expect(groupIgnoreGate.gateOutcome).toBe("drop_ignore");

    // 3. Engineering mutate request lacking required info STILL triggers clarify as expected
    const engClarifyGate = evaluateTriageGate(
      qaState,
      {
        workScope: "project_agent_mutate",
        workScopeConfidence: 0.9,
        targetProjectPath: "/work/pay",
        targetProjectConfidence: 0.9,
        targetThreadId: "new_thread",
        targetThreadConfidence: 0.8,
        localKnowledgeSufficient: false,
        localKnowledgeSufficientProb: 0.05,
        needsClarification: true,
        needsClarificationProb: 0.75,
        injectionRisk: false,
        injectionRiskProb: 0.02,
      },
      DEFAULT_OPERATOR_POLICY_BUNDLE,
    );
    expect(engClarifyGate.gateOutcome).toBe("clarify");
  });
});
