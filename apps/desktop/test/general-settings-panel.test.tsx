import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { GeneralSettingsPanel } from "../src/renderer/GeneralSettingsPanel";
import { NotificationPreferencesPanel } from "../src/renderer/NotificationPreferencesPanel";
import { renderLocalized } from "./i18n-test";

test("appearance settings renders theme and typography controls in Chinese", () => {
  const markup = renderLocalized(
    createElement(GeneralSettingsPanel, {
      theme: "system",
      onThemeChange: () => undefined,
      typography: { uiFontSize: 14, codeFontSize: 12 },
      onTypographyChange: () => undefined,
      terminalPlacement: "bottom",
      onTerminalPlacementChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("外观");
  expect(markup).toContain("主题");
  expect(markup).toContain("UI 字号");
  expect(markup).toContain("代码字号");
  expect(markup).not.toContain("语言");
  expect(markup).not.toContain("模型吞吐");
  expect(markup.match(/type="number"/g)).toHaveLength(2);
  expect(markup).toMatch(/min="11" max="16" step="1" value="14"/);
  expect(markup).toMatch(/min="8" max="24" step="1" value="12"/);
});

test("appearance settings render the terminal placement options in Chinese", () => {
  const renderWithPlacement = (terminalPlacement: "bottom" | "side") =>
    renderLocalized(
      createElement(GeneralSettingsPanel, {
        theme: "system",
        onThemeChange: () => undefined,
        typography: { uiFontSize: 14, codeFontSize: 12 },
        onTypographyChange: () => undefined,
        terminalPlacement,
        onTerminalPlacementChange: () => undefined,
      }),
      "zh-CN",
    );

  const markup = renderWithPlacement("bottom");
  expect(markup).toContain('settings-section-label">终端<');
  expect(markup).toContain("显示位置");
  expect(markup).toContain("底部面板停在对话下方；右侧面板在任务面板中以标签页打开。");
  expect(markup).toContain("底部面板");
  expect(markup).toContain("右侧面板");
  expect(markup).toMatch(/checked="" value="bottom"/);
  expect(markup).toMatch(/value="side"(?![^>]*checked)/);

  const side = renderWithPlacement("side");
  expect(side).toMatch(/checked="" value="side"/);
  expect(side).toMatch(/value="bottom"(?![^>]*checked)/);
});

test("appearance settings renders English labels without language section", () => {
  const markup = renderLocalized(
    createElement(GeneralSettingsPanel, {
      theme: "light",
      onThemeChange: () => undefined,
      typography: { uiFontSize: 15, codeFontSize: 13 },
      onTypographyChange: () => undefined,
      terminalPlacement: "side",
      onTerminalPlacementChange: () => undefined,
    }),
    "en-US",
  );

  expect(markup).toContain("Appearance");
  expect(markup).toContain("Theme");
  expect(markup).not.toContain("Language");
  expect(markup).toContain("UI font size");
  expect(markup).toMatch(/min="11" max="16" step="1" value="15"/);
  expect(markup).not.toContain("Model throughput");
  expect(markup).toContain("Bottom panel");
  expect(markup).toContain("Right panel");
  expect(markup).toMatch(/checked="" value="side"/);
});

test("preferences panel puts language under the general section", () => {
  const markup = renderLocalized(
    createElement(NotificationPreferencesPanel, {
      settings: {
        turnCompletion: "unfocused",
        permissionEnabled: true,
        questionEnabled: true,
      },
      onSave: async () => undefined,
      localePreference: "system",
      onLocalePreferenceChange: () => undefined,
      cacheBreakTipsEnabled: true,
      onCacheBreakTipsEnabledChange: () => undefined,
      followUpDeliveryMode: "steer",
      onFollowUpDeliveryModeChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("常规");
  expect(markup).toContain("语言");
  expect(markup).toContain("跟随系统");
  expect(markup).toContain("简体中文");
  expect(markup).toContain("English");
  expect(markup).toContain("通知");
  expect(markup).toContain("显示");
  expect(markup).toContain("缓存失效提醒");
  expect(markup).toContain("配置漂移、缓存失效、命中率骤降与长闲置时显示提示词缓存提示。");
  expect(markup).toContain("追加消息处理");
  expect(markup).toContain("排队执行");
  expect(markup).toContain("调整方向");
  expect(markup).toContain("默认审批模式");
  expect(markup).toContain("新建对话时 Composer 默认使用的执行审批档位。");
  expect(markup).toContain("请求批准");
  expect(markup).toContain("替我审批");
  expect(markup).toContain("完全访问");
  expect(markup).toContain("思考过程");
  expect(markup).toContain("生成时显示，完成后自动隐藏。");
  expect(markup).toContain(">收起<");
  expect(markup).toContain(">展开<");

  const generalIdx = markup.indexOf('settings-section-label">常规<');
  const notificationsIdx = markup.indexOf('settings-section-label">通知<');
  const displayIdx = markup.indexOf('settings-section-label">显示<');
  const billingIdx = markup.indexOf("显示用量");
  const thinkingLabelIdx = markup.indexOf(">思考过程<");
  const cacheIdx = markup.indexOf("缓存失效提醒");
  const tokenIdx = markup.indexOf("模型吞吐");
  expect(generalIdx).toBeGreaterThan(-1);
  expect(notificationsIdx).toBeGreaterThan(generalIdx);
  expect(displayIdx).toBeGreaterThan(notificationsIdx);
  expect(billingIdx).toBeGreaterThan(displayIdx);
  expect(tokenIdx).toBeGreaterThan(displayIdx);
  expect(thinkingLabelIdx).toBeGreaterThan(displayIdx);
  expect(cacheIdx).toBeGreaterThan(displayIdx);
  expect(thinkingLabelIdx).toBeGreaterThan(tokenIdx);
  expect(cacheIdx).toBeGreaterThan(thinkingLabelIdx);
});

test("preferences panel renders cache break tips in English", () => {
  const markup = renderLocalized(
    createElement(NotificationPreferencesPanel, {
      settings: {
        turnCompletion: "unfocused",
        permissionEnabled: true,
        questionEnabled: true,
      },
      onSave: async () => undefined,
      localePreference: "en-US",
      onLocalePreferenceChange: () => undefined,
      cacheBreakTipsEnabled: false,
      onCacheBreakTipsEnabledChange: () => undefined,
      followUpDeliveryMode: "queue",
      onFollowUpDeliveryModeChange: () => undefined,
    }),
    "en-US",
  );

  expect(markup).toContain("Cache break tips");
  expect(markup).toContain(
    "Show prompt-cache tips for config drift, cache invalidation, hit-rate drops, and long idle sessions.",
  );
  expect(markup).toContain("Follow-up handling");
  expect(markup).toContain("Queue");
  expect(markup).toContain("Steer");
  expect(markup).toContain("Default approval mode");
  expect(markup).toContain("Execution approval mode used by Composer for new sessions.");
  expect(markup).toContain("Request approval");
  expect(markup).toContain("Approve for me");
  expect(markup).toContain("Full access");
  expect(markup).toContain("Thinking content");
  expect(markup).toContain(
    "Visible while generating; hidden after it finishes.",
  );
  expect(markup).toContain(">Collapsed<");
  expect(markup).toContain(">Expanded<");
  expect(markup).toMatch(/role="switch" aria-checked="false"/);
});

test("preferences panel renders the Composer billing toggle", () => {
  const markup = renderLocalized(
    createElement(NotificationPreferencesPanel, {
      settings: {
        turnCompletion: "unfocused",
        permissionEnabled: true,
        questionEnabled: true,
      },
      onSave: async () => undefined,
      localePreference: "system",
      onLocalePreferenceChange: () => undefined,
      cacheBreakTipsEnabled: true,
      onCacheBreakTipsEnabledChange: () => undefined,
      followUpDeliveryMode: "steer",
      onFollowUpDeliveryModeChange: () => undefined,
      showBilling: false,
      onShowBillingChange: () => undefined,
      tokenSpeedMode: "throughput",
      onTokenSpeedModeChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("显示用量");
  expect(markup).toContain("在 Composer 中显示对话累计用量和费用。");
  expect(markup).toContain("模型吞吐");
  expect(markup).toContain("显示首字时间（TTFT）与总吞吐。");
  expect(markup).toContain(">隐藏<");
  expect(markup).toContain(">吞吐<");
  expect(markup).toContain(">详细<");
  expect(markup).toMatch(/data-option-value="throughput" data-option-selected="true">吞吐</);
  expect(markup).toMatch(/role="switch" aria-checked="true"/);
});

test("general preferences panel renders the token speed select, hidden by default", () => {
  const markup = renderLocalized(
    createElement(NotificationPreferencesPanel, {
      settings: {
        turnCompletion: "unfocused",
        permissionEnabled: true,
        questionEnabled: true,
      },
      onSave: async () => undefined,
      localePreference: "en-US",
      onLocalePreferenceChange: () => undefined,
      cacheBreakTipsEnabled: false,
      onCacheBreakTipsEnabledChange: () => undefined,
      followUpDeliveryMode: "queue",
      onFollowUpDeliveryModeChange: () => undefined,
    }),
    "en-US",
  );

  expect(markup).toContain("Display");
  expect(markup).toContain("Model throughput");
  expect(markup).toContain(
    "No speed info is shown.",
  );
  expect(markup).toContain(">Hidden<");
  expect(markup).toContain(">Throughput<");
  expect(markup).toContain(">Detailed<");
  expect(markup).toMatch(/data-option-value="hidden" data-option-selected="true">Hidden</);
  expect(markup).toMatch(/role="switch" aria-checked="false"/);
});

test("thinking content hint follows the selected display mode", () => {
  const renderWithMode = (mode: "ephemeral" | "collapsed" | "expanded") =>
    renderLocalized(
      createElement(NotificationPreferencesPanel, {
        settings: {
          turnCompletion: "unfocused",
          permissionEnabled: true,
          questionEnabled: true,
        },
        onSave: async () => undefined,
        localePreference: "system",
        onLocalePreferenceChange: () => undefined,
        cacheBreakTipsEnabled: false,
        onCacheBreakTipsEnabledChange: () => undefined,
        followUpDeliveryMode: "queue",
        onFollowUpDeliveryModeChange: () => undefined,
        thinkingDisplayMode: mode,
        onThinkingDisplayModeChange: () => undefined,
      }),
      "zh-CN",
    );
  expect(renderWithMode("ephemeral")).toContain("生成时显示，完成后自动隐藏。");
  expect(renderWithMode("collapsed")).toContain("完成后默认收起，可随时展开。");
  expect(renderWithMode("expanded")).toContain("完成后默认展开，可随时收起。");
});
test("settings sidebar uses the configurable UI font size", () => {
  const styles = readFileSync(new URL("../src/renderer/styles.css", import.meta.url), "utf8");

  expect(styles).toMatch(
    /\.settings-nav-back,\s*\.settings-nav-item\s*\{[^}]*font-size: var\(--ui-font-size\);/s,
  );
  expect(styles).toMatch(/\.settings-nav-search-input\s*\{[^}]*font-size: var\(--ui-font-size\);/s);
  expect(styles).toMatch(
    /\.settings-nav-group-label\s*\{[^}]*font-size: max\(10px, calc\(var\(--ui-font-size\) - 3px\)\);/s,
  );
});

test("settings open fully hides the primary sidebar", () => {
  const styles = readFileSync(new URL("../src/renderer/styles.css", import.meta.url), "utf8");

  expect(styles).toMatch(
    /\.shell\.shell-settings-open\s*>\s*\.codex-sidebar\s*\{[^}]*opacity:\s*0;[^}]*visibility:\s*hidden;[^}]*pointer-events:\s*none;/s,
  );
  expect(styles).toMatch(
    /html\[data-platform="darwin"\]\s*\.settings-nav,\s*html\[data-platform="darwin"\]\[data-window-focused="true"\]\s*\.settings-nav\s*\{[^}]*background:\s*transparent;/s,
  );
});
