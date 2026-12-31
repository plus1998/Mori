import { readFileSync } from "node:fs";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createElement } from "react";
import * as ReactDOM from "react-dom";
import { AccountWakeDialog } from "../src/renderer/components/AccountWakeDialog";
import {
  AccountWakeBatchesPanel,
  type WakeBatchApi,
} from "../src/renderer/components/AccountWakeBatchesPanel";
import { AntigravityAccountsPanel } from "../src/renderer/AntigravityAccountsPanel";
import { accountWakeTranslations } from "../src/shared/account-wake-i18n";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";
import { renderLocalized } from "./i18n-test";

function withInlinePortal<T>(fn: () => T): T {
  const previousDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = { body: {} };
  const portalSpy = spyOn(ReactDOM, "createPortal").mockImplementation((node) => node as never);
  try {
    return fn();
  } finally {
    portalSpy.mockRestore();
    if (previousDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = previousDocument;
    }
  }
}

const noopBatchApi: WakeBatchApi = {
  list: async () => ({ version: 1, batches: [] }),
  save: async () => ({ version: 1, batches: [] }),
  remove: async () => ({ version: 1, batches: [] }),
  run: async () => ({ version: 1, batches: [] }),
};

afterEach(() => {
  // Keep globalThis.window clean between tests if touched.
  if ("window" in globalThis && (globalThis as { window?: unknown }).window === undefined) {
    delete (globalThis as { window?: unknown }).window;
  }
});

describe("wake i18n copy", () => {
  test("updates auto wake model copy to cheapest & latest in zh-CN and en-US", () => {
    expect(accountWakeTranslations["zh-CN"]["wakeBatch.auto"]).toBe("自动选择（最便宜且最新）");
    expect(accountWakeTranslations["en-US"]["wakeBatch.auto"]).toBe("Auto (cheapest & latest)");
    expect(i18nCatalogs["zh-CN"].translation["settings.openaiAccounts.wakeModelAuto"]).toBe(
      "自动选择（最便宜且最新）",
    );
    expect(i18nCatalogs["en-US"].translation["settings.openaiAccounts.wakeModelAuto"]).toBe(
      "Auto (cheapest & latest)",
    );
  });
});

describe("AccountWakeDialog", () => {
  const baseProps = {
    open: true,
    accountName: "Demo Account",
    canWake: true,
    busy: false,
    wakeModel: null as string | null,
    wakeModelReady: true,
    wakeModelSaving: false,
    wakeModelError: "",
    wakeModels: [
      { modelId: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" },
      { modelId: "gemini-4-hydrogen", displayName: "Gemini 4 Hydrogen" },
    ],
    defaultWakeModel: "gemini-3.8-flash",
    onModelChange: () => {},
    onWake: () => {},
    onClose: () => {},
  };

  test("renders nothing when closed", () => {
    const html = withInlinePortal(() =>
      renderLocalized(createElement(AccountWakeDialog, { ...baseProps, open: false }), "zh-CN"),
    );
    expect(html).toBe("");
  });

  test("renders dialog styling, auto cheapest-latest option, and localized labels", () => {
    const zh = withInlinePortal(() =>
      renderLocalized(createElement(AccountWakeDialog, baseProps), "zh-CN"),
    );
    expect(zh).toContain("codex-catalog-dialog codex-wake-dialog");
    expect(zh).toContain("codex-wake-model-setting");
    expect(zh).toContain("Demo Account");
    expect(zh).toContain("自动选择（最便宜且最新） · gemini-3.8-flash");
    expect(zh).toContain("Gemini 3.8 Flash");
    expect(zh).toContain("Gemini 4 Hydrogen");
    expect(zh).toContain("发送 hi");
    expect(zh).not.toContain("Luna");

    const en = withInlinePortal(() =>
      renderLocalized(createElement(AccountWakeDialog, baseProps), "en-US"),
    );
    expect(en).toContain("Auto (cheapest &amp; latest) · gemini-3.8-flash");
    expect(en).toContain("Send hi");
    expect(en).not.toContain("Luna");
  });

  test("preserves custom selected model missing from catalog and renders status/error states", () => {
    const html = withInlinePortal(() =>
      renderLocalized(
        createElement(AccountWakeDialog, {
          ...baseProps,
          wakeModel: "custom-model-v1",
          wakeModelSaving: true,
          wakeModelError: "permission denied",
          status: {
            phase: "done",
            message: "已收到回复，额度已刷新。",
            reply: "Hi! How can I help?",
          },
        }),
        "zh-CN",
      ),
    );
    expect(html).toContain(
      '<span data-option-value="custom-model-v1" data-option-selected="true">custom-model-v1</span>',
    );
    expect(html).toContain("正在保存…");
    expect(html).toContain('role="alert"');
    expect(html).toContain("当前账号或应用没有所需权限。请检查授权或访问设置。");
    expect(html).not.toContain("permission denied");
    expect(html).toContain('class="codex-account-wake-status" data-phase="done"');
    expect(html).toContain("Hi! How can I help?");
  });

  test("disables Send hi when canWake is false or wake already succeeded", () => {
    const cannotWake = withInlinePortal(() =>
      renderLocalized(createElement(AccountWakeDialog, { ...baseProps, canWake: false }), "zh-CN"),
    );
    expect(cannotWake).toMatch(/<button[^>]*disabled=""[^>]*>.*发送 hi<\/button>/u);

    const alreadyDone = withInlinePortal(() =>
      renderLocalized(
        createElement(AccountWakeDialog, {
          ...baseProps,
          status: { phase: "done", message: "done", reply: "hi" },
        }),
        "zh-CN",
      ),
    );
    expect(alreadyDone).toMatch(/<button[^>]*disabled=""[^>]*>.*发送 hi<\/button>/u);
  });
});

describe("AccountWakeBatchesPanel", () => {
  test("renders ChatGPT configuration with auto defaultModelId", () => {
    const html = withInlinePortal(() =>
      renderLocalized(
        createElement(AccountWakeBatchesPanel, {
          eyebrow: "CHATGPT ACCOUNTS",
          defaultSubtitle: "ChatGPT",
          accounts: [
            {
              id: "oa-1",
              name: "Codex Alpha",
              subtitle: "alpha@example.test",
              ready: true,
            },
          ],
          model: null,
          defaultModelId: "gpt-5.4-nano",
          models: [{ modelId: "gpt-5.4-nano", displayName: "GPT-5.4 Nano" }],
          modelBusy: false,
          modelError: "",
          onModelChange: async () => {},
          api: noopBatchApi,
          hideTrigger: true,
          open: true,
        }),
        "zh-CN",
      ),
    );
    expect(html).toContain("CHATGPT ACCOUNTS");
    expect(html).toContain("唤醒模型 · 自动选择（最便宜且最新） · gpt-5.4-nano");
    expect(html).not.toContain("codex-action-secondary\">");
    expect(html).not.toContain("Luna");
  });

  test("renders Antigravity configuration with trigger button and English auto defaultModelId", () => {
    const html = withInlinePortal(() =>
      renderLocalized(
        createElement(AccountWakeBatchesPanel, {
          eyebrow: "ANTIGRAVITY ACCOUNTS",
          defaultSubtitle: "Antigravity",
          accounts: [
            {
              id: "agy-1",
              name: "AGY Primary",
              subtitle: "agy@example.test",
              ready: true,
            },
          ],
          model: null,
          defaultModelId: "gemini-3.8-flash",
          models: [{ modelId: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" }],
          modelBusy: false,
          modelError: "",
          onModelChange: async () => {},
          api: noopBatchApi,
          open: true,
        }),
        "en-US",
      ),
    );
    expect(html).toContain("Batch wake-up");
    expect(html).toContain("ANTIGRAVITY ACCOUNTS");
    expect(html).toContain("Wake-up model · Auto (cheapest &amp; latest) · gemini-3.8-flash");
    expect(html).not.toContain("CHATGPT ACCOUNTS");
    expect(html).not.toContain("Luna");
  });
});

describe("AntigravityAccountsPanel and OpenAIAccountsPanel wake wiring", () => {
  test("AntigravityAccountsPanel renders batch wake button in header", () => {
    const previousWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { eco: undefined };
    try {
      const zh = renderLocalized(
        createElement(AntigravityAccountsPanel, { available: true }),
        "zh-CN",
      );
      expect(zh).toContain("批量唤醒");
      expect(zh).toContain("codex-action-secondary");

      const en = renderLocalized(
        createElement(AntigravityAccountsPanel, { available: true }),
        "en-US",
      );
      expect(en).toContain("Batch wake-up");
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = previousWindow;
      }
    }
  });

  test("both account panels reuse AccountWakeDialog and AccountWakeBatchesPanel without Luna fallback", () => {
    const openaiSource = readFileSync(
      new URL("../src/renderer/components/OpenAIAccountsPanel.tsx", import.meta.url),
      "utf8",
    );
    expect(openaiSource).toContain("AccountWakeDialog");
    expect(openaiSource).toContain("AccountWakeBatchesPanel");
    expect(openaiSource).toContain("selectCheapestLatestWakeModel");
    expect(openaiSource).toContain("apiPricing?.shortContext");
    expect(openaiSource).not.toContain("latestLunaModelId");

    const agySource = readFileSync(
      new URL("../src/renderer/AntigravityAccountsPanel.tsx", import.meta.url),
      "utf8",
    );
    expect(agySource).toContain("AccountWakeDialog");
    expect(agySource).toContain("AccountWakeBatchesPanel");
    expect(agySource).toContain('eyebrow="ANTIGRAVITY ACCOUNTS"');
    expect(agySource).toContain('defaultSubtitle="Antigravity"');
    expect(agySource).toContain("antigravityAccountsWake");
    expect(agySource).toContain("antigravityAccountsGetWakeModel");
    expect(agySource).toContain("listCachedAntigravityWakeModels");
    expect(agySource).toContain("selectCheapestLatestWakeModel");
    expect(agySource).toContain("resolveAntigravityModelUnitPricing");

    const batchSource = readFileSync(
      new URL("../src/renderer/components/AccountWakeBatchesPanel.tsx", import.meta.url),
      "utf8",
    );
    expect(batchSource).not.toContain("OpenAIAccount");
    expect(batchSource).not.toContain("canUseOpenAIAccountCredentials");
    expect(batchSource).not.toContain("openAIAccountsWakeBatches");
  });
});
