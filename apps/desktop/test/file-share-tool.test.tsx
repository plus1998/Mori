import { expect, test } from "bun:test";
import { createElement } from "react";
import { TaskPanelNewTab } from "../src/renderer/TaskPanelNewTab";
import { renderLocalized } from "./i18n-test";

test("task sidebar exposes the file sharing dialog with other project tools", () => {
  const home = (hideProjectTools: boolean) =>
    createElement(TaskPanelNewTab, {
      tabId: "home",
      hideProjectTools,
      onOpenTool: () => {},
      onNavigate: async () => {},
    });
  expect(renderLocalized(home(false), "zh-CN")).toContain("<span>文件分享</span>");
  expect(renderLocalized(home(false), "en-US")).toContain("<span>File sharing</span>");
  expect(renderLocalized(home(true), "zh-CN")).not.toContain("文件分享");
});
