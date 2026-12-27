// Standalone real-browser smoke for WorktreeSettingsPanel. The only IPC is the in-page fake below.
// Run: bun run apps/desktop/test/worktree-settings-ui.browser.ts
import { strict as assert } from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mori-worktree-ui-"));
const desktop = path.resolve(import.meta.dir, "..");
const resolve = (id: string) => JSON.stringify(Bun.resolveSync(id, desktop));
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const entry = path.join(tmp, "fixture.tsx");
  const source = [
    'import { jsx } from ' + resolve("react/jsx-runtime") + ';',
    'import { createRoot } from ' + resolve("react-dom/client") + ';',
    'import i18n from ' + resolve("i18next") + ';',
    'import { initReactI18next } from ' + resolve("react-i18next") + ';',
    'import { ThreadWorktreeControl } from ' + JSON.stringify(path.join(desktop, "src/renderer/ThreadWorktreeControl.tsx")) + ';',
    'import { ProjectSidebarTree } from ' + JSON.stringify(path.join(desktop, "src/renderer/ProjectSidebarTree.tsx")) + ';',
    'import { WorktreeSettingsPanel } from ' + JSON.stringify(path.join(desktop, "src/renderer/WorktreeSettingsPanel.tsx")) + ';',
    'import { worktreeTranslations } from ' + JSON.stringify(path.join(desktop, "src/shared/worktree-i18n.ts")) + ';',
    'void i18n.use(initReactI18next).init({ lng: "zh-CN", keySeparator: false, resources: { "zh-CN": { translation: {',
    '...worktreeTranslations["zh-CN"], "common.cancel": "取消", "common.save": "保存" } } } }).then(() => {',
    'const root = createRoot(document.querySelector("#app")!);',
    'window.testControl = thread => root.render(jsx(ThreadWorktreeControl, { thread, busy: false, mode: "isolated", onLocationChange() {} }));',
    'window.testSidebar = (thread, archived) => root.render(jsx(ProjectSidebarTree, {',
    'projectTree: [{ project: { path: "/fixtures", name: "Fixtures" }, projectThreads: [thread], visibleThreads: [thread] }],',
    'pinnedThreadIds: new Set(), unreadThreadIds: new Set(), archivedThreads: [archived],',
    'onArchiveThread: (thread, value) => window.sidebarCalls.push([thread.id, value]) }));',
    'root.render(jsx(WorktreeSettingsPanel, {',
    'onOpenThread() {}, async onNewThread() {}, onLocationChange() {} })); });',
  ].join("\n");
  await fs.writeFile(entry, source);
  const result = await Bun.build({ entrypoints: [entry], outdir: path.join(tmp, "bundle"), format: "esm",
    target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
  assert.equal(result.success, true);
  const chrome = process.env.MORI_WORKTREE_TEST_CHROME ??
    (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined);
  browser = await chromium.launch({
    ...(chrome && await fs.stat(chrome).catch(() => undefined) ? { executablePath: chrome } : {}),
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 690 } });
  page.on("pageerror", error => console.error(error.message, error.stack));
  const html = path.join(tmp, "fixture.html");
  await fs.writeFile(html, '<html lang="zh-CN" data-theme="light"><body><main class="settings-content"><div id="app"></div></main></body></html>');
  await page.goto(pathToFileURL(html).href);
  await page.addStyleTag({ content: await fs.readFile(path.join(desktop, "src/renderer/themes.css"), "utf8") });
  await page.addStyleTag({ content: "body { margin:0; background:var(--bg-main); color:var(--text-primary); font:13px/1.5 -apple-system, BlinkMacSystemFont, sans-serif; } .settings-content { box-sizing:border-box; padding-top:32px; margin:auto; } *, *::before, *::after { box-sizing:border-box; }" });
  await page.evaluate(() => {
    const row = (id: string, title: string, fields: Record<string, unknown>) => ({
      record: {
        id, threadId: "thread-" + id, worktreePath: "/fixtures/" + id,
        workspacePath: "/fixtures/project", repositoryPath: "/fixtures/project/.git",
        branchName: id, targetBranch: "main", state: "active",
      },
      threadTitle: title, threadExists: true, attached: false, busy: false, exists: true,
      changedFiles: [], canClean: false, canForceDelete: true, ...fields,
    });
    const state = window as unknown as {
      rows: ReturnType<typeof row>[],
      resolveReview: ((value: unknown) => void) | null,
      rejectReview: ((reason: Error) => void) | null,
      forceCalls: unknown[],
      eco: Record<string, unknown>,
    };
    state.rows = [
      row("clean", "可安全删除示例", { canClean: true }),
      row("dirty", "待审阅工作树", { blockingReasons: ["还有未提交改动"], changedFiles: ["src/local-edit.ts"], merged: "unmerged" }),
      row("locked", "受保护工作树", { busy: true }),
      row("broken", "仓库已移动示例", { error: "git rev-parse --show-toplevel failed (1)", canForceDelete: false }),
    ];
    state.forceCalls = [];
    state.resolveReview = state.rejectReview = null;
    state.eco = {
      async getWorktreeSettings() { return { rootPath: "", defaultRootPath: "/fixtures", autoCleanup: true, keepCount: 15 }; },
      async saveWorktreeSettings(settings: any) {
        (window as any).lastPolicy = settings;
        return { ...settings, defaultRootPath: "/fixtures" };
      },
      async listManagedWorktrees() { return structuredClone(state.rows); },
      async prepareManagedWorktreeForceDelete() {
        return await new Promise((resolve, reject) => {
          state.resolveReview = resolve;
          state.rejectReview = reject;
        });
      },
      async forceDeleteManagedWorktree(request: unknown) {
        state.forceCalls.push(request);
        state.rows = state.rows.filter(candidate => candidate.record.id !== "dirty");
        return {};
      },
    };
  });
  for (const css of result.outputs.filter(output => output.path.endsWith(".css"))) {
    await page.addStyleTag({ content: await css.text() });
  }
  const js = result.outputs.find(output => output.path.endsWith(".js"));
  assert.ok(js);
  const screenshotDir = process.env.MORI_WORKTREE_UI_SCREENSHOTS;
  const original = screenshotDir ? await page.evaluate(() => {
    const state = window as any;
    const originalRows = structuredClone(state.rows);
    const names = ["调整支付流程", "核对订单列表", "排查通知重试", "更新组件文档"];
    state.rows = state.rows.map((row: any, index: number) => {
      const repo = index < 3 ? "shop-workbench" : "design-kit";
      return { ...row, threadTitle: names[index], record: { ...row.record,
        repositoryRoot: "/Users/demo/Projects/" + repo,
        repositoryPath: "/Users/demo/Projects/" + repo + "/.git",
        worktreePath: "/Users/demo/Library/Application Support/Mori/worktrees/" + repo + "/" +
          ["checkout-ui", "order-list", "notification-retry", "component-docs"][index],
      } };
    });
    state.eco.getWorktreeSettings = async () => ({ rootPath: "", autoCleanup: true, keepCount: 15, defaultRootPath: "/Users/demo/Library/Application Support/Mori/worktrees" });
    return originalRows;
  }) : undefined;
  await page.addScriptTag({ type: "module", content: await js.text() });
  if (screenshotDir) {
    await fs.mkdir(screenshotDir, { recursive: true });
    await expect(page.getByRole("heading", { name: "托管的工作树" })).toBeVisible();
    await expect(page.getByText("调整支付流程", { exact: true })).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, "Mori-工作树-浅色.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await expect(page.locator(".worktrees-entry-row").first()).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, "Mori-工作树-深色.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(rows => {
      document.documentElement.dataset.theme = "light";
      (window as any).rows = rows;
    }, original);
    await page.getByRole("button", { name: "刷新工作树" }).click();
  }
  await expect(page.getByRole("heading", { name: "创建与清理" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "工作树根目录" })).toBeVisible();
  await expect(page.getByText("始终询问", { exact: true })).toBeVisible();
  const toggle = page.getByRole("switch", { name: "自动归档工作树" });
  const count = page.getByRole("spinbutton", { name: "最近保留数量" });
  await expect(toggle).toBeChecked();
  await expect(count).toHaveValue("15");
  await count.fill("0");
  await expect(page.getByRole("button", { name: "保存" })).toBeDisabled();
  await count.fill("6");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("自动归档设置已保存。")).toBeVisible();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(count).toBeDisabled();
  assert.deepEqual(await page.evaluate(() => (window as any).lastPolicy), { rootPath: "", autoCleanup: false, keepCount: 6 });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByText("自动删除旧工作树", { exact: true })).toHaveCount(0);
  const clean = page.locator("article", { hasText: "可安全删除示例" });
  const dirty = page.locator("article", { hasText: "待审阅工作树" });
  const locked = page.locator("article", { hasText: "受保护工作树" });
  const broken = page.locator("article", { hasText: "仓库已移动示例" });
  const force = dirty.getByRole("button", { name: "强制删除…", exact: true });
  const dialog = page.getByRole("alertdialog");
  const cancel = dialog.getByRole("button", { name: "取消", exact: true });
  const confirm = dialog.getByRole("button", { name: "确认移动到废纸篓", exact: true });

  await expect(clean.getByRole("button", { name: "删除", exact: true })).toBeVisible();
  await expect(clean.getByRole("button", { name: "强制删除…", exact: true })).toHaveCount(0);
  await clean.getByRole("button", { name: "详情", exact: true }).click();
  await expect(clean.getByRole("button", { name: "强制删除…", exact: true })).toHaveCount(0);
  await expect(locked.getByRole("button", { name: /删除/ })).toHaveCount(0);
  await expect(broken.getByText("git rev-parse", { exact: false })).toHaveCount(0);
  await broken.getByRole("button", { name: "详情", exact: true }).click();
  await expect(broken.getByText("先恢复原项目", { exact: false })).toBeVisible();
  await expect(dirty.getByText("/fixtures/dirty", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 720 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await expect(dirty.getByRole("button", { name: "强制删除…", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "工作树根目录" })).toBeInViewport();
  await page.setViewportSize({ width: 900, height: 690 });
  const group = page.getByText("project", { exact: true });
  await group.click();
  await expect(dirty).toBeHidden();
  await group.click();
  await expect(dirty).toBeVisible();
  await force.hover();
  assert.equal(await force.evaluate(node => getComputedStyle(node, "::after").visibility), "visible");

  async function resolveReview() {
    await page.waitForFunction(() => typeof (window as any).resolveReview === "function");
    await page.evaluate(() => {
      const state = window as any;
      const resolve = state.resolveReview;
      state.resolveReview = state.rejectReview = null;
      resolve({ token: "reviewed-fresh-token", branch: "keep-this", head: "abcdef12345678",
        changedFiles: ["src/local-edit.ts"], ignoredFiles: ["data/session.sqlite", "data/another"] });
    });
  }

  await force.click();
  await expect(dialog).toBeVisible();
  assert.equal(await dialog.evaluate(node => node.matches(":modal")), true);
  await expect(dialog.getByRole("status")).toContainText("正在核验工作树");
  await expect(cancel).toBeFocused();
  await expect(confirm).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(force).toBeFocused();
  await resolveReview(); // A preview arriving after cancellation cannot reopen the dialog.
  await expect(dialog).toHaveCount(0);

  await force.click();
  await page.waitForFunction(() => typeof (window as any).rejectReview === "function");
  await page.evaluate(() => {
    const state = window as any;
    const reject = state.rejectReview;
    state.resolveReview = state.rejectReview = null;
    reject(new Error("测试：归属检查暂时失败"));
  });
  await expect(dialog.getByRole("alert")).toContainText("测试：归属检查暂时失败");
  await dialog.getByRole("button", { name: "重新核验" }).click();
  await expect(cancel).toBeFocused();
  await resolveReview();
  await expect(confirm).toBeEnabled();
  await expect(dialog).toContainText("未提交或未跟踪：1 项；忽略：2 项");
  const changed = dialog.locator(".worktrees-review-paths").nth(0);
  const ignored = dialog.locator(".worktrees-review-paths").nth(1);
  await expect(changed.getByRole("heading")).toContainText("未提交或未跟踪");
  await expect(ignored.getByRole("heading")).toContainText("忽略项");
  const dataFolder = ignored.getByRole("button", { name: "data", exact: true });
  await expect(dataFolder).toHaveAttribute("aria-expanded", "false");
  await expect(ignored.getByText("session.sqlite", { exact: true })).toHaveCount(0);
  await dataFolder.focus();
  await page.keyboard.press("Enter");
  await expect(dataFolder).toHaveAttribute("aria-expanded", "true");
  await expect(ignored.getByText("session.sqlite", { exact: true })).toBeVisible();
  await expect(ignored.getByText("another", { exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => (window as any).forceCalls.length), 0);

  await page.evaluate(() => { (window as any).rows.find((row: any) => row.record.id === "dirty").canClean = true; });
  await confirm.click();
  await expect(dialog.getByRole("status")).toContainText("现在可以普通删除");
  await expect(confirm).toHaveCount(0);
  assert.equal(await page.evaluate(() => (window as any).forceCalls.length), 0);
  await dialog.getByRole("button", { name: "返回列表" }).click();
  await expect(dirty.getByRole("button", { name: "删除", exact: true })).toBeVisible();
  await expect(force).toHaveCount(0);

  await page.evaluate(() => { (window as any).rows.find((row: any) => row.record.id === "dirty").canClean = false; });
  await page.getByRole("button", { name: "刷新工作树" }).click();
  await force.click();
  await resolveReview();
  await expect(confirm).toBeEnabled();
  await page.evaluate(() => {
    (window as any).rows.find((row: any) => row.record.id === "dirty").busy = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(dialog.getByRole("status")).toContainText("不可强制删除");
  await dialog.getByRole("button", { name: "返回列表" }).click();
  await expect(dirty.getByRole("button", { name: /删除/ })).toHaveCount(0);
  assert.equal(await page.evaluate(() => (window as any).forceCalls.length), 0);

  await page.evaluate(() => { (window as any).rows.find((row: any) => row.record.id === "dirty").busy = false; });
  await page.getByRole("button", { name: "刷新工作树" }).click();
  await force.click();
  await resolveReview();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  const submitted = await page.evaluate(() => (window as any).forceCalls);
  assert.deepEqual(submitted.map((request: any) => request.expectedForceReview), ["reviewed-fresh-token"]);
  await page.evaluate(() => {
    const state = window as any;
    const clean = state.rows[0];
    state.rows = ["first", "second", "busy"].map(id => ({
      ...clean, threadTitle: id, record: { ...clean.record, id }, branchCommit: "abc", busy: id === "busy",
      canArchive: true, canCleanArtifacts: true, buildOutputs: ["dist/"], dependencyDirs: ["node_modules/"],
    }));
    state.calls = [];
    state.eco.cleanManagedWorktreeArtifacts = async (request: any) => {
      state.calls.push(request);
      if (request.worktreeId === "first") throw new Error("changed after preview");
      return {};
    };
    state.eco.archiveManagedWorktree = async (request: any) => {
      state.calls.push(request);
      const row = state.rows.find((r: any) => r.record.id === request.worktreeId);
      Object.assign(row, { canRestore: true, canDeleteArchived: true, canClean: false, canForceDelete: false, canArchive: false, exists: false });
      row.record.snapshot = { commit: "saved", createdAt: new Date().toISOString() };
      return {};
    };
    state.eco.restoreManagedWorktree = async (request: any) => {
      state.calls.push(request);
      return {};
    };
    state.eco.deleteArchivedManagedWorktree = async (request: any) => {
      state.calls.push({ ...request, action: "delete_archived" });
      state.rows = state.rows.filter((r: any) => r.record.id !== request.worktreeId);
      return {};
    };
  });
  await page.getByRole("button", { name: "刷新工作树" }).click();
  await page.getByRole("button", { name: "清理产物（2）" }).click();
  const bulk = page.getByRole("dialog");
  await expect(bulk.getByRole("checkbox")).toHaveCount(2);
  await bulk.getByRole("button", { name: "确认清理 2 项" }).click();
  await expect(page.getByRole("alert")).toContainText("changed after preview");
  assert.deepEqual(await page.evaluate(() => (window as any).calls.map((c: any) => [c.worktreeId, c.expectedArtifacts])),
    [["first", ["node_modules/", "dist/"]], ["second", ["node_modules/", "dist/"]]]);
  await page.getByRole("button", { name: "批量归档（2）" }).click();
  await bulk.getByRole("checkbox", { name: "first" }).uncheck();
  await bulk.getByRole("button", { name: "批量归档（1）" }).click();
  await expect(page.getByText("已归档", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "恢复快照" }).click();
  await bulk.getByRole("button", { name: "恢复快照" }).click();
  await expect(bulk).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => (window as any).calls.map((c: any) => c.worktreeId)),
    ["first", "second", "second", "second"]);
  assert.equal(await page.evaluate(() => (window as any).calls.at(-1).expectedSnapshot), "saved");
  await page.getByRole("button", { name: "删除归档…" }).click();
  const deleteArchivedDialog = page.getByRole("alertdialog");
  await deleteArchivedDialog.getByRole("button", { name: "确认删除归档" }).click();
  await expect(deleteArchivedDialog).toHaveCount(0);
  await expect(page.getByText("已归档", { exact: true })).toHaveCount(0);
  assert.equal(await page.evaluate(() => (window as any).calls.at(-1).action), "delete_archived");
  assert.equal(await page.evaluate(() => (window as any).calls.at(-1).expectedSnapshot), "saved");
  await page.evaluate(() => {
    const state = window as any;
    const worktree = { ...state.rows[0].record, checkoutBranch: "", branchName: "" };
    const location = { mode: "isolated", worktree };
    state.eco.getWorktreeStatus = async () => ({ exists: true, branchCommit: "commit", changedFiles: [], location });
    state.eco.createManagedWorktreeBranch = async (request: any, branch: string) => {
      if (branch === "bad name") throw new Error("分支名称无效");
      state.branchRequest = { ...request, branch };
      return { ...await state.eco.getWorktreeStatus(), location: { ...location, worktree: { ...worktree, checkoutBranch: branch } } };
    };
    state.testThread = { id: worktree.threadId, title: "示例对话", workspacePath: "/fixtures", status: "idle",
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), workLocation: location };
    state.testControl(state.testThread);
  });
  await expect(page.getByText("detached HEAD", { exact: true })).toBeVisible();
  const branch = page.getByRole("textbox", { name: "新分支名称" });
  await branch.fill("bad name");
  await branch.press("Enter");
  await expect(page.getByText("分支名称无效")).toBeVisible();
  await branch.fill("feature/test");
  await page.getByRole("button", { name: "创建分支", exact: true }).click();
  await expect(page.getByText("feature/test", { exact: true })).toBeVisible();
  await expect(branch).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => (window as any).branchRequest), {
    threadId: "thread-clean", worktreeId: "first", expectedBranchCommit: "commit", branch: "feature/test",
  });
  await page.evaluate(() => {
    const state = window as any;
    state.sidebarCalls = [];
    state.eco.onThreadEvent = () => () => {};
    state.testSidebar(state.testThread, { ...state.testThread, id: "archived", title: "之前的对话" });
  });
  await page.locator('[data-thread-id="thread-clean"]').click({ button: "right", timeout: 5000 });
  await page.getByRole("menuitem", { name: "归档对话" }).click({ timeout: 5000 });
  await page.getByText("已归档对话（1）").click();
  await page.getByRole("button", { name: "取消归档并打开 之前的对话" }).click();
  assert.deepEqual(await page.evaluate(() => (window as any).sidebarCalls), [["thread-clean", true], ["archived", false]]);
  console.log("Worktree browser smoke passed: policy, bulk cleanup, force review, snapshot restore, branch creation and chat archive.");

} finally {
  await browser?.close();
  await fs.rm(tmp, { recursive: true, force: true });
}
