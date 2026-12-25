import { expect, test } from "bun:test";
import { createElement } from "react";
import { ComposerPlusMenuPanel } from "../src/renderer/ComposerPlusMenu";
import {
  canOpenComposerScheduledMessage,
  resolveComposerScheduledMessageEditor,
} from "../src/renderer/composer-scheduled-message";
import type { ThreadRuntimeConfig } from "../src/shared/ipc";
import { renderLocalized } from "./i18n-test";

const messages = {
  missingAntigravityAccount: "Missing Antigravity account",
  missingAcpConfig: "Missing ACP config",
  missingRuntimeConfig: "Missing orchestration config",
};

function baseInput() {
  return {
    hasEcoBridge: true,
    contextKey: "landing:/repo",
    activeThreadId: undefined as string | undefined,
    projectPath: "/repo" as string | undefined,
    coreKind: "acp" as const,
    isAntigravity: false,
    antigravityAccountId: undefined as string | undefined,
    antigravityLoginGeneration: undefined as string | undefined,
    grokModelSendIssue: undefined as string | undefined,
    resolveRuntimeConfigForSend: (): ThreadRuntimeConfig | null => null,
    createThreadId: () => "thr_new-1",
    draftPrompt: "follow up later",
    draftAttachments: [{ id: "img-1" }],
    messages,
  };
}

test("canOpenComposerScheduledMessage allows all harnesses without requiring a stale draft config", () => {
  expect(
    canOpenComposerScheduledMessage({
      hasEcoBridge: true,
      contextKey: "landing:/repo",
      hasActiveThread: false,
      projectPath: "/repo",
    }),
  ).toBe(true);
  expect(
    canOpenComposerScheduledMessage({
      hasEcoBridge: true,
      contextKey: "thread:thr_1",
      hasActiveThread: true,
      projectPath: undefined,
    }),
  ).toBe(true);
  expect(
    canOpenComposerScheduledMessage({
      hasEcoBridge: false,
      contextKey: "thread:thr_1",
      hasActiveThread: true,
      projectPath: "/repo",
    }),
  ).toBe(false);
  expect(
    canOpenComposerScheduledMessage({
      hasEcoBridge: true,
      contextKey: undefined,
      hasActiveThread: true,
      projectPath: "/repo",
    }),
  ).toBe(false);
  expect(
    canOpenComposerScheduledMessage({
      hasEcoBridge: true,
      contextKey: "landing:/repo",
      hasActiveThread: false,
      projectPath: undefined,
    }),
  ).toBe(false);
});

test("existing threads only pass threadId and draft without resolving a new-thread profile", () => {
  let resolved = false;
  const result = resolveComposerScheduledMessageEditor({
    ...baseInput(),
    contextKey: "thread:thr_existing",
    activeThreadId: "thr_existing",
    isAntigravity: true,
    antigravityAccountId: undefined,
    grokModelSendIssue: "should not block existing thread",
    resolveRuntimeConfigForSend: () => {
      resolved = true;
      return null;
    },
  });
  expect(resolved).toBe(false);
  expect(result).toEqual({
    ok: true,
    editor: {
      threadId: "thr_existing",
      draft: {
        contextKey: "thread:thr_existing",
        prompt: "follow up later",
        attachments: [{ id: "img-1" }],
      },
    },
  });
});

test("new Antigravity thread uses the effective send config and clones it", () => {
  const effectiveConfig: ThreadRuntimeConfig = {
    antigravityAccountId: "agy-acc-1",
    antigravityModelId: "gemini-3-pro",
    antigravityThinkingLevel: "high",
    sessionMode: "plan",
    bashReviewMode: "always",
    subagentEnabled: {
      explore: true,
      architect: true,
      coder: true,
      reviewer: true,
      tester: true,
    },
    mcpServersEnabled: { demo: true },
    skillsEnabled: { skillA: false },
    integrationsEnabled: { browser: true },
  };
  const draftAttachments = [{ id: "img-1" }];
  const result = resolveComposerScheduledMessageEditor({
    ...baseInput(),
    coreKind: "acp",
    isAntigravity: true,
    antigravityAccountId: "agy-acc-1",
    antigravityLoginGeneration: "login-1",
    resolveRuntimeConfigForSend: () => effectiveConfig,
    draftAttachments,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("expected ok");
  expect(result.editor.threadId).toBe("thr_new-1");
  expect(result.editor.newThread).toEqual({
    workspacePath: "/repo",
    executionProfile: {
      coreKind: "acp",
      runtimeConfig: { ...effectiveConfig, antigravityLoginGeneration: "login-1" },
    },
  });
  expect(result.editor.newThread?.executionProfile.runtimeConfig.grokModelId).toBeUndefined();
  expect(result.editor.newThread?.executionProfile.runtimeConfig.grokAccountId).toBeUndefined();
  expect(effectiveConfig.antigravityLoginGeneration).toBeUndefined();

  // Mutating the source objects after opening must not corrupt the captured profile or draft.
  effectiveConfig.antigravityModelId = "mutated";
  effectiveConfig.mcpServersEnabled!.demo = false;
  draftAttachments.push({ id: "img-2" });
  expect(result.editor.newThread?.executionProfile.runtimeConfig.antigravityModelId).toBe("gemini-3-pro");
  expect(result.editor.newThread?.executionProfile.runtimeConfig.mcpServersEnabled?.demo).toBe(true);
  expect(result.editor.draft.attachments).toEqual([{ id: "img-1" }]);
});

test("new Grok ACP thread reports grokModelSendIssue instead of opening with stale config", () => {
  let calledCreate = false;
  let calledResolve = false;
  const result = resolveComposerScheduledMessageEditor({
    ...baseInput(),
    coreKind: "acp",
    isAntigravity: false,
    grokModelSendIssue: "Model unavailable",
    resolveRuntimeConfigForSend: () => {
      calledResolve = true;
      return {
        grokModelId: "stale-model",
        sessionMode: "agent",
        bashReviewMode: "always",
        subagentEnabled: { explore: true, architect: true, coder: true, reviewer: true, tester: true },
      };
    },
    createThreadId: () => {
      calledCreate = true;
      return "thr_should-not-exist";
    },
  });
  expect(result).toEqual({ ok: false, error: "Model unavailable" });
  expect(calledResolve).toBe(false);
  expect(calledCreate).toBe(false);
});

test("new Antigravity thread reports a clear account error when no account is selected", () => {
  const result = resolveComposerScheduledMessageEditor({
    ...baseInput(),
    coreKind: "acp",
    isAntigravity: true,
    antigravityAccountId: undefined,
  });
  expect(result).toEqual({ ok: false, error: messages.missingAntigravityAccount });
});

test("new thread reports clear errors when resolveRuntimeConfigForSend returns null", () => {
  expect(
    resolveComposerScheduledMessageEditor({
      ...baseInput(),
      coreKind: "acp",
      isAntigravity: false,
      resolveRuntimeConfigForSend: () => null,
    }),
  ).toEqual({ ok: false, error: messages.missingAcpConfig });

  expect(
    resolveComposerScheduledMessageEditor({
      ...baseInput(),
      coreKind: "codex",
      isAntigravity: false,
      resolveRuntimeConfigForSend: () => null,
    }),
  ).toEqual({ ok: false, error: messages.missingRuntimeConfig });
});

test("ComposerPlusMenuPanel renders the scheduled message action with matching hint", () => {
  const noop = () => {};
  const newChatHtml = renderLocalized(
    createElement(ComposerPlusMenuPanel, {
      sessionMode: "plan",
      canEditMode: true,
      showAskMode: false,
      canOpenRoute: false,
      showRoute: false,
      onSelectMode: noop,
      onPickImage: noop,
      onOpenRoute: noop,
      onAddScheduledMessage: noop,
      newConversation: true,
    }),
    "zh-CN",
  );
  expect(newChatHtml).toContain("定时消息");
  expect(newChatHtml).toContain("让第一条消息在指定时间发送");

  const existingChatHtml = renderLocalized(
    createElement(ComposerPlusMenuPanel, {
      sessionMode: "agent",
      canEditMode: true,
      showAskMode: false,
      canOpenRoute: false,
      showRoute: false,
      onSelectMode: noop,
      onPickImage: noop,
      onOpenRoute: noop,
      onAddScheduledMessage: noop,
      newConversation: false,
    }),
    "zh-CN",
  );
  expect(existingChatHtml).toContain("延时发送或按周期发送到当前对话");

  const hiddenHtml = renderLocalized(
    createElement(ComposerPlusMenuPanel, {
      sessionMode: "agent",
      canEditMode: true,
      canOpenRoute: false,
      onSelectMode: noop,
      onPickImage: noop,
      onOpenRoute: noop,
    }),
    "zh-CN",
  );
  expect(hiddenHtml).not.toContain("定时消息");
});
