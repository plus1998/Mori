import type { AcpSessionModeId } from "./acp-types.js";

export type AcpAvailableModel = {
  modelId: string;
  name?: string;
};

function parseAcpSelectConfig(sessionResult: unknown, matches: (id: string, category: unknown) => boolean) {
  const configOptions = (sessionResult as { configOptions?: unknown } | null)?.configOptions;
  if (!Array.isArray(configOptions)) return undefined;
  const selector = configOptions.find(option => option?.type === "select" &&
    typeof option.id === "string" && matches(option.id, option.category));
  if (!selector || !Array.isArray(selector.options)) return undefined;
  const options: { value: string; name?: string }[] = [];
  for (const entry of selector.options) {
    for (const option of Array.isArray(entry?.options) ? entry.options : [entry]) {
      if (typeof option?.value !== "string" || !option.value.trim()) continue;
      options.push({
        value: option.value,
        ...(typeof option.name === "string" && option.name ? { name: option.name } : {}),
      });
    }
  }
  return {
    configId: selector.id as string,
    currentValue: typeof selector.currentValue === "string" ? selector.currentValue : undefined,
    options,
  };
}

/** Read the model selector exposed by an ACP agent's session configuration. */
export function parseAcpModelConfig(sessionResult: unknown) {
  const config = parseAcpSelectConfig(sessionResult, (id, category) => id === "model" || category === "model");
  if (!config) return undefined;
  return {
    configId: config.configId,
    currentModelId: config.currentValue,
    models: config.options.map(({ value, ...option }) => ({ modelId: value, ...option })),
  };
}

export function parseAcpThoughtLevelConfig(sessionResult: unknown) {
  return parseAcpSelectConfig(sessionResult, (id, category) =>
    id === "thought_level" || category === "thought_level");
}

/** Read the session mode selector exposed by an ACP agent's session configuration. */
export function parseAcpModeConfig(sessionResult: unknown) {
  const config = parseAcpSelectConfig(sessionResult, (id, category) =>
    id === "mode" || category === "mode");
  if (config) return config;
  const modes = (sessionResult as { modes?: unknown } | null)?.modes;
  if (!modes || typeof modes !== "object") return undefined;
  const available = (modes as { availableModes?: unknown }).availableModes;
  if (!Array.isArray(available)) return undefined;
  const options: { value: string; name?: string }[] = [];
  for (const entry of available) {
    if (!entry || typeof entry !== "object") continue;
    const id = (entry as { id?: unknown }).id;
    if (typeof id !== "string" || !id.trim()) continue;
    const name = (entry as { name?: unknown }).name;
    options.push({
      value: id.trim(),
      ...(typeof name === "string" && name.trim() ? { name: name.trim() } : {}),
    });
  }
  const current = (modes as { currentModeId?: unknown }).currentModeId;
  return {
    configId: "mode",
    currentValue: typeof current === "string" && current.trim() ? current.trim() : undefined,
    options,
  };
}

/** Map Eco session modes to Antigravity ACP mode IDs. Ask mode is not supported by agy. */
export function resolveAntigravityAcpModeValue(sessionMode: AcpSessionModeId): "default" | "plan" {
  if (sessionMode === "plan") return "plan";
  if (sessionMode === "agent") return "default";
  throw new Error("Antigravity ACP does not support Ask mode.");
}

/** Legacy selections can match a bare ID or name. An explicit wire ID must match exactly. */
export function findAcpWireModelId(requested: string, available: readonly AcpAvailableModel[]): string | undefined {
  const id = requested.trim();
  if (!id) return undefined;
  if (available.some(model => model.modelId === id)) return id;
  if (id.includes("[")) return undefined;
  if (id === "auto") {
    const auto = available.find(
      model => model.modelId === "default" || model.modelId === "default[]" || model.name?.toLowerCase() === "auto",
    );
    if (auto) return auto.modelId;
  }
  return available.find(model => model.modelId.startsWith(`${id}[`) || model.name === id)?.modelId;
}

/** Map saved model selections to the ACP wire catalog returned by session/new or session/load. */
export function resolveAcpWireModelId(
  requested: string,
  available: readonly AcpAvailableModel[] = [],
): string {
  const trimmed = requested.trim();
  if (!trimmed) return trimmed;
  if (available.length === 0) {
    throw new Error(
      `ACP availableModels missing; cannot resolve model id "${trimmed}" to a wire id (CLI short names like "auto" are not valid for session/set_model)`,
    );
  }
  const wireId = findAcpWireModelId(trimmed, available);
  if (wireId) return wireId;
  const sample = available
    .slice(0, 5)
    .map((m) => m.modelId)
    .join(", ");
  throw new Error(
    `ACP model id "${trimmed}" is not in availableModels (e.g. ${sample}${available.length > 5 ? ", …" : ""}). Use an ACP wire id such as default.`,
  );
}

export function isAcpSessionModeId(value: unknown): value is AcpSessionModeId {
  return value === "agent" || value === "plan" || value === "ask";
}

/** Parse `models.availableModels` (or `configOptions` model selector) from session/new or session/load results. */
export function parseAcpAvailableModels(sessionResult: unknown): AcpAvailableModel[] {
  if (!sessionResult || typeof sessionResult !== "object") return [];
  const models = (sessionResult as { models?: unknown }).models;
  const available = models && typeof models === "object" ? (models as { availableModels?: unknown }).availableModels : undefined;
  if (Array.isArray(available)) {
    const out: AcpAvailableModel[] = [];
    for (const entry of available) {
      if (!entry || typeof entry !== "object") continue;
      const modelId = (entry as { modelId?: unknown }).modelId;
      if (typeof modelId !== "string" || !modelId.trim()) continue;
      const name = (entry as { name?: unknown }).name;
      out.push({
        modelId: modelId.trim(),
        ...(typeof name === "string" && name.trim() ? { name: name.trim() } : {}),
      });
    }
    if (out.length > 0) return out;
  }
  const config = parseAcpModelConfig(sessionResult);
  return config ? config.models : [];
}
