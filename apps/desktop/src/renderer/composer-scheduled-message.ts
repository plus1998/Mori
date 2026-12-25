import type { CoreKind } from "@eco/runtime/core-runtime";
import type { ThreadRuntimeConfig } from "../shared/ipc";
import type { ScheduledMessageNewThread } from "../shared/scheduling";

export interface ComposerScheduledMessageDraft<TAttachment = unknown> {
  contextKey: string;
  prompt: string;
  attachments: TAttachment[];
}

export interface ComposerScheduledMessageEditorState<TAttachment = unknown> {
  threadId: string;
  newThread?: ScheduledMessageNewThread;
  draft: ComposerScheduledMessageDraft<TAttachment>;
}

export type ComposerScheduledMessageResolution<TAttachment = unknown> =
  | { ok: true; editor: ComposerScheduledMessageEditorState<TAttachment> }
  | { ok: false; error?: string };

export function canOpenComposerScheduledMessage(input: {
  hasEcoBridge: boolean;
  contextKey: string | undefined;
  hasActiveThread: boolean;
  projectPath: string | undefined;
}): boolean {
  return Boolean(input.hasEcoBridge && input.contextKey && (input.hasActiveThread || input.projectPath));
}

export function resolveComposerScheduledMessageEditor<TAttachment>(input: {
  hasEcoBridge: boolean;
  contextKey: string | undefined;
  activeThreadId: string | undefined;
  projectPath: string | undefined;
  coreKind: CoreKind;
  isAntigravity: boolean;
  antigravityAccountId: string | undefined;
  antigravityLoginGeneration: string | undefined;
  grokModelSendIssue: string | undefined;
  resolveRuntimeConfigForSend: () => ThreadRuntimeConfig | null;
  createThreadId: () => string;
  draftPrompt: string;
  draftAttachments: readonly TAttachment[];
  messages: {
    missingAntigravityAccount: string;
    missingAcpConfig: string;
    missingRuntimeConfig: string;
  };
}): ComposerScheduledMessageResolution<TAttachment> {
  if (!input.hasEcoBridge || !input.contextKey) {
    return { ok: false };
  }
  const draft: ComposerScheduledMessageDraft<TAttachment> = {
    contextKey: input.contextKey,
    prompt: input.draftPrompt,
    attachments: [...input.draftAttachments],
  };
  if (input.activeThreadId) {
    return {
      ok: true,
      editor: {
        threadId: input.activeThreadId,
        draft,
      },
    };
  }
  if (!input.projectPath) {
    return { ok: false };
  }
  if (input.coreKind === "acp" && !input.isAntigravity && input.grokModelSendIssue) {
    return { ok: false, error: input.grokModelSendIssue };
  }
  if (input.isAntigravity && !input.antigravityAccountId) {
    return { ok: false, error: input.messages.missingAntigravityAccount };
  }
  const resolved = input.resolveRuntimeConfigForSend();
  if (!resolved) {
    return {
      ok: false,
      error:
        input.coreKind === "acp"
          ? input.messages.missingAcpConfig
          : input.messages.missingRuntimeConfig,
    };
  }
  const runtimeConfig = structuredClone(resolved);
  if (input.isAntigravity) {
    if (runtimeConfig.antigravityAccountId !== input.antigravityAccountId) {
      return { ok: false, error: input.messages.missingAntigravityAccount };
    }
    // The user may sign in again while the scheduling dialog is open.
    if (input.antigravityLoginGeneration) runtimeConfig.antigravityLoginGeneration = input.antigravityLoginGeneration;
  }
  return {
    ok: true,
    editor: {
      threadId: input.createThreadId(),
      newThread: {
        workspacePath: input.projectPath,
        executionProfile: {
          coreKind: input.coreKind,
          runtimeConfig,
        },
      },
      draft,
    },
  };
}
