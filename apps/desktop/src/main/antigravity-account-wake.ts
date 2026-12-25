import { randomUUID } from "node:crypto";
import {
  parseAcpModelConfig,
  parseAntigravityPromptUsage,
  splitAntigravityErrorMessage,
  type AcpClient,
  type AcpInitializeResult,
  type AcpJsonRpcPeer,
} from "@eco/runtime";
import {
  selectCheapestLatestWakeModel,
  type WakeModelPricing,
} from "../shared/account-wake-model";
import type { AccountUsageRecord } from "./account-usage-store";

export type AntigravityWakeModelPricingResolver = (
  modelId: string,
) => Promise<WakeModelPricing | null> | WakeModelPricing | null;

export interface WakeAntigravityAccountInput {
  client: Pick<AcpClient, "newSession" | "setConfigOption" | "onSessionUpdate" | "prompt" | "cancel">;
  peer: Pick<AcpJsonRpcPeer, "request">;
  init: Pick<AcpInitializeResult, "agentCapabilities">;
  workspace: string;
  selectedModelId?: string | null;
  timeoutMs?: number;
  now?: () => number;
  resolveModelPricing?: AntigravityWakeModelPricingResolver;
  accounting?: {
    accountId: string;
    onUsage: (record: AccountUsageRecord, aggregate: boolean) => void;
  };
}

export interface WakeAntigravityAccountResult {
  reply: string;
  modelId: string;
  sessionId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One isolated ACP greeting on an Antigravity account; never resumes a user session. */
export async function wakeAntigravityAccount(
  input: WakeAntigravityAccountInput,
): Promise<WakeAntigravityAccountResult> {
  const {
    client,
    peer,
    init,
    workspace,
    selectedModelId = null,
    timeoutMs = 90_000,
    now = Date.now,
    resolveModelPricing,
    accounting,
  } = input;

  const requestedModel = selectedModelId === null ? null : selectedModelId.trim();
  if (selectedModelId !== null && !requestedModel) {
    throw new Error("唤醒模型不能为空。");
  }

  const session = await client.newSession({ cwd: workspace, mcpServers: [] });
  if (!session?.sessionId) {
    throw new Error("Antigravity 未返回唤醒会话 ID。");
  }
  const sessionId = session.sessionId;

  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const modelConfig = parseAcpModelConfig(session);
    if (!modelConfig || !modelConfig.models.length) {
      throw new Error("Antigravity 未返回可用模型选择器。");
    }

    let model: string;
    if (requestedModel !== null) {
      model = requestedModel;
      if (model !== modelConfig.currentModelId) {
        const updated = await client.setConfigOption({
          sessionId,
          configId: modelConfig.configId,
          value: model,
        });
        if (parseAcpModelConfig(updated)?.currentModelId !== model) {
          throw new Error(`Antigravity 未能切换到指定唤醒模型 "${model}"。`);
        }
      }
    } else {
      if (!resolveModelPricing) {
        throw new Error("Antigravity 可用模型中暂无已知价格模型，请在账号页设置唤醒模型。");
      }
      const uniqueModelIds = [
        ...new Set(modelConfig.models.map((entry) => entry.modelId.trim()).filter(Boolean)),
      ];
      const candidates = [];
      for (const id of uniqueModelIds) {
        candidates.push({ modelId: id, pricing: await resolveModelPricing(id) });
      }
      const chosen = selectCheapestLatestWakeModel(candidates);
      if (!chosen) {
        throw new Error("Antigravity 可用模型中暂无已知价格模型，请在账号页设置唤醒模型。");
      }
      model = chosen;
      if (model !== modelConfig.currentModelId) {
        const updated = await client.setConfigOption({
          sessionId,
          configId: modelConfig.configId,
          value: model,
        });
        if (parseAcpModelConfig(updated)?.currentModelId !== model) {
          throw new Error(`Antigravity 未能切换到唤醒模型 "${model}"。`);
        }
      }
    }

    const chunks: string[] = [];
    unsubscribe = client.onSessionUpdate((params) => {
      if (!isRecord(params) || params.sessionId !== sessionId) return;
      const update = params.update;
      if (!isRecord(update) || update.sessionUpdate !== "agent_message_chunk") return;
      const content = update.content;
      if (isRecord(content) && content.type === "text" && typeof content.text === "string") {
        chunks.push(content.text);
      }
    });

    const promptPromise = client.prompt({
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
      timeoutMs,
    });
    // Prevent unhandled rejection if the timeout wins the race.
    void promptPromise.catch(() => {});

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void client.cancel({ sessionId }).catch(() => {});
        reject(new Error("唤醒超时，尚未收到完整回复，请刷新额度确认状态。"));
      }, timeoutMs);
    });

    const result = await Promise.race([promptPromise, timeoutPromise]);
    const stopReason = isRecord(result) ? result.stopReason : undefined;
    if (stopReason !== "end_turn") {
      throw new Error(
        `Antigravity 唤醒未完成：${typeof stopReason === "string" ? stopReason : "unknown"}`,
      );
    }

    const rawReply = chunks.join("");
    const parsedError = splitAntigravityErrorMessage(rawReply);
    if (parsedError) {
      throw new Error(parsedError.error);
    }

    const reply = rawReply.trim();
    if (!reply) {
      throw new Error("Antigravity 已结束唤醒请求，但未返回文本回复。");
    }

    if (accounting && isRecord(result) && result.usage !== undefined) {
      const usage = parseAntigravityPromptUsage(result.usage);
      if (usage) {
        accounting.onUsage(
          {
            ...usage,
            kind: "antigravity_login",
            accountId: accounting.accountId,
            eventId: `antigravity-wake:${randomUUID()}`,
            modelId: model,
            observedAt: now(),
          },
          false,
        );
      }
    }

    return { reply, modelId: model, sessionId };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    unsubscribe?.();
    if (init.agentCapabilities?.sessionCapabilities?.close) {
      await peer
        .request("session/close", { sessionId })
        .catch((error) => console.error("[antigravity-wake] session/close failed:", error));
    }
  }
}
