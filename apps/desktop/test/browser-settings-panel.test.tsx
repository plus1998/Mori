import { expect, test } from "bun:test";
import { BrowserSettingsPanel } from "../src/renderer/BrowserSettingsPanel";
import { defaultBrowserSettings } from "../src/shared/browser";
import { renderLocalized } from "./i18n-test";

const panel = <BrowserSettingsPanel settings={defaultBrowserSettings()} onSave={async () => {}} />;

test("CloakBrowser keeps the main actions and free key link outside the collapsed advanced controls", () => {
  const markup = renderLocalized(panel, "zh-CN");
  const [card, details] = markup
    .slice(markup.indexOf('class="settings-ui-group cloakbrowser-settings-card"'))
    .split("<details");
  expect(card).toContain("安装状态");
  expect(card).toContain("检测");
  expect(card).toContain("一键安装");
  expect(card).toContain('href="https://cloakbrowser.dev/free"');
  expect(card).toMatch(/<input[^>]*aria-labelledby="[^"]+"[^>]*type="password"/);
  expect(card).not.toContain("自定义二进制路径");
  expect(details).toMatch(/^ class="cloakbrowser-settings-details">/);
  expect(details).toContain("安装详情与高级设置");
  expect(details).toContain("自定义二进制路径（可选）");
});

test("CloakBrowser advanced and primary controls use the selected language", () => {
  const markup = renderLocalized(panel, "en-US");
  expect(markup).toContain("Installation status");
  expect(markup).toContain("Global license key");
  expect(markup).toContain("Installation details and advanced settings");
  expect(markup).toContain("Custom binary path (optional)");
  expect(markup).not.toMatch(/[\u3400-\u9fff]|settings\.browser\.cloak\./u);
});
