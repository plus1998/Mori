import { expect, type Page } from "@playwright/test";
import path from "node:path";
import fs from "node:fs/promises";

export async function runCustomizationScenario(page: Page, root: string, threadId: string) {
  const sidebar = page.locator(".mori-codex-sidebar");
  if (!await sidebar.isVisible()) await page.getByRole("button", { name: "打开工作区卡片" }).click();
  const custom = sidebar.getByRole("tab", { name: "自定义", exact: true });
  const tabs=sidebar.getByRole("tab");
  const activity=sidebar.getByRole("tab",{name:"活动",exact:true});
  async function expectActivityDefault() {
    await expect(tabs).toHaveCount(2);
    expect(await tabs.evaluateAll(nodes=>nodes.map(node=>node.textContent?.trim().replace(/\d+\+?$/,"")))).toEqual(["活动","自定义"]);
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
  await expect(sidebar.locator(".mori-sidebar-customization")).toHaveCount(19);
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
    if (!["快速引导","助理管理"].includes(name)) await expect(dialog.locator(".mori-settings-pane")).toBeVisible({ timeout: 20_000 });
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
  dialog = await open("身份、角色与指令");
  const instruction = dialog.locator("textarea");
  const nameField=dialog.locator("input[maxlength='60']").first();
  await nameField.fill("隔离助理新名称");
  await dialog.getByRole("button",{name:"Shroom",exact:true}).click();
  await instruction.fill("仅合成测试：回复清楚。");
  await dialog.getByRole("button", { name: "保存设置", exact: true }).click();
  await expect.poll(async () => (await snap()).settings.instructions).toBe("仅合成测试：回复清楚。");
  await expect.poll(async () => (await snap()).settings.name).toBe("隔离助理新名称");
  await expect.poll(async () => (await snap()).settings.avatar).toBe("builtin:shroom");
  await close(dialog);
  dialog = await open("身份、角色与指令");
  await expect(dialog.locator("textarea")).toHaveValue("仅合成测试：回复清楚。");
  await close(dialog);
  for (const tab of ["Skills", "MCP", "内置浏览器", "微信", "收件与权限", "项目权限", "成员与权限"]) {
    dialog = await open(tab);
    await close(dialog);
  }
  // Every previously stranded assistant option is reachable from the same directory.
  dialog=await open("助理启用与账号策略");
  await expect(dialog.getByRole("switch",{name:/启用/})).toBeVisible();
  await expect(dialog.getByLabel("Harness",{exact:true})).toHaveCount(0);
  await expect(dialog.locator(".mori-model-manual,.mori-conversation-route")).toHaveCount(0);
  await page.screenshot({path:path.join(root,"customization-account-policy.png")});
  await close(dialog);
  dialog=await open("工作区与本地项目");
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
  dialog=await open("工作区与本地项目");
  await access.click();await page.getByRole("option",{name:/仅允许指定的项目/}).click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.projectScopeMode).toBe("allowlist");
  await close(dialog);
  dialog=await open("本机电脑操作");
  const permission=dialog.getByRole("switch").first();
  await permission.click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.computerUseEnabled).toBe(true);
  await close(dialog);
  dialog=await open("本机电脑操作");await permission.click();await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.computerUseEnabled).toBe(false);
  await close(dialog);
  dialog=await open("桌面宠物与后台");
  await expect(dialog.getByRole("switch")).toHaveCount(2);
  await page.screenshot({path:path.join(root,"customization-desktop.png")});
  // Verify discard of a staged desktop preference without launching or stopping an external app.
  await dialog.getByRole("switch").last().click();
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await dialog.getByRole("button",{name:"放弃更改"}).click();
  expect((await snap()).settings.backgroundEnabled).toBe(original.settings.backgroundEnabled);
  dialog=await open("桌面宠物与后台");await dialog.getByRole("switch").last().click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.backgroundEnabled).toBe(!original.settings.backgroundEnabled);
  await close(dialog);
  dialog=await open("桌面宠物与后台");await dialog.getByRole("switch").last().click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await snap()).settings.backgroundEnabled).toBe(original.settings.backgroundEnabled);
  await close(dialog);
  dialog=await open("快速引导");await expect(dialog.getByText("助理已启用",{exact:true})).toBeVisible();
  await expect(dialog.locator(".mori-model-field")).toHaveCount(0);
  await close(dialog);
  dialog=await open("历史跟进清单");await close(dialog);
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
  dialog=await open("助理管理");
  await dialog.getByRole("button",{name:"新建工作助理",exact:true}).click();
  const create=page.locator("dialog.work-create[open]");
  await create.getByRole("textbox",{name:"昵称",exact:true}).fill("隔离新工作助理");
  await create.getByRole("textbox",{name:"角色",exact:true}).fill("样本研究员");
  await create.getByRole("button",{name:/创建|新建/}).last().click();
  await expect.poll(async()=>page.evaluate(()=>window.eco!.moriAssistantsList()).then(list=>list.some(a=>a.name==="隔离新工作助理"))).toBe(true);
  await expect(page.locator("dialog.mori-customization-dialog[open]")).toBeVisible({timeout:15000});
  const setupDialog=page.locator("dialog.mori-customization-dialog[open]");
  await setupDialog.getByRole("button",{name:"关闭",exact:true}).click();
  await setupDialog.getByRole("button",{name:"放弃更改"}).click();
  await expect(setupDialog).toHaveCount(0);
  if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
  await sidebar.getByRole("tab",{name:"自定义",exact:true}).click();
  await expect(sidebar.locator(".mori-sidebar-customization")).toHaveCount(19);
  await activity.click(); await expectActivityDefault();
  await page.screenshot({path:path.join(root,"activity-work-default.png")});
  const workFeed=await page.locator(".mori-messages").elementHandle();
  await custom.click();
  expect(await workFeed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  await activity.click();await expectActivityDefault();
  expect(await workFeed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  await custom.click();
  await expect(sidebar.getByRole("button",{name:/同群协作/})).toBeVisible();
  await expect(sidebar.getByRole("button",{name:/桌面宠物与后台/})).toHaveCount(0);
  await expect(sidebar.getByRole("button",{name:/微信/})).toHaveCount(0);
  const workId=await page.evaluate(()=>window.eco!.moriAssistantsActiveGet());
  const workSettings=()=>page.evaluate(async id=>(await window.eco!.moriAssistantSnapshot(undefined,false,id)).settings,workId);
  dialog=await open("事件自动化");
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
  dialog=await open("历史跟进清单");
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  dialog=await open("同群协作");
  const collaborationSwitch=dialog.getByRole("switch");
  await expect(collaborationSwitch).toBeVisible();
  const originalCollaborating=(await workSettings()).groupPeerCollaboration.enabled;
  await collaborationSwitch.click();
  await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
  await expect.poll(async()=>(await workSettings()).groupPeerCollaboration.enabled).toBe(!originalCollaborating);
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  dialog=await open("助理管理");
  await dialog.locator(".mori-customization-assistant-row").filter({hasText:"隔离新工作助理"}).getByRole("button",{name:"移除",exact:true}).click();
  await expect(dialog.getByText(/本地资料不会删除/)).toBeVisible();
  await dialog.getByRole("button",{name:"取消",exact:true}).click();
  expect((await page.evaluate(()=>window.eco!.moriAssistantsList())).filter(a=>a.name==="隔离新工作助理")).toHaveLength(1);
  await page.screenshot({path:path.join(root,"customization-management.png")});
  await dialog.locator(".mori-customization-assistant-row").filter({hasText:"隔离助理新名称"}).getByRole("button",{name:"切换",exact:true}).click();
  await expect.poll(async()=>page.evaluate(()=>window.eco!.moriAssistantsActiveGet())).toBe("personal");
  expect((await snap()).currentThreadId).toBe(threadId);
  await expectActivityDefault();
  await page.screenshot({path:path.join(root,"activity-return-personal.png")});
  await fs.writeFile(path.join(root, "customization-reconciliation.json"), JSON.stringify({
    personalEntries:19,workEntries:19,personalDialogsOpened:19,workDialogsOpened:["setup","work_rules","work_tracker","collaboration","manage"],
    twoTabsOnly:true,personalDefaultActivity:true,primaryFeedAndComposerUnchanged:true,workFeedUnchanged:true,switchBackDefaultsActivity:true,workEventRulesSavedAndRestored:true,
    avatarAndIdentitySaved:true,workspaceRemoteAndProjectScopeSaved:true,computerPermissionSaved:true,backgroundSavedAndRestored:true,workCollaborationSaved:true,globalAssistantPageAbsent:true,creationAndSwitch:true,removeCancelled:true,
    assistantId: final.assistantId,
    sameThread: final.currentThreadId === original.currentThreadId,
    routeUnchanged: true, feishuSavedDisabled: true,
    vaultCancelUnchanged: true, knowledgeSaved: true, memorySaved: true, instructionsSaved: true
  }, null, 2));
  console.log("PASS real all-assistant customization: former settings fully modal, global settings removed, real scoped settings, create/switch and removal cancellation, original chat and route unchanged.");
}
