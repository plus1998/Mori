import type { PromptImageStageRequest, PromptImageStageResult } from "../shared/ipc";
import {
  COMPOSER_MAX_IMAGES,
  type ComposerImageAttachment,
  readImageFileAsAttachment,
  revokeComposerAttachmentPreview,
} from "./composer-attachments";

/** An ordinary draft belongs to its context; a queue-message edit is a separate, temporary editor. */
export interface ComposerImageScope {
  contextKey: string | undefined;
  followUpId: string | undefined;
}

interface ImageBatch {
  readonly scope: ComposerImageScope;
  cancelled: boolean;
}

function sameScope(a: ComposerImageScope, b: ComposerImageScope): boolean {
  return a.contextKey === b.contextKey && a.followUpId === b.followUpId;
}

export type ComposerImageDestination = "visible" | "saved-draft" | "inactive-draft" | "discard";

export function composerImageDestination(scope: ComposerImageScope, owner: ComposerImageScope): ComposerImageDestination {
  if (sameScope(scope, owner)) return "visible";
  if (scope.followUpId || !scope.contextKey) return "discard";
  return scope.contextKey === owner.contextKey ? "saved-draft" : "inactive-draft";
}

/** A switch to a different context is navigation, not cancellation. */
export class ComposerImageStaging {
  private readonly batches = new Set<ImageBatch>();

  constructor(private readonly changed: () => void) {}

  begin(scope: ComposerImageScope): ImageBatch {
    const batch = { scope, cancelled: false };
    this.batches.add(batch);
    this.changed();
    return batch;
  }

  finish(batch: ImageBatch): void {
    if (this.batches.delete(batch)) this.changed();
  }

  hasPending(scope: ComposerImageScope): boolean {
    return [...this.batches].some(batch => !batch.cancelled && sameScope(batch.scope, scope));
  }

  cancelContext(contextKey: string | undefined): void {
    this.cancel(batch => batch.scope.contextKey === contextKey);
  }

  cancelEdit(scope: ComposerImageScope): void {
    this.cancel(batch => sameScope(batch.scope, scope));
  }

  cancelAll(): void {
    this.cancel(() => true);
  }

  private cancel(matches: (batch: ImageBatch) => boolean): void {
    let changed = false;
    for (const batch of this.batches) {
      if (!matches(batch)) continue;
      batch.cancelled = true;
      this.batches.delete(batch);
      changed = true;
    }
    if (changed) this.changed();
  }

  async add(input: {
    scope: ComposerImageScope;
    files: File[] | (() => Promise<File[]>);
    /** A storage load that was already in flight when this paste began. */
    ready?: Promise<unknown>;
    getCount: () => number;
    commit: (image: ComposerImageAttachment, loaded: unknown) => boolean;
    stage?: (request: PromptImageStageRequest) => Promise<PromptImageStageResult>;
    release?: (path: string) => Promise<unknown>;
    onError?: (error: unknown) => void;
    read?: (file: File) => Promise<ComposerImageAttachment | null>;
    revoke?: (image: ComposerImageAttachment) => void;
  }): Promise<void> {
    const batch = this.begin(input.scope);
    const discard = async (attachment: ComposerImageAttachment) => {
      (input.revoke ?? revokeComposerAttachmentPreview)(attachment);
      if (attachment.path && input.release) {
        try { await input.release(attachment.path); } catch (error) { input.onError?.(error); }
      }
    };
    try {
      const files = typeof input.files === "function" ? await input.files() : input.files;
      const loaded = await input.ready?.catch(error => { input.onError?.(error); return undefined; });
      for (const file of files) {
        if (batch.cancelled || input.getCount() >= COMPOSER_MAX_IMAGES) break;
        let attachment: ComposerImageAttachment | null = null;
        try {
          attachment = await (input.read ?? readImageFileAsAttachment)(file);
          if (!attachment) continue;
          if (!batch.cancelled && batch.scope.contextKey && attachment.data && input.stage) {
            try {
              const staged = await input.stage({
                contextKey: batch.scope.contextKey,
                imageId: attachment.id,
                mediaType: attachment.mediaType,
                data: attachment.data,
              });
              if (!staged.path?.trim() && !staged.contentRef?.trim()) {
                throw new Error("Image staging returned no file reference.");
              }
              attachment = {
                id: attachment.id,
                mediaType: attachment.mediaType,
                path: staged.path,
                contentRef: staged.contentRef,
                byteLength: staged.byteLength,
                previewUrl: attachment.previewUrl,
              };
            } catch (error) {
              // The original bytes are still usable. Never turn an image into an empty attachment.
              input.onError?.(error);
            }
          }
          if (batch.cancelled || !input.commit(attachment, loaded)) await discard(attachment);
          attachment = null; // ownership has passed to the draft or discard
        } catch (error) {
          if (attachment) await discard(attachment);
          input.onError?.(error);
        }
      }
    } finally {
      this.finish(batch);
    }
  }
}

export function appendStagedComposerImage(
  current: readonly ComposerImageAttachment[],
  image: ComposerImageAttachment,
): ComposerImageAttachment[] | undefined {
  if (current.length >= COMPOSER_MAX_IMAGES || current.some(item => item.id === image.id)) {
    return undefined;
  }
  return [...current, image];
}

/** IPC draft saves normalize and release spool paths; serialize them for each draft. */
export class ComposerDraftWrites {
  private readonly pending = new Map<string, Promise<unknown>>();

  enqueue<T>(key: string, write: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(key);
    const next = previous ? previous.catch(() => undefined).then(write) : write();
    this.pending.set(key, next);
    void next.finally(() => {
      if (this.pending.get(key) === next) this.pending.delete(key);
    }).catch(() => undefined);
    return next;
  }

  async wait(key: string | undefined): Promise<void> {
    if (key) await this.pending.get(key)?.catch(() => undefined);
  }
}
