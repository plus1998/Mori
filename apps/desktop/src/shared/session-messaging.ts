export type SessionMessageDeliveryMode = "steer" | "queue" | "log_only";

export type SessionMessageStatus =
  | "accepted"
  | "coalescing"
  | "steered"
  | "started_turn"
  | "queued"
  | "logged_only"
  | "unknown"
  | "not_delivered"
  | "blocked_muted"
  | "blocked_circuit_open"
  | "failed";

export type SessionConversationBusyState = "idle" | "running" | "awaiting_user";

export const DEFAULT_STEER_COALESCE_MS = 1500;
export const DEFAULT_STEER_BATCH_MAX_ITEMS = 12;
export const DEFAULT_STEER_BATCH_MAX_CHARS = 96_000;
export const DEFAULT_THROTTLE_WINDOW_MS = 60_000;
export const DEFAULT_THROTTLE_SOFT_LIMIT = 20;
export const DEFAULT_THROTTLE_COALESCE_MS = 5000;
export const DEFAULT_CIRCUIT_WINDOW_MS = 60_000;
export const DEFAULT_CIRCUIT_MAX_EXCHANGES = 24;
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 300_000;

export interface SessionConversationListItem {
  conversationId: string;
  title: string;
  workspacePath: string;
  projectName?: string;
  coreKind?: string;
  busyState: SessionConversationBusyState;
  updatedAt: string;
  muted?: boolean;
  circuitOpen?: boolean;
  circuitOpenUntil?: string;
}

export interface SessionMessageRecord {
  busMessageId: string;
  fromConversationId: string;
  fromTitle: string;
  fromProject?: string;
  toConversationId: string;
  toTitle: string;
  toProject?: string;
  delivery: SessionMessageDeliveryMode;
  body: string;
  replyTo?: string;
  metaKind?: string;
  status: SessionMessageStatus;
  statusReason?: string;
  error?: string;
  batchId?: string;
  throttled?: boolean;
  v2MessageId?: string;
  createdAt: string;
  updatedAt: string;
  deliveredAt?: string;
  coalescedCount?: number;
  coalescedIntoBusMessageId?: string;
  followUpId?: string;
  turnId?: string;
  targetBusyState?: SessionConversationBusyState;
}

export interface SessionMessageControlState {
  conversationId: string;
  muted: boolean;
  circuitOpen: boolean;
  circuitOpenUntil?: string;
  circuitReason?: string;
  circuitPeers?: string[];
  recentExchangeCount: number;
  windowStartedAt?: string;
  throttledUntil?: string;
  updatedAt: string;
}

export interface SessionMessageSendResult {
  busMessageId: string;
  fromConversationId: string;
  toConversationId: string;
  delivery: SessionMessageDeliveryMode;
  status: SessionMessageStatus;
  statusReason?: string;
  targetBusyState?: SessionConversationBusyState;
  coalesceDelayMs?: number;
  batchId?: string;
  throttled?: boolean;
  v2MessageId?: string;
  followUpId?: string;
  turnId?: string;
  circuitOpenUntil?: string;
  error?: string;
  record: SessionMessageRecord;
}

export interface SessionMessagingChangedEvent {
  conversationId: string;
  kind: "message" | "control";
  message?: SessionMessageRecord;
  control?: SessionMessageControlState;
  at: string;
}

export interface ParsedSessionMessageEnvelopeItem {
  id?: string;
  fromConversationId?: string;
  fromTitle?: string;
  fromProject?: string;
  delivery?: string;
  replyTo?: string;
  metaKind?: string;
  sentAt?: string;
  body: string;
}

export interface ParsedSessionMessageEnvelope {
  batchId?: string;
  items: ParsedSessionMessageEnvelopeItem[];
  displayBody: string;
}

function decodeSessionEnvelopeXmlEntities(value: string): string {
  return value
    .replaceAll("&#13;", "\r")
    .replaceAll("&#10;", "\n")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function parseSessionEnvelopeXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z_][\w:-]*)="([^"]*)"/g;
  for (const match of rawAttrs.matchAll(attrPattern)) {
    const key = match[1];
    const rawValue = match[2];
    if (key && rawValue !== undefined) {
      attrs[key] = decodeSessionEnvelopeXmlEntities(rawValue);
    }
  }
  return attrs;
}

function unwrapSingleSessionMessageBody(rawBody: string): string {
  let body = rawBody;
  if (body.startsWith("\r\n")) {
    body = body.slice(2);
  } else if (body.startsWith("\n")) {
    body = body.slice(1);
  }
  if (body.endsWith("\r\n")) {
    body = body.slice(0, -2);
  } else if (body.endsWith("\n")) {
    body = body.slice(0, -1);
  }
  return body.replace(/&lt;(\/?mori_session_message)/gi, "<$1");
}

function buildParsedSessionMessageItem(
  rawAttrs: string,
  rawBody: string,
): ParsedSessionMessageEnvelopeItem {
  const attrs = parseSessionEnvelopeXmlAttributes(rawAttrs);
  return {
    ...(attrs.id ? { id: attrs.id } : {}),
    ...(attrs.from ? { fromConversationId: attrs.from } : {}),
    ...(attrs.from_title ? { fromTitle: attrs.from_title } : {}),
    ...(attrs.from_project ? { fromProject: attrs.from_project } : {}),
    ...(attrs.delivery ? { delivery: attrs.delivery } : {}),
    ...(attrs.reply_to ? { replyTo: attrs.reply_to } : {}),
    ...(attrs.meta_kind ? { metaKind: attrs.meta_kind } : {}),
    ...(attrs.sent_at ? { sentAt: attrs.sent_at } : {}),
    body: unwrapSingleSessionMessageBody(rawBody),
  };
}

/**
 * Unwrap `<mori_session_message>` / `<mori_session_message_batch>` XML envelopes
 * emitted by `session-message-bus.ts` so UI surfaces display clean message content
 * while preserving provenance metadata in headers/previews.
 */
export function parseSessionMessageEnvelope(text: string): ParsedSessionMessageEnvelope | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("<mori_session_message")) {
    return undefined;
  }
  const singleMatch = /^<mori_session_message\s+([^>]+)>([\s\S]*)<\/mori_session_message>$/u.exec(trimmed);
  if (singleMatch && singleMatch[1] !== undefined && singleMatch[2] !== undefined) {
    if (singleMatch[2].includes("</mori_session_message>")) {
      return undefined;
    }
    const item = buildParsedSessionMessageItem(singleMatch[1], singleMatch[2]);
    return { items: [item], displayBody: item.body };
  }
  const batchMatch = /^<mori_session_message_batch\s+([^>]+)>([\s\S]*)<\/mori_session_message_batch>$/u.exec(
    trimmed,
  );
  if (batchMatch && batchMatch[1] !== undefined && batchMatch[2] !== undefined) {
    const batchAttrs = parseSessionEnvelopeXmlAttributes(batchMatch[1]);
    const inner = batchMatch[2];
    const items: ParsedSessionMessageEnvelopeItem[] = [];
    const itemPattern = /<mori_session_message\s+([^>]+)>([\s\S]*?)<\/mori_session_message>/gu;
    let cursor = 0;
    for (const match of inner.matchAll(itemPattern)) {
      const index = match.index ?? 0;
      if (inner.slice(cursor, index).trim().length > 0) {
        return undefined;
      }
      if (match[1] === undefined || match[2] === undefined) {
        return undefined;
      }
      items.push(buildParsedSessionMessageItem(match[1], match[2]));
      cursor = index + match[0].length;
    }
    if (items.length === 0 || inner.slice(cursor).trim().length > 0) {
      return undefined;
    }
    return {
      ...(batchAttrs.id ? { batchId: batchAttrs.id } : {}),
      items,
      displayBody: items.map((entry) => entry.body).join("\n\n"),
    };
  }
  return undefined;
}

function escapeSessionEnvelopeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\n", "&#10;");
}

function extractRawSessionMessageSections(text: string): string[] | undefined {
  const trimmed = text.trim();
  if (!parseSessionMessageEnvelope(trimmed)) {
    return undefined;
  }
  if (/^<mori_session_message\s+/.test(trimmed)) {
    return [trimmed];
  }
  const batchMatch = /^<mori_session_message_batch\s+[^>]+>([\s\S]*)<\/mori_session_message_batch>$/u.exec(
    trimmed,
  );
  if (!batchMatch || batchMatch[1] === undefined) {
    return undefined;
  }
  const sections: string[] = [];
  const itemPattern = /<mori_session_message\s+[^>]+>[\s\S]*?<\/mori_session_message>/gu;
  for (const match of batchMatch[1].matchAll(itemPattern)) {
    sections.push(match[0]);
  }
  return sections.length > 0 ? sections : undefined;
}

/**
 * Flatten and combine one or more valid `<mori_session_message>` /
 * `<mori_session_message_batch>` XML envelopes into a single valid envelope
 * (never nesting `<mori_session_message_batch>` inside another batch).
 */
export function combineSessionMessageEnvelopes(
  envelopes: readonly string[],
  batchId: string,
): string | undefined {
  const sections: string[] = [];
  for (const envelope of envelopes) {
    const extracted = extractRawSessionMessageSections(envelope);
    if (!extracted) {
      return undefined;
    }
    sections.push(...extracted);
  }
  if (sections.length === 0) {
    return undefined;
  }
  if (sections.length === 1) {
    return sections[0];
  }
  return `<mori_session_message_batch id="${escapeSessionEnvelopeXmlAttr(batchId)}" count="${sections.length}">\n${sections.join("\n\n")}\n</mori_session_message_batch>`;
}
