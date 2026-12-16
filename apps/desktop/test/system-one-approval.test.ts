import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveApprovalModelRoute } from "../src/main/approval-model-route";
import { resolveAuxiliaryModelRoute } from "../src/main/auxiliary-model-route";
import { resolveTriageModelRoute } from "../src/main/operator-triage-model-route";
import { fetchUpstreamModelsFromCredentials, testProviderConnection } from "../src/main/provider-models";
import { createProviderStore } from "../src/main/provider-store";
import { testProviderCodec } from "./helpers/provider-secret-codec";
import { parseSystemOneChoiceAnswer } from "../src/main/system-one-request";
import { resolveVisionModelRoute } from "../src/main/vision-model-route";
import { createWorkflowSettingsStore } from "../src/main/workflow-settings-store";
import { normalizeUpstreamApiCompat, resolveUpstreamApiCompat } from "../src/shared/api-compat";
import { listCommitMessageCandidateModels } from "../src/shared/resolve-commit-message-route";
import {
  buildAcpThreadRuntimeConfig,
  isThreadRuntimeConfig,
  normalizeThreadRuntimeConfig,
} from "../src/shared/thread-runtime-config";

test("SystemOne accepts exactly ±1% rounded probability totals without a floating point veto", () => {
  for (const probabilities of [
    { low: 0.9, medium: 0.09, high: 0.01, critical: 0.01 },
    { low: 0.9, medium: 0.07, high: 0.01, critical: 0.01 },
  ]) {
    expect(
      parseSystemOneChoiceAnswer(
        { type: "choice", choice: "low", confidence: 0.9, probabilities },
        ["low", "medium", "high", "critical"],
        "risk_level",
      ).choice,
    ).toBe("low");
  }
  expect(() =>
    parseSystemOneChoiceAnswer(
      {
        type: "choice",
        choice: "low",
        confidence: 0.9,
        probabilities: { low: 0.9, medium: 0.1, high: 0.02, critical: 0 },
      },
      ["low", "medium", "high", "critical"],
      "risk_level",
    ),
  ).toThrow("risk_level：概率总和");
});
function choice(value: string, options: string[], confidence = 0.99, probabilities?: Record<string, number>) {
  return {
    type: "choice",
    choice: value,
    confidence,
    probabilities:
      probabilities ??
      Object.fromEntries(
        options.map((option) => [option, option === value ? 0.99 : 0.01 / (options.length - 1)]),
      ),
  };
}

test("SystemOne models discovery understands models/name and connection probes call systemone", async () => {
  const models = await fetchUpstreamModelsFromCredentials(
    "https://api.typesafe.test",
    "key",
    "",
    undefined,
    "system_one",
    undefined,
    "v1",
    async (_url, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer key");
      return Response.json({ models: [{ name: "jev-latest", description: "Jev" }, { name: "jev-1.13" }] });
    },
  );
  expect(models).toEqual({ ok: true, models: [{ id: "jev-1.13" }, { id: "jev-latest" }] });
  const probe = await testProviderConnection(
    {} as never,
    {
      baseUrl: "https://api.typesafe.test",
      requestPath: "",
      apiCompat: "system_one",
      apiKey: "key",
      defaultModel: "jev-latest",
    },
    async (url) => {
      expect(String(url)).toBe("https://api.typesafe.test/v1/systemone");
      return Response.json({ answers: { connection: choice("connected", ["connected", "unavailable"]) } });
    },
  );
  expect(probe.ok).toBe(true);
});

test("SystemOne is excluded from model options and legacy approvals while IM triage still works", async () => {
  expect(normalizeUpstreamApiCompat("system_one")).toBe("system_one");
  expect(() => resolveUpstreamApiCompat("anthropic", "system_one")).toThrow("不支持聊天");
  const directory = await mkdtemp(path.join(os.tmpdir(), "eco-system-one-"));
  try {
    const store = await createProviderStore(path.join(directory, "providers.sqlite"), testProviderCodec);
    const provider = store.saveProvider({
      name: "Jev",
      baseUrl: "https://api.typesafe.test",
      apiCompat: "system_one",
      apiKey: "key",
      defaultModel: "jev-latest",
      enabled: true,
    });
    const candidate = store.saveCandidateModel({ providerId: provider.id, modelId: "jev-latest" });
    const selection = { providerId: provider.id, modelId: candidate.modelId, candidateModelId: candidate.id };
    expect(store.listProviders()[0]?.apiCompat).toBe("system_one");
    expect(
      listCommitMessageCandidateModels(store.listProviders(), (id) => store.listCandidateModels(id)),
    ).toEqual([]);
    expect(() => resolveApprovalModelRoute(selection, store)).toThrow("不支持作为审批模型");
    expect(resolveTriageModelRoute(selection, store)).toMatchObject({
      kind: "system_one",
      modelId: "jev-latest",
    });
    expect(() => resolveAuxiliaryModelRoute(selection, store)).toThrow("不支持作为辅助模型");
    expect(() => resolveVisionModelRoute(selection, store)).toThrow("不能作为视觉模型");
    expect(() => resolveApprovalModelRoute(undefined, store)).toThrow("未配置审批模型");
    expect(() => resolveApprovalModelRoute({ ...selection, modelId: "wrong" }, store)).toThrow("发生变化");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("mixed providers expose only chat endpoints for approval while triage retains SystemOne", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "eco-mixed-protocol-"));
  try {
    const store = await createProviderStore(path.join(directory, "providers.sqlite"), testProviderCodec);
    const provider = store.saveProvider({
      name: "Mixed",
      baseUrl: "https://responses.test",
      apiCompat: "openai_responses",
      apiKey: "key",
      defaultModel: "chat-model",
      enabled: true,
    });
    const chat = store.saveCandidateModel({ providerId: provider.id, modelId: "chat-model" });
    const review = store.saveCandidateModel({
      providerId: provider.id,
      modelId: "review-model",
      apiCompat: "system_one",
      baseUrl: "https://review.test",
      requestPath: "/review",
      version: "v2",
    });
    expect(
      resolveAuxiliaryModelRoute(
        {
          providerId: provider.id,
          modelId: chat.modelId,
          candidateModelId: chat.id,
        },
        store,
      ),
    ).toMatchObject({ provider: { baseUrl: "https://responses.test" }, apiCompat: "openai_responses" });
    const decisionModel = { providerId: provider.id, modelId: review.modelId, candidateModelId: review.id };
    const candidates = listCommitMessageCandidateModels(store.listProviders(), (id) =>
      store.listCandidateModels(id),
    );
    expect(candidates.map((c) => c.modelId)).toEqual([chat.modelId]);
    expect(resolveApprovalModelRoute(candidates[0], store).apiCompat).toBe("openai_responses");
    expect(() => resolveApprovalModelRoute(decisionModel, store)).toThrow("不支持作为审批模型");
    expect(() => resolveTriageModelRoute(decisionModel, store)).toThrow("未授权");
    const current = store.getProvider(provider.id)!;
    store.saveProvider({
      ...current,
      endpoints: current.endpoints!.map((endpoint) =>
        endpoint.id === review.endpointId ? { ...endpoint, credentialOrigin: "https://review.test" } : endpoint),
    });
    expect(resolveTriageModelRoute(decisionModel, store)).toMatchObject({
      kind: "system_one",
      provider: { baseUrl: "https://review.test", requestPath: "/review", version: "v2" },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("workflow and runtime configs persist and clear approval independently without auxiliary fallback", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "eco-approval-config-"));
  try {
    const store = await createWorkflowSettingsStore(path.join(directory, "workflow.sqlite"));
    const auxiliary = { providerId: "chat", modelId: "fast", candidateModelId: "fast-id" };
    const approval = { providerId: "chat", modelId: "review", candidateModelId: "review-id" };
    const saved = store.save({
      ...store.get(),
      defaultAuxiliaryModel: auxiliary,
      defaultApprovalModel: approval,
    });
    expect(store.get().defaultApprovalModel).toEqual(approval);
    const config = normalizeThreadRuntimeConfig(
      buildAcpThreadRuntimeConfig({
        auxiliaryModel: auxiliary,
        approvalModel: approval,
        bashReviewMode: "auto",
      }),
    );
    expect(config.approvalModel).toEqual(approval);
    expect(config.auxiliaryModel).toEqual(auxiliary);
    expect(isThreadRuntimeConfig(config)).toBe(true);
    expect(isThreadRuntimeConfig({ ...config, approvalModel: { ...approval, candidateModelId: "" } })).toBe(
      false,
    );
    const { defaultApprovalModel: _clear, ...cleared } = saved;
    store.save(cleared);
    expect(store.get().defaultApprovalModel).toBeUndefined();
    expect(store.get().defaultAuxiliaryModel).toEqual(auxiliary);
    expect(buildAcpThreadRuntimeConfig({ auxiliaryModel: auxiliary }).approvalModel).toBeUndefined();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
