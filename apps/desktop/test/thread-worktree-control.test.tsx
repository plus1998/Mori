import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadWorktreeControl } from "../src/renderer/ThreadWorktreeControl";
import { withTestLanguage } from "./support/test-language";

withTestLanguage("zh-CN");

test("popover presentation renders only the settings icon trigger when direct mode is active", () => {
  const markup = renderToStaticMarkup(
    <ThreadWorktreeControl
      workspacePath="/repo"
      mode="direct"
      busy={false}
      presentation="popover"
      onModeChange={() => {}}
      onLocationChange={() => {}}
    />,
  );

  expect(markup).toContain('class="thread-worktree-bar"');
  expect(markup).toContain("thread-worktree-settings");
  expect(markup).toContain('aria-label="配置本地环境"');
  expect(markup).not.toContain('role="status"');
  expect(markup).not.toContain("新建工作树");
});

test("popover presentation shows active worktree status next to the settings icon trigger", () => {
  const isolatedMarkup = renderToStaticMarkup(
    <ThreadWorktreeControl
      workspacePath="/repo"
      mode="isolated"
      busy={false}
      presentation="popover"
      onModeChange={() => {}}
      onLocationChange={() => {}}
    />,
  );

  expect(isolatedMarkup).toContain('role="status"');
  expect(isolatedMarkup).toContain("新建工作树");
  expect(isolatedMarkup).toContain("is-worktree-active");

  const errorMarkup = renderToStaticMarkup(
    <ThreadWorktreeControl
      workspacePath="/repo"
      mode="direct"
      selectionError="草稿选中的工作树已失效"
      busy={false}
      presentation="popover"
      onModeChange={() => {}}
      onLocationChange={() => {}}
    />,
  );

  expect(errorMarkup).toContain("needs-attention");
  expect(errorMarkup).toContain("工作树需检查");
});

test("inline presentation renders the worktree card directly without the corner trigger", () => {
  const markup = renderToStaticMarkup(
    <ThreadWorktreeControl
      workspacePath="/repo"
      mode="direct"
      busy={false}
      onModeChange={() => {}}
      onLocationChange={() => {}}
    />,
  );

  expect(markup).toContain('class="thread-worktree-card"');
  expect(markup).toContain("新建工作树");
  expect(markup).toContain("位置与详情");
  expect(markup).not.toContain("thread-worktree-bar");
});
