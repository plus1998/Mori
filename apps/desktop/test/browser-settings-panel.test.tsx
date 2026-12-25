import { expect, test } from "bun:test";
import { BrowserSettingsPanel } from "../src/renderer/BrowserSettingsPanel";
import { CloakBrowserSettingsPanel } from "../src/renderer/CloakBrowserSettingsPanel";
import { defaultBrowserSettings } from "../src/shared/browser";
import { renderLocalized } from "./i18n-test";

test("BrowserSettingsPanel stays focused on built-in browser and links to CloakBrowser settings", () => {
  const markup = renderLocalized(
    <BrowserSettingsPanel
      settings={defaultBrowserSettings()}
      onSave={async () => {}}
      onOpenCloakBrowserSettings={() => {}}
    />,
    "zh-CN",
  );
  expect(markup).not.toContain("一键安装");
  expect(markup).not.toContain("全局密钥");
  expect(markup).not.toContain("本地路径");
  expect(markup).toContain("CloakBrowser");
  expect(markup).toContain("前往设置");
});

test("CloakBrowserSettingsPanel separates licensed and local builds in zh-CN", () => {
  const markup = renderLocalized(<CloakBrowserSettingsPanel />, "zh-CN");
  expect(markup).toContain("授权版");
  expect(markup).toContain("本地版");
  expect(markup).toContain("全局密钥");
  expect(markup).toContain("本地路径");
  expect(markup).toContain("检测");
  expect(markup).toContain("安装");
  expect(markup).toContain('href="https://cloakbrowser.dev/free"');
  expect(markup).toMatch(/<input[^>]*aria-labelledby="[^"]+"[^>]*type="password"/);
});

test("CloakBrowserSettingsPanel renders cleanly in en-US", () => {
  const markup = renderLocalized(<CloakBrowserSettingsPanel />, "en-US");
  expect(markup).toContain("Licensed");
  expect(markup).toContain("Local");
  expect(markup).toContain("Status");
  expect(markup).toContain("License key");
  expect(markup).toContain("Binary path");
  expect(markup).not.toMatch(/[\u3400-\u9fff]|settings\.browser\.cloak\./u);
});
