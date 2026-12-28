import type { PromptImageAttachment, ThreadPendingFollowUp } from "./ipc";

export const MERGED_FOLLOW_UP_OPEN_TAG = "<mori_merged_followups>";
export const MERGED_FOLLOW_UP_CLOSE_TAG = "</mori_merged_followups>";
/** Short plain-text items inline directly; longer or imaged items use ephemeral read-only todos. */
export const MERGED_FOLLOW_UP_INLINE_MAX_CHARS = 300;

export interface MergedFollowUpItemSpec {
  id: string;
  prompt: string;
  imageCount: number;
}

export interface MergedFollowUpEnvelope {
  version: 1;
  note?: string;
  items: MergedFollowUpItemSpec[];
}

export interface FlattenedMergedFollowUpItem {
  id: string;
  prompt: string;
  attachments: PromptImageAttachment[];
}

export function encodeMergedFollowUpEnvelope(input: {
  note?: string;
  items: readonly MergedFollowUpItemSpec[];
}): string {
  const note = input.note?.trim();
  const payload: MergedFollowUpEnvelope = {
    version: 1,
    ...(note ? { note } : {}),
    items: input.items.map((item) => ({
      id: item.id,
      prompt: item.prompt,
      imageCount: Math.max(0, Math.trunc(item.imageCount)),
    })),
  };
  return `${MERGED_FOLLOW_UP_OPEN_TAG}\n${JSON.stringify(payload)}\n${MERGED_FOLLOW_UP_CLOSE_TAG}`;
}

export function parseMergedFollowUpEnvelope(text: string): MergedFollowUpEnvelope | undefined {
  const trimmed = text.trim();
  if (
    !trimmed.startsWith(MERGED_FOLLOW_UP_OPEN_TAG) ||
    !trimmed.endsWith(MERGED_FOLLOW_UP_CLOSE_TAG)
  ) {
    return undefined;
  }
  const inner = trimmed
    .slice(MERGED_FOLLOW_UP_OPEN_TAG.length, trimmed.length - MERGED_FOLLOW_UP_CLOSE_TAG.length)
    .trim();
  if (!inner) return undefined;
  try {
    const parsed: unknown = JSON.parse(inner);
    if (!parsed || typeof parsed !== "object") return undefined;
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1 || !Array.isArray(record.items) || record.items.length < 2) {
      return undefined;
    }
    const note =
      typeof record.note === "string" && record.note.trim() ? record.note.trim() : undefined;
    const items: MergedFollowUpItemSpec[] = [];
    for (const raw of record.items) {
      if (!raw || typeof raw !== "object") return undefined;
      const entry = raw as Record<string, unknown>;
      if (
        typeof entry.id !== "string" ||
        !entry.id.trim() ||
        typeof entry.prompt !== "string" ||
        !Number.isInteger(entry.imageCount) ||
        Number(entry.imageCount) < 0
      ) {
        return undefined;
      }
      items.push({
        id: entry.id,
        prompt: entry.prompt,
        imageCount: Number(entry.imageCount),
      });
    }
    return {
      version: 1,
      ...(note ? { note } : {}),
      items,
    };
  } catch {
    return undefined;
  }
}

export function sliceMergedFollowUpAttachments<T>(
  items: readonly Pick<MergedFollowUpItemSpec, "imageCount">[],
  attachments: readonly T[] | undefined,
): T[][] {
  const source = attachments ?? [];
  const slices: T[][] = [];
  let cursor = 0;
  for (const item of items) {
    const count = Math.max(0, Math.trunc(item.imageCount));
    slices.push(source.slice(cursor, cursor + count));
    cursor += count;
  }
  return slices;
}

export function flattenQueuedFollowUpsForMerge(
  followUps: readonly Pick<ThreadPendingFollowUp, "id" | "prompt" | "attachments">[],
): { items: FlattenedMergedFollowUpItem[]; inheritedNotes: string[] } {
  const items: FlattenedMergedFollowUpItem[] = [];
  const inheritedNotes: string[] = [];
  const usedIds = new Set<string>();
  const uniqueId = (base: string) => {
    let candidate = base;
    let suffix = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}_${suffix++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  for (const followUp of followUps) {
    const existing = parseMergedFollowUpEnvelope(followUp.prompt);
    if (existing) {
      if (existing.note) inheritedNotes.push(existing.note);
      const slices = sliceMergedFollowUpAttachments(existing.items, followUp.attachments);
      existing.items.forEach((child, index) => {
        items.push({
          id: uniqueId(child.id),
          prompt: child.prompt,
          attachments: slices[index] ?? [],
        });
      });
    } else {
      items.push({
        id: uniqueId(followUp.id),
        prompt: followUp.prompt,
        attachments: [...(followUp.attachments ?? [])],
      });
    }
  }
  return { items, inheritedNotes };
}

export function mergedFollowUpItemNeedsReadTool(item: {
  prompt: string;
  imageCount: number;
}): boolean {
  return item.imageCount > 0 || Array.from(item.prompt).length > MERGED_FOLLOW_UP_INLINE_MAX_CHARS;
}

export function formatMergedFollowUpCopyText(envelope: MergedFollowUpEnvelope): string {
  const lines: string[] = [];
  if (envelope.note) {
    lines.push(envelope.note, "");
  }
  envelope.items.forEach((item, index) => {
    const text = item.prompt.trim();
    lines.push(text ? `${index + 1}. ${text}` : `${index + 1}. [图片 ×${item.imageCount}]`);
  });
  return lines.join("\n");
}

export function formatMergedFollowUpSummary(envelope: MergedFollowUpEnvelope): string {
  const snippets = envelope.items
    .map((item) => item.prompt.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((text) => (text.length > 24 ? `${text.slice(0, 24)}…` : text));
  const body = snippets.join(" / ");
  if (envelope.note && body) return `「${envelope.note}」 ${body}`;
  return envelope.note || body;
}
