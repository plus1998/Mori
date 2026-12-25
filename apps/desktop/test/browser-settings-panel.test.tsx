import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "bun:test";
import { BrowserSettingsPanel } from "../src/renderer/BrowserSettingsPanel";
import { defaultBrowserSettings } from "../src/shared/browser";
import { renderLocalized } from "./i18n-test";

test("BrowserSettingsPanel includes both built-in browser and CloakBrowser licensed/local sections in zh-CN", () => {
  const markup = renderLocalized(
    <BrowserSettingsPanel settings={defaultBrowserSettings()} onSave={async () => {}} />,
    "zh-CN",
  );
  expect(markup).toContain("CloakBrowser");
  expect(markup).toContain("授权版");
  expect(markup).toContain("本地版");
  expect(markup).toContain("全局密钥");
  expect(markup).toContain("本地路径");
  expect(markup).toContain("检测");
  expect(markup).toContain("安装");
  expect(markup).toContain('href="https://cloakbrowser.dev/free"');
  expect(markup).toMatch(/<input[^>]*aria-labelledby="[^"]+"[^>]*type="password"/);
  expect(markup).not.toContain("前往设置");
});

test("BrowserSettingsPanel renders cleanly in en-US with CloakBrowser controls", () => {
  const markup = renderLocalized(
    <BrowserSettingsPanel settings={defaultBrowserSettings()} onSave={async () => {}} />,
    "en-US",
  );
  expect(markup).toContain("CloakBrowser");
  expect(markup).toContain("Licensed");
  expect(markup).toContain("Local");
  expect(markup).toContain("Status");
  expect(markup).toContain("License key");
  expect(markup).toContain("Binary path");
  expect(markup).not.toContain("Open settings");
  expect(markup).not.toMatch(/[\u3400-\u9fff]|settings\.browser\.cloak\./u);
});

test("Settings sidebar merges CloakBrowser into the browser entry without a separate menu item", () => {
  const appSource = readFileSync(path.resolve(import.meta.dir, "../src/renderer/App.tsx"), "utf8");
  expect(appSource).not.toContain('id: "cloakbrowser"');
  expect(appSource).not.toContain("LazyCloakBrowserSettingsPanel");
  const navStart = appSource.indexOf("const settingsNavGroups = useMemo");
  expect(navStart).toBeGreaterThan(-1);
  const browserNavIndex = appSource.indexOf('id: "browser"', navStart);
  expect(browserNavIndex).toBeGreaterThan(-1);
  const browserNavSlice = appSource.slice(browserNavIndex, browserNavIndex + 500);
  expect(browserNavSlice).toContain('"cloakbrowser"');
  expect(browserNavSlice).toContain('"指纹浏览器"');
});
