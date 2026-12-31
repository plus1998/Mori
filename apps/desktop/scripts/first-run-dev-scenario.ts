import fs from "node:fs/promises";
import path from "node:path";
import { expect,type Page,type ElectronApplication } from "@playwright/test";
import type { FirstRunState } from "../src/shared/first-run";

/** Cold, genuinely empty profile: all prefs are created by the actual app. */
export async function runFirstRunScenario({page,app,root,profile,workspace,skip,skipModel=false,reopen}:{page:Page;app:ElectronApplication;root:string;profile:string;workspace:string;skip:boolean;skipModel?:boolean;reopen:()=>Promise<Page>}){
  const state=(p=page)=>p.evaluate(()=>window.eco!.getFirstRunState());
  const checkState=async(wanted:FirstRunState,p=page)=>expect.poll(()=>state(p)).toEqual(wanted);
  const snap=(p=page)=>p.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
  const darkCompact=process.argv.includes("--dark");
  const software=page.locator(".first-run-screen");await expect(software).toBeVisible({timeout:30000});
  await expect(software.getByRole("heading",{name:"Mori，一个工作台就够了"})).toBeVisible();
  await expect.poll(()=>software.locator(".first-run-orbit-harness img").evaluateAll(imgs=>imgs.length===5&&imgs.every(i=>(i as HTMLImageElement).complete&&(i as HTMLImageElement).naturalWidth>0))).toBe(true);
  await checkState({software:"pending",assistant:"pending"});
  const original=await snap();expect(original.settings.name).toBe("Bud");expect(original.settings.enabled).toBe(false);
  await page.screenshot({path:path.join(root,"first-run-welcome-zh.png")});
  await software.getByRole("button",{name:"Switch to English",exact:true}).click();
  await expect(software.getByRole("heading",{name:"Mori, one workspace is all you need"})).toBeVisible();
  await software.getByRole("button",{name:"Switch light or dark theme",exact:true}).click();
  // Force the genuine dark preference using the same visible toggle (initial OS theme may be dark).
  if(await page.locator("html").getAttribute("data-theme")!=="dark")await software.getByRole("button",{name:"Switch light or dark theme",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.screenshot({path:path.join(root,"first-run-welcome-en-dark.png")});
  await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
  await expect(software.getByRole("heading",{name:"Mori，一个工作台就够了"})).toBeVisible();
  if(darkCompact){
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("http://127.0.0.1:"))!.setContentSize(1050,620));
    await expect.poll(()=>page.evaluate(()=>innerHeight)).toBeLessThanOrEqual(640);
    await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
    await expect(software.getByRole("button",{name:"开始使用",exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,"first-run-compact-welcome-dark.png")});
  }else if(await page.locator("html").getAttribute("data-theme")==="dark")await software.getByRole("button",{name:"切换浅色或深色",exact:true}).click();
  if(skip){
    if(skipModel){
      await software.getByRole("button",{name:"开始使用",exact:true}).click();await expect(software.getByRole("heading",{name:"选择一个 AI 引擎"})).toBeVisible();
      await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();await software.getByRole("button",{name:"稍后连接",exact:true}).click();
      await expect(software.getByRole("button",{name:/^通用工作区/})).toHaveAttribute("aria-pressed","true");await software.getByRole("button",{name:"进入工作台",exact:true}).click();
    }else await software.getByRole("button",{name:"先浏览工作台",exact:true}).click();
    await expect(software).toHaveCount(0);await checkState({software:"skipped",assistant:"pending"});
    expect((await page.evaluate(()=>window.eco!.listThreads())).length).toBe(0);
  }else{
    await software.getByRole("button",{name:"开始使用",exact:true}).click();await expect(software.getByRole("heading",{name:"选择一个 AI 引擎"})).toBeVisible();
    await expect(software.locator(".first-run-choice-list[aria-label=Harness] button")).toHaveCount(5);
    await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
    for(const name of ["Grok","Antigravity"]){await software.locator(".first-run-choice-list[aria-label=Harness]").getByRole("button",{name:new RegExp(name)}).click();await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();}
    await software.locator(".first-run-choice-list[aria-label=Harness]").getByRole("button",{name:/Pi/}).click();
    await software.getByRole("button",{name:"连接或管理",exact:true}).click();
    await expect(software.locator(".first-run-connection-panel .models-settings-tabs")).toBeVisible({timeout:15000});
    // The actual provider CRUD is used only after empty-profile behavior was proved.
    // Local non-secret synthetic endpoint; the OS sandbox denies all external calls.
    await page.evaluate(async()=>{await window.eco!.saveProvider({id:"onboarding-fixture",name:"隔离引导服务商",baseUrl:"http://127.0.0.1:9/v1",enabled:true,defaultModel:"onboarding-fixture-model",apiCompat:"openai_responses"});await window.eco!.saveCandidateModel({id:"onboarding-fixture-candidate",providerId:"onboarding-fixture",modelId:"onboarding-fixture-model",displayName:"隔离引导模型",manualSpec:{contextTokens:32768,supportsReasoning:true},apiCompat:"openai_responses"});});
    await page.screenshot({path:path.join(root,"first-run-real-provider-settings.png")});
    await software.getByRole("button",{name:"返回引导",exact:true}).click();
    const chooseModel=async(scope:ReturnType<Page["locator"]>)=>{
      const anchor=scope.locator(".first-run-model-anchor");await expect(anchor.getByRole("button").first()).toBeEnabled();await anchor.getByRole("button").first().click();
      const picker=page.locator(".composer-main-model-picker[role=dialog]");await expect(picker).toBeVisible();
      await picker.getByRole("button",{name:"隔离引导服务商",exact:true}).click();
      const model=picker.locator(".composer-main-model-picker-model-grid").getByRole("button",{name:"隔离引导模型",exact:true});await expect(model).toBeVisible();await model.click();
      if(await picker.isVisible()){const slider=picker.locator("input[type=range]");if(await slider.count()){await slider.focus();await slider.press("End");}await page.keyboard.press("Escape");}
      await expect(scope.getByRole("button",{name:"继续",exact:true})).toBeEnabled();
    };
    await chooseModel(software);
    await page.screenshot({path:path.join(root,"first-run-model-selected.png")});
    await software.getByRole("button",{name:"继续",exact:true}).click();
    await expect(software.getByRole("heading",{name:"选择一个工作区"})).toBeVisible({timeout:15000});
    // Actual workspace:open IPC, with the OS dialog selection substituted only by
    // a one-shot test fixture in this disposable Electron process.
    await app.evaluate(({dialog},dir)=>{const original=dialog.showOpenDialog;dialog.showOpenDialog=async(...args:any[])=>{dialog.showOpenDialog=original;return {canceled:false,filePaths:[dir]};};},workspace);
    await software.getByRole("button",{name:/^打开项目/}).click();await expect(software.getByRole("button",{name:/^打开项目/})).toHaveAttribute("aria-pressed","true");
    await software.getByRole("button",{name:"检查项目结构并说明如何启动",exact:true}).click();
    await page.screenshot({path:path.join(root,"first-run-project.png")});
    await software.getByRole("button",{name:"进入工作台",exact:true}).click();await expect(software).toHaveCount(0,{timeout:15000});
    await checkState({software:"completed",assistant:"pending"});
    const actual=await page.evaluate(async()=>({workspace:await window.eco!.getCurrentWorkspace(),workflow:await window.eco!.getWorkflowSettings(),threads:await window.eco!.listThreads()}));
    expect(actual.workspace?.path).toBe(workspace);expect(actual.workflow.defaultCoreKind).toBe("pi");expect(actual.workflow.harnessSelections?.pi?.mainModel).toMatchObject({providerId:"onboarding-fixture",modelId:"onboarding-fixture-model",candidateModelId:"onboarding-fixture-candidate"});
    expect(actual.threads.length).toBe(0); // a suggested draft never becomes a submitted task
    await expect.poll(()=>page.evaluate(key=>window.eco!.getComposerDraft(key),`landing:${workspace}`)).toMatchObject({prompt:"检查项目结构并说明如何启动"});
    await page.screenshot({path:path.join(root,"first-run-real-workspace.png")});
  }
  await page.getByRole("button",{name:"Mori",exact:true}).click();
  await expect(page.locator(".mori-empty").getByRole("heading",{name:"你好，我是 Bud。"})).toBeVisible({timeout:15000});
  await page.locator(".mori-empty").getByRole("button",{name:"开始设置",exact:true}).click();
  const guide=page.locator(".first-run-personal");await expect(guide).toBeVisible();await expect(guide.getByRole("heading",{name:"你好，我是 Bud。"})).toBeVisible();
  await expect(guide.getByText("把日常任务和需要持续跟进的事情交给我。",{exact:true})).toBeVisible();await page.screenshot({path:path.join(root,"first-run-bud-welcome.png")});
  if(skip){
    if(skipModel){
      await guide.getByRole("button",{name:"开始设置",exact:true}).click();
      if(darkCompact){
        await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
        await expect(guide.getByRole("tab",{name:"森系精灵",exact:true})).toBeVisible();
        await expect.poll(()=>guide.locator(".mori-avatar-options .mori-mascot-body").evaluateAll(images=>images.length===5&&images.every(img=>(img as HTMLImageElement).complete&&(img as HTMLImageElement).naturalWidth>0))).toBe(true);
        await page.screenshot({path:path.join(root,"first-run-compact-bud-identity-dark.png")});
        const textarea=guide.getByRole("textbox",{name:"角色指令（可选）",exact:true});await textarea.scrollIntoViewIfNeeded();await expect(textarea).toBeVisible();
        const geometry=await guide.evaluate(el=>{const body=el.querySelector(".first-run-body")!,footer=el.querySelector(".first-run-footer")!,b=body.getBoundingClientRect(),f=footer.getBoundingClientRect();return {scrolls:body.scrollHeight>body.clientHeight,footerFits:f.bottom<=innerHeight,bodyEnd:b.bottom,footerTop:f.top};});
        expect(geometry.scrolls).toBe(true);expect(geometry.footerFits).toBe(true);expect(geometry.bodyEnd).toBeLessThanOrEqual(geometry.footerTop+1);
        await page.screenshot({path:path.join(root,"first-run-compact-bud-scroll-dark.png")});
      }
      await guide.getByRole("button",{name:"继续",exact:true}).click();
      await expect(guide.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
      if(darkCompact){
        await expect.poll(()=>guide.locator(".first-run-body").evaluate(el=>el.scrollTop)).toBe(0);
        await expect.poll(()=>guide.locator(".first-run-model-choice .first-run-choice img").evaluateAll(images=>images.length===5&&images.every(img=>(img as HTMLImageElement).complete&&(img as HTMLImageElement).naturalWidth>0))).toBe(true);
        const newHeading=guide.getByRole("heading",{name:"给助理选一个模型"});await expect(newHeading).toBeInViewport();
        await page.screenshot({path:path.join(root,"first-run-compact-bud-model-dark.png")});
      }
      await guide.getByRole("button",{name:"连接或管理",exact:true}).click();await expect(guide.locator(".first-run-connection-panel .models-settings-tabs")).toBeVisible({timeout:15000});
      await guide.getByRole("button",{name:"返回引导",exact:true}).click();await guide.getByRole("button",{name:"稍后连接",exact:true}).click();
      await expect(guide.getByText("模型尚未配置；暂时只能浏览，稍后可在对话中选择模型。",{exact:true})).toBeVisible();await page.screenshot({path:path.join(root,"first-run-bud-unconfigured.png")});
      await guide.getByRole("button",{name:"进入助理",exact:true}).click();
    }else await guide.getByRole("button",{name:"先跳过引导",exact:true}).click();
    await expect(guide).toHaveCount(0);await checkState({software:"skipped",assistant:"skipped"});expect((await snap()).settings.enabled).toBe(false);
  }
  else{
    await guide.getByRole("button",{name:"开始设置",exact:true}).click();await guide.getByRole("tab",{name:"海洋系列",exact:true}).click();await guide.getByRole("button",{name:"水母小游",exact:true}).click();
    await guide.getByRole("textbox",{name:"助理名字",exact:true}).fill("Bud 验收");await guide.getByRole("textbox",{name:"角色",exact:true}).fill("研究伙伴");
    await page.screenshot({path:path.join(root,"first-run-bud-identity.png")});
    await guide.getByRole("button",{name:"继续",exact:true}).click();await expect(guide.getByRole("heading",{name:"给助理选一个模型"})).toBeVisible();
    await guide.getByRole("button",{name:"上一步",exact:true}).click();await expect(guide.getByRole("button",{name:"水母小游",exact:true})).toHaveAttribute("aria-pressed","true");await expect(guide.getByRole("textbox",{name:"助理名字",exact:true})).toHaveValue("Bud 验收");
    await guide.getByRole("button",{name:"继续",exact:true}).click();await guide.locator(".first-run-choice-list[aria-label=Harness]").getByRole("button",{name:/Pi/}).click();
    await expect(guide.locator(".first-run-model-anchor button").first()).toBeEnabled();await guide.locator(".first-run-model-anchor button").first().click();
    const picker=page.locator(".composer-main-model-picker[role=dialog]");await expect(picker).toBeVisible();await picker.getByRole("button",{name:"隔离引导服务商",exact:true}).click();await picker.locator(".composer-main-model-picker-model-grid").getByRole("button",{name:"隔离引导模型",exact:true}).click();
    if(await picker.isVisible())await page.keyboard.press("Escape");await expect(guide.getByRole("button",{name:"继续",exact:true})).toBeEnabled();
    await page.screenshot({path:path.join(root,"first-run-bud-model.png")});await guide.getByRole("button",{name:"继续",exact:true}).click();await expect(guide.getByRole("heading",{name:"开始与你的助理对话"})).toBeVisible({timeout:20000});
    const actual=(await snap()).settings;expect(actual).toMatchObject({name:"Bud 验收",roleTitle:"研究伙伴",avatar:"builtin:jelly",agent:"pi",modelSource:"custom",providerId:"onboarding-fixture",enabled:true});
    expect(actual.projectScopeMode).toBe(original.settings.projectScopeMode);expect(actual.computerUseEnabled).toBe(original.settings.computerUseEnabled);expect(actual.wechatEnabled).toBe(original.settings.wechatEnabled);
    // Open legitimate connection settings through the guide; cancel without secrets/connecting.
    await guide.getByRole("button",{name:/飞书/}).click();await expect(guide.locator(".mori-operator-feishu-settings")).toBeVisible();await guide.getByRole("button",{name:"取消",exact:true}).click();
    await guide.getByRole("button",{name:/微信/}).click();await expect(guide.locator(".mori-wechat-connection")).toBeVisible();await guide.getByRole("button",{name:"取消",exact:true}).click();
    await guide.getByRole("button",{name:"开始对话",exact:true}).click();await expect(guide).toHaveCount(0);await checkState({software:"completed",assistant:"completed"});
    await expect(page.locator(".mori-composer-wrap")).toBeVisible();expect((await page.evaluate(()=>window.eco!.moriAssistantsList())).map(a=>a.id)).toEqual(["personal"]);
    await page.screenshot({path:path.join(root,"first-run-real-assistant-chat.png")});
  }
  const before=await state();const reopened=await reopen();await expect(reopened.locator(".first-run-screen")).toHaveCount(0);await checkState(before,reopened);
  const saved=await snap(reopened);expect(saved.settings.name).toBe(skip?"Bud":"Bud 验收");expect(saved.settings.enabled).toBe(!skip);
  await reopened.getByRole("button",{name:"设置",exact:true}).click();await reopened.locator(".settings-nav").getByRole("button",{name:"常规",exact:true}).click();const reopenButton=reopened.getByRole("button",{name:"重新运行首次引导",exact:true});await expect(reopenButton).toBeVisible({timeout:15000});await reopened.screenshot({path:path.join(root,"first-run-explicit-reopen.png")});await reopenButton.click();
  await expect(reopened.locator(".first-run-screen")).toBeVisible();await reopened.locator(".first-run-screen").getByRole("button",{name:"先浏览工作台",exact:true}).click();await expect(reopened.locator(".first-run-screen")).toHaveCount(0);await checkState(before,reopened);
  const marker=JSON.parse(await fs.readFile(path.join(profile,"first-run-state.json"),"utf8"));expect(marker).toMatchObject({installation:"fresh",...before});
  await fs.writeFile(path.join(root,"first-run-reconciliation.json"),JSON.stringify({skip,skipModel,darkCompact,marker,explicitReopen:true,softwareWelcome:true,allFiveRealIcons:true,localeTheme:true,realProviderSettings:!skip,realModelRoute:!skip,realProject:!skip,firstDraftNotSent:true,assistantIdentity:!skip,optionalConnectionCancel:!skip,noDuplicateAssistant:true,restart:true},null,2));
  console.log("PASS real first-run software and Bud flow, independent durable outcomes, restart, no real external activity.");
}
