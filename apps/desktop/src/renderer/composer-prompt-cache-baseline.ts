import type { ThreadRuntimeConfig } from "../shared/thread-runtime-config";

/** The warning compares edits against the configuration accepted by the latest
 * execution, including retries, plan approval and messages sent by other clients.
 */
export class ComposerPromptCacheBaseline {
  private readonly byThread = new Map<string, { config: ThreadRuntimeConfig; attemptId?: string }>();

  observe(threadId: string, config: ThreadRuntimeConfig, attemptId: string | undefined): boolean {
    const previous = this.byThread.get(threadId);
    if (previous && (!attemptId || previous.attemptId === attemptId)) return false;
    this.byThread.set(threadId, { config, ...(attemptId ? { attemptId } : {}) });
    return true;
  }

  get(threadId: string): ThreadRuntimeConfig | undefined {
    return this.byThread.get(threadId)?.config;
  }
}


/** The composer draft and the last Feed can cross a navigation frame. Only a
 * saved config belonging to both the selected and projected thread is evidence. */
export function committedComposerPromptCacheConfig(input: {
  selectedThreadId: string | undefined;
  threadId: string | undefined;
  projectedConversationId: string | undefined;
  current: ThreadRuntimeConfig | undefined;
  timelineLength: number;
}): ThreadRuntimeConfig | undefined {
  return input.threadId && input.threadId === input.selectedThreadId &&
    input.projectedConversationId === input.threadId && input.timelineLength > 0
    ? input.current : undefined;
}
