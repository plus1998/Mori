import {
  API_COMPAT_THEME,
  capabilitiesForProtocol,
  isMediaApiCompat,
  normalizeModelCapabilities,
  type UpstreamApiCompat,
} from "../shared/api-compat";
import type {
  CandidateModelInput,
  CandidateModelView,
  ProviderConfigInput,
  ProviderEndpoint,
  UpstreamModelOption,
} from "../shared/ipc";
import { candidateEndpoints, mediaEndpointRoot } from "../shared/provider-endpoints";

export const endpointGroups = ["chat", "triage", "asr", "tts", "image_generation", "video_generation"] as const;

export function endpointLabel(endpoint: ProviderEndpoint): string {
  const protocol = API_COMPAT_THEME[endpoint.apiCompat]?.label ?? endpoint.apiCompat;
  return endpoint.id.startsWith("protocol:") ? protocol : endpoint.name + " · " + protocol;
}

export function modelsForEndpoint(
  models: readonly UpstreamModelOption[],
  candidates: readonly CandidateModelView[],
  endpointId: string,
): UpstreamModelOption[] {
  const seen = new Set(
    candidates.filter((item) => (item.endpointId ?? "default") === endpointId).map((item) => item.modelId),
  );
  const available: UpstreamModelOption[] = [];
  for (const model of models) {
    const id = model.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    available.push(id === model.id ? model : { ...model, id });
  }
  return available;
}

/** A new protocol must not widen an existing compatible declaration (e.g. triage-only). */
export function capabilitiesOnSwitch(candidate: CandidateModelView, endpoint: ProviderEndpoint) {
  const supported = capabilitiesForProtocol(endpoint.apiCompat);
  const retained = candidate.capabilities?.filter((capability) => supported.includes(capability));
  return normalizeModelCapabilities(endpoint.apiCompat, retained?.length ? retained : undefined);
}

/** Only the stable ID selects an existing record. A second use must get its own ID and position. */
export function candidateWithEndpoint(
  candidate: CandidateModelView,
  endpoint: ProviderEndpoint,
  duplicate: boolean,
): CandidateModelInput {
  const { providerId, modelId, displayName, modelsDevMapping, manualSpec } = candidate;
  return {
    ...(!duplicate ? { id: candidate.id, sortOrder: candidate.sortOrder } : {}),
    providerId,
    modelId,
    endpointId: endpoint.id,
    capabilities: capabilitiesOnSwitch(candidate, endpoint),
    ...(displayName ? { displayName } : {}),
    ...(manualSpec ? { manualSpec } : {}),
    ...(modelsDevMapping ? { modelsDevMapping } : {}),
  };
}

export function moveCandidate(candidates: readonly CandidateModelView[], id: string, direction: -1 | 1) {
  const ids = candidates.map((item) => item.id);
  const index = ids.indexOf(id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= ids.length) return ids;
  ids.splice(index, 1);
  ids.splice(next, 0, id);
  return ids;
}

export function safeOrigin(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    ) {
      return url.origin;
    }
  } catch {
    // Partial URL while typing. Never echo it, or authorize it as a credential target.
  }
  return;
}

export function isLoopbackTarget(value?: string): boolean {
  const origin = safeOrigin(value);
  return Boolean(origin && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname));
}

/** New or changed destinations require opt-in. A previously saved grant can always be revoked. */
export function needsOriginConsent(saved: ProviderConfigInput, baseUrl: string, endpoint: ProviderEndpoint) {
  const origin = safeOrigin(baseUrl);
  const target = safeOrigin(endpoint.baseUrl);
  if (!target || target === origin || endpoint.credentialOrigin === target) return false;
  const prior = saved.endpoints?.find((entry) => entry.id === endpoint.id);
  return (
    !prior ||
    safeOrigin(saved.baseUrl) !== origin ||
    prior.apiCompat !== endpoint.apiCompat ||
    endpointAddress(prior) !== endpointAddress(endpoint)
  );
}

export function patchEndpoint(endpoint: ProviderEndpoint, patch: Partial<ProviderEndpoint>) {
  const next = { ...endpoint, ...patch };
  if (["apiCompat", "baseUrl", "requestPath", "version", "versionPolicy"].some((key) => key in patch)) {
    delete next.credentialOrigin;
  }
  return next;
}

/** Protocol changes set sensible defaults without overwriting a custom version. */
export function protocolDefaults(protocol: UpstreamApiCompat, version = "v1") {
  return {
    apiCompat: protocol,
    version:
      !version || version === "v1" || version === "v1beta"
        ? protocol.startsWith("gemini_")
          ? "v1beta"
          : "v1"
        : version,
    versionPolicy: protocol.startsWith("doubao_") ? ("none" as const) : ("append" as const),
  };
}

export function endpointAddress(endpoint: ProviderEndpoint): string | undefined {
  if (!endpoint.baseUrl || !safeOrigin(endpoint.baseUrl)) return;
  try {
    if (isMediaApiCompat(endpoint.apiCompat)) return mediaEndpointRoot(endpoint);
    const url = new URL(endpoint.baseUrl);
    const prefix = endpoint.requestPath.trim().replace(/^\/+|\/+$/g, "");
    if (/[?#\\]/.test(prefix) || /(^|\/)\.{1,2}(\/|$)/.test(prefix)) return;
    const base = url.pathname.replace(/\/+$/, "");
    const withPrefix = prefix && !base.endsWith("/" + prefix) ? base + "/" + prefix : base;
    const version = endpoint.version.trim().replace(/^\/+|\/+$/g, "") || "v1";
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(version)) return;
    url.pathname =
      endpoint.versionPolicy === "none" || withPrefix.endsWith("/" + version)
        ? withPrefix
        : withPrefix + "/" + version;
    return url.href.replace(/\/+$/, "");
  } catch {
    return;
  }
}

export function providerHasChanges(form: ProviderConfigInput, saved: ProviderConfigInput) {
  const keys = Object.keys({ ...form, ...saved }) as (keyof ProviderConfigInput)[];
  return keys.some((key) =>
    key === "endpoints"
      ? JSON.stringify(form.endpoints) !== JSON.stringify(saved.endpoints)
      : form[key] !== saved[key],
  );
}

/** Ignore endpoint labels and unrelated settings. Identity changes must not silently redirect a binding. */
export function changedEndpointIds(saved: ProviderConfigInput, form: ProviderConfigInput): Set<string> {
  const next = candidateEndpoints(form, "");
  const changed = new Set<string>();
  for (const old of candidateEndpoints(saved, "")) {
    const endpoint = next.find((item) => item.id === old.id);
    if (
      !endpoint ||
      old.apiCompat !== endpoint.apiCompat ||
      endpointAddress(old) !== endpointAddress(endpoint)
    ) {
      changed.add(old.id);
    }
  }
  return changed;
}

const referenceKeys = new Map([
  ["语音输入", "speechInput"],
  ["语音合成", "speechOutput"],
  ["在线朗读", "readAloud"],
  ["创意绘画", "drawing"],
  ["图片编辑", "editing"],
  ["项目主模型", "projectModel"],
  ["默认主模型", "mainDefault"],
  ["工作流模型", "workflowModel"],
  ["编排", "orchestration"],
  ["路由", "route"],
]);

const assistantRoleKeys = new Map([
  ["记忆与知识库", "memory"],
  ["分诊", "triage"],
  ["主模型", "main"],
]);

/** Translate only known labels, never the user's profile or assistant name. */
export function referenceLabel(value: string, translate: (key: string) => string) {
  const parts = value.split(" · ");
  const roleKey = parts.length > 1 && assistantRoleKeys.get(parts.at(-1) ?? "");
  if (roleKey) parts[parts.length - 1] = translate("candidateModels.reference." + roleKey);
  else {
    const featureKey = referenceKeys.get(parts[0] ?? "");
    if (featureKey) parts[0] = translate("candidateModels.reference." + featureKey);
  }
  return parts.join(" · ");
}

export function referenceList(references: readonly string[], translate: (key: string) => string) {
  return [...new Set(references)]
    .map((item) => referenceLabel(item, translate))
    .join(translate("settings.models.providerDeleteReferenceSeparator"));
}

export function providerErrorText(cause: unknown, draftKey?: string): string {
  let message = cause instanceof Error ? cause.message : String(cause);
  if (draftKey?.trim()) message = message.replaceAll(draftKey.trim(), "••••");
  return message
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .replace(/(https?|socks5h?):\/\/[^/\s]*@/gi, "$1://••••@")
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, "$1")
    .replace(/(\b(?:bearer|basic)\s+)[^\s,;]+/gi, "$1••••")
    .replace(
      /((?:api[-_]?key|access[-_]?token|authorization|password)["']?\s*[:=]\s*["']?)[^\s,;"']+/gi,
      "$1••••",
    )
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "••••")
    .slice(0, 480);
}
