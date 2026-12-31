import { expect, type Locator, type Page } from "@playwright/test";
import path from "node:path";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { assistantCustomizationGroups } from "../src/renderer/mori-assistant-customizations";
import { moriOperatorUiKey, moriOperatorUiTranslations } from "../src/shared/mori-operator-ui-i18n";

const zhPersonal = [
  "角色与指令", "启用与账号", "快速引导", "桌面宠物",
  "技能", "外部工具", "浏览器", "电脑操作", "工作区",
  "密码箱", "知识库", "记忆库", "飞书", "微信", "消息规则", "项目授权", "成员权限",
];
const zhWork = [
  "角色与指令", "启用与账号", "快速引导", "任务规则",
  "技能", "外部工具", "浏览器", "电脑操作", "工作区",
  "密码箱", "知识库", "记忆库", "飞书", "消息规则", "项目授权", "成员权限", "群内协作",
];
const groupTitles = ["助理", "工具", "资料", "消息与权限"];
const descriptions = new Map<string,string>([...assistantCustomizationGroups(true),...assistantCustomizationGroups(false)].flatMap(g => g.entries.map(e => [e.label,e.description] as const)));
const localized = (text:string, lang:"zh-CN"|"en-US") => moriOperatorUiTranslations[lang][moriOperatorUiKey(text)]!;

export async function runCustomizationScenario(page: Page, root: string, threadId: string) {
  const sidebar = page.locator(".mori-codex-sidebar");
  const picker=(dialog:Locator)=>dialog.locator(".mori-avatar-settings");
  const forest=(dialog:Locator)=>picker(dialog).getByRole("tab",{name:"森系精灵",exact:true});
  const ocean=(dialog:Locator)=>picker(dialog).getByRole("tab",{name:"海洋系列",exact:true});
  const customAvatar=(dialog:Locator)=>picker(dialog).getByRole("tab",{name:"自定义（Pets）",exact:true});
  const choice=(dialog:Locator,name:string)=>picker(dialog).getByRole("button",{name,exact:true});
  const chosen=(dialog:Locator)=>picker(dialog).locator(".mori-avatar-options button[aria-pressed='true']");
  async function uploadImage(dialog:Locator,color:string):Promise<string>{
    await customAvatar(dialog).click();
    const png=await page.evaluate(color=>{
      const canvas=document.createElement("canvas");canvas.width=24;canvas.height=20;
      const ctx=canvas.getContext("2d")!;ctx.fillStyle=color;ctx.fillRect(0,0,24,20);
      ctx.fillStyle="#fff";ctx.fillRect(5,4,6,5);
      return canvas.toDataURL("image/png").split(",")[1]!;
    },color);
    const upload=picker(dialog).locator(".mori-avatar-upload-option");
    const chooser=page.waitForEvent("filechooser");
    await upload.click();
    await (await chooser).setFiles({name:"synthetic-avatar.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
    await expect(upload).toHaveAttribute("aria-pressed","true");
    await expect(chosen(dialog)).toHaveCount(1);
    const preview=upload.locator("img");
    await expect(preview).toBeVisible();
    expect(await preview.evaluate(e=>({width:(e as HTMLImageElement).naturalWidth,height:(e as HTMLImageElement).naturalHeight}))).toEqual({width:128,height:128});
    const src=await preview.getAttribute("src");
    expect(src).toMatch(/^data:image\/png;base64,/);
    return src!;
  }
  async function assertSeries(dialog:Locator){
    await expect(forest(dialog)).toBeVisible();
    await expect(ocean(dialog)).toBeVisible();
    await expect(customAvatar(dialog)).toBeVisible();
    await forest(dialog).click();
    await expect(picker(dialog).locator(".mori-avatar-options button")).toHaveCount(5);
    await expect(picker(dialog).locator(".mori-avatar-options .mori-mascot-body")).toHaveCount(5);
    await expect.poll(()=>picker(dialog).locator(".mori-avatar-options .mori-mascot-body").evaluateAll(nodes=>nodes.every(n=>(n as HTMLImageElement).naturalWidth>0))).toBe(true);
    await ocean(dialog).click();
    await expect(picker(dialog).locator(".mori-avatar-options button")).toHaveCount(5);
    await expect(picker(dialog).locator(".mori-avatar-options .mori-mascot-body")).toHaveCount(5);
    await expect.poll(()=>picker(dialog).locator(".mori-avatar-options .mori-mascot-body").evaluateAll(nodes=>nodes.every(n=>(n as HTMLImageElement).naturalWidth>0))).toBe(true);
    await customAvatar(dialog).click();
    await expect(choice(dialog,"隔离桌宠")).toBeVisible();
    await expect(picker(dialog).getByRole("button",{name:"导入宠物",exact:true})).toBeVisible();
  }

  if (!await sidebar.isVisible()) await page.getByRole("button", { name: "打开工作区卡片" }).click();
  const custom = sidebar.getByRole("tab", { name: "自定义", exact: true });
  const tabs=sidebar.getByRole("tab");
  const activity=sidebar.getByRole("tab",{name:"活动",exact:true});
  async function expectActivityDefault() {
    await expect(tabs).toHaveCount(4);
    expect(await tabs.evaluateAll(nodes=>nodes.map(node=>node.textContent?.trim().replace(/\d+\+?$/,"")))).toEqual(["活动","跟进","网页","自定义"]);
    await expect(activity).toHaveAttribute("aria-selected","true");
    await expect(sidebar.getByRole("button",{name:"新建对话",exact:true})).toHaveCount(0);
    await expect(sidebar.getByRole("textbox",{name:"搜索活动或会话…"})).toHaveCount(0);
    await expect(sidebar.locator(".mori-sidebar-chat")).toBeVisible();
    await expect(page.locator(".mori-work-home")).toHaveCount(0);
    await expect(page.locator(".mori-messages")).toBeVisible();
  }
  await expectActivityDefault();
  await page.screenshot({path:path.join(root,"activity-personal-default.png")});
  const feed=await page.locator(".mori-messages").elementHandle();
  const composer=await page.locator(".mori-composer-wrap").elementHandle();
  await custom.click();
  expect(await feed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  expect(await composer!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
  await activity.click();await expectActivityDefault();
  expect(await feed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  await custom.click();
  await expect(custom).toHaveAttribute("aria-selected", "true");
  await expect(sidebar.locator(".mori-sidebar-customization")).toHaveCount(17);
  const snap = () => page.evaluate(() => window.eco!.moriAssistantSnapshot(undefined, false, "personal"));
  const operator = () => page.evaluate(() => window.eco!.moriOperatorSnapshot("personal"));
  // Real rendered labels, accessible groups, and geometry; scroll the existing list rather than hiding rows.
  async function inspectMenu(expected:string[], lang:"zh-CN"|"en-US", filename:string) {
    const rows=sidebar.locator(".mori-sidebar-customization");
    await expect(rows).toHaveCount(17);
    const labels=rows.locator("> span:first-of-type");
    await expect(labels).toHaveText(expected.map(t=>localized(t,lang)));
    await expect(sidebar.locator(".mori-sidebar-group-title")).toHaveText(groupTitles.map(t=>localized(t,lang)));
    const geometry=await labels.evaluateAll(nodes=>nodes.map(el=>{
      const label=el.getBoundingClientRect(), row=el.parentElement!.getBoundingClientRect();
      const range=document.createRange();range.selectNodeContents(el);
      const rects=[...range.getClientRects()];
      const text=range.getBoundingClientRect();
      return {label:el.textContent,lines:rects.length,
        inside:text.left>=label.left-1&&text.right<=label.right+1&&text.top>=row.top-1&&text.bottom<=row.bottom+1,
        statusFits:el.nextElementSibling?.classList.contains("mori-sidebar-customization-state") ? text.right<=el.nextElementSibling.getBoundingClientRect().left+1 : true
      };
    }));
    expect(geometry.every(g=>g.inside&&g.statusFits&&(lang!=="zh-CN"||g.lines===1))).toBe(true);
    const scroller=sidebar.locator(".mori-sidebar-body");
    await scroller.evaluate(el=>{el.scrollTop=0;});
    await page.screenshot({path:path.join(root,`${filename}-top.png`)});
    await sidebar.locator(".mori-customization-remove").scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(root,`${filename}-bottom.png`)});
    return geometry;
  }
  const original = await snap();
  expect(original.currentThreadId).toBe(threadId);
  const personalGeometry=await inspectMenu(zhPersonal,"zh-CN","customization-personal-short");
  await expect(sidebar.getByRole("button",{name:"移除",exact:true})).toBeDisabled();
  await expect(sidebar.getByRole("button",{name:"移除",exact:true})).toHaveAccessibleDescription("内置个人助理不可移除。");
  await expect(sidebar.getByRole("button",{name:"助理管理",exact:true})).toHaveCount(0);
  await expect(sidebar.getByRole("button",{name:"历史跟进",exact:true})).toHaveCount(0);
  await sidebar.locator(".mori-sidebar-body").evaluate(el=>{el.scrollTop=0;});
  await page.screenshot({ path: path.join(root, "customization-sidebar.png") });
  async function open(name: string) {
    await sidebar.getByRole("button", { name: new RegExp("^" + name + "(?:\\s|$)") }).click();
    const dialog = page.locator("dialog.mori-customization-dialog[open]");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName(name);
    const description=descriptions.get(name);
    expect(description).toBeTruthy();
    await expect(dialog).toHaveAccessibleDescription(description!);
    await expect(dialog.locator(".mori-customization-description")).toHaveText(description!);
    if (name!=="快速引导") await expect(dialog.locator(".mori-settings-pane")).toBeVisible({ timeout: 20_000 });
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
  const configuredFeishu=sidebar.getByRole("button",{name:"飞书 已配置",exact:true});
  await expect(configuredFeishu).toBeVisible();
  const configuredGeometry=await configuredFeishu.evaluate(row=>{
    const label=row.querySelector("span:first-of-type")!, status=row.querySelector(".mori-sidebar-customization-state")!;
    const labelRange=document.createRange();labelRange.selectNodeContents(label);
    const statusRange=document.createRange();statusRange.selectNodeContents(status);
    return labelRange.getBoundingClientRect().right<=statusRange.getBoundingClientRect().left &&
      statusRange.getBoundingClientRect().right<=row.getBoundingClientRect().right;
  });
  expect(configuredGeometry).toBe(true);
  // The portal's directory exposes the identical names and points to the correct panel.
  dialog=await open("消息规则");
  await expect(dialog.getByText("消息轻分类模型（可选）",{exact:true})).toBeVisible();
  await page.screenshot({path:path.join(root,"customization-message-rules.png")});
  await dialog.getByRole("button",{name:"全部自定义",exact:true}).click();
  await expect(dialog).toHaveAccessibleName("自定义");
  await expect(dialog.locator(".mori-customization-directory .mori-sidebar-link > span")).toHaveText(zhPersonal);
  await page.screenshot({path:path.join(root,"customization-short-directory.png")});
  await dialog.getByRole("button",{name:"成员权限",exact:true}).click();
  await expect(dialog).toHaveAccessibleName("成员权限");
  await expect(dialog).toHaveAccessibleDescription(descriptions.get("成员权限")!);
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
  // Editing the personal assistant uses the same three series and exclusive draft value.
  await assertSeries(dialog);
  await choice(dialog,"隔离桌宠").click();
  await expect(chosen(dialog)).toHaveCount(1);
  await expect(picker(dialog).locator(".mori-avatar-editor")).toBeVisible();
  await page.screenshot({path:path.join(root,"avatar-personal-pets.png")});
  // Personal images remain subject to the existing work-only upload rule.
  await expect(picker(dialog).locator(".mori-avatar-upload-option")).toHaveCount(0);
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>{
    const value=(await snap()).settings.avatar;
    return typeof value==="object"&&value?.petKey?.startsWith("mori:");
  }).toBe(true);
  const originalPet=(await snap()).settings.avatar;
  await close(dialog);
  await expect(sidebar.locator(".mori-sidebar-hero-avatar .mori-pet-sprite canvas")).toBeVisible();
  await expect(sidebar.locator(".mori-sidebar-hero-avatar .mori-mascot")).toHaveCount(0);
  await page.screenshot({path:path.join(root,"avatar-personal-pet-saved.png")});
  dialog=await open("角色与指令");
  await expect(customAvatar(dialog)).toHaveAttribute("aria-selected","true");
  await expect(choice(dialog,"隔离桌宠")).toHaveAttribute("aria-pressed","true");
  await ocean(dialog).click();
  await choice(dialog,"海星小星").click();
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await dialog.getByRole("button",{name:"放弃更改",exact:true}).click();
  expect((await snap()).settings.avatar).toEqual(originalPet);
  dialog=await open("角色与指令");
  await forest(dialog).click();
  await choice(dialog,"小伞蘑菇").click();
  await customAvatar(dialog).click();
  await expect(chosen(dialog)).toHaveCount(0);
  await forest(dialog).click();
  await expect(choice(dialog,"小伞蘑菇")).toHaveAttribute("aria-pressed","true");
  await page.screenshot({path:path.join(root,"avatar-personal-forest.png")});
  const instruction = dialog.locator("textarea");
  const nameField=dialog.locator("input[maxlength='60']").first();
  await nameField.fill("隔离助理新名称");
  await instruction.fill("仅合成测试：回复清楚。");
  await dialog.getByRole("button", { name: "保存设置", exact: true }).click();
  await expect.poll(async () => (await snap()).settings.instructions).toBe("仅合成测试：回复清楚。");
  await expect.poll(async () => (await snap()).settings.name).toBe("隔离助理新名称");
  await expect.poll(async () => (await snap()).settings.avatar).toBe("builtin:shroom");
  await close(dialog);
  dialog = await open("角色与指令");
  await expect(dialog.locator("textarea")).toHaveValue("仅合成测试：回复清楚。");
  await close(dialog);
  for (const tab of ["技能", "外部工具", "浏览器", "微信", "消息规则", "项目授权", "成员权限"]) {
    dialog = await open(tab);
    await close(dialog);
  }
  // Every previously stranded assistant option is reachable from the same directory.
  dialog=await open("启用与账号");
  await expect(dialog.getByRole("switch",{name:/启用/})).toBeVisible();
  await expect(dialog.getByLabel("Harness",{exact:true})).toHaveCount(0);
  await expect(dialog.locator(".mori-model-manual,.mori-conversation-route")).toHaveCount(0);
  await page.screenshot({path:path.join(root,"customization-account-policy.png")});
  await close(dialog);
  dialog=await open("工作区");
  const access=dialog.getByRole("combobox");
  await expect(access).toBeVisible();
  const remote=dialog.locator("input[placeholder='git@github.com:owner/repository.git']");
  await remote.fill("git@example.invalid:fixture/repository.git");
  await access.click();
  await page.getByRole("option",{name:/全部本地项目/}).click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.projectScopeMode).toBe("all");
  await expect.poll(async()=>(await snap()).settings.workspaceGitRemote).toBe("git@example.invalid:fixture/repository.git");
  await close(dialog);
  dialog=await open("工作区");
  await access.click();await page.getByRole("option",{name:/仅允许指定的项目/}).click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.projectScopeMode).toBe("allowlist");
  await close(dialog);
  dialog=await open("电脑操作");
  const permission=dialog.getByRole("switch").first();
  await permission.click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.computerUseEnabled).toBe(true);
  await close(dialog);
  dialog=await open("电脑操作");await permission.click();await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.computerUseEnabled).toBe(false);
  await close(dialog);
  dialog=await open("桌面宠物");
  await expect(dialog.getByRole("switch")).toHaveCount(2);
  await page.screenshot({path:path.join(root,"customization-desktop.png")});
  // Verify discard of a staged desktop preference without launching or stopping an external app.
  await dialog.getByRole("switch").last().click();
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await dialog.getByRole("button",{name:"放弃更改"}).click();
  expect((await snap()).settings.backgroundEnabled).toBe(original.settings.backgroundEnabled);
  dialog=await open("桌面宠物");await dialog.getByRole("switch").last().click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.backgroundEnabled).toBe(!original.settings.backgroundEnabled);
  await close(dialog);
  dialog=await open("桌面宠物");await dialog.getByRole("switch").last().click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.backgroundEnabled).toBe(original.settings.backgroundEnabled);
  await close(dialog);
  dialog=await open("快速引导");await expect(dialog.getByRole("heading",{name:/你好，我是/})).toBeVisible();
  await expect(dialog.locator(".mori-model-field")).toHaveCount(0);
  await close(dialog);
  await sidebar.getByRole("tab",{name:"跟进",exact:true}).click();
  await expect(sidebar.getByRole("tabpanel",{name:"跟进",exact:true})).toBeVisible();
  expect(await feed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  expect(await composer!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
  await custom.click();
  const final = await snap();
  expect(final.settings.model).toBe(original.settings.model);
  expect(final.settings.agent).toBe(original.settings.agent);
  expect(final.settings.providerId).toBe(original.settings.providerId);
  expect(final.currentThreadId).toBe(threadId);
  // Global settings are normal app settings and no longer contain an assistant-specific page.
  await page.getByRole("button",{name:"设置",exact:true}).click();
  const nav=page.locator(".settings-nav");
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("button",{name:"Mori",exact:true})).toHaveCount(0);
  await page.screenshot({path:path.join(root,"global-settings-no-assistant.png")});
  await nav.getByRole("button",{name:"返回",exact:true}).click();
  await expect(sidebar).toBeVisible();
  // Switch through the real application language preference; English retains all labels and descriptions.
  await page.getByRole("button",{name:"设置",exact:true}).click();
  await nav.getByRole("button",{name:"常规",exact:true}).click();
  await page.getByRole("combobox",{name:"语言",exact:true}).click();
  await page.getByRole("option",{name:"English",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("lang","en-US");
  await nav.getByRole("button",{name:"Back",exact:true}).click();
  await expect(sidebar.getByRole("tab",{name:"Follow-ups",exact:true})).toBeVisible();
  await expect(sidebar.getByRole("tab",{name:"Web",exact:true})).toBeVisible();
  await sidebar.getByRole("tab",{name:"Customize",exact:true}).click();
  const englishGeometry=await inspectMenu(zhPersonal,"en-US","customization-personal-english");
  await sidebar.getByRole("button",{name:"Message rules",exact:true}).click();
  const englishDialog=page.locator("dialog.mori-customization-dialog[open]");
  await expect(englishDialog).toHaveAccessibleName("Message rules");
  await expect(englishDialog).toHaveAccessibleDescription(localized(descriptions.get("消息规则")!,"en-US"));
  await englishDialog.getByRole("button",{name:"Close",exact:true}).click();
  await page.getByRole("button",{name:"Settings",exact:true}).click();
  await nav.getByRole("button",{name:"General",exact:true}).click();
  await page.getByRole("combobox",{name:"Language",exact:true}).click();
  await page.getByRole("option",{name:"简体中文",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("lang","zh-CN");
  await nav.getByRole("button",{name:"返回",exact:true}).click();
  await custom.click();
  // Both avatar switchers expose the same actual avatar-first creation flow.
  const registryBefore=await page.evaluate(()=>window.eco!.moriAssistantsList());
  await page.locator(".mori-header-switcher").getByRole("button",{name:"新建工作助理",exact:true}).click();
  const create=page.locator("dialog.work-create[open]");
  await expect(create).toBeVisible();
  await expect(create.getByText("第 1 步 · 选择形象",{exact:true})).toBeVisible();
  await expect(create.getByRole("textbox",{name:"昵称",exact:true})).toHaveCount(0);
  await expect(create.getByRole("button",{name:"下一步",exact:true})).toBeDisabled();
  await expect(picker(create).locator(".mori-avatar-options button")).toHaveCount(5);
  await page.screenshot({path:path.join(root,"avatar-create-first-step.png")});
  await choice(create,"小芽").click();
  await expect(chosen(create)).toHaveCount(1);
  await forest(create).focus();await forest(create).press("ArrowRight");
  await expect(ocean(create)).toHaveAttribute("aria-selected","true");
  await expect(chosen(create)).toHaveCount(0);
  await choice(create,"小鲸胖胖").click();
  await expect(chosen(create)).toHaveCount(1);
  await page.screenshot({path:path.join(root,"avatar-create-ocean.png")});
  await assertSeries(create);
  await choice(create,"隔离桌宠").click();
  await expect(picker(create).locator(".mori-avatar-editor")).toBeVisible();
  // Reject an unsupported synthetic file without changing the previously selected pet.
  const invalidChooser=page.waitForEvent("filechooser");
  await choice(create,"上传自定义图片").click();
  await (await invalidChooser).setFiles({name:"not-an-image.txt",mimeType:"text/plain",buffer:Buffer.from("not a photo")});
  await expect(picker(create).getByRole("alert")).toContainText("请选择不超过 5 MB");
  await expect(choice(create,"隔离桌宠")).toHaveAttribute("aria-pressed","true");
  const uploaded=await uploadImage(create,"#b45309");
  await expect(picker(create).locator(".mori-avatar-editor")).toHaveCount(0);
  await ocean(create).click();
  await expect(chosen(create)).toHaveCount(0);
  await customAvatar(create).click();
  await expect(choice(create,"更换自定义图片")).toHaveAttribute("aria-pressed","true");
  await create.getByRole("button",{name:"下一步",exact:true}).click();
  await expect(create.getByText("第 2 步 · 填写信息",{exact:true})).toBeVisible();
  await create.getByRole("textbox",{name:"昵称",exact:true}).fill("不应创建的取消样本");
  await expect(create.locator(".work-create-selected-avatar img")).toHaveAttribute("src",uploaded);
  await create.getByRole("button",{name:"上一步",exact:true}).click();
  await expect(customAvatar(create)).toHaveAttribute("aria-selected","true");
  await expect(choice(create,"更换自定义图片").locator("img")).toHaveAttribute("src",uploaded);
  await create.getByRole("button",{name:"取消",exact:true}).click();
  await expect(create).toHaveCount(0);
  expect((await page.evaluate(()=>window.eco!.moriAssistantsList())).map(a=>a.id)).toEqual(registryBefore.map(a=>a.id));
  await page.getByRole("button",{name:"收起工作区卡片"}).click();
  const dockAdd=page.locator(".mori-assistant-dock").getByRole("button",{name:"新建工作助理",exact:true});
  await expect(dockAdd).toBeVisible();
  await expect(sidebar).not.toBeVisible();
  await page.screenshot({path:path.join(root,"customization-add-assistant-dock.png")});
  await dockAdd.focus();await dockAdd.press("Enter");
  await expect(create.getByRole("button",{name:"下一步",exact:true})).toBeDisabled();
  await ocean(create).click();await choice(create,"小鲸胖胖").click();
  await create.getByRole("button",{name:"下一步",exact:true}).click();
  await expect(create.getByRole("textbox",{name:"昵称",exact:true})).toBeFocused();
  await create.getByRole("textbox",{name:"昵称",exact:true}).fill("隔离新工作助理");
  await create.getByRole("textbox",{name:"角色",exact:true}).fill("样本研究员");
  await create.getByRole("textbox",{name:"主要职责",exact:true}).fill("隔离创建测试");
  await create.getByRole("button",{name:"上一步",exact:true}).click();
  await expect(choice(create,"小鲸胖胖")).toHaveAttribute("aria-pressed","true");
  await forest(create).click();await choice(create,"小芽").click();
  await ocean(create).click();await choice(create,"小鲸胖胖").click();
  await create.getByRole("button",{name:"下一步",exact:true}).click();
  await expect(create.getByRole("textbox",{name:"昵称",exact:true})).toHaveValue("隔离新工作助理");
  await expect(create.getByRole("textbox",{name:"角色",exact:true})).toHaveValue("样本研究员");
  await expect(create.getByRole("textbox",{name:"主要职责",exact:true})).toHaveValue("隔离创建测试");
  await page.screenshot({path:path.join(root,"avatar-create-second-step.png")});
  await create.getByRole("button",{name:"创建并配置",exact:true}).click();
  await expect.poll(async()=>page.evaluate(()=>window.eco!.moriAssistantsList()).then(list=>list.find(a=>a.name==="隔离新工作助理")?.avatar)).toBe("builtin:whale");
  await expect(page.locator("dialog.mori-customization-dialog[open]")).toBeVisible({timeout:15000});
  const setupDialog=page.locator("dialog.mori-customization-dialog[open]");
  await expect(setupDialog).toHaveAccessibleName("快速引导");
  await expect(setupDialog).toHaveAccessibleDescription(descriptions.get("快速引导")!);
  await setupDialog.getByRole("button",{name:"关闭",exact:true}).click();
  await setupDialog.getByRole("button",{name:"放弃更改"}).click();
  await expect(setupDialog).toHaveCount(0);
  if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
  await sidebar.getByRole("tab",{name:"自定义",exact:true}).click();
  await expect(sidebar.locator(".mori-sidebar-customization")).toHaveCount(17);
  await activity.click(); await expectActivityDefault();
  await page.screenshot({path:path.join(root,"activity-work-default.png")});
  const workFeed=await page.locator(".mori-messages").elementHandle();
  await custom.click();
  expect(await workFeed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  await activity.click();await expectActivityDefault();
  expect(await workFeed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  await custom.click();
  await expect(sidebar.getByRole("button",{name:/群内协作/})).toBeVisible();
  await expect(sidebar.getByRole("button",{name:/桌面宠物/})).toHaveCount(0);
  await expect(sidebar.getByRole("button",{name:/微信/})).toHaveCount(0);
  const workGeometry=await inspectMenu(zhWork,"zh-CN","customization-work-short");
  // All work-specific entries resolve their original modal with the right title and description.
  for(const name of zhWork.filter(name=>name!=="快速引导")){
    dialog=await open(name);
    await dialog.getByRole("button",{name:"关闭",exact:true}).click();
    await expect(dialog).toHaveCount(0);
    await expect(custom).toHaveAttribute("aria-selected","true");
  }
  const workId=await page.evaluate(()=>window.eco!.moriAssistantsActiveGet());
  const workSettings=()=>page.evaluate(async id=>(await window.eco!.moriAssistantSnapshot(undefined,false,id)).settings,workId);
  // The same picker edits the created assistant; save an image, discard a
  // replacement, then save a builtin and verify only one live source is rendered.
  dialog=await open("角色与指令");
  await expect(ocean(dialog)).toHaveAttribute("aria-selected","true");
  await expect(choice(dialog,"小鲸胖胖")).toHaveAttribute("aria-pressed","true");
  await forest(dialog).click();await choice(dialog,"栗子团子").click();
  await customAvatar(dialog).click();
  const workImage=await uploadImage(dialog,"#7c3aed");
  await expect(chosen(dialog)).toHaveCount(1);
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await workSettings()).avatar).toBe(workImage);
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(sidebar.locator(".mori-sidebar-hero-avatar .work-portrait")).toHaveAttribute("src",workImage);
  await expect(sidebar.locator(".mori-sidebar-hero-avatar .mori-mascot")).toHaveCount(0);
  await page.screenshot({path:path.join(root,"avatar-work-custom-saved.png")});
  dialog=await open("角色与指令");
  await expect(choice(dialog,"更换自定义图片")).toHaveAttribute("aria-pressed","true");
  await forest(dialog).click();await choice(dialog,"竹笋胖胖").click();
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await dialog.getByRole("button",{name:"放弃更改",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect((await workSettings()).avatar).toBe(workImage);
  dialog=await open("角色与指令");
  await ocean(dialog).click();await choice(dialog,"水母小游").click();
  await customAvatar(dialog).click();
  await expect(chosen(dialog)).toHaveCount(0);
  await ocean(dialog).click();
  await expect(choice(dialog,"水母小游")).toHaveAttribute("aria-pressed","true");
  await page.screenshot({path:path.join(root,"avatar-work-ocean-edit.png")});
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await workSettings()).avatar).toBe("builtin:jelly");
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(sidebar.locator(".mori-sidebar-hero-avatar .mori-mascot-body")).toHaveAttribute("src",/jelly-body/);
  await expect(sidebar.locator(".mori-sidebar-hero-avatar .work-portrait")).toHaveCount(0);
  dialog=await open("任务规则");
  const rules=()=>page.evaluate(async id=>(await window.eco!.moriOperatorSnapshot(id)).workRules,workId);
  const beforeRules=await rules();
  expect(beforeRules).toBeTruthy();
  await expect(dialog.getByRole("combobox")).toHaveCount(7);
  const failed=dialog.getByRole("combobox",{name:"执行失败"});
  await failed.click();
  const nextRule=beforeRules!.failed==="log"?"review":"log";
  await page.getByRole("option",{name:nextRule==="log"?"只记日志":"转为等我处理",exact:true}).click();
  await expect.poll(async()=>(await rules())?.failed).toBe(nextRule);
  await expect(dialog.getByRole("button",{name:"关闭",exact:true})).toBeEnabled();
  await page.screenshot({path:path.join(root,"customization-work-rules.png")});
  await failed.click();
  const ruleNames={auto:"由助理验收",review:"转为等我处理",active:"转为推进中",log:"只记日志"};
  await page.getByRole("option",{name:ruleNames[beforeRules!.failed],exact:true}).click();
  await expect.poll(rules).toEqual(beforeRules);
  await expect(dialog.getByRole("button",{name:"关闭",exact:true})).toBeEnabled();
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  dialog=await open("群内协作");
  const collaborationSwitch=dialog.getByRole("switch");
  await expect(collaborationSwitch).toBeVisible();
  const originalCollaborating=(await workSettings()).groupPeerCollaboration.enabled;
  await collaborationSwitch.click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await workSettings()).groupPeerCollaboration.enabled).toBe(!originalCollaborating);
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  const removeButton=sidebar.getByRole("button",{name:"移除",exact:true});
  await removeButton.scrollIntoViewIfNeeded();
  await expect(removeButton).toBeInViewport();
  await expect(removeButton).toBeEnabled();
  await expect(removeButton).toHaveAccessibleDescription("仅从助理列表移除，本地资料会保留。");
  await page.screenshot({path:path.join(root,"customization-remove-current.png")});
  await removeButton.click();
  const removeDialog=page.getByRole("alertdialog",{name:"移除助理",exact:true});
  await expect(removeDialog).toHaveAccessibleDescription(/隔离新工作助理.*本地资料不会删除/s);
  await expect(removeDialog.getByRole("button",{name:"取消",exact:true})).toBeFocused();
  await page.screenshot({path:path.join(root,"customization-remove-confirmation.png")});
  await removeDialog.getByRole("button",{name:"取消",exact:true}).click();
  await expect(removeDialog).toHaveCount(0);
  expect((await page.evaluate(()=>window.eco!.moriAssistantsList())).filter(a=>a.name==="隔离新工作助理")).toHaveLength(1);
  await page.locator(".mori-header-switcher").getByRole("button",{name:"切换到 隔离助理新名称",exact:true}).click();
  await expect.poll(async()=>page.evaluate(()=>window.eco!.moriAssistantsActiveGet())).toBe("personal");
  expect((await snap()).currentThreadId).toBe(threadId);
  await expectActivityDefault();
  await page.locator(".mori-header-switcher").getByRole("button",{name:"新建工作助理",exact:true}).click();
  const customCreatedImage=await uploadImage(create,"#2563eb");
  await create.getByRole("button",{name:"下一步",exact:true}).click();
  await expect(create.locator(".work-create-selected-avatar img")).toHaveAttribute("src",customCreatedImage);
  await create.getByRole("textbox",{name:"昵称",exact:true}).fill("隔离自定义图片助理");
  await create.getByRole("textbox",{name:"角色",exact:true}).fill("样本审阅员");
  await create.getByRole("button",{name:"创建并配置",exact:true}).click();
  await expect.poll(async()=>page.evaluate(()=>window.eco!.moriAssistantsList()).then(list=>list.find(a=>a.name==="隔离自定义图片助理")?.avatar)).toBe(customCreatedImage);
  await expect(setupDialog).toBeVisible({timeout:15000});
  await setupDialog.getByRole("button",{name:"关闭",exact:true}).click();
  await setupDialog.getByRole("button",{name:"放弃更改",exact:true}).click();
  await expect(setupDialog).toHaveCount(0);
  await expect(sidebar.locator(".mori-sidebar-hero-avatar .work-portrait")).toHaveAttribute("src",customCreatedImage);
  await page.screenshot({path:path.join(root,"avatar-custom-created.png")});
  await page.locator(".mori-header-switcher").getByRole("button",{name:"切换到 隔离助理新名称",exact:true}).click();
  await expect.poll(async()=>page.evaluate(()=>window.eco!.moriAssistantsActiveGet())).toBe("personal");
  await expectActivityDefault();
  expect((await snap()).settings.avatar).toBe("builtin:shroom");
  await page.screenshot({path:path.join(root,"activity-return-personal.png")});
  await fs.writeFile(path.join(root, "customization-reconciliation.json"), JSON.stringify({
    personalEntries:17,workEntries:17,personalDialogsOpened:17,workDialogsOpened:17,
    personalGeometry,workGeometry,englishGeometry,configuredGeometry,allLabelsLocalized:true,
    fourTabsOnly:true,personalDefaultActivity:true,primaryFeedAndComposerUnchanged:true,workFeedUnchanged:true,switchBackDefaultsActivity:true,workEventRulesSavedAndRestored:true,
    avatarAndIdentitySaved:true,avatarFirstCreation:true,backPreservesIdentityDraft:true,cancelRestoresOriginalRegistry:true,threeOriginalAvatarCollections:true,actualImportedPetSelected:true,customImageAndBuiltinMutuallyExclusive:true,personalPetSavedAndDiscardPreserved:true,personalUploadExistingRestrictionRetained:true,workCustomAvatarSavedAndReverted:true,customImageCreationPersisted:true,customImageSha256:createHash("sha256").update(customCreatedImage).digest("hex"),workspaceRemoteAndProjectScopeSaved:true,computerPermissionSaved:true,backgroundSavedAndRestored:true,workCollaborationSaved:true,globalAssistantPageAbsent:true,creationAndSwitch:true,creationFromCollapsedDock:true,personalRemovalDisabled:true,removeCurrentOnlyCancelled:true,
    assistantId: final.assistantId,
    sameThread: final.currentThreadId === original.currentThreadId,
    routeUnchanged: true, feishuSavedDisabled: true,
    vaultCancelUnchanged: true, knowledgeSaved: true, memorySaved: true, instructionsSaved: true
  }, null, 2));
  console.log("PASS real all-assistant customization: former settings fully modal, global settings removed, real scoped settings, create/switch and removal cancellation, original chat and route unchanged.");
}
