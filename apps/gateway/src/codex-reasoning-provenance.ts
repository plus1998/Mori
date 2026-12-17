import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { buildUpstreamUrl } from "./provider-router.js";
import type { ResolvedProviderRoute } from "./types.js";
import { isDeepSeekAnthropicUpstream } from "./upstream/thinking-rectifier.js";

const PREFIX = "mori:anthropic-reasoning:v1:";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const IDENTITY_DOMAIN = "mori:codex:anthropic-protected-reasoning:v1";

export interface CodexAnthropicReasoningProof {
  seal(value: string): string;
  open(value: string): string | undefined;
}

/**
 * Only the embedded bridge may provide an authenticated native actor ID. Bind
 * to the actual resolved request, not metadata supplied in a Responses item.
 * Nothing identifying the thread, route, or credential is serialized in the
 * resulting envelope; Codex persists it in the same opaque string it already
 * persists for native reasoning.
 */
export function createCodexAnthropicReasoningProof(input: {
  key: Uint8Array | undefined;
  nativeThreadId: string | undefined;
  candidateId: string | undefined;
  route: ResolvedProviderRoute;
  headers: Headers;
}): CodexAnthropicReasoningProof | undefined {
  const { key, nativeThreadId, candidateId, route, headers } = input;
  if (key?.byteLength !== 32 || !nativeThreadId || route.upstreamKind !== "anthropic-messages" ||
      isDeepSeekAnthropicUpstream({ baseUrl: route.provider.baseUrl, upstreamModelId: route.upstreamModelId }))
    return undefined;
  const binding = Buffer.from(JSON.stringify([
    IDENTITY_DOMAIN, nativeThreadId, candidateId ?? null, route.provider.id,
    buildUpstreamUrl(route.provider, "anthropic-messages"), route.upstreamModelId,
    route.provider.authMethod ?? "api_key", route.provider.credentialPoolId ?? null,
    route.credentialAccountId ?? null, route.provider.apiKey,
    headers.get("anthropic-version") ?? "2023-06-01", headers.get("anthropic-beta"),
    headers.get("anthropic-workspace-id"), headers.get("anthropic-user-profile-id"),
  ]));
  return {
    seal(value) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(binding);
      return PREFIX + Buffer.concat([
        nonce, cipher.update(JSON.stringify(value), "utf8"), cipher.final(), cipher.getAuthTag(),
      ]).toString("base64url");
    },
    open(value) {
      if (!value.startsWith(PREFIX)) return undefined;
      const encoded = value.slice(PREFIX.length);
      if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return undefined;
      const packed = Buffer.from(encoded, "base64url");
      if (packed.length <= NONCE_BYTES + TAG_BYTES || packed.toString("base64url") !== encoded) return undefined;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, packed.subarray(0, NONCE_BYTES));
        decipher.setAAD(binding);
        decipher.setAuthTag(packed.subarray(-TAG_BYTES));
        const original: unknown = JSON.parse(Buffer.concat([
          decipher.update(packed.subarray(NONCE_BYTES, -TAG_BYTES)), decipher.final(),
        ]).toString("utf8"));
        return typeof original === "string" ? original : undefined;
      } catch {
        // Invalid identity or corrupt/purported envelope. Never disclose its contents.
        return undefined;
      }
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasMoriProtectedField(value: Record<string, unknown>): boolean {
  return typeof value.encrypted_content === "string" && value.encrypted_content.startsWith(PREFIX);
}

/**
 * Use the same accepted array representation as the Codex compatibility
 * adapter. On a native Responses route only our own marker is special:
 * provider-native Responses items are not converted by us.
 */
export function prepareCodexProtectedReasoning(
  originalInput: unknown,
  proof: CodexAnthropicReasoningProof | undefined,
  requireProof: boolean,
): { input: unknown; changed: boolean; containsProtected: boolean } | { unsupported: true } {
  let items = originalInput;
  if (typeof items === "string") {
    try { items = JSON.parse(items) as unknown; } catch { return { input: originalInput, changed: false, containsProtected: false }; }
  }
  if (!Array.isArray(items)) return { input: originalInput, changed: false, containsProtected: false };
  let changed = false;
  const output: unknown[] = [];
  for (const item of items) {
    if (!isRecord(item)) { output.push(item); continue; }
    const opaqueParts = Array.isArray(item.content) && item.content.some(part => isRecord(part) &&
      (hasMoriProtectedField(part) || (requireProof && item.type === "reasoning" &&
        (part.type === "encrypted_content" || Boolean(part.encrypted_content)))));
    if (opaqueParts) return { unsupported: true };
    if (hasMoriProtectedField(item) ||
        (requireProof && item.type === "reasoning" && Boolean(item.encrypted_content))) {
      const redactedOnly = [item.summary, item.content].every(part =>
        part == null || (Array.isArray(part) && part.length === 0));
      const protectedData = item.type === "reasoning" && redactedOnly && typeof item.encrypted_content === "string"
        ? proof?.open(item.encrypted_content) : undefined;
      if (!protectedData) return { unsupported: true };
      output.push({ ...item, encrypted_content: protectedData });
      changed = true;
    } else output.push(item);
  }
  return { input: changed ? output : originalInput, changed, containsProtected: changed };
}
