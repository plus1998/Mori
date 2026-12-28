import { expect, test } from "bun:test";
import { createElement, createRef } from "react";
import type { TFunction } from "i18next";
import { AssistantHarnessModel } from "../src/renderer/AssistantModelPicker";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import { ComposerAcpModelTrigger } from "../src/renderer/ComposerAcpModelTrigger";
import { describeAcpModelId, formatAcpModelLabel } from "../src/renderer/acp-model-display";
import { renderLocalized } from "./i18n-test";

const models = [
  { id: "claude-4-sonnet", displayName: "Sonnet 4", current: false, default: false },
  { id: "gpt-5.3-codex", displayName: "GPT-5.3 Codex", current: true, default: false },
];

const anchorRef = createRef<HTMLDivElement>();

test("ACP composer trigger uses the model trigger, not the orchestration empty state", () => {
  const markup = renderLocalized(
    createElement(ComposerAcpModelTrigger, {
      anchorRef,
      models,
      selectedModelId: "claude-4-sonnet",
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("composer-model-trigger");
  expect(markup).toContain("composer-acp-model-trigger");
  expect(markup).toContain("Sonnet 4");
  expect(markup).not.toContain("选择编排组合");
  expect(markup).not.toContain("添加模型服务商");
  expect(markup).not.toContain("is-empty");
});

test("ACP composer trigger shows default label when no model is selected", () => {
  const markup = renderLocalized(
    createElement(ComposerAcpModelTrigger, {
      anchorRef,
      models,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("跟随当前默认模型");
  expect(markup).toContain("账号不可用");
});

test("ACP composer trigger aria-label includes the selected Grok account", () => {
  const markup = renderLocalized(
    createElement(ComposerAcpModelTrigger, {
      anchorRef,
      models,
      selectedModelId: "claude-4-sonnet",
      accounts: [{
        id: "acc-1",
        name: "Work Grok",
        enabled: true,
        apiKeyPreview: "key_…",
        createdAt: "",
        updatedAt: "",
      }],
      selectedAccountId: "acc-1",
      onAccountChange: () => undefined,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("Work Grok");
  expect(markup).toContain("composer-hover-tooltip-wrap");
});

test("ACP composer trigger formats default[] as Auto and renders inline loading indicator while catalog loads", () => {
  const markup = renderLocalized(
    createElement(ComposerAcpModelTrigger, {
      anchorRef,
      models: [],
      selectedModelId: "default[]",
      loading: true,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain(">Auto<");
  expect(markup).not.toContain("default[]");
  expect(markup).toContain('aria-busy="true"');
  expect(markup).toContain("composer-acp-model-loading-icon");
});

test("ACP composer trigger formats raw bracketed wire IDs and uses knownModels for display while catalog loads", () => {
  const rawMarkup = renderLocalized(
    createElement(ComposerAcpModelTrigger, {
      anchorRef,
      models: [],
      selectedModelId: "claude-4.5-sonnet[reasoning_effort=high,fast=true]",
      loading: true,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(rawMarkup).toContain(">claude-4.5-sonnet<");
  expect(rawMarkup).not.toContain("reasoning_effort=high");
  expect(rawMarkup).toContain("高推理");
  expect(rawMarkup).toContain("快速");

  const knownMarkup = renderLocalized(
    createElement(ComposerAcpModelTrigger, {
      anchorRef,
      models: [],
      knownModels: [
        {
          id: "claude-4.5-sonnet[reasoning_effort=high]",
          displayName: "Claude 4.5 Sonnet",
          current: false,
          default: false,
        },
      ],
      selectedModelId: "claude-4.5-sonnet[reasoning_effort=high]",
      loading: true,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(knownMarkup).toContain(">Claude 4.5 Sonnet<");
  expect(knownMarkup).toContain("高推理");
});

test("describeAcpModelId and formatAcpModelLabel normalize wire model IDs", () => {
  const t = ((key: string, params?: Record<string, string>) => {
    if (key === "settings.acpModel.variant.effort.high") return "高推理";
    if (key === "settings.acpModel.variant.context") return `${params?.size} 上下文`;
    return key;
  }) as unknown as TFunction;

  expect(describeAcpModelId("default[]", t)).toEqual({ label: "Auto", tags: [] });
  expect(describeAcpModelId("auto", t)).toEqual({ label: "Auto", tags: [] });
  expect(formatAcpModelLabel("default[]", t)).toBe("Auto");
  expect(formatAcpModelLabel("claude-4.5-sonnet[context=1m,reasoning_effort=high]", t)).toBe(
    "claude-4.5-sonnet · 1M 上下文 · 高推理",
  );
});

test("assistant uses the Antigravity icon and a human-readable Gemini model name", () => {
  const markup = renderLocalized(createElement(AssistantHarnessModel, {
    settings: {
      ...DEFAULT_MORI_ASSISTANT_SETTINGS,
      accountMode: "manual",
      agent: "antigravity",
      agyModel: "gemini-4-hydrogen",
    },
  }), "zh-CN");
  expect(markup).toContain('src="./agent-icons/gemini.png"');
  expect(markup).toContain('alt="Antigravity"');
  expect(markup).toContain(">Gemini 4 Hydrogen</span>");
});

test("recommended assistant harness model shows icon with model and thinking effort only", () => {
  const markup = renderLocalized(createElement(AssistantHarnessModel, {
    settings: {
      ...DEFAULT_MORI_ASSISTANT_SETTINGS,
      accountMode: "recommended",
      recommendedAccounts: {
        providers: [
          { provider: "antigravity", modelId: "gemini-helium", thinkingLevel: "high" },
          { provider: "codex" },
        ],
      },
    },
  }), "zh-CN");
  expect(markup).toContain('src="./agent-icons/gemini.png"');
  expect(markup).toContain(">Gemini Helium</span>");
  expect(markup).toContain(">高</span>");
  expect(markup).not.toContain(">推荐");
  expect(markup).not.toContain(">Antigravity");

  const defaultMarkup = renderLocalized(createElement(AssistantHarnessModel, {
    settings: {
      ...DEFAULT_MORI_ASSISTANT_SETTINGS,
      accountMode: "recommended",
      recommendedAccounts: {
        providers: [{ provider: "codex" }],
      },
    },
  }), "zh-CN");
  expect(defaultMarkup).toContain('src="./agent-icons/codex.ico"');
  expect(defaultMarkup).toContain(">默认</span>");
  expect(defaultMarkup).not.toContain(">推荐");
  expect(defaultMarkup).not.toContain(">Codex");
});
