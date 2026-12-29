import { expect, type Page } from "@playwright/test";
import path from "node:path";
import fs from "node:fs/promises";

export async function runCustomizationScenario(page: Page, root: string, threadId: string) {
  const sidebar = page.locator(".mori-codex-sidebar");
  if (!await sidebar.isVisible()) await page.getByRole("button", { name: "打开工作区卡片" }).click();
  const custom = sidebar.getByRole("tab", { name: "自定义", exact: true });
  await custom.click();
  await expect(custom).toHaveAttribute("aria-selected", "true");
  const snap = () => page.evaluate(() => window.eco!.moriAssistantSnapshot(undefined, false, "personal"));
  const operator = () => page.evaluate(() => window.eco!.moriOperatorSnapshot("personal"));
  const original = await snap();
  expect(original.currentThreadId).toBe(threadId);
  await page.screenshot({ path: path.join(root, "customization-sidebar.png") });
  async function open(name: string) {
    await sidebar.getByRole("button", { name: new RegExp("^" + name + "(?:\\s|$)") }).click();
    const dialog = page.locator("dialog.mori-customization-dialog[open]");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName(name);
    await expect(dialog.locator(".mori-settings-pane")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".settings-main")).toHaveCount(0);
    await expect(dialog.locator(".mori-identity-bar,.mori-settings-tabs")).toHaveCount(0);
    return dialog;
  }
  async function close(dialog: ReturnType<Page["locator"]>) {
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(custom).toHaveAttribute("aria-selected", "true");
    expect((await snap()).currentThreadId).toBe(threadId);
  }

  // A staged Feishu change is not sent on close; saved setup stays disabled, with no secret or network.
  let dialog = await open("飞书");
  const appId = dialog.getByRole("textbox", { name: "App ID", exact: true });
  await appId.fill("cli_customization_discard_fixture");
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog.getByText("有未保存的更改。要放弃这些更改吗？")).toBeVisible();
  await dialog.getByRole("button", { name: "继续编辑" }).click();
  await expect(appId).toHaveValue("cli_customization_discard_fixture");
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await dialog.getByRole("button", { name: "放弃更改" }).click();
  await expect(dialog).toHaveCount(0);
  dialog = await open("飞书");
  await expect(dialog.getByRole("textbox", { name: "App ID", exact: true })).toHaveValue("");
  await dialog.getByRole("textbox", { name: "App ID", exact: true }).fill("cli_customization_saved_fixture");
  await dialog.getByRole("button", { name: "保存设置", exact: true }).click();
  await expect(dialog.getByText("飞书配置已保存。")).toBeVisible({ timeout: 15000 });
  const savedChannel = (await operator()).channels.find(c => c.platform === "feishu");
  expect(savedChannel?.config.appId).toBe("cli_customization_saved_fixture");
  expect(savedChannel?.enabled).toBe(false);
  expect(savedChannel?.hasSecret).toBe(false);
  await page.screenshot({ path: path.join(root, "customization-feishu.png") });
  await close(dialog);

  dialog = await open("密码箱");
  await expect(dialog.locator(".mori-vault-section")).toBeVisible();
  const entries = await page.evaluate(() => window.eco!.moriAssistantVaultList("personal"));
  await expect(dialog.locator(".mori-vault-toolbar")).toBeVisible();
  await page.screenshot({ path:path.join(root, "customization-vault.png") });
  const vaultAdd = dialog.locator(".mori-vault-toolbar button").last();
  await vaultAdd.click();
  await expect(dialog.locator(".mori-vault-form")).toBeVisible();
  await dialog.locator(".mori-vault-form input").first().fill("synthetic-vault-cancel");
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await dialog.getByRole("button", { name: "放弃更改" }).click();
  expect(await page.evaluate(() => window.eco!.moriAssistantVaultList("personal"))).toEqual(entries);

  dialog = await open("知识库");
  await expect(dialog.locator(".mori-kb")).toBeVisible();
  await page.screenshot({ path: path.join(root, "customization-knowledge.png") });
  await dialog.getByRole("button", { name: "添加文档", exact: true }).click();
  await dialog.getByRole("textbox", { name: "文档标题" }).fill("隔离知识库测试");
  await dialog.getByRole("textbox", { name: "正文" }).fill("# 合成资料\n本地自定义弹窗保存测试。");
  await dialog.getByRole("button", { name: "保存文档", exact: true }).click();
  await expect.poll(async () => (await operator()).knowledgeDocs.some(d => d.title === "隔离知识库测试")).toBe(true);
  await close(dialog);

  dialog = await open("记忆库");
  await page.screenshot({ path: path.join(root, "customization-memory.png") });
  await dialog.getByRole("button", { name: "新建记忆", exact: true }).click();
  await dialog.locator(".mori-mem-editor input").first().fill("隔离记忆测试");
  await dialog.locator(".mori-mem-editor textarea").fill("这是一条测试记忆，无私人信息。");
  await dialog.getByRole("button", { name: "保存记忆", exact: true }).click();
  await expect.poll(async () => (await operator()).memories.some(m => m.title === "隔离记忆测试")).toBe(true);
  await close(dialog);

  // Role save and reopen; never modify execution route.
  dialog = await open("角色与指令");
  const instruction = dialog.locator("textarea");
  await instruction.fill("仅合成测试：回复清楚。");
  await dialog.getByRole("button", { name: "保存设置", exact: true }).click();
  await expect.poll(async () => (await snap()).settings.instructions).toBe("仅合成测试：回复清楚。");
  await close(dialog);
  dialog = await open("角色与指令");
  await expect(dialog.locator("textarea")).toHaveValue("仅合成测试：回复清楚。");
  await close(dialog);
  for (const tab of ["Skills", "MCP", "内置浏览器", "微信", "收件与权限", "项目权限", "成员与权限"]) {
    dialog = await open(tab);
    await close(dialog);
  }
  const final = await snap();
  expect(final.settings.model).toBe(original.settings.model);
  expect(final.settings.agent).toBe(original.settings.agent);
  expect(final.settings.providerId).toBe(original.settings.providerId);
  expect(final.currentThreadId).toBe(threadId);
  await fs.writeFile(path.join(root, "customization-reconciliation.json"), JSON.stringify({
    tabsOpened: 12,
    assistantId: final.assistantId,
    sameThread: final.currentThreadId === original.currentThreadId,
    routeUnchanged: true, feishuSavedDisabled: true,
    vaultCancelUnchanged: true, knowledgeSaved: true, memorySaved: true, instructionsSaved: true
  }, null, 2));
  console.log("PASS real customization sidebar: every dialog opened and closed, Feishu save/discard, Vault draft cancel, local knowledge & memory persistence, role save, original chat and route unchanged.");
}
