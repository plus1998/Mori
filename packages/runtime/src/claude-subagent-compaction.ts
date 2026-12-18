import type { ResolvedModelRoute } from "../../model-router/src";
import {
  CLAUDE_SUBAGENT_COMPACT_WINDOW_MAX,
  CLAUDE_SUBAGENT_COMPACT_WINDOW_MIN,
  validateClaudeSubagentCompactWindow,
} from "../../shared/src";

function routeContext(route: ResolvedModelRoute, label: string): number {
  return Math.min(
    ...[route.primary, ...route.fallbacks].map((model) => {
      if (
        model.contextWindowResolved === false ||
        !Number.isSafeInteger(model.contextWindow) ||
        (model.contextWindow ?? 0) <= 0
      ) {
        throw new Error(
          `${label}的模型 ${model.displayName || model.modelId} 缺少已确认的上下文长度，请在候选模型中补全参数后再启动 Claude 子代理。`,
        );
      }
      return model.contextWindow!;
    }),
  );
}

/** Compute only for definitions exposed in this run; never change the parent's settings.
 * A regular main turn can omit an unusable child. An explicitly picked or
 * approved role must still fail before any provider query. */
export function applyClaudeSubagentCompactionWindows(
  definitions: Record<string, unknown>,
  routes: readonly ResolvedModelRoute[],
  options: {
    onUnavailable?: (key: string, reason: string) => void;
    requiredKey?: string;
    findRoleRoute?: (key: string) => ResolvedModelRoute | undefined;
  } = {},
): Record<string, unknown> {
  if (options.requiredKey && !Object.hasOwn(definitions, options.requiredKey)) {
    throw new Error(`指定的 Claude 子代理 ${options.requiredKey} 未在本轮启用；未发送请求。`);
  }
  const entries = Object.entries(definitions);
  if (!entries.length) return {};
  const parent = routes.find((route) => route.role === "main") ?? routes[0];
  if (!parent) throw new Error("Claude SubAgents 压缩缺少主会话模型路由。");
  // This is a main-route error, not several unavailable optional children.
  const parentContext = routeContext(parent, "主代理");
  if (parentContext < CLAUDE_SUBAGENT_COMPACT_WINDOW_MIN)
    throw new Error(`主代理上下文只有 ${parentContext} tokens，无法启用 Claude 子代理独立压缩。`);
  return Object.fromEntries(
    entries.flatMap(([key, value]) => {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error(`Claude 子代理 ${key} 定义无效。`);
      const definition = value as Record<string, unknown>;
      try {
        const role = key.startsWith("eco_") ? key.slice(4) : key;
        const route = options.findRoleRoute ? options.findRoleRoute(key) :
          routes.find((entry) => entry.role === role) ??
          routes.find((entry) => entry.primary.modelId === definition.model);
        if (!route) throw new Error(`Claude 子代理 ${key} 缺少对应的模型路由，无法配置独立压缩窗口。`);
        const requested = definition.autoCompactWindow;
        if (requested !== undefined) validateClaudeSubagentCompactWindow(requested, `子代理 ${key}`);
        const effective = Math.min(
          routeContext(route, `子代理 ${key}`),
          parentContext,
          requested ?? Infinity,
          CLAUDE_SUBAGENT_COMPACT_WINDOW_MAX,
        );
        if (effective < CLAUDE_SUBAGENT_COMPACT_WINDOW_MIN) {
          throw new Error(
            `Claude 子代理 ${key} 的有效上下文只有 ${effective} tokens；SDK 独立压缩窗口最小为 ${CLAUDE_SUBAGENT_COMPACT_WINDOW_MIN}，请更换模型或关闭该子代理。`,
          );
        }
        return [[key, { ...definition, autoCompactWindow: effective }]];
      } catch (error) {
        if (!options.onUnavailable || key === options.requiredKey || !(error instanceof Error)) throw error;
        options.onUnavailable(key, error.message);
        return [];
      }
    }),
  );
}
