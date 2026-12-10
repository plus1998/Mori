export type MoriVaultApprovalMode = "always_ask" | "always_allow";
export type MoriVaultEntryKind = "login" | "secret";

export interface MoriVaultEntryPublic {
  id: string;
  key: string;
  kind: MoriVaultEntryKind;
  name: string;
  site: string;
  username: string;
  note: string;
  approvalMode: MoriVaultApprovalMode;
  createdAt: string;
  updatedAt: string;
}

export interface MoriVaultSaveInput {
  id?: string;
  key?: string;
  kind?: MoriVaultEntryKind;
  name: string;
  site?: string;
  username?: string;
  note?: string;
  value?: string;
  approvalMode?: MoriVaultApprovalMode;
}

export interface MoriVaultSavePromptRequest {
  key?: string;
  kind: MoriVaultEntryKind;
  name: string;
  site: string;
  username: string;
  note: string;
  reason?: string;
  approvalMode: MoriVaultApprovalMode;
  hasPrefilledValue?: boolean;
}

export interface MoriVaultSaveRespondInput {
  id: string;
  cancelled?: boolean;
  key?: string;
  kind?: MoriVaultEntryKind;
  name?: string;
  site?: string;
  username?: string;
  note?: string;
  value?: string;
  approvalMode?: MoriVaultApprovalMode;
}

export const MORI_VAULT_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;
export const MORI_VAULT_PLACEHOLDER_GLOBAL_PATTERN = /\{\{vault:([a-zA-Z][a-zA-Z0-9._-]{0,63})\}\}/g;
export const MORI_VAULT_MAX_NAME_LENGTH = 80;
export const MORI_VAULT_MAX_SITE_LENGTH = 300;
export const MORI_VAULT_MAX_USERNAME_LENGTH = 200;
export const MORI_VAULT_MAX_NOTE_LENGTH = 400;
export const MORI_VAULT_MAX_VALUE_LENGTH = 64_000;
export const MORI_VAULT_MAX_BASH_KEYS = 20;

export function isValidMoriVaultKey(key: string): boolean {
  return MORI_VAULT_KEY_PATTERN.test(key);
}

export function isMoriVaultEntryKind(value: unknown): value is MoriVaultEntryKind {
  return value === "login" || value === "secret";
}

export function normalizeMoriVaultKey(key: string): string {
  return key.trim();
}

export function moriVaultPlaceholder(key: string): string {
  return `{{vault:${key}}}`;
}

export function moriVaultEnvVarName(key: string): string {
  return `MORI_VAULT_${key.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

function slugifyAsciiSegment(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
  if (!slug) return "";
  const normalized = /^[a-z]/.test(slug) ? slug : `v_${slug}`;
  return normalized.slice(0, 48).replace(/_+$/g, "");
}

/**
 * Derive a readable ASCII key prefix from entry name or site URL so users never have to invent keys manually.
 */
export function suggestMoriVaultKeyBase(name: string, site?: string): string {
  const fromName = slugifyAsciiSegment(name);
  if (fromName && fromName !== "v") return fromName;

  const trimmedSite = (site ?? "").trim();
  if (trimmedSite) {
    try {
      const parsed = new URL(/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmedSite) ? trimmedSite : `https://${trimmedSite}`);
      const host = parsed.hostname.replace(/^www\./i, "");
      const fromHost = slugifyAsciiSegment(host);
      if (fromHost && fromHost !== "v") return fromHost;
    } catch {
      const fromRawSite = slugifyAsciiSegment(trimmedSite);
      if (fromRawSite && fromRawSite !== "v") return fromRawSite;
    }
  }
  return "";
}

export function extractMoriVaultKeys(value: unknown): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const visit = (node: unknown) => {
    if (typeof node === "string") {
      MORI_VAULT_PLACEHOLDER_GLOBAL_PATTERN.lastIndex = 0;
      let match = MORI_VAULT_PLACEHOLDER_GLOBAL_PATTERN.exec(node);
      while (match) {
        const key = match[1];
        if (key && !seen.has(key)) {
          seen.add(key);
          keys.push(key);
        }
        match = MORI_VAULT_PLACEHOLDER_GLOBAL_PATTERN.exec(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node && typeof node === "object") {
      for (const item of Object.values(node as Record<string, unknown>)) visit(item);
    }
  };
  visit(value);
  return keys;
}

export function hasMalformedMoriVaultPlaceholder(value: unknown): boolean {
  const visit = (node: unknown): boolean => {
    if (typeof node === "string") {
      if (!node.includes("{{vault:")) return false;
      const stripped = node.replace(MORI_VAULT_PLACEHOLDER_GLOBAL_PATTERN, "");
      return stripped.includes("{{vault:");
    }
    if (Array.isArray(node)) return node.some(visit);
    if (node && typeof node === "object") return Object.values(node as Record<string, unknown>).some(visit);
    return false;
  };
  return visit(value);
}
