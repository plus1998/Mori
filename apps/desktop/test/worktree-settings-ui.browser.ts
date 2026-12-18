// Standalone real-browser smoke for WorktreeSettingsPanel. The only IPC is the in-page fake below.
// Run: bun run apps/desktop/test/worktree-settings-ui.browser.ts
import { strict as assert } from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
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
    'import { WorktreeSettingsPanel } from ' + JSON.stringify(path.join(desktop, "src/renderer/WorktreeSettingsPanel.tsx")) + ';',
    'import { worktreeTranslations } from ' + JSON.stringify(path.join(desktop, "src/shared/worktree-i18n.ts")) + ';',
    'void i18n.use(initReactI18next).init({ lng: "zh-CN", keySeparator: false, resources: { "zh-CN": { translation: {',
    '...worktreeTranslations["zh-CN"], "common.cancel": "取消", "common.save": "保存" } } } }).then(() => {',
    'createRoot(document.querySelector("#app")!).render(jsx(WorktreeSettingsPanel, {',
    'onOpenThread() {}, async onNewThread() {}, onLocationChange() {} })); });',
  ].join("\n");
  await fs.writeFile(entry, source);
  const result = await Bun.build({ entrypoints: [entry], outdir: path.join(tmp, "bundle"), format: "iife",
    target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
  assert.equal(result.success, true);
  const chrome = process.env.MORI_WORKTREE_TEST_CHROME ??
    (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined);
  browser = await chromium.launch({
    ...(chrome && await fs.stat(chrome).catch(() => undefined) ? { executablePath: chrome } : {}),
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 690 } });
  await page.setContent('<html lang="zh-CN" data-theme="light"><body><main class="settings-content"><div id="app"></div></main></body></html>');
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
      async getWorktreeSettings() { return { rootPath: "", defaultRootPath: "/fixtures" }; },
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
    state.eco.getWorktreeSettings = async () => ({ rootPath: "", defaultRootPath: "/Users/demo/Library/Application Support/Mori/worktrees" });
    return originalRows;
  }) : undefined;
  await page.addScriptTag({ content: await js.text() });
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
  await expect(page.getByRole("switch")).toHaveCount(0);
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
  console.log("WorktreeSettingsPanel browser: compact/secondary details, exclusive delete actions, modal loading/Esc/focus, retry and full lists, normal/hard-block recheck, one mock confirmation passed.");
} finally {
  await browser?.close();
  await fs.rm(tmp, { recursive: true, force: true });
}
