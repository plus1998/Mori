import { isRetiredMoriTemplateId } from "../shared/agent-orchestration";
/**
 * Account-level settings + secrets sync against Supabase Center (Track E).
 *
 * - `user_settings.payload`: non-secret provider / ASR / image / workflow / orchestration JSON
 * - `user_secrets`: AES-GCM ciphertext of API keys under local vault_key
 */

import { decryptSecretWithVaultKey, encryptSecretWithVaultKey, generateVaultKey } from "@eco/shared";
import { readSyncedAsrSystemPrompt } from "./asr-prompt-sync";
import {
  legacyMoriSubagentCloudSnapshot, localMoriSubagentCloudSnapshot, mergeMoriSubagentCloudSnapshots,
  parseMoriSubagentCloudSnapshot, type MoriSubagentCloudSnapshot,
} from "./mori-subagent-cloud";
import type { MoriSubagentRoleSyncSnapshot } from "../shared/mori-subagent-roles";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AgentTemplate,
  MainAgentConfigResource,
  MainAgentPromptResource,
  SubagentOrchestrationResource,
} from "../shared/agent-orchestration";
import type { ImageGenerationApprovalMode } from "../shared/image-generation";
import { isWebSearchApprovalMode } from "../shared/integrated-web-search";
import type {
  CandidateModelInput,
  ProviderEndpoint,
  IntegratedWebSearchSettingsSnapshot,
  RouteProfileInput,
} from "../shared/ipc";
import { sshBookmarkSecretKeyKey, sshBookmarkSecretPasswordKey, type SshBookmarkPublic } from "../shared/ssh-bookmarks";
import type { VaultCredentialCheckDomain, VaultCredentialCheckKind, VaultCredentialCheckResult } from "../shared/center-server";
import { defaultGitSettings, normalizeGitSettingsSnapshot } from "./git-settings-store";
import { normalizeIntegratedWebSearchProvider } from "./integrated-web-search-settings-store";
import { normalizePersonalizationSettingsSnapshot } from "./personalization-settings-store";
import type { WorkflowSettingsSnapshot } from "./workflow-settings-store";

export const ECO_SYNCED_SETTINGS_VERSION = 1 as const;

export type EcoSecretKind = "provider" | "provider-proxy" | "asr" | "image" | "workflow" | "proxy" | "ssh";

// Stable vault identifiers are part of the encrypted sync format.
export const ECO_WORKFLOW_GROK_API_KEY_SECRET = "acp_cursor_api_key";
export const ECO_GROK_API_KEYS_SECRET = "cursor_api_keys";
/** Retired global gateway proxy. The server still understands this kind/key for old clients. */
export const ECO_PROXY_URL_SECRET = "upstream_proxy_url";
export const ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET = "integrated_web_search_api_key";

export type EcoSyncedIntegratedWebSearchSettings = Pick<
  IntegratedWebSearchSettingsSnapshot,
  "enabled" | "provider" | "approvalMode"
>;

export interface EcoSyncedProxyBridgeSettings {
  integratedWebSearch?: EcoSyncedIntegratedWebSearchSettings;
  /** Retired cloud fields: preserve existing same-account JSON during a CAS rewrite, never apply or validate. */
  upstreamUserAgent?: unknown;
  upstreamUserAgents?: unknown;
}

export interface EcoSyncedProvider {
  endpoints?: ProviderEndpoint[];
  id: string;
  name: string;
  baseUrl: string;
  requestPath: string;
  version: string;
  apiCompat: string;
  tokenCountMode?: string;
  authMethod?: string;
  credentialPoolId?: string;
  defaultModel: string;
  enabled: boolean;
}

export interface EcoSyncedAsrProfile {
  id: string;
  name: string;
  /** Only v2 can explicitly detach. A missing field never means deletion. */
  candidateModelId?: string | null;
  /** Legacy v1 fields; omitted from v2 bindings. */
  endpoint?: string;
  apiMode?: string;
  model?: string;
  systemPrompt: string;
}

export interface EcoSyncedImageProfile {
  id: string;
  name: string;
  /** Only a v2 payload can record an explicit detach. Missing means no new binding information. */
  disconnected?: true;
  candidateModelId?: string;
  editCandidateModelId?: string;
  provider: string;
  endpoint?: string;
  model?: string;
  /** Absent on older cloud snapshots; the provider default applies. */
  chatModel?: string;
  /** Absent on older cloud snapshots; treat as false. */
  supportsImageToImage?: boolean;
}

/** Workflow / default-agent settings without Grok API key (secret synced separately). */
export type EcoSyncedWorkflowSettings = Omit<WorkflowSettingsSnapshot, "acpGrokApiKey">;

export interface EcoSyncedSettingsPayload {
  /** Separate from the v1 account envelope: a legacy writer cannot authoritatively delete v2 bindings. */
  providerCatalogVersion?: 2;
  version: typeof ECO_SYNCED_SETTINGS_VERSION;
  providers: EcoSyncedProvider[];
  /** Key-set checksums, never values or row identifiers. Older writers may omit this safely. */
  credentialInventory?: { version: 1; domains: Record<VaultSyncDomain, string> };
  /** The sole live ASR sync field. An empty string explicitly clears it. */
  asrPrompt?: string;
  /** Read-only fields left by older clients. Never collected from device settings. */
  asr?: {
    bindingVersion?: 2;
    activeProfileId: string;
    profiles: EcoSyncedAsrProfile[];
  };
  imageGeneration?: {
    bindingVersion?: 2;
    enabled: boolean;
    approvalMode?: ImageGenerationApprovalMode;
    activeProfileId: string;
    profiles: EcoSyncedImageProfile[];
  };
  /** Optional for payloads written before workflow sync existed. */
  workflow?: EcoSyncedWorkflowSettings;
  mainAgentConfigs?: MainAgentConfigResource[];
  mainAgentPrompts?: MainAgentPromptResource[];
  subagentOrchestrations?: SubagentOrchestrationResource[];
  agentTemplates?: AgentTemplate[];
  candidateModels?: CandidateModelInput[];
  routeProfiles?: RouteProfileInput[];
  /** Integrated web search metadata; search API keys stay in user_secrets. */
  proxyBridge?: EcoSyncedProxyBridgeSettings;
  /** Git commit message preferences and instructions. */
  git?: EcoSyncedGitSettings;
  /** Personalization (global user rules). */
  personalization?: EcoSyncedPersonalizationSettings;
  /** npm/bun/pnpm/yarn script trailing args keyed by workspace path, then script name. */
  packageScriptArgs?: EcoSyncedPackageScriptArgs;
  /** Leading shell commands (nvm switch, env exports) for the same workspace/script keys. */
  packageScriptPrefixes?: EcoSyncedPackageScriptArgs;
  /** SSH bookmark metadata (passwords/keys synced via user_secrets). */
  sshBookmarks?: EcoSyncedSshBookmark[];
}

export type EcoSyncedSshBookmark = SshBookmarkPublic;

/** Mirrors personalization-settings-store snapshot (global user rules). */
export type EcoSyncedPersonalizationSettings = {
  globalRules?: string;
};

/** Mirrors git-settings-store snapshot (commit message route prefs + instructions). */
export type EcoSyncedGitSettings = {
  commitMessageInstructions?: string;
  autofetch?: boolean;
  autofetchPeriod?: number;
};

export type EcoSyncedPackageScriptArgs = Record<string, Record<string, string>>;

export interface EcoPlainSecret {
  kind: EcoSecretKind;
  key: string;
  value: string;
}

export interface UserSettingsRow {
  user_id: string;
  payload: unknown;
  updated_at: string;
  revision: number;
}

type UserSubagentRoleCatalogRow = UserSettingsRow;
const MORI_ROLE_CATALOG = "user_subagent_roles_v2";

export interface UserSecretRow {
  id: string;
  user_id: string;
  secret_kind: string;
  secret_key: string;
  ciphertext: string;
  nonce: string;
  key_version: number;
  updated_at: string;
}

export interface SettingsSyncHooks {
  collectSettingsPayload: () => EcoSyncedSettingsPayload;
  collectMoriSubagentRoles?: () => MoriSubagentRoleSyncSnapshot;
  applyMoriSubagentRoles?: (snapshot: MoriSubagentRoleSyncSnapshot) => void | Promise<void>;
  applySettingsPayload: (payload: EcoSyncedSettingsPayload) => void | Promise<void>;
  /** Desktop can atomically commit catalog metadata, feature bindings and their separately encrypted secrets. */
  applyCatalogBatch?: (
    payload: EcoSyncedSettingsPayload,
    secrets: EcoPlainSecret[],
    domain?: "providers" | "asr",
  ) => Promise<void>;
  collectPlainSecrets: () => EcoPlainSecret[];
  /** Prevent replacement snapshots from translating unreadable local secrets into deletions. */
  assertLocalSecretsReadableForPush?: (domain?: EcoSettingsSyncDomain) => void;
  applyPlainSecrets: (secrets: EcoPlainSecret[], options?: { preserveSsh: boolean }) => void | Promise<void>;
}

function isEcoSyncedIntegratedWebSearchSettings(
  value: unknown,
): value is EcoSyncedIntegratedWebSearchSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.enabled === "boolean" &&
    (record.provider === "brave" ||
      record.provider === "tavily" ||
      record.provider === "doubao" ||
      record.provider === "deepseek") &&
    (record.approvalMode === undefined || isWebSearchApprovalMode(record.approvalMode))
  );
}

function isEcoSyncedProxyBridgeSettings(value: unknown): value is EcoSyncedProxyBridgeSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (
    record.integratedWebSearch !== undefined &&
    !isEcoSyncedIntegratedWebSearchSettings(record.integratedWebSearch)
  ) {
    return false;
  }
  return true;
}

export function normalizeEcoSyncedIntegratedWebSearchSettings(
  value: unknown,
): EcoSyncedIntegratedWebSearchSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { enabled: false, provider: "tavily", approvalMode: "always_allow" };
  }
  const record = value as Record<string, unknown>;
  return {
    enabled: record.enabled === true,
    provider: normalizeIntegratedWebSearchProvider(record.provider),
    approvalMode: isWebSearchApprovalMode(record.approvalMode) ? record.approvalMode : "always_allow",
  };
}

export function normalizeEcoSyncedProxyBridgeSettings(
  value: unknown,
): Pick<EcoSyncedProxyBridgeSettings, "integratedWebSearch"> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  const result: Pick<EcoSyncedProxyBridgeSettings, "integratedWebSearch"> = {};
  if (record.integratedWebSearch !== undefined) {
    result.integratedWebSearch = normalizeEcoSyncedIntegratedWebSearchSettings(record.integratedWebSearch);
  }
  return result;
}

export function isEcoSyncedSettingsPayload(value: unknown): value is EcoSyncedSettingsPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as EcoSyncedSettingsPayload;
  return (
    record.version === ECO_SYNCED_SETTINGS_VERSION &&
    (record.providerCatalogVersion === undefined || record.providerCatalogVersion === 2) &&
    (record.asrPrompt === undefined || typeof record.asrPrompt === "string") &&
    Array.isArray(record.providers) &&
    (record.candidateModels === undefined || Array.isArray(record.candidateModels)) &&
    (record.routeProfiles === undefined || Array.isArray(record.routeProfiles)) &&
    (record.proxyBridge === undefined || isEcoSyncedProxyBridgeSettings(record.proxyBridge)) &&
    (record.git === undefined || (Boolean(record.git) && typeof record.git === "object")) &&
    (record.personalization === undefined ||
      (Boolean(record.personalization) &&
        typeof record.personalization === "object" &&
        !Array.isArray(record.personalization) &&
        (record.personalization.globalRules === undefined ||
          typeof record.personalization.globalRules === "string"))) &&
    (record.packageScriptArgs === undefined ||
      (Boolean(record.packageScriptArgs) &&
        typeof record.packageScriptArgs === "object" &&
        !Array.isArray(record.packageScriptArgs))) &&
    (record.packageScriptPrefixes === undefined ||
      (Boolean(record.packageScriptPrefixes) &&
        typeof record.packageScriptPrefixes === "object" &&
        !Array.isArray(record.packageScriptPrefixes))) &&
    (record.sshBookmarks === undefined || Array.isArray(record.sshBookmarks))
  );
}

export function emptyEcoSyncedSettingsPayload(): EcoSyncedSettingsPayload {
  return {
    version: ECO_SYNCED_SETTINGS_VERSION,
    providers: [],
    mainAgentConfigs: [],
    mainAgentPrompts: [],
    agentTemplates: [],
    candidateModels: [],
    proxyBridge: {},
  };
}

// Read-only compatibility for an unreconciled preview server. The final
// migration moves its role data and removes these exact placeholder rows.
function isMoriRolesOnlySettings(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === 1 && (value as Record<string, unknown>).moriSubagentRolesOnly === true;
}

export class SettingsSyncMoriRolesUnsupportedError extends Error {
  constructor() {
    super("当前同步服务器还不支持 SubAgents V2，需要先更新服务器；没有覆盖云端或本机角色。");
    this.name = "SettingsSyncMoriRolesUnsupportedError";
  }
}

/** Ensure a vault_key exists locally; generate once when first syncing secrets. */
export async function ensureLocalVaultKey(
  getVaultKey: () => string,
  saveVaultKey: (vaultKey: string) => void,
): Promise<{ vaultKey: string; created: boolean }> {
  const existing = getVaultKey().trim();
  if (existing) {
    return { vaultKey: existing, created: false };
  }
  const vaultKey = await generateVaultKey();
  saveVaultKey(vaultKey);
  return { vaultKey, created: true };
}

export async function pullUserSettings(
  client: SupabaseClient,
  userId: string,
): Promise<UserSettingsRow | null> {
  const { data, error } = await client.from("user_settings")
    .select("user_id, payload, updated_at, revision").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as UserSettingsRow | null;
  if (row && row.user_id !== userId) throw new Error("The settings snapshot belongs to a different account.");
  return row;
}

export async function pullUserSubagentRoleCatalog(
  client: SupabaseClient,
  userId: string,
): Promise<UserSubagentRoleCatalogRow | null> {
  const { data, error } = await client.from(MORI_ROLE_CATALOG)
    .select("user_id, payload, updated_at, revision").eq("user_id", userId).maybeSingle();
  if (error) {
    if (["42P01", "PGRST205", "42703", "PGRST204"].includes(error.code ?? ""))
      throw new SettingsSyncMoriRolesUnsupportedError();
    throw new SettingsSyncReadError(error);
  }
  const row = data as UserSubagentRoleCatalogRow | null;
  if (row && (row.user_id !== userId || !Number.isSafeInteger(row.revision) || row.revision < 1))
    throw new Error("SubAgents 云目录账号或版本无法核验；未覆盖任何角色。");
  return row;
}

export const SETTINGS_SYNC_CONFLICT_CODE = "settings_sync_conflict";
export const SETTINGS_SYNC_VAULT_DECRYPT_CODE = "settings_sync_vault_decrypt";
export const SETTINGS_SYNC_VAULT_REQUIRED_CODE = "settings_sync_vault_required";
export const SETTINGS_SYNC_INVALID_CREDENTIAL_SNAPSHOT_CODE = "settings_sync_invalid_credential_snapshot";
export const SETTINGS_SYNC_READ_ERROR_CODE = "settings_sync_read_failed";

export class SettingsSyncReadError extends Error {
  readonly code = SETTINGS_SYNC_READ_ERROR_CODE;

  constructor(cause?: unknown) {
    super(`${SETTINGS_SYNC_READ_ERROR_CODE}: Could not read cloud settings. Check the connection and sign-in, then retry. Nothing was applied.`, { cause });
    this.name = "SettingsSyncReadError";
  }
}

export class SettingsSyncInvalidCredentialSnapshotError extends Error {
  readonly code = SETTINGS_SYNC_INVALID_CREDENTIAL_SNAPSHOT_CODE;

  constructor() {
    super(`${SETTINGS_SYNC_INVALID_CREDENTIAL_SNAPSHOT_CODE}: The cloud credential snapshot for this settings section is incomplete or invalid. Nothing was applied.`);
    this.name = "SettingsSyncInvalidCredentialSnapshotError";
  }
}

export class SettingsSyncConflictError extends Error {
  readonly code = SETTINGS_SYNC_CONFLICT_CODE;

  constructor(message = "Settings were updated on another device. Pull again, then retry sync.") {
    super(message);
    this.name = "SettingsSyncConflictError";
  }
}

/** Local vault_key cannot decrypt cloud user_secrets (wrong key or corrupt ciphertext). */
export class SettingsSyncVaultDecryptError extends Error {
  readonly code = SETTINGS_SYNC_VAULT_DECRYPT_CODE;

  constructor(
    message = `${SETTINGS_SYNC_VAULT_DECRYPT_CODE}: This device's vault key cannot decrypt cloud secrets. Request authorization from a device that already synced.`,
  ) {
    super(message);
    this.name = "SettingsSyncVaultDecryptError";
  }
}

/** Settings and secrets are one snapshot; a device without the vault key may apply neither. */
export class SettingsSyncVaultRequiredError extends Error {
  readonly code = SETTINGS_SYNC_VAULT_REQUIRED_CODE;

  constructor(
    message = `${SETTINGS_SYNC_VAULT_REQUIRED_CODE}: Unlock this device with your account login password before syncing settings.`,
  ) {
    super(message);
    this.name = "SettingsSyncVaultRequiredError";
  }
}

/**
 * Write user_settings with optimistic concurrency on `revision`.
 * - No prior row (`expectedRevision` undefined): insert only (unique violation → conflict).
 * - Prior row: update only when `revision` still equals `expectedRevision`.
 */
export async function pushUserSettings(
  client: SupabaseClient,
  userId: string,
  payload: EcoSyncedSettingsPayload,
  expectedRevision?: number,
): Promise<UserSettingsRow> {
  const now = new Date().toISOString();

  if (expectedRevision === undefined) {
    const { data, error } = await client
      .from("user_settings")
      .insert({
        user_id: userId,
        payload,
        updated_at: now,
        revision: 1,
      })
      .select("user_id, payload, updated_at, revision")
      .single();
    if (error || !data) {
      if (isUniqueViolation(error)) {
        throw new SettingsSyncConflictError();
      }
      throw new Error(error?.message ?? "Failed to insert user_settings.");
    }
    return data as UserSettingsRow;
  }

  const nextRevision = expectedRevision + 1;
  const { data, error } = await client
    .from("user_settings")
    .update({
      payload,
      updated_at: now,
      revision: nextRevision,
    })
    .eq("user_id", userId)
    .eq("revision", expectedRevision)
    .select("user_id, payload, updated_at, revision")
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    throw new SettingsSyncConflictError();
  }
  return data as UserSettingsRow;
}

/** A role-only edit can't create a row or advance a revision in user_settings. */
async function pushMoriSubagentRoleSnapshot(
  client: SupabaseClient,
  userId: string,
  snapshot: MoriSubagentCloudSnapshot,
  expectedRevision?: number,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const table = client.from(MORI_ROLE_CATALOG);
  const mutation = expectedRevision === undefined
    ? table.insert({ user_id: userId, payload: snapshot, updated_at: updatedAt, revision: 1 })
    : table.update({ payload: snapshot, updated_at: updatedAt, revision: expectedRevision + 1 })
        .eq("user_id", userId).eq("revision", expectedRevision);
  const { data, error } = await mutation.select("user_id").maybeSingle();
  if (isUniqueViolation(error) || (!error && !data)) throw new SettingsSyncConflictError();
  if (error) throw new Error(error.message);
  if (data?.user_id !== userId) throw new Error("The role catalog belongs to a different account.");
}

export function readCloudMoriSubagentRoles(
  catalog: UserSubagentRoleCatalogRow | null, legacy: UserSettingsRow | null,
): MoriSubagentCloudSnapshot | null {
  // Even an explicitly empty catalog permanently ends the legacy bootstrap.
  if (catalog) {
    const snapshot = parseMoriSubagentCloudSnapshot(catalog.payload);
    if (!snapshot) throw new Error("SubAgents 云目录为空或无效；未覆盖任何角色。");
    return snapshot;
  }
  return legacy && isEcoSyncedSettingsPayload(legacy.payload)
    ? legacyMoriSubagentCloudSnapshot(legacy.payload.agentTemplates) : null;
}

function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) {
    return false;
  }
  if (error.code === "23505") {
    return true;
  }
  const message = error.message ?? "";
  return /duplicate key|unique constraint/i.test(message);
}

export function ecoSyncedSettingsPayloadEqual(left: EcoSyncedSettingsPayload, right: unknown): boolean {
  if (!isEcoSyncedSettingsPayload(right)) {
    return false;
  }
  const forComparison = (payload: EcoSyncedSettingsPayload) => {
    const { asrPrompt, proxyBridge, ...normalized } = normalizeEcoSyncedSettingsPayload(activeSettingsPayload(payload));
    // Snapshots without a legacy bridge still compare the same as an empty bridge.
    return { ...normalized, proxyBridge, asrPrompt: asrPrompt ?? "" };
  };
  return JSON.stringify(forComparison(left)) === JSON.stringify(forComparison(right));
}

/** Drop retired slices from the local apply and compare paths. */
function activeSettingsPayload(payload: EcoSyncedSettingsPayload): EcoSyncedSettingsPayload {
  const {
    asr: _legacyAsr,
    imageGeneration: _legacyDrawing,
    routeProfiles: _legacyModelPresets,
    subagentOrchestrations: _legacySubagentPresets,
    credentialInventory: _credentialInventory,
    asrPrompt: _prompt,
    proxyBridge,
    ...current
  } = payload;
  const asrPrompt = readSyncedAsrSystemPrompt(payload);
  return {
    ...current,
    ...(asrPrompt !== undefined ? { asrPrompt } : {}),
    ...(proxyBridge !== undefined ? { proxyBridge: normalizeEcoSyncedProxyBridgeSettings(proxyBridge) } : {}),
  };
}

function hasRetiredUserAgents(proxyBridge: EcoSyncedProxyBridgeSettings | undefined): boolean {
  return !!proxyBridge &&
    (Object.hasOwn(proxyBridge, "upstreamUserAgent") || Object.hasOwn(proxyBridge, "upstreamUserAgents"));
}

/** Whole-snapshot CAS must carry legacy data from the same remote account unchanged.
 * A local payload, including one from an older adapter, cannot opt into syncing it. */
function preserveRemoteRetiredSettings(
  payload: EcoSyncedSettingsPayload,
  previous?: EcoSyncedSettingsPayload | null,
): EcoSyncedSettingsPayload {
  const { asr: _legacyAsr, imageGeneration: _legacyDrawing, routeProfiles: _legacyModelPresets,
    subagentOrchestrations: _legacySubagentPresets, proxyBridge, ...current } = payload;
  const { upstreamUserAgent: _localUa, upstreamUserAgents: _localUas, ...currentBridge } = proxyBridge ?? {};
  const previousBridge = previous?.proxyBridge;
  return {
    ...current,
    ...(previous?.asr !== undefined ? { asr: previous.asr } : {}),
    ...(previous?.imageGeneration !== undefined ? { imageGeneration: previous.imageGeneration } : {}),
    ...(previous?.routeProfiles !== undefined ? { routeProfiles: previous.routeProfiles } : {}),
    ...(previous?.subagentOrchestrations !== undefined ? { subagentOrchestrations: previous.subagentOrchestrations } : {}),
    ...(proxyBridge !== undefined || hasRetiredUserAgents(previousBridge)
      ? {
          proxyBridge: {
            ...currentBridge,
            ...(previousBridge && Object.hasOwn(previousBridge, "upstreamUserAgent")
              ? { upstreamUserAgent: previousBridge.upstreamUserAgent }
              : {}),
            ...(previousBridge && Object.hasOwn(previousBridge, "upstreamUserAgents")
              ? { upstreamUserAgents: previousBridge.upstreamUserAgents }
              : {}),
          },
        }
      : {}),
  };
}

function isRetiredGatewayProxySecret(kind: string, key: string): boolean {
  return kind === "proxy" && key === ECO_PROXY_URL_SECRET;
}

function isRetiredSyncedSecret(kind: string, key: string): boolean {
  return kind === "image" || kind === "asr" || isRetiredGatewayProxySecret(kind, key);
}

function existingEncryptedSecret(row: UserSecretRow): EcoEncryptedSecretSnapshot | undefined {
  const kind = parseSecretKind(row.secret_kind);
  if (!kind) return undefined;
  return {
    secret_kind: kind,
    secret_key: row.secret_key,
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    key_version: row.key_version,
  };
}

/** Fill optional orchestration fields so older cloud payloads compare stably. */
export function normalizeEcoSyncedSettingsPayload(
  payload: EcoSyncedSettingsPayload,
): EcoSyncedSettingsPayload {
  const legacySelection = payload.workflow?.defaultOrchestrationSelection;
  let workflow = payload.workflow;
  if (legacySelection?.mainAgentConfigId && !legacySelection.mainModel) {
    const config = payload.mainAgentConfigs?.find((entry) => entry.id === legacySelection.mainAgentConfigId);
    const selectedModel =
      config?.modelRef ??
      (legacySelection.mainAgentConfigId === "__openai_official__"
        ? payload.workflow?.codexAuthModel
        : undefined);
    if (!selectedModel) {
      throw new Error(
        `云端默认模型引用已删除的主代理配置 ${legacySelection.mainAgentConfigId}，请先在原设备重新选择模型并同步。`,
      );
    }
    const matches = payload.candidateModels?.filter(
      (entry) => entry.providerId === selectedModel.providerId && entry.modelId === selectedModel.modelId,
    );
    if (!selectedModel.candidateModelId && matches && matches.length > 1) {
      throw new Error("云端旧模型引用匹配到多个端点，请在原设备重新选择具体候选后同步。");
    }
    const candidate = selectedModel.candidateModelId ? undefined : matches?.[0];
    const { mainAgentConfigId: _removed, ...restSelection } = legacySelection;
    workflow = {
      ...payload.workflow!,
      defaultOrchestrationSelection: {
        ...restSelection,
        mainModel: {
          ...selectedModel,
          ...(candidate?.id ? { candidateModelId: candidate.id } : {}),
        },
      },
    };
  }
  return {
    ...payload,
    ...(workflow ? { workflow } : {}),
    mainAgentConfigs: [],
    mainAgentPrompts: payload.mainAgentPrompts ?? [],
    agentTemplates: payload.agentTemplates ?? [],
    // For an authoritative v2 snapshot, omitted catalog data is not an empty replacement.
    ...(payload.providerCatalogVersion !== 2 || payload.candidateModels !== undefined
      ? { candidateModels: payload.candidateModels ?? [] }
      : {}),
    proxyBridge: normalizeEcoSyncedProxyBridgeSettings(payload.proxyBridge),
    ...(payload.git !== undefined ? { git: payload.git } : {}),
    ...(payload.personalization !== undefined ? { personalization: payload.personalization } : {}),
    ...(payload.packageScriptArgs !== undefined ? { packageScriptArgs: payload.packageScriptArgs } : {}),
    ...(payload.packageScriptPrefixes !== undefined
      ? { packageScriptPrefixes: payload.packageScriptPrefixes }
      : {}),
    // An absent SSH section is not an explicit deletion. Preserve this through
    // unrelated scoped writes (including the first settings write after roles).
    ...(payload.sshBookmarks !== undefined ? { sshBookmarks: payload.sshBookmarks } : {}),
  };
}

interface EcoEncryptedSecretSnapshot {
  secret_kind: EcoSecretKind;
  secret_key: string;
  ciphertext: string;
  nonce: string;
  key_version: number;
}

async function encryptSecretSnapshot(
  vaultKey: string,
  secrets: readonly EcoPlainSecret[],
): Promise<EcoEncryptedSecretSnapshot[]> {
  return Promise.all(
    secrets.map(async (secret) => {
      const sealed = await encryptSecretWithVaultKey(vaultKey, secret.value);
      return {
        secret_kind: secret.kind,
        secret_key: secret.key,
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        key_version: 1,
      };
    }),
  );
}

/** Atomically replace the account settings and complete encrypted-secret snapshot. */
export async function pushAccountConfigSnapshot(
  client: SupabaseClient,
  input: {
    payload: EcoSyncedSettingsPayload;
    expectedRevision?: number;
    secrets: readonly EcoEncryptedSecretSnapshot[];
    expectedUserId?: string;
    moriSubagentRoles?: { snapshot: MoriSubagentCloudSnapshot; expectedRevision?: number };
  },
): Promise<UserSettingsRow> {
  let accessToken: string | undefined;
  if (input.expectedUserId && typeof client.auth?.getSession === "function") {
    const { data, error } = await client.auth.getSession();
    if (error || data.session?.user.id !== input.expectedUserId || !data.session.access_token)
      throw new Error("The signed-in account changed during settings sync. Retry from the current account.");
    accessToken = data.session.access_token;
  }
  if (!accessToken && input.secrets.some((row) => isRetiredGatewayProxySecret(row.secret_kind, row.secret_key))) {
    throw new Error("Cannot preserve a legacy proxy without an account-bound session.");
  }
  if (!accessToken && hasRetiredUserAgents(input.payload.proxyBridge)) {
    throw new Error("Cannot preserve retired headers without an account-bound session.");
  }

  if (input.moriSubagentRoles && !accessToken) {
    throw new Error("Cannot sync SubAgents without an account-bound session.");
  }
  const payload = input.expectedUserId
    ? { ...input.payload, credentialInventory: await collectCredentialInventory(input.secrets) }
    : input.payload;
  const request = client.rpc(input.moriSubagentRoles
    ? "eco_replace_account_config_with_role_catalog" : "eco_replace_account_config", {
      p_payload: payload,
      p_expected_revision: input.expectedRevision ?? null,
      p_secrets: input.secrets,
      ...(input.moriSubagentRoles ? {
        p_subagent_roles_v2: input.moriSubagentRoles.snapshot,
        p_expected_role_revision: input.moriSubagentRoles.expectedRevision ?? null,
      } : {}),
    });
  // The RPC derives its owner from Authorization, not from the previous user_settings row.
  // Freeze it to the account whose opaque ciphertext this snapshot carries.
  const { data, error } = await (accessToken
    ? request.setHeader("Authorization", `Bearer ${accessToken}`)
    : request);
  if (error) {
    if (
      error.code === "PT409" ||
      error.code === "40001" ||
      error.message.includes(SETTINGS_SYNC_CONFLICT_CODE)
    ) {
      throw new SettingsSyncConflictError();
    }
    throw new Error(error.message);
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") {
    throw new Error("eco_replace_account_config returned no settings row.");
  }
  if (input.expectedUserId && (row as UserSettingsRow).user_id !== input.expectedUserId) {
    throw new Error("The settings snapshot belongs to a different account.");
  }
  return row as UserSettingsRow;
}

export async function pullUserSecrets(client: SupabaseClient, userId: string): Promise<UserSecretRow[]> {
  const query = client.from("user_secrets").select(SECRET_ROW_FIELDS, { count: "exact" }).eq("user_id", userId);
  const filtered = typeof query.or === "function"
    ? query.or(`secret_kind.neq.proxy,secret_key.neq.${ECO_PROXY_URL_SECRET}`)
    : query;
  const rows = typeof filtered.range === "function"
    ? await readCompleteSecretPages<UserSecretRow>(filtered.order("id"), userId)
    : await readLegacySecretRows<UserSecretRow>(filtered);
  return rows.filter(row => !isRetiredGatewayProxySecret(row.secret_kind, row.secret_key));
}

/** A destructive replacement never proceeds with an unverified/stale partial list. */
async function readCompleteSecretPages<T extends SecretRowMetadata>(
  query: { range(from: number, to: number): PromiseLike<{ data: unknown; error: unknown; count: number | null }> },
  userId: string,
): Promise<T[]> {
  const limit = 100;
  const rows: T[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  let expected: number | undefined;
  do {
    const { data, error, count } = await query.range(rows.length, rows.length + limit - 1);
    if (error) throw new SettingsSyncReadError(error);
    if (count === null || !Number.isSafeInteger(count) || count < 0 ||
      (expected !== undefined && expected !== count) || !Array.isArray(data)) {
      throw invalidDomainCredentials();
    }
    expected = count;
    if (rows.length + data.length > expected || (!data.length && rows.length < expected)) {
      throw invalidDomainCredentials();
    }
    for (const row of data as T[]) {
      const key = JSON.stringify([row?.secret_kind, row?.secret_key]);
      if (row?.user_id !== userId || !row.id || !row.secret_kind || !row.secret_key ||
          ids.has(row.id) || keys.has(key)) throw invalidDomainCredentials();
      ids.add(row.id);
      keys.add(key);
      rows.push(row);
    }
  } while (rows.length < expected);
  return rows;
}

async function readLegacySecretRows<T>(query: PromiseLike<{ data?: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new SettingsSyncReadError(error);
  return (data ?? []) as T[];
}

async function readSecretsForReplacement(client: SupabaseClient, userId: string): Promise<UserSecretRow[]> {
  let query = client.from("user_secrets").select(SECRET_ROW_FIELDS, { count: "exact" }).eq("user_id", userId);
  if (typeof query.order !== "function" || typeof query.range !== "function") throw invalidDomainCredentials();
  if (typeof client.auth?.getSession === "function" && typeof query.setHeader === "function") {
    const { data, error } = await client.auth.getSession();
    const session = data.session;
    if (error || session?.user.id !== userId || !session.access_token) {
      throw new SettingsSyncReadError(error);
    }
    // Every page must see the same account even if the app switches sessions.
    query = query.setHeader("Authorization", `Bearer ${session.access_token}`);
  }
  return readCompleteSecretPages<UserSecretRow>(query.order("id"), userId);
}

export async function upsertEncryptedSecret(
  client: SupabaseClient,
  input: {
    userId: string;
    kind: EcoSecretKind;
    key: string;
    vaultKey: string;
    plaintext: string;
  },
): Promise<UserSecretRow> {
  if (isRetiredGatewayProxySecret(input.kind, input.key)) {
    throw new Error("The legacy global gateway proxy no longer syncs.");
  }
  const sealed = await encryptSecretWithVaultKey(input.vaultKey, input.plaintext);
  const now = new Date().toISOString();
  const { data, error } = await client
    .from("user_secrets")
    .upsert(
      {
        user_id: input.userId,
        secret_kind: input.kind,
        secret_key: input.key,
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        key_version: 1,
        updated_at: now,
      },
      { onConflict: "user_id,secret_kind,secret_key" },
    )
    .select("id, user_id, secret_kind, secret_key, ciphertext, nonce, key_version, updated_at")
    .single();
  if (error || !data) {
    throw new Error(error?.message ?? "Failed to upsert user_secrets.");
  }
  return data as UserSecretRow;
}

export async function decryptUserSecrets(
  vaultKey: string,
  rows: readonly UserSecretRow[],
): Promise<{ secrets: EcoPlainSecret[]; skipped: number }> {
  const secrets: EcoPlainSecret[] = [];
  let attempted = 0;
  for (const row of rows) {
    if (isRetiredSyncedSecret(row.secret_kind, row.secret_key)) continue;
    const kind = parseSecretKind(row.secret_kind);
    if (!kind) {
      throw new SettingsSyncVaultDecryptError("The cloud snapshot has an unsupported credential kind. Nothing was applied.");
    }
    attempted += 1;
    try {
      const value = await decryptSecretWithVaultKey(vaultKey, row.ciphertext, row.nonce);
      secrets.push({ kind, key: row.secret_key, value });
    } catch {
      throw new SettingsSyncVaultDecryptError(
        `${SETTINGS_SYNC_VAULT_DECRYPT_CODE}: A cloud credential could not be decrypted. The settings snapshot was not applied.`,
      );
    }
  }
  if (attempted > 0 && secrets.length === 0) {
    throw new SettingsSyncVaultDecryptError();
  }
  return { secrets, skipped: 0 };
}

export async function markDeviceVaultSynced(
  client: SupabaseClient,
  deviceId: string,
  syncedAt = new Date().toISOString(),
): Promise<void> {
  const { error } = await client.rpc("eco_mark_device_vault_synced", {
    p_device_id: deviceId,
    p_synced_at: syncedAt,
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function listVaultSyncedDeviceIds(client: SupabaseClient): Promise<string[]> {
  const { data, error } = await client
    .from("devices_public")
    .select("id, vault_synced_at, disabled_at")
    .not("vault_synced_at", "is", null)
    .is("disabled_at", null);
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []).map((row) => (typeof row.id === "string" ? row.id : "")).filter(Boolean);
}

export type EcoSettingsSyncMode = "pull" | "push" | "reconcile";

export interface SyncAccountConfigResult {
  mode: EcoSettingsSyncMode;
  settingsPushed: boolean;
  settingsPulled: boolean;
  secretsPushed: number;
  secretsPulled: number;
  syncedAt: string;
  vaultKeyCreated: boolean;
  /**
   * Local and cloud both have settings and they differ.
   * reconcile mode refuses to overwrite either side — user must choose pull or push.
   */
  needsUserChoice?: boolean;
  /** Settings/secrets may already be on the cloud; devices.vault_synced_at update failed (often missing RPC). */
  vaultMarkFailed?: string;
  /** Cloud secret rows that could not be decrypted with the local vault_key (stale / other key). */
  secretsSkipped?: number;
  /** Role catalog is independent of account settings and does not mark secrets synced. */
  subagentRolesPulled?: boolean;
  subagentRolesPushed?: boolean;
  /** Pull requested but cloud has no user_settings row yet (nothing to apply). */
  cloudEmpty?: boolean;
}

export function isSparseEcoSyncedSettings(payload: EcoSyncedSettingsPayload): boolean {
  return (
    payload.providers.length === 0 &&
    !readSyncedAsrSystemPrompt(payload)?.trim() &&
    (payload.mainAgentPrompts?.length ?? 0) === 0 &&
    (payload.agentTemplates?.length ?? 0) === 0 &&
    (payload.candidateModels?.length ?? 0) === 0 &&
    (payload.sshBookmarks?.length ?? 0) === 0 &&
    !payload.proxyBridge?.integratedWebSearch?.enabled
  );
}

/**
 * Account settings/secrets sync.
 *
 * - pull: cloud → local only (never push). Overwrites local settings/secrets from cloud.
 * - push: local → cloud only (never pull first). Uses revision CAS for settings.
 * - reconcile (background): never silently clobber. Pull only if local is sparse;
 *   push only if cloud is empty; if both differ → needsUserChoice.
 */
export async function syncAccountConfig(input: {
  client: SupabaseClient;
  userId: string;
  deviceId: string;
  getVaultKey: () => string;
  saveVaultKey: (vaultKey: string) => void;
  hooks: SettingsSyncHooks;
  /** Check bootstrap eligibility only when ordinary settings/secrets actually need a push. */
  allowCreateVaultKey: boolean | (() => Promise<boolean>);
  mode: EcoSettingsSyncMode;
}): Promise<SyncAccountConfigResult> {
  const syncedAt = new Date().toISOString();
  let settingsPulled = false;
  let settingsPushed = false;
  let secretsPulled = 0;
  let secretsPushed = 0;
  let secretsSkipped = 0;
  let vaultKeyCreated = false;

  const localBefore = input.hooks.collectSettingsPayload();
  const collectRoles = input.hooks.collectMoriSubagentRoles;
  const applyRoles = input.hooks.applyMoriSubagentRoles;
  const syncRoles = Boolean(collectRoles && applyRoles);
  const [remote, remoteRoleCatalog] = await Promise.all([
    pullUserSettings(input.client, input.userId),
    syncRoles ? pullUserSubagentRoleCatalog(input.client, input.userId) : null,
  ]);
  const remotePayload = remote && isEcoSyncedSettingsPayload(remote.payload) ? remote.payload : null;
  const cloudRoles = syncRoles ? readCloudMoriSubagentRoles(remoteRoleCatalog, remote) : null;

  if (remote && !remotePayload && !isMoriRolesOnlySettings(remote.payload)) {
    throw new Error("Cloud user_settings payload is invalid or uses an unsupported version.");
  }

  const withoutLegacyRoles = ({ agentTemplates: _legacy, ...payload }: EcoSyncedSettingsPayload) => payload;
  const localComparable = syncRoles ? withoutLegacyRoles(localBefore) : localBefore;
  const remoteComparable = remotePayload && (syncRoles ? withoutLegacyRoles(remotePayload) : remotePayload);
  const settingsDomains = ECO_SETTINGS_SYNC_DOMAINS.filter(domain => domain !== "agentLibrary");
  // Compare the actual domain values, not empty SSH arrays, default Git
  // structs or the presence of a modern provider-catalog version marker.
  const defaultLocal = syncRoles && settingsDomains.every(domain => isDomainEmptyInLocal(localComparable, domain));
  const sparseLocal = syncRoles ? defaultLocal : isSparseEcoSyncedSettings(localComparable);
  const reconciling = input.mode === "reconcile";
  const settingsDiffer = Boolean(reconciling && remoteComparable &&
    (syncRoles ? settingsDomains.some(domain => !domainPayloadEqual(localComparable, remoteComparable, domain))
      : !ecoSyncedSettingsPayloadEqual(localComparable, remoteComparable)));
  const needsUserChoice = settingsDiffer && !sparseLocal;

  let vaultKey = input.getVaultKey().trim();
  const settingsShouldBePulled = Boolean(remotePayload &&
    (input.mode === "pull" || (reconciling && sparseLocal && (!syncRoles || settingsDiffer))));
  // A secret snapshot is replacement data. During reconcile, apply it only as
  // part of the same sparse-local bootstrap so an older cloud snapshot cannot
  // silently delete a local-only key when the non-secret settings already match.
  const secretsShouldBePulled = Boolean(remotePayload && (input.mode === "pull" || settingsShouldBePulled));
  const plainLocalRoles = syncRoles && collectRoles ? localMoriSubagentCloudSnapshot(collectRoles()) : null;
  const roleDataExists = Boolean(cloudRoles || plainLocalRoles?.roles.length || plainLocalRoles?.retiredIds.length);
  const snapshotShouldBePushed = input.mode === "push" || (reconciling && !remotePayload &&
    (!roleDataExists || !defaultLocal));

  let subagentRolesPulled = false;
  let subagentRolesPushed = false;
  // Roles are mergeable, unlike the replacement-style settings/secrets. Reconcile
  // them even when ordinary settings match, need an explicit choice, or the
  // device hasn't unlocked its vault. Only an explicit full push replaces
  // the settings/secrets and role snapshot together in one transaction.
  if (reconciling && plainLocalRoles && applyRoles) {
    const merged = localMoriSubagentCloudSnapshot(mergeMoriSubagentCloudSnapshots(plainLocalRoles, cloudRoles));
    if ((merged.roles.length || merged.retiredIds.length) &&
        (!remoteRoleCatalog || JSON.stringify(merged) !== JSON.stringify(cloudRoles))) {
      await pushMoriSubagentRoleSnapshot(input.client, input.userId, merged, remoteRoleCatalog?.revision);
      subagentRolesPushed = true;
    }
    if (JSON.stringify(merged) !== JSON.stringify(plainLocalRoles)) {
      await applyRoles(merged);
      subagentRolesPulled = true;
    }
  }
  if (needsUserChoice) {
    return { mode: input.mode, settingsPushed, settingsPulled, secretsPushed, secretsPulled,
      syncedAt, vaultKeyCreated, needsUserChoice: true, subagentRolesPulled, subagentRolesPushed };
  }

  if (snapshotShouldBePushed) input.hooks.assertLocalSecretsReadableForPush?.();

  if (!vaultKey && snapshotShouldBePushed &&
      (typeof input.allowCreateVaultKey === "function" ? await input.allowCreateVaultKey() : input.allowCreateVaultKey)) {
    const ensured = await ensureLocalVaultKey(input.getVaultKey, input.saveVaultKey);
    vaultKey = ensured.vaultKey;
    vaultKeyCreated = ensured.created;
  }
  if (!vaultKey && (settingsShouldBePulled || secretsShouldBePulled || snapshotShouldBePushed)) {
    throw new SettingsSyncVaultRequiredError();
  }

  if (vaultKey && secretsShouldBePulled) {
    const preserveSsh = remotePayload?.sshBookmarks === undefined;
    const secretRows = (await pullUserSecrets(input.client, input.userId)).filter(
      row => !preserveSsh || row.secret_kind !== "ssh",
    );
    if (remotePayload) for (const domain of VAULT_SYNC_DOMAINS) {
      if (domain !== "sshBookmarks" || !preserveSsh) {
        await assertCredentialInventory(remotePayload, domain, secretRows);
      }
    }
    // Decrypt first so a bad vault key cannot partially apply settings without secrets.
    const plain = await decryptUserSecrets(vaultKey, secretRows);
    if (settingsShouldBePulled && remotePayload && input.hooks.applyCatalogBatch) {
      await input.hooks.applyCatalogBatch(activeSettingsPayload(remotePayload), plain.secrets);
      settingsPulled = true;
    } else {
      if (settingsShouldBePulled && remotePayload) {
        await input.hooks.applySettingsPayload(activeSettingsPayload(remotePayload));
        settingsPulled = true;
      }
      await input.hooks.applyPlainSecrets(plain.secrets, { preserveSsh });
    }
    secretsPulled = plain.secrets.length;
    secretsSkipped += plain.skipped;
  } else if (vaultKey && settingsShouldBePulled && remotePayload) {
    // Settings-only pull path (no secret rows / secrets not requested).
    await input.hooks.applySettingsPayload(activeSettingsPayload(remotePayload));
    settingsPulled = true;
  }

  if (input.mode === "pull" && applyRoles && cloudRoles) {
    await applyRoles(cloudRoles);
    subagentRolesPulled = true;
  }

  if (snapshotShouldBePushed && vaultKey) {
    const collectedPayload = preserveRemoteRetiredSettings(input.hooks.collectSettingsPayload(), remotePayload);
    const localPayload = syncRoles ? withoutLegacyRoles(collectedPayload) : collectedPayload;
    const pushedRoles = input.mode === "push" && syncRoles && collectRoles
      ? localMoriSubagentCloudSnapshot(mergeMoriSubagentCloudSnapshots(localMoriSubagentCloudSnapshot(collectRoles()), cloudRoles))
      : undefined;
    const secrets = input.hooks
      .collectPlainSecrets()
      .filter((secret) => !isRetiredSyncedSecret(secret.kind, secret.key) && secret.value.trim());
    // Preserve existing retired ciphertext even if it cannot be decrypted by this device.
    const remoteSecrets = await readSecretsForReplacement(input.client, input.userId);
    const retained = remoteSecrets.flatMap((row) => {
      const encrypted = isRetiredSyncedSecret(row.secret_kind, row.secret_key)
        ? existingEncryptedSecret(row)
        : undefined;
      return encrypted ? [encrypted] : [];
    });
    const encryptedSecrets = [...(await encryptSecretSnapshot(vaultKey, secrets)), ...retained];
    await pushAccountConfigSnapshot(input.client, {
      payload: localPayload,
      expectedUserId: input.userId,
      ...(remote ? { expectedRevision: remote.revision } : {}),
      secrets: encryptedSecrets,
      ...(pushedRoles ? { moriSubagentRoles: {
        snapshot: pushedRoles, ...(remoteRoleCatalog && { expectedRevision: remoteRoleCatalog.revision }),
      } } : {}),
    });
    // Apply only after both revisions commit. A racing writer cannot make
    // remote changes appear as locally committed.
    if (pushedRoles && applyRoles) {
      await applyRoles(pushedRoles);
      subagentRolesPushed = true;
      subagentRolesPulled = Boolean(plainLocalRoles && JSON.stringify(pushedRoles) !== JSON.stringify(plainLocalRoles));
    }
    settingsPushed = true;
    secretsPushed = secrets.length;
  }

  if (
    vaultKey &&
    (settingsPushed || secretsPushed > 0 || vaultKeyCreated || secretsPulled > 0 || settingsPulled)
  ) {
    await markDeviceVaultSynced(input.client, input.deviceId, syncedAt);
  }

  return {
    mode: input.mode,
    settingsPushed,
    settingsPulled, subagentRolesPulled, subagentRolesPushed,
    secretsPushed,
    secretsPulled,
    syncedAt,
    vaultKeyCreated,
    ...(secretsSkipped > 0 ? { secretsSkipped } : {}),
    ...(input.mode === "pull" && !remotePayload && !subagentRolesPulled ? { cloudEmpty: true } : {}),
  };
}

/** Encrypt/decrypt roundtrip helper for unit tests. */
export async function encryptDecryptSecretRoundtrip(vaultKey: string, plaintext: string): Promise<string> {
  const sealed = await encryptSecretWithVaultKey(vaultKey, plaintext);
  return decryptSecretWithVaultKey(vaultKey, sealed.ciphertext, sealed.nonce);
}

function parseSecretKind(value: string): EcoSecretKind | null {
  if (
    value === "provider" ||
    value === "provider-proxy" ||
    value === "asr" ||
    value === "image" ||
    value === "workflow" ||
    value === "proxy" ||
    value === "ssh"
  ) {
    return value;
  }
  return null;
}

export type EcoSettingsSyncDomain =
  | "providers"
  | "proxyBridge"
  | "asr"
  | "imageGeneration"
  | "defaultAgent"
  | "orchestration"
  | "agentLibrary"
  | "git"
  | "packageScriptArgs"
  | "sshBookmarks"
  | "personalization";

export const ECO_SETTINGS_SYNC_DOMAINS: readonly EcoSettingsSyncDomain[] = [
  "providers",
  "proxyBridge",
  "asr",
  "orchestration",
  "agentLibrary",
  "git",
  "packageScriptArgs",
  "sshBookmarks",
  "personalization",
];

/** Grok API key only; workflow JSON is local-only. */
export function isSecretsOnlySyncDomain(domain: EcoSettingsSyncDomain): boolean {
  return domain === "defaultAgent";
}

/** User-created agent templates only; built-in / derived catalog entries stay local. */
export function syncableAgentTemplates(templates: readonly AgentTemplate[] | undefined): AgentTemplate[] {
  return (templates ?? []).filter(
    (template) =>
      !isRetiredMoriTemplateId(template.id) && !template.builtIn &&
      template.source !== "built_in" &&
      template.source !== "derived" &&
      (template.source === "user" || template.source === undefined),
  );
}

export type EcoDomainSyncUnavailableState = "requires_server_update" | "invalid_snapshot" | "read_failed";
export type EcoDomainSyncState =
  "synced" | "dirty" | "never_synced" | "cloud_empty" | "needs_vault" | EcoDomainSyncUnavailableState;

export interface EcoDomainSyncStatusEntry {
  domain: EcoSettingsSyncDomain;
  state: EcoDomainSyncState;
  summary?: string;
  lastSyncedAt?: string;
}

export function secretKindsForDomain(domain: EcoSettingsSyncDomain): readonly EcoSecretKind[] {
  switch (domain) {
    case "providers":
      return ["provider", "provider-proxy", "workflow"];
    case "asr":
    case "imageGeneration":
      return [];
    case "defaultAgent":
      return ["workflow"];
    case "proxyBridge":
      return ["proxy"];
    case "orchestration":
      return [];
    case "agentLibrary":
      return [];
    case "git":
      return [];
    case "packageScriptArgs":
      return [];
    case "sshBookmarks":
      return ["ssh"];
    case "personalization":
      return [];
  }
}

/** Domain selection is based on row metadata, before inspecting ciphertext. */
function isSecretForDomain(kind: string, key: string, domain: EcoSettingsSyncDomain): boolean {
  switch (domain) {
    case "providers":
      return kind === "provider" || kind === "provider-proxy" ||
        (kind === "workflow" && key === ECO_GROK_API_KEYS_SECRET);
    case "defaultAgent":
      return kind === "workflow" && key === ECO_WORKFLOW_GROK_API_KEY_SECRET;
    case "proxyBridge":
      return kind === "proxy" && key === ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET;
    case "sshBookmarks":
      return kind === "ssh";
    default:
      return false;
  }
}

export function filterSecretsForDomain(
  secrets: readonly EcoPlainSecret[],
  domain: EcoSettingsSyncDomain,
): EcoPlainSecret[] {
  return secrets.filter(({ kind, key }) => isSecretForDomain(kind, key, domain));
}

const VAULT_SYNC_DOMAINS = ["providers", "defaultAgent", "proxyBridge", "sshBookmarks"] as const;
type VaultSyncDomain = (typeof VAULT_SYNC_DOMAINS)[number];
type CredentialKey = { secret_kind: string; secret_key: string };

async function domainCredentialFingerprint(domain: EcoSettingsSyncDomain, rows: readonly CredentialKey[]): Promise<string> {
  const keys = rows.filter(row => isSecretForDomain(row.secret_kind, row.secret_key, domain))
    .map(row => JSON.stringify([row.secret_kind, row.secret_key])).sort();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(keys)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function collectCredentialInventory(rows: readonly CredentialKey[]): Promise<NonNullable<EcoSyncedSettingsPayload["credentialInventory"]>> {
  const checksums = await Promise.all(VAULT_SYNC_DOMAINS.map(async (domain) =>
    [domain, await domainCredentialFingerprint(domain, rows)] as const));
  return { version: 1, domains: Object.fromEntries(checksums) as Record<VaultSyncDomain, string> };
}

async function assertCredentialInventory(
  payload: EcoSyncedSettingsPayload, domain: EcoSettingsSyncDomain, rows: readonly CredentialKey[],
): Promise<void> {
  const inventory = payload.credentialInventory;
  if (inventory === undefined) return; // Legacy writers define tombstones by a complete row enumeration.
  const expected = inventory && inventory.version === 1 ? inventory.domains?.[domain as VaultSyncDomain] : undefined;
  if (typeof expected !== "string" || expected !== await domainCredentialFingerprint(domain, rows))
    throw invalidDomainCredentials();
}

type SecretRowMetadata = Omit<UserSecretRow, "ciphertext" | "nonce">;
const SECRET_ROW_METADATA_FIELDS = "id, user_id, secret_kind, secret_key, key_version, updated_at";
const SECRET_ROW_FIELDS = `${SECRET_ROW_METADATA_FIELDS}, ciphertext, nonce`;

function invalidDomainCredentials(): SettingsSyncInvalidCredentialSnapshotError {
  return new SettingsSyncInvalidCredentialSnapshotError();
}

function selectDomainSecretMetadata<T extends SecretRowMetadata>(
  rows: readonly T[],
  payload: EcoSyncedSettingsPayload,
  userId: string,
  domain: EcoSettingsSyncDomain,
): T[] {
  const selected = rows.filter(row => isSecretForDomain(row.secret_kind, row.secret_key, domain));
  const providerIds = domain === "providers" ? new Set(payload.providers.map(provider => provider.id)) : undefined;
  const sshKeys = domain === "sshBookmarks" ? new Set((payload.sshBookmarks ?? []).flatMap(bookmark =>
    bookmark.authType === "password" ? [sshBookmarkSecretPasswordKey(bookmark.id)]
      : bookmark.authType === "key" && bookmark.keySource === "stored" ? [sshBookmarkSecretKeyKey(bookmark.id)] : [],
  )) : undefined;
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  for (const row of selected) {
    const pair = `${row.secret_kind}:${row.secret_key}`;
    if (row.user_id !== userId || row.key_version !== 1 || !row.id || !row.secret_key ||
      seenIds.has(row.id) || seenKeys.has(pair) ||
      (providerIds && (row.secret_kind === "provider" || row.secret_kind === "provider-proxy") && !providerIds.has(row.secret_key)) ||
      (sshKeys && !sshKeys.has(row.secret_key))) throw invalidDomainCredentials();
    seenIds.add(row.id);
    seenKeys.add(pair);
  }
  return selected;
}

async function pullDomainSecretRows(
  client: SupabaseClient, userId: string, payload: EcoSyncedSettingsPayload, domain: EcoSettingsSyncDomain,
): Promise<UserSecretRow[]> {
  const kinds = secretKindsForDomain(domain);
  const initial = client.from("user_secrets").select(SECRET_ROW_METADATA_FIELDS, { count: "exact" }).eq("user_id", userId);
  // Production PostgREST supports a server-side kind filter and stable pagination. Keep
  // the local allow-list too, so a compatibility adapter cannot widen the requested scope.
  const filtered = typeof initial.in === "function" ? initial.in("secret_kind", [...kinds]) : initial;
  const query = typeof filtered.or === "function"
    ? filtered.or(`secret_kind.neq.proxy,secret_key.neq.${ECO_PROXY_URL_SECRET}`) : filtered;
  const metadata = typeof query.order === "function" && typeof query.range === "function"
    ? await readCompleteSecretPages<SecretRowMetadata>(query.order("id"), userId)
    : await readLegacySecretRows<SecretRowMetadata>(query);
  const expected = selectDomainSecretMetadata(metadata, payload, userId, domain);
  await assertCredentialInventory(payload, domain, expected);
  if (!expected.length) return [];

  const encryptedRows: UserSecretRow[] = [];
  const batchSize = 50;
  for (let i = 0; i < expected.length; i += batchSize) {
    const batch = expected.slice(i, i + batchSize);
    const ids = new Set(batch.map(row => row.id));
    const cipherQuery = client.from("user_secrets").select(SECRET_ROW_FIELDS).eq("user_id", userId);
    const { data, error } = await (typeof cipherQuery.in === "function"
      ? cipherQuery.in("id", [...ids]) : cipherQuery);
    if (error) throw new SettingsSyncReadError(error);
    const found = ((data ?? []) as UserSecretRow[]).filter(row => ids.has(row.id));
    const byId = new Map(found.map(row => [row.id, row]));
    if (found.length !== batch.length || byId.size !== batch.length) throw invalidDomainCredentials();
    for (const meta of batch) {
      const row = byId.get(meta.id);
      if (!row || row.user_id !== userId || row.secret_kind !== meta.secret_kind ||
          row.secret_key !== meta.secret_key || row.key_version !== meta.key_version ||
          row.updated_at !== meta.updated_at) throw invalidDomainCredentials();
      encryptedRows.push(row);
    }
  }
  return encryptedRows;
}

/** Explicit, desktop-only diagnostic. No catalog apply, vault replacement, or cloud write. */
export async function diagnoseVaultCredentialsForDomain(input: {
  client: SupabaseClient; userId: string; vaultKey: string; domain: VaultCredentialCheckDomain;
}): Promise<VaultCredentialCheckResult> {
  const { client, userId, vaultKey, domain } = input;
  const empty: VaultCredentialCheckResult = { domain, checked: 0, failures: [] };
  const before = await pullUserSettings(client, userId);
  if (!before || before.user_id !== userId || !isEcoSyncedSettingsPayload(before.payload)) return { ...empty, unavailable: true };
  const payload = before.payload;
  try {
    const rows = await pullDomainSecretRows(client, userId, payload, domain);
    const failures: VaultCredentialCheckResult["failures"] = [];
    for (const row of rows) {
      try {
        await decryptUserSecrets(vaultKey, [row]);
      } catch (error) {
        if (!(error instanceof SettingsSyncVaultDecryptError)) throw error;
        let label = "";
        let kind: VaultCredentialCheckKind;
        if (row.secret_kind === "workflow") {
          kind = "grokKeys";
        } else if (domain === "providers") {
          label = payload.providers.find(provider => provider.id === row.secret_key)?.name ?? "";
          kind = row.secret_kind === "provider-proxy" ? "providerProxy" : "providerKey";
        } else {
          const bookmark = payload.sshBookmarks?.find(entry =>
            [sshBookmarkSecretPasswordKey(entry.id), sshBookmarkSecretKeyKey(entry.id)].includes(row.secret_key));
          label = bookmark?.name ?? "";
          kind = row.secret_key.startsWith("ssh_password:") ? "sshPassword" : "sshPrivateKey";
        }
        failures.push({ label: label.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ").trim().slice(0, 96), kind });
      }
    }
    const latest = await pullUserSettings(client, userId);
    if (!latest || latest.user_id !== userId || latest.revision !== before.revision) return { ...empty, unavailable: true };
    return { domain, checked: rows.length, failures };
  } catch (error) {
    if (error instanceof SettingsSyncInvalidCredentialSnapshotError) return { ...empty, unavailable: true };
    throw error;
  }
}

export function mergeDomainSecrets(
  cloudSecrets: readonly EcoPlainSecret[],
  localSecrets: readonly EcoPlainSecret[],
  domain: EcoSettingsSyncDomain,
): EcoPlainSecret[] {
  const replaced = new Set(
    filterSecretsForDomain(cloudSecrets, domain).map((secret) => `${secret.kind}:${secret.key}`),
  );
  const retained = cloudSecrets.filter(
    (secret) => !isRetiredSyncedSecret(secret.kind, secret.key) && !replaced.has(`${secret.kind}:${secret.key}`),
  );
  const domainLocal = filterSecretsForDomain(localSecrets, domain);
  return [...retained, ...domainLocal];
}

export function extractDomainPayloadSlice(
  payload: EcoSyncedSettingsPayload,
  domain: EcoSettingsSyncDomain,
): unknown {
  const normalized = normalizeEcoSyncedSettingsPayload(payload);
  switch (domain) {
    case "providers":
      return {
        ...(normalized.providerCatalogVersion
          ? { providerCatalogVersion: normalized.providerCatalogVersion }
          : {}),
        providers: normalized.providers,
        candidateModels: normalized.candidateModels,
      };
    case "proxyBridge":
      return normalized.proxyBridge ?? {};
    case "asr":
      return readSyncedAsrSystemPrompt(normalized);
    case "imageGeneration":
      return undefined;
    case "defaultAgent":
      return normalized.workflow ?? {};
    case "orchestration":
      return {
        mainAgentPrompts: normalized.mainAgentPrompts,
      };
    case "agentLibrary":
      return {
        agentTemplates: syncableAgentTemplates(normalized.agentTemplates),
      };
    case "git":
      return normalized.git ?? {};
    case "personalization":
      return normalized.personalization ?? {};
    case "packageScriptArgs":
      return {
        args: normalized.packageScriptArgs ?? {},
        prefixes: normalized.packageScriptPrefixes ?? {},
      };
    case "sshBookmarks":
      return normalized.sshBookmarks ?? [];
  }
}

export function mergeDomainIntoPayload(
  base: EcoSyncedSettingsPayload,
  domainSource: EcoSyncedSettingsPayload,
  domain: EcoSettingsSyncDomain,
): EcoSyncedSettingsPayload {
  const normalizedBase = normalizeEcoSyncedSettingsPayload(base);
  const normalizedSource = normalizeEcoSyncedSettingsPayload(domainSource);
  switch (domain) {
    case "providers": {
      const {
        providerCatalogVersion: _oldVersion,
        candidateModels: _oldCandidates,
        routeProfiles: _oldRoutes,
        ...rest
      } = normalizedBase;
      return {
        ...rest,
        ...(normalizedSource.providerCatalogVersion
          ? { providerCatalogVersion: normalizedSource.providerCatalogVersion }
          : {}),
        providers: normalizedSource.providers,
        ...(normalizedSource.candidateModels !== undefined
          ? { candidateModels: normalizedSource.candidateModels }
          : {}),
      };
    }
    case "proxyBridge":
      return {
        ...normalizedBase,
        proxyBridge: normalizedSource.proxyBridge ?? {},
      };
    case "asr": {
      const asrPrompt = readSyncedAsrSystemPrompt(normalizedSource);
      return asrPrompt === undefined ? normalizedBase : { ...normalizedBase, asrPrompt };
    }
    case "imageGeneration":
      throw new Error("创意绘画设置仅保存在本机，已停止云同步。");
    case "defaultAgent":
      return {
        ...normalizedBase,
        ...(normalizedSource.workflow !== undefined ? { workflow: normalizedSource.workflow } : {}),
      };
    case "orchestration":
      return {
        ...normalizedBase,
        mainAgentPrompts: normalizedSource.mainAgentPrompts ?? [],
      };
    case "agentLibrary":
      return {
        ...normalizedBase,
        agentTemplates: syncableAgentTemplates(normalizedSource.agentTemplates),
      };
    case "git":
      return {
        ...normalizedBase,
        ...(normalizedSource.git !== undefined ? { git: normalizedSource.git } : {}),
      };
    case "personalization":
      return {
        ...normalizedBase,
        ...(normalizedSource.personalization !== undefined
          ? { personalization: normalizedSource.personalization }
          : {}),
      };
    case "packageScriptArgs":
      return {
        ...normalizedBase,
        ...(normalizedSource.packageScriptArgs !== undefined
          ? { packageScriptArgs: normalizedSource.packageScriptArgs }
          : {}),
        ...(normalizedSource.packageScriptPrefixes !== undefined
          ? { packageScriptPrefixes: normalizedSource.packageScriptPrefixes }
          : {}),
      };
    case "sshBookmarks":
      return {
        ...normalizedBase,
        sshBookmarks: normalizedSource.sshBookmarks ?? [],
      };
  }
}

export function domainPayloadEqual(
  local: EcoSyncedSettingsPayload,
  remote: EcoSyncedSettingsPayload,
  domain: EcoSettingsSyncDomain,
): boolean {
  return (
    JSON.stringify(canonicalizeDomainPayloadSlice(domain, extractDomainPayloadSlice(local, domain))) ===
    JSON.stringify(canonicalizeDomainPayloadSlice(domain, extractDomainPayloadSlice(remote, domain)))
  );
}

function isUserOwnedSyncSource(source: string | undefined): boolean {
  return source === "user" || source === undefined;
}

function sortById<T extends { id?: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => (left.id ?? "").localeCompare(right.id ?? ""));
}

function stripUpdatedAt<T extends { updatedAt?: string }>(row: T): Omit<T, "updatedAt"> {
  const { updatedAt: _omit, ...rest } = row;
  return rest;
}

function sortRecordKeys(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.keys(record)
      .sort((left, right) => left.localeCompare(right))
      .map((key) => [key, record[key]!]),
  );
}

function isGitSyncSliceEmpty(git: unknown): boolean {
  return JSON.stringify(normalizeGitSettingsSnapshot(git)) === JSON.stringify(defaultGitSettings());
}

function isDefaultAgentSliceEmpty(workflow: unknown): boolean {
  if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)) {
    return true;
  }
  return Object.keys(workflow as Record<string, unknown>).length === 0;
}

export function canonicalizeDomainPayloadSlice(domain: EcoSettingsSyncDomain, slice: unknown): unknown {
  if (slice == null) {
    return slice;
  }

  switch (domain) {
    case "providers": {
      const record = slice as {
        providers?: EcoSyncedSettingsPayload["providers"];
        candidateModels?: CandidateModelInput[];
      };
      return {
        providers: sortById(record.providers ?? []),
        candidateModels: sortById(record.candidateModels ?? []),
      };
    }
    case "proxyBridge": {
      return normalizeEcoSyncedProxyBridgeSettings(slice);
    }
    case "asr":
      return typeof slice === "string" ? slice : undefined;
    case "imageGeneration":
      return undefined;
    case "defaultAgent": {
      const record = { ...(slice as Record<string, unknown>) };
      delete record.acpGrokApiKey;
      delete record.acpCursorApiKey;
      return record;
    }
    case "orchestration": {
      const record = slice as {
        mainAgentPrompts?: MainAgentPromptResource[];
      };
      return {
        mainAgentPrompts: sortById(
          (record.mainAgentPrompts ?? [])
            .filter((row) => isUserOwnedSyncSource(row.source))
            .map((row) => stripUpdatedAt(row)),
        ),
      };
    }
    case "agentLibrary": {
      const record = slice as { agentTemplates?: AgentTemplate[] };
      return {
        agentTemplates: sortById(
          syncableAgentTemplates(record.agentTemplates).map((row) => stripUpdatedAt(row)),
        ),
      };
    }
    case "git":
      return normalizeGitSettingsSnapshot(slice);
    case "personalization":
      return normalizePersonalizationSettingsSnapshot(slice);
    case "packageScriptArgs": {
      const record = slice as {
        args?: Record<string, Record<string, string>>;
        prefixes?: Record<string, Record<string, string>>;
      };
      const sortWorkspaces = (record: Record<string, Record<string, string>> | undefined) => {
        const sorted: Record<string, Record<string, string>> = {};
        for (const workspacePath of Object.keys(record ?? {}).sort((left, right) =>
          left.localeCompare(right),
        )) {
          sorted[workspacePath] = sortRecordKeys(record?.[workspacePath] ?? {});
        }
        return sorted;
      };
      return {
        args: sortWorkspaces(record.args),
        prefixes: sortWorkspaces(record.prefixes),
      };
    }
    case "sshBookmarks": {
      const record = slice as { bookmarks?: EcoSyncedSshBookmark[] } | EcoSyncedSshBookmark[];
      const bookmarks = Array.isArray(record)
        ? record
        : Array.isArray(record.bookmarks)
          ? record.bookmarks
          : [];
      return sortById(bookmarks);
    }
  }
}

function isDomainSliceEmpty(domain: EcoSettingsSyncDomain, slice: unknown): boolean {
  switch (domain) {
    case "providers": {
      const record = slice as {
        providers?: unknown[];
        candidateModels?: unknown[];
      };
      return (
        (record.providers?.length ?? 0) === 0 &&
        (record.candidateModels?.length ?? 0) === 0
      );
    }
    case "proxyBridge": {
      const record = normalizeEcoSyncedProxyBridgeSettings(slice);
      return record.integratedWebSearch?.enabled !== true;
    }
    case "asr":
      return typeof slice !== "string" || !slice.trim();
    case "imageGeneration":
      return true;
    case "defaultAgent":
      return isDefaultAgentSliceEmpty(slice);
    case "orchestration": {
      const canonical = canonicalizeDomainPayloadSlice(domain, slice) as {
        mainAgentPrompts: unknown[];
      };
      return canonical.mainAgentPrompts.length === 0;
    }
    case "agentLibrary":
      return (
        (canonicalizeDomainPayloadSlice(domain, slice) as { agentTemplates: unknown[] }).agentTemplates
          .length === 0
      );
    case "git":
      return isGitSyncSliceEmpty(slice);
    case "personalization":
      return !(normalizePersonalizationSettingsSnapshot(slice).globalRules ?? "").trim();
    case "packageScriptArgs": {
      const record = slice as { args?: Record<string, unknown>; prefixes?: Record<string, unknown> };
      return Object.keys(record.args ?? {}).length === 0 && Object.keys(record.prefixes ?? {}).length === 0;
    }
    case "sshBookmarks":
      return ((slice as EcoSyncedSshBookmark[]).length ?? 0) === 0;
  }
}

function isDomainEmptyInLocal(local: EcoSyncedSettingsPayload, domain: EcoSettingsSyncDomain): boolean {
  return isDomainSliceEmpty(domain, extractDomainPayloadSlice(local, domain));
}

export function domainSecretsEqual(
  localSecrets: readonly EcoPlainSecret[],
  remoteSecrets: readonly EcoPlainSecret[],
  domain: EcoSettingsSyncDomain,
): boolean {
  const left = filterSecretsForDomain(localSecrets, domain)
    .map((secret) => ({ kind: secret.kind, key: secret.key, value: secret.value }))
    .sort((a, b) => `${a.kind}:${a.key}`.localeCompare(`${b.kind}:${b.key}`));
  const right = filterSecretsForDomain(remoteSecrets, domain)
    .map((secret) => ({ kind: secret.kind, key: secret.key, value: secret.value }))
    .sort((a, b) => `${a.kind}:${a.key}`.localeCompare(`${b.kind}:${b.key}`));
  return JSON.stringify(left) === JSON.stringify(right);
}

export function isDomainEmptyInCloud(
  remote: EcoSyncedSettingsPayload | null,
  domain: EcoSettingsSyncDomain,
): boolean {
  if (!remote) {
    return true;
  }
  return isDomainSliceEmpty(domain, extractDomainPayloadSlice(remote, domain));
}

export function buildDomainSyncSummary(
  payload: EcoSyncedSettingsPayload,
  domain: EcoSettingsSyncDomain,
): string {
  const normalized = normalizeEcoSyncedSettingsPayload(payload);
  switch (domain) {
    case "providers": {
      const count = normalized.providers.length;
      if (count === 0) {
        return "";
      }
      const names = normalized.providers.slice(0, 3).map((provider) => provider.name);
      const suffix = count > 3 ? ` +${count - 3}` : "";
      return `${count} · ${names.join(", ")}${suffix}`;
    }
    case "proxyBridge": {
      const record = normalizeEcoSyncedProxyBridgeSettings(normalized.proxyBridge);
      return record.integratedWebSearch?.enabled ? "search" : "";
    }
    case "asr":
      return readSyncedAsrSystemPrompt(normalized)?.trim() ? "1" : "";
    case "imageGeneration":
      return "";
    case "defaultAgent":
      return normalized.workflow?.defaultCoreKind ? "1" : "";
    case "orchestration": {
      const count = normalized.mainAgentPrompts?.length ?? 0;
      return count > 0 ? String(count) : "";
    }
    case "agentLibrary": {
      const count = syncableAgentTemplates(normalized.agentTemplates).length;
      return count > 0 ? String(count) : "";
    }
    case "git": {
      const git = normalized.git;
      if (!git) {
        return "";
      }
      const parts: string[] = [];
      if (git.commitMessageInstructions?.trim()) {
        parts.push("instructions");
      }
      return parts.join(" · ");
    }
    case "packageScriptArgs": {
      const argsByWorkspace = normalized.packageScriptArgs ?? {};
      const prefixesByWorkspace = normalized.packageScriptPrefixes ?? {};
      const workspaceCount = new Set([...Object.keys(argsByWorkspace), ...Object.keys(prefixesByWorkspace)])
        .size;
      if (workspaceCount === 0) {
        return "";
      }
      const scriptCount =
        Object.values(argsByWorkspace).reduce((total, scripts) => total + Object.keys(scripts).length, 0) +
        Object.values(prefixesByWorkspace).reduce((total, scripts) => total + Object.keys(scripts).length, 0);
      return `${workspaceCount} · ${scriptCount}`;
    }
    case "sshBookmarks": {
      const count = normalized.sshBookmarks?.length ?? 0;
      return count > 0 ? String(count) : "";
    }
    case "personalization":
      return normalized.personalization?.globalRules?.trim() ? "rules" : "";
  }
}

export interface DomainSettingsSyncHooks extends SettingsSyncHooks {
  collectAsrSystemPrompt?: () => string;
  applyAsrSystemPrompt?: (prompt: string) => void | Promise<void>;
  applyDomainPlainSecrets: (secrets: EcoPlainSecret[], domain: EcoSettingsSyncDomain) => void | Promise<void>;
}

export interface SyncAccountConfigDomainResult extends SyncAccountConfigResult {
  domain: EcoSettingsSyncDomain;
}

/**
 * Pull or push a single settings domain. Cloud storage remains one payload; push merges the domain slice.
 */
export async function syncAccountConfigDomain(input: {
  client: SupabaseClient;
  userId: string;
  deviceId: string;
  domain: EcoSettingsSyncDomain;
  getVaultKey: () => string;
  saveVaultKey: (vaultKey: string) => void;
  hooks: DomainSettingsSyncHooks;
  allowCreateVaultKey: boolean;
  mode: "pull" | "push";
}): Promise<SyncAccountConfigDomainResult> {
  if (input.domain === "imageGeneration") throw new Error("创意绘画设置仅保存在本机，已停止云同步。");
  const syncedAt = new Date().toISOString();
  if (input.domain === "agentLibrary" && input.hooks.collectMoriSubagentRoles &&
      input.hooks.applyMoriSubagentRoles) {
    const catalog = await pullUserSubagentRoleCatalog(input.client, input.userId);
    // The legacy blob is only a seed for accounts without a V2 catalog.
    const legacy = catalog ? null : await pullUserSettings(input.client, input.userId);
    const cloud = readCloudMoriSubagentRoles(catalog, legacy);
    const result = {
      domain: input.domain, mode: input.mode, syncedAt,
      secretsPulled: 0, secretsPushed: 0, vaultKeyCreated: false,
    };
    if (input.mode === "pull") {
      if (cloud) await input.hooks.applyMoriSubagentRoles(cloud);
      return { ...result, settingsPushed: false, settingsPulled: Boolean(cloud),
        ...(!cloud ? { cloudEmpty: true } : {}) };
    }
    const local = localMoriSubagentCloudSnapshot(input.hooks.collectMoriSubagentRoles());
    const next = localMoriSubagentCloudSnapshot(mergeMoriSubagentCloudSnapshots(local, cloud));
    await pushMoriSubagentRoleSnapshot(input.client, input.userId, next, catalog?.revision);
    await input.hooks.applyMoriSubagentRoles(next);
    return {
      ...result, settingsPushed: true,
      settingsPulled: JSON.stringify(next) !== JSON.stringify(local),
    };
  }
  let settingsPulled = false;
  let settingsPushed = false;
  let secretsPulled = 0;
  let secretsPushed = 0;
  let vaultKeyCreated = false;

  const remote = await pullUserSettings(input.client, input.userId);
  const remotePayload = remote && isEcoSyncedSettingsPayload(remote.payload) ? remote.payload : null;

  if (remote && !remotePayload && !isMoriRolesOnlySettings(remote.payload)) {
    throw new Error("Cloud user_settings payload is invalid or uses an unsupported version.");
  }

  const domainHasSecrets = secretKindsForDomain(input.domain).length > 0;
  let vaultKey = input.getVaultKey().trim();

  if (input.mode === "pull") {
    if (!remotePayload || (input.domain === "sshBookmarks" && remotePayload.sshBookmarks === undefined)) {
      return {
        domain: input.domain,
        mode: input.mode,
        settingsPushed: false,
        settingsPulled: false,
        secretsPushed: 0,
        secretsPulled: 0,
        syncedAt,
        vaultKeyCreated: false,
        cloudEmpty: true,
      };
    }
    if (domainHasSecrets && !vaultKey) {
      throw new SettingsSyncVaultRequiredError();
    }
    let domainSecrets: EcoPlainSecret[] | undefined;
    if (domainHasSecrets && vaultKey) {
      const rows = await pullDomainSecretRows(input.client, input.userId, remotePayload, input.domain);
      const latest = await pullUserSettings(input.client, input.userId);
      if (!latest || latest.user_id !== input.userId || latest.revision !== remote?.revision)
        throw new SettingsSyncConflictError();
      domainSecrets = (await decryptUserSecrets(vaultKey, rows)).secrets;
    }
    let committed = false;
    if (input.domain === "asr") {
      const prompt = readSyncedAsrSystemPrompt(remotePayload);
      if (prompt !== undefined) {
        if (!input.hooks.applyAsrSystemPrompt) throw new Error("此客户端不支持单独同步语音输入提示词。");
        await input.hooks.applyAsrSystemPrompt(prompt);
        settingsPulled = true;
      }
    } else if (!isSecretsOnlySyncDomain(input.domain)) {
      const mergedForApply = activeSettingsPayload(mergeDomainIntoPayload(
        input.hooks.collectSettingsPayload(),
        remotePayload,
        input.domain,
      ));
      if (domainSecrets && input.hooks.applyCatalogBatch && input.domain === "providers") {
        await input.hooks.applyCatalogBatch(mergedForApply, domainSecrets, input.domain);
        committed = true;
      } else {
        await input.hooks.applySettingsPayload(mergedForApply);
      }
      settingsPulled = true;
    }
    if (domainSecrets) {
      if (!committed) await input.hooks.applyDomainPlainSecrets(domainSecrets, input.domain);
      secretsPulled = domainSecrets.length;
    }
  } else {
    if (domainHasSecrets) input.hooks.assertLocalSecretsReadableForPush?.(input.domain);
    if (!vaultKey && domainHasSecrets && input.allowCreateVaultKey) {
      const ensured = await ensureLocalVaultKey(input.getVaultKey, input.saveVaultKey);
      vaultKey = ensured.vaultKey;
      vaultKeyCreated = ensured.created;
    }
    if (domainHasSecrets && !vaultKey) {
      throw new SettingsSyncVaultRequiredError();
    }

    const cloudBase = remotePayload ?? emptyEcoSyncedSettingsPayload();
    let next = cloudBase;
    if (input.domain === "asr") {
      // Do not normalize unrelated cloud fields or even read local provider/playback settings.
      const prompt =
        input.hooks.collectAsrSystemPrompt?.() ??
        readSyncedAsrSystemPrompt(input.hooks.collectSettingsPayload());
      if (prompt !== undefined) next = { ...cloudBase, asrPrompt: prompt };
    } else if (!isSecretsOnlySyncDomain(input.domain)) {
      next = mergeDomainIntoPayload(cloudBase, input.hooks.collectSettingsPayload(), input.domain);
    }
    const mergedPayload = preserveRemoteRetiredSettings(next, remotePayload);
    if (!domainHasSecrets) {
      // Settings-only writes (including ASR prompt) never replace credential rows.
      await pushUserSettings(input.client, input.userId, mergedPayload, remote?.revision);
    } else {
      const localSecrets = filterSecretsForDomain(input.hooks.collectPlainSecrets(), input.domain).filter(
        (secret) => secret.value.trim(),
      );
      const remoteRows = await readSecretsForReplacement(input.client, input.userId);
      const retained = remoteRows
        .filter(row => !isSecretForDomain(row.secret_kind, row.secret_key, input.domain))
        .map(row => {
          const encrypted = existingEncryptedSecret(row);
          if (!encrypted || encrypted.key_version !== 1 || !encrypted.ciphertext || !encrypted.nonce)
            throw invalidDomainCredentials();
          return encrypted;
        });
      if (remotePayload) {
        for (const domain of VAULT_SYNC_DOMAINS) {
          if (domain !== input.domain) await assertCredentialInventory(remotePayload, domain, retained);
        }
      }
      const secrets = [...(await encryptSecretSnapshot(vaultKey, localSecrets)), ...retained];
      await pushAccountConfigSnapshot(input.client, {
        payload: mergedPayload,
        expectedUserId: input.userId,
        ...(remote ? { expectedRevision: remote.revision } : {}),
        secrets,
      });
      secretsPushed = localSecrets.length;
    }
    settingsPushed = !isSecretsOnlySyncDomain(input.domain);
  }

  if (
    domainHasSecrets &&
    vaultKey &&
    (settingsPushed || secretsPushed > 0 || vaultKeyCreated || secretsPulled > 0 || settingsPulled)
  ) {
    await markDeviceVaultSynced(input.client, input.deviceId, syncedAt);
  }

  return {
    domain: input.domain,
    mode: input.mode,
    settingsPushed,
    settingsPulled,
    secretsPushed,
    secretsPulled,
    syncedAt,
    vaultKeyCreated,
  };
}

/** Status is best-effort by section; a broken vault row must not hide healthy sections.
 * Unlike account pull, this is read-only and never returns half of one section. */
export async function decryptSecretsForDomainStatuses(
  vaultKey: string, userId: string, payload: EcoSyncedSettingsPayload, rows: readonly UserSecretRow[],
): Promise<{ secrets: EcoPlainSecret[]; unavailable: EcoSettingsSyncDomain[]; invalid: EcoSettingsSyncDomain[] }> {
  const domains = await Promise.all(VAULT_SYNC_DOMAINS.map(async (domain) => {
    try {
      const scoped = selectDomainSecretMetadata(rows, payload, userId, domain);
      await assertCredentialInventory(payload, domain, scoped);
      return { secrets: (await decryptUserSecrets(vaultKey, scoped)).secrets };
    } catch (error) {
      if (error instanceof SettingsSyncInvalidCredentialSnapshotError) return { secrets: [], invalid: domain };
      if (error instanceof SettingsSyncVaultDecryptError) return { secrets: [], unavailable: domain };
      throw error;
    }
  }));
  return {
    secrets: domains.flatMap(result => result.secrets),
    unavailable: domains.flatMap(result => result.unavailable ? [result.unavailable] : []),
    invalid: domains.flatMap(result => result.invalid ? [result.invalid] : []),
  };
}

export function computeDomainSyncStatuses(input: {
  localPayload: EcoSyncedSettingsPayload;
  remotePayload: EcoSyncedSettingsPayload | null;
  localSecrets: readonly EcoPlainSecret[];
  remoteSecrets: readonly EcoPlainSecret[];
  hasVaultKey: boolean;
  unavailableSecretDomains?: readonly EcoSettingsSyncDomain[];
  invalidSecretDomains?: readonly EcoSettingsSyncDomain[];
  domainSyncTimes: Partial<Record<EcoSettingsSyncDomain, string>>;
  moriSubagentRoles?: { local: MoriSubagentRoleSyncSnapshot; cloud: MoriSubagentCloudSnapshot | null }
    | { unavailable: EcoDomainSyncUnavailableState };
}): EcoDomainSyncStatusEntry[] {
  return ECO_SETTINGS_SYNC_DOMAINS.map((domain) => {
    const lastSyncedAt = input.domainSyncTimes[domain];
    if (domain === "agentLibrary" && input.moriSubagentRoles) {
      if ("unavailable" in input.moriSubagentRoles) {
        return { domain, state: input.moriSubagentRoles.unavailable, ...(lastSyncedAt ? { lastSyncedAt } : {}) };
      }
      const local = localMoriSubagentCloudSnapshot(input.moriSubagentRoles.local);
      const cloud = input.moriSubagentRoles.cloud;
      const hasLocal = local.roles.length > 0 || local.retiredIds.length > 0;
      const count = local.roles.length || cloud?.roles.length || 0;
      return {
        domain,
        state: cloud ? JSON.stringify(local) === JSON.stringify(cloud) ? "synced" : "dirty"
          : hasLocal ? "never_synced" : "cloud_empty",
        ...(count ? { summary: String(count) } : {}),
        ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }
    const summary =
      buildDomainSyncSummary(input.localPayload, domain) ||
      (input.remotePayload ? buildDomainSyncSummary(input.remotePayload, domain) : "");

    if (!input.remotePayload || (domain === "sshBookmarks" && input.remotePayload.sshBookmarks === undefined)) {
      return {
        domain,
        state: domain === "sshBookmarks" && !isDomainEmptyInLocal(input.localPayload, domain)
          ? "never_synced" as const : "cloud_empty" as const,
        ...(summary ? { summary } : {}),
        ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }

    const domainHasSecrets = secretKindsForDomain(domain).length > 0;
    if (domainHasSecrets && input.invalidSecretDomains?.includes(domain)) {
      return {
        domain, state: "invalid_snapshot",
        ...(summary ? { summary } : {}), ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }
    if (domainHasSecrets && (!input.hasVaultKey || input.unavailableSecretDomains?.includes(domain))) {
      return {
        domain,
        state: "needs_vault" as const,
        ...(summary ? { summary } : {}),
        ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }

    const payloadMatch = domainPayloadEqual(input.localPayload, input.remotePayload, domain);
    const secretsMatch =
      !domainHasSecrets || domainSecretsEqual(input.localSecrets, input.remoteSecrets, domain);
    if (domain === "sshBookmarks") {
      // Metadata is present here, even when explicitly empty: a difference is
      // a local/cloud disagreement, not a never-uploaded section.
      return {
        domain, state: payloadMatch && secretsMatch ? "synced" : "dirty",
        ...(summary ? { summary } : {}), ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }
    const cloudEmpty = isDomainEmptyInCloud(input.remotePayload, domain);
    const localEmpty = isDomainEmptyInLocal(input.localPayload, domain);

    if (cloudEmpty && localEmpty) {
      return {
        domain,
        state: "synced" as const,
        ...(summary ? { summary } : {}),
        ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }

    if (cloudEmpty && !localEmpty) {
      return {
        domain,
        state: "never_synced" as const,
        ...(summary ? { summary } : {}),
        ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }

    if (payloadMatch && secretsMatch) {
      return {
        domain,
        state: "synced" as const,
        ...(summary ? { summary } : {}),
        ...(lastSyncedAt ? { lastSyncedAt } : {}),
      };
    }

    return {
      domain,
      state: "dirty" as const,
      ...(summary ? { summary } : {}),
      ...(lastSyncedAt ? { lastSyncedAt } : {}),
    };
  });
}
