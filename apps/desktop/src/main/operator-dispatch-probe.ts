import { hasCompatibleDispatchAccount, type OperatorDispatchCandidate } from "../shared/im-operator";
import type { DispatchProbe } from "./operator-dispatch-selection";
import type {
  AntigravityAccountQuota,
  AntigravityModelCatalog,
  CursorAccountQuota,
  CursorModelOption,
  ThreadRuntimeConfig,
} from "../shared/ipc";
import type { OpenAIAccountQuota } from "../shared/openai-account";
import { codexAccountIdForThread } from "../shared/codex-auth-thread";
import { agyDispatchQuota, codexDispatchQuota, cursorDispatchQuota } from "../shared/operator-dispatch-quota";

interface Sources {
  defaults: (kind: "codex" | "acp", path: string) => ThreadRuntimeConfig;
  checkRoute(candidate: OperatorDispatchCandidate, path: string): void;
  codex(id: string): Promise<{ quota: OpenAIAccountQuota; models: string[] }>;
  agy(id: string): Promise<{ quota: AntigravityAccountQuota; catalog: AntigravityModelCatalog }>;
  cursor(id: string): Promise<CursorAccountQuota | undefined>;
  cursorModels(id: string): Promise<CursorModelOption[]>;
  defaultCursor(): string | undefined;
}

// Each dispatch has its own reads. Multiple models on one account share a snapshot.
function oncePerAccount<T>(read: (id: string) => Promise<T>) {
  const requests = new Map<string, Promise<T>>();
  return (id: string) => {
    const result = requests.get(id) ?? read(id);
    requests.set(id, result);
    return result;
  };
}

export function createDispatchProbe(sources: Sources): DispatchProbe {
  const codex = oncePerAccount(sources.codex);
  const agy = oncePerAccount(sources.agy);
  const cursor = oncePerAccount(sources.cursor);
  const cursorModels = oncePerAccount(sources.cursorModels);
  return async (candidate, path) => {
    const { coreKind, providerId, modelId, accountId, antigravityAccountId, cursorAccountId } = candidate;
    if (!hasCompatibleDispatchAccount(candidate)) {
      throw new Error("账号与 Harness 或服务商不匹配");
    }
    if (coreKind === "acp") {
      const base = !antigravityAccountId && !cursorAccountId ? sources.defaults("acp", path) : undefined;
      const agyId = antigravityAccountId ?? base?.antigravityAccountId;
      if (agyId) {
        const { catalog, quota } = await agy(agyId);
        const model = catalog.models.find((m) => m.id === (modelId ?? catalog.modelId));
        if (!model) throw new Error("Antigravity 模型不可用");
        return {
          candidate: { coreKind, antigravityAccountId: agyId, modelId: model.id },
          quota: agyDispatchQuota(quota, model),
        };
      }
      const id = cursorAccountId ?? base?.cursorAccountId ?? sources.defaultCursor();
      if (!id) throw new Error("未配置可用的 Cursor 账号");
      const quota = await cursor(id);
      const selected = modelId ?? base?.cursorModelId;
      return {
        candidate: { coreKind, cursorAccountId: id },
        quota: quota ? cursorDispatchQuota(quota) : {},
        // Cursor needs an ACP session to list models. Only start it if this account wins.
        resolveModel: async () => {
          const models = await cursorModels(id);
          const model = selected
            ? models.find((m) => m.id === selected)
            : (models.find((m) => m.current) ?? models.find((m) => m.default));
          if (!model) throw new Error("Cursor 模型不可用");
          return model.id;
        },
      };
    }
    if (coreKind === "codex" && (!providerId || providerId === "openai")) {
      const base = sources.defaults(coreKind, path);
      const ref =
        base.orchestrationSelection?.mainModel ?? base.resolvedOrchestrationSnapshot?.mainAgent.modelRef;
      const id = accountId ?? codexAccountIdForThread({ coreKind, runtimeConfig: base });
      if (id) {
        const selected = modelId ?? (ref?.providerId === "openai" ? ref.modelId : undefined);
        const { quota, models } = await codex(id);
        if (!selected || !models.includes(selected)) throw new Error("请选择可用的 Codex 登录模型");
        return {
          candidate: { coreKind, accountId: id, providerId: "openai", modelId: selected },
          quota: codexDispatchQuota(quota),
        };
      }
    }
    if (modelId && !providerId) throw new Error("指定模型时需要服务商");
    sources.checkRoute(candidate, path);
    return { candidate, quota: {} };
  };
}
