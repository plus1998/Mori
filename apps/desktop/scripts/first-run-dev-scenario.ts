import fs from "node:fs/promises";
import path from "node:path";
import {createServer} from "node:http";
import { expect,type Page,type ElectronApplication } from "@playwright/test";
import type { FirstRunState } from "../src/shared/first-run";

/** Cold, genuinely empty profile: all prefs are created by the actual app. */
export async function runFirstRunScenario({page,app,root,profile,workspace,skip,skipModel=false,reopen}:{page:Page;app:ElectronApplication;root:string;profile:string;workspace:string;skip:boolean;skipModel?:boolean;reopen:()=>Promise<Page>}){
  const state=(p=page)=>p.evaluate(()=>window.eco!.getFirstRunState());
  const checkState=async(wanted:FirstRunState,p=page)=>expect.poll(()=>state(p)).toEqual(wanted);
  const snap=(p=page)=>p.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
  const darkCompact=process.argv.includes("--dark");
  let configuredProviderId="",configuredCandidateId="";
  const geometryCheck=async(scope:ReturnType<Page["locator"]>,rows:number)=>{
    const result=await scope.locator(".first-run-harness-list .first-run-choice").evaluateAll(els=>els.map(e=>{
      const label=e.querySelector("strong")!.getBoundingClientRect(),description=e.querySelector("small")!.getBoundingClientRect(),radio=e.querySelector(".first-run-radio")!.getBoundingClientRect(),row=e.getBoundingClientRect();
      return {label:label.x,desc:description.x,radio:radio.x,fits:label.right<=description.left+1&&description.right<=radio.left+1&&radio.right<=row.right+1};
    }));
    expect(result.length).toBe(rows);for(const row of result){expect(row.fits).toBe(true);expect(Math.abs(row.label-result[0]!.label)).toBeLessThan(1);expect(Math.abs(row.desc-result[0]!.desc)).toBeLessThan(1);expect(Math.abs(row.radio-result[0]!.radio)).toBeLessThan(1);}
    return result;
  };
  const assertUnifiedWindow=async()=>{
    await expect(software.locator(".first-run-titlebar").getByText(/Mori \/ 首次启动|Mori \/ First launch/)).toHaveCount(0);
    const styles=await software.evaluate(e=>{const title=getComputedStyle(e.querySelector(".first-run-titlebar")!),footer=getComputedStyle(e.querySelector(".first-run-footer")!);return {topBorder:title.borderBottomWidth,bottomBorder:footer.borderTopWidth,topBackground:title.backgroundColor,bottomBackground:footer.backgroundColor};});
    expect(styles).toEqual({topBorder:"0px",bottomBorder:"0px",topBackground:"rgba(0, 0, 0, 0)",bottomBackground:"rgba(0, 0, 0, 0)"});
  };
  const assertSingleForm=async(scope:ReturnType<Page["locator"]>,provider:boolean)=>{
    const panel=scope.locator(".first-run-connection-panel");
    await expect(panel.getByRole("heading",{name:"添加账号",exact:true})).toBeVisible({timeout:15000});
    await expect(panel.locator(".models-settings-tabs, .settings-page, .account-list-filter, input[type=search]")).toHaveCount(0);
    await expect(panel.getByRole("textbox",{name:provider?"服务商名称":"账号名称",exact:true})).toBeVisible();
    await expect(panel.getByRole("button",{name:"返回引导",exact:true})).toBeVisible();
    const back=await panel.locator(".first-run-subpage-back").evaluate(e=>e.getBoundingClientRect().height);
    expect(back).toBeGreaterThanOrEqual(43);
    return panel;
  };
  const software=page.locator(".first-run-screen");await expect(software).toBeVisible({timeout:30000});
  await expect(software.getByRole("heading",{name:"Mori，一个工作台就够了"})).toBeVisible();
  await expect.poll(()=>software.locator(".first-run-orbit-harness img").evaluateAll(imgs=>imgs.length===5&&imgs.every(i=>(i as HTMLImageElement).complete&&(i as HTMLImageElement).naturalWidth>0))).toBe(true);
  await checkState({software:"pending",assistant:"pending"});
  const original=await snap();expect(original.settings.name).toBe("Bud");expect(original.settings.enabled).toBe(false);
  await assertUnifiedWindow();
  await page.screenshot({path:path.join(root,"first-run-welcome-zh.png")});
  await software.getByRole("button",{name:"Switch to English",exact:true}).click();
  await expect(software.getByRole("heading",{name:"Mori, one workspace is all you need"})).toBeVisible();
  await software.getByRole("button",{name:"Switch light or dark theme",exact:true}).click();
  // Force the genuine dark preference using the same visible toggle (initial OS theme may be dark).
  if(await page.locator("html").getAttribute("data-theme")!=="dark")await software.getByRole("button",{name:"Switch light or dark theme",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await assertUnifiedWindow();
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
      await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
      if(darkCompact){
        await geometryCheck(software,5);
        await software.locator(".first-run-harness-list").getByRole("button",{name:/Pi/}).click();
        await software.getByRole("button",{name:"添加账号",exact:true}).click();
        await assertSingleForm(software,true);
        await software.getByRole("button",{name:"Switch to English",exact:true}).click();
        await expect(software.getByRole("heading",{name:"Add account",exact:true})).toBeVisible();
        await expect(software.getByRole("textbox",{name:"Provider name",exact:true})).toBeVisible();
        await page.screenshot({path:path.join(root,"first-run-compact-account-dark-en.png")});
        await software.getByRole("button",{name:"Return to setup",exact:true}).click();
        await geometryCheck(software,5);
        await page.screenshot({path:path.join(root,"first-run-compact-harness-dark-en.png")});
        await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
      }
      await software.getByRole("button",{name:"稍后连接",exact:true}).click();
      await expect(software.getByRole("button",{name:/^通用工作区/})).toHaveAttribute("aria-pressed","true");await software.getByRole("button",{name:"进入工作台",exact:true}).click();
    }else await software.getByRole("button",{name:"先浏览工作台",exact:true}).click();
    await expect(software).toHaveCount(0);await checkState({software:"skipped",assistant:"pending"});
    expect((await page.evaluate(()=>window.eco!.listThreads())).length).toBe(0);
  }else{
    await software.getByRole("button",{name:"开始使用",exact:true}).click();await expect(software.getByRole("heading",{name:"选择一个 AI 引擎"})).toBeVisible();
    await expect(software.locator(".first-run-choice-list[aria-label=Harness] button")).toHaveCount(5);
    await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
    await geometryCheck(software,5);
    await page.screenshot({path:path.join(root,"first-run-aligned-harness-zh.png")});
    await software.getByRole("button",{name:"Switch to English",exact:true}).click();
    await expect(software.getByRole("heading",{name:"Choose an AI engine"})).toBeVisible();
    await geometryCheck(software,5);
    await page.screenshot({path:path.join(root,"first-run-aligned-harness-en.png")});
    await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
    await expect(software.getByRole("heading",{name:"选择一个 AI 引擎"})).toBeVisible();
    // Every actual Harness goes to just its add-one-account surface.
    // Opening/backing out of these forms must not create accounts or launch OAuth.
    const accountCount=()=>page.evaluate(async()=>({codex:(await window.eco!.openAIAccountsList()).length,oauth:(await window.eco!.chatGptSubscriptionAccountsList()).length,grok:(await window.eco!.listGrokApiKeys()).length,agy:(await window.eco!.listAntigravityAccounts()).length,providers:(await window.eco!.getModelSettings()).providers.length}));
    const counts=await accountCount();
    for(const name of ["Codex","Grok","Antigravity","Claude Code","Pi"]){
      await software.locator(".first-run-harness-list").getByRole("button",{name:new RegExp(name)}).click();
      await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
      await software.getByRole("button",{name:"添加账号",exact:true}).click();
      const panel=await assertSingleForm(software,name==="Pi"||name==="Claude Code");
      if(name==="Grok")await expect(panel.getByRole("combobox",{name:"连接方式",exact:true})).toBeVisible();
      await page.screenshot({path:path.join(root,"first-run-add-"+name.replaceAll(" ","-").toLowerCase()+".png")});
      await panel.getByRole("button",{name:"返回引导",exact:true}).click();
      await expect(software.locator(".first-run-harness-list")).toBeVisible();
      expect(await accountCount()).toEqual(counts);
    }
    // Actual account creation is followed by a test-only refusal of the
    // outgoing login IPC, before opening an auth browser/WAN. This exercise
    // reproduces the user's exact proxy error without forging login success.
    await software.locator(".first-run-harness-list").getByRole("button",{name:/Codex/}).click();
    await software.getByRole("button",{name:"添加账号",exact:true}).click();
    const login=await assertSingleForm(software,false);
    await login.getByRole("textbox",{name:"账号名称",exact:true}).fill("离线待授权样本");
    await app.evaluate(()=>{(globalThis as any).__moriFirstRunFailAuth=true;});
    await login.getByRole("button",{name:"开始授权",exact:true}).click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/代理/,{timeout:15000});
    await expect(login.getByRole("alert").locator("p")).not.toContainText("ERR_PROXY_CONNECTION_FAILED");
    await page.screenshot({path:path.join(root,"first-run-authorization-proxy-failed-zh.png")});
    const account=await page.evaluate(async()=>{
      const rows=(await window.eco!.openAIAccountsList()).filter(a=>a.name==="离线待授权样本");
      if(rows.length!==1)throw Error("Account creation duplicated");
      return {id:rows[0]!.id,loggedIn:rows[0]!.isLoggedIn};
    });expect(account.loggedIn).toBe(false);
    await login.getByRole("button",{name:"重新授权",exact:true}).click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/代理/);
    expect(await page.evaluate(async name=>(await window.eco!.openAIAccountsList()).filter(a=>a.name===name).length,"离线待授权样本")).toBe(1);
    await software.getByRole("button",{name:"Switch to English",exact:true}).click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/proxy/i);
    await page.screenshot({path:path.join(root,"first-run-authorization-proxy-failed-en.png")});
    await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
    await login.getByRole("button",{name:"返回引导",exact:true}).click();
    await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
    await app.evaluate(()=>{(globalThis as any).__moriFirstRunFailAuth=false;});
    await software.locator(".first-run-harness-list").getByRole("button",{name:/Pi/}).click();
    // A disposable loopback service deliberately resets the actual request,
    // then serves a genuine models catalog on the user's explicit Retry.
    // No online login, token, or model completion is called.
    let available=false;const requests:string[]=[];
    const probe=createServer((req,res)=>{
      requests.push(req.url??"");
      if(!available){res.destroy();return;}
      if(req.url==="/v1/models"){res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({object:"list",data:[{id:"onboarding-fixture-model",display_name:"隔离引导模型"}]}));}
      else {res.writeHead(404);res.end();}
    });
    await new Promise<void>((resolve,reject)=>probe.once("error",reject).listen(0,"127.0.0.1",resolve));probe.unref();
    const address=probe.address();if(!address||typeof address==="string")throw Error("No local model fixture port");
    await software.getByRole("button",{name:"添加账号",exact:true}).click();
    const connection=await assertSingleForm(software,true);
    await connection.getByRole("textbox",{name:"服务商名称",exact:true}).fill("隔离引导服务商");
    await connection.getByRole("textbox",{name:"API 地址",exact:true}).fill(`http://127.0.0.1:${address.port}/wrong/v1`);
    await connection.getByRole("combobox",{name:"接口协议",exact:true}).click();await page.getByRole("option",{name:"OpenAI Responses",exact:true}).click();
    await connection.getByRole("button",{name:"保存并获取模型",exact:true}).click();
    await expect(connection.getByRole("alert")).toBeVisible({timeout:20000});
    await expect(connection.getByRole("alert").locator("p")).not.toContainText(/Error invoking remote method|net::|ECONNRESET|TypeError/);
    await expect(connection.getByRole("button",{name:"重新获取模型",exact:true})).toBeEnabled();
    await page.screenshot({path:path.join(root,"first-run-provider-failed-zh.png")});
    // Same error responds to the language switch, not raw untranslated IPC text.
    await software.getByRole("button",{name:"Switch to English",exact:true}).click();
    await expect(connection.getByRole("heading",{name:"Add account",exact:true})).toBeVisible();
    await expect(connection.getByRole("alert").locator("p")).not.toContainText(/Error invoking remote method|net::|ECONNRESET|TypeError|[\u4e00-\u9fff]/);
    await page.screenshot({path:path.join(root,"first-run-provider-failed-en.png")});
    await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
    // Correct the same already stored provider with no second record.
    await connection.getByRole("button",{name:"修改连接信息",exact:true}).click();
    await expect(connection.getByRole("textbox",{name:"API 地址",exact:true})).toHaveValue(`http://127.0.0.1:${address.port}/wrong/v1`);
    await connection.getByRole("textbox",{name:"API 地址",exact:true}).fill(`http://127.0.0.1:${address.port}/v1`);
    await connection.getByRole("button",{name:"保存并获取模型",exact:true}).click();
    await expect(connection.getByRole("alert")).toBeVisible({timeout:20000});
    available=true;
    await connection.getByRole("button",{name:"重新获取模型",exact:true}).click();
    await expect(connection.getByRole("combobox",{name:"选择模型",exact:true})).toBeEnabled({timeout:15000});
    await connection.getByRole("combobox",{name:"选择模型",exact:true}).click();await page.getByRole("option",{name:"隔离引导模型",exact:true}).click();
    await page.screenshot({path:path.join(root,"first-run-provider-models-retry.png")});
    await connection.getByRole("button",{name:"保存并返回",exact:true}).click();
    await expect(software.locator(".first-run-harness-list")).toBeVisible();
    await expect(software.getByRole("button",{name:"继续",exact:true})).toBeEnabled({timeout:20000});
    const actualProvider=await page.evaluate(async()=>{
      const p=(await window.eco!.getModelSettings()).providers.filter(p=>p.name==="隔离引导服务商");
      if(p.length!==1)throw Error("Provider creation/retry duplicated a record");
      const candidates=await window.eco!.listCandidateModels(p[0]!.id);
      if(candidates.length!==1)throw Error("Candidate creation duplicated a record");
      return {provider:p[0]!,candidate:candidates[0]!};
    });
    configuredProviderId=actualProvider.provider.id;configuredCandidateId=actualProvider.candidate.id;
    expect(requests).toEqual(["/wrong/v1/models","/v1/models","/v1/models"]);
    expect(actualProvider.provider.baseUrl).toBe(`http://127.0.0.1:${address.port}`);
    expect(actualProvider.provider.requestPath).toBe("");expect(actualProvider.provider.version).toBe("v1");
    probe.close();
    await fs.writeFile(path.join(root,"first-run-provider-probe.json"),JSON.stringify({oneProvider:configuredProviderId,oneCandidate:configuredCandidateId,actualRequests:requests,rawErrorNotShown:true,noAccountCreatedOnBack:true,actualPendingAccountId:account.id,actualPendingAccountNotAuthorized:true,loginFailureFixture:"intercepted before browser/WAN; actual account record saved once"},null,2));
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
    expect(actual.workspace?.path).toBe(workspace);expect(actual.workflow.defaultCoreKind).toBe("pi");expect(actual.workflow.harnessSelections?.pi?.mainModel).toMatchObject({providerId:configuredProviderId,modelId:"onboarding-fixture-model",candidateModelId:configuredCandidateId});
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
      await geometryCheck(guide,6);
      await guide.getByRole("button",{name:"添加账号",exact:true}).click();await assertSingleForm(guide,false);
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
    const actual=(await snap()).settings;expect(actual).toMatchObject({name:"Bud 验收",roleTitle:"研究伙伴",avatar:"builtin:jelly",agent:"pi",modelSource:"custom",providerId:configuredProviderId,enabled:true});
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
  await fs.writeFile(path.join(root,"first-run-reconciliation.json"),JSON.stringify({skip,skipModel,darkCompact,marker,explicitReopen:true,softwareWelcome:true,allFiveRealIcons:true,localeTheme:true,singleAccountForms:!skip,alignedHarness:!skip,realProviderFailureRetry:!skip,realModelRoute:!skip,realProject:!skip,firstDraftNotSent:true,assistantIdentity:!skip,optionalConnectionCancel:!skip,noDuplicateAssistant:true,restart:true},null,2));
  console.log("PASS real first-run software and Bud flow, independent durable outcomes, restart, no real external activity.");
}
