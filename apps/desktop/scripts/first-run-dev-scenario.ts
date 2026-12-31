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
    await expect(panel.locator(".first-run-subpage-back")).toBeVisible();
    const back=await panel.locator(".first-run-subpage-back").evaluate(e=>e.getBoundingClientRect().height);
    expect(back).toBeGreaterThanOrEqual(43);
    return panel;
  };
  const checkAccess=async(scope:ReturnType<Page["locator"]>)=>{
    await expect(scope.getByRole("heading",{name:"你希望先使用哪种方式接入？",exact:true})).toBeVisible();
    await expect(scope.locator(".first-run-harness-list")).toHaveCount(0);
    await expect.poll(()=>scope.locator(".first-run-brand-stack img").evaluateAll(imgs=>imgs.length===4&&imgs.every(i=>(i as HTMLImageElement).complete&&(i as HTMLImageElement).naturalWidth>0))).toBe(true);
  };
  const card=(scope:ReturnType<Page["locator"]>,name:string)=>scope.locator(".first-run-access-card").filter({has:page.getByText(name,{exact:true})});
  const back=async(scope:ReturnType<Page["locator"]>)=>scope.locator(".first-run-subpage-back").click();
  const openRelay=async(scope:ReturnType<Page["locator"]>)=>{
    await card(scope,"通过 API 接入").click();await card(scope,"中转站或自部署").click();return assertSingleForm(scope,true);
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
      await software.getByRole("button",{name:"开始使用",exact:true}).click();await checkAccess(software);
      await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
      if(darkCompact){
        await page.screenshot({path:path.join(root,"first-run-compact-access-dark-zh.png")});
        await openRelay(software);
        await software.getByRole("button",{name:"Switch to English",exact:true}).click();
        await expect(software.getByRole("heading",{name:"Add account",exact:true})).toBeVisible();
        await expect(software.getByRole("textbox",{name:"Provider name",exact:true})).toBeVisible();
        await page.screenshot({path:path.join(root,"first-run-compact-account-dark-en.png")});
        await back(software);await back(software);
        await expect(software.getByRole("heading",{name:"How would you like to connect?",exact:true})).toBeVisible();
        await page.screenshot({path:path.join(root,"first-run-compact-access-dark-en.png")});
        await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
      }
      await software.getByRole("button",{name:"稍后连接",exact:true}).click();
      await expect(software.getByRole("button",{name:/^通用工作区/})).toHaveAttribute("aria-pressed","true");await software.getByRole("button",{name:"进入工作台",exact:true}).click();
    }else await software.getByRole("button",{name:"先浏览工作台",exact:true}).click();
    await expect(software).toHaveCount(0);await checkState({software:"skipped",assistant:"pending"});
    expect((await page.evaluate(()=>window.eco!.listThreads())).length).toBe(0);
  }else{
    await software.getByRole("button",{name:"开始使用",exact:true}).click();await checkAccess(software);
    await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
    await page.screenshot({path:path.join(root,"first-run-access-zh.png")});
    await software.getByRole("button",{name:"Switch to English",exact:true}).click();
    await expect(software.getByRole("heading",{name:"How would you like to connect?",exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,"first-run-access-en.png")});
    await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
    await checkAccess(software);
    const accountCount=()=>page.evaluate(async()=>({codex:(await window.eco!.openAIAccountsList()).length,oauth:(await window.eco!.chatGptSubscriptionAccountsList()).length,grok:(await window.eco!.listGrokApiKeys()).length,agy:(await window.eco!.listAntigravityAccounts()).length,providers:(await window.eco!.getModelSettings()).providers.length}));
    const counts=await accountCount();
    await card(software,"已有账号订阅").click();
    await expect(software.getByRole("heading",{name:"选择你的订阅账号",exact:true})).toBeVisible();
    for(const brand of ["Claude","Gemini","Grok"]){
      await card(software,brand).click();
      if(brand==="Claude"){
        await expect(software.getByText(/Claude 订阅目前尚未接入/)).toBeVisible();
        await expect(software.getByRole("button",{name:"使用 Anthropic 官方 API",exact:true})).toBeVisible();
      }else{
        await expect(card(software,"在自己的浏览器上授权")).toBeVisible();
        await expect(card(software,"在 Mori 内登录")).toBeVisible();
        await card(software,"在 Mori 内登录").click();
        await expect(card(software,"使用 Mori 浏览器")).toHaveCount(0);
        await card(software,"我需要更安全的多账号隔离").click();
        await software.getByRole("button",{name:"稍后配置",exact:true}).click();
        await checkAccess(software);
        await expect(software.getByRole("button",{name:"稍后连接",exact:true})).toBeEnabled();
        await card(software,"已有账号订阅").click();await card(software,brand).click();
        await card(software,"在自己的浏览器上授权").click();
        await expect(software.getByRole("button",{name:"生成授权链接",exact:true})).toBeVisible();
        await expect(software.getByRole("textbox",{name:"账号名称",exact:true})).toHaveCount(0);
        await expect(software.getByLabel(/代理（可选）/)).toHaveAttribute("type","password");
        await back(software);
      }
      await page.screenshot({path:path.join(root,"first-run-subscription-"+brand.toLowerCase()+".png")});
      await back(software);
      expect(await accountCount()).toEqual(counts);
    }
    // Every supported subscription uses its real exact account proxy, never
    // the system network setting. Intercept only the actual login command
    // before any provider can open a browser or reach WAN. Account creation,
    // proxy updates, fresh reads and restoration all use production IPC.
    const syntheticProxies={grok:"socks5://fixture:fixture@127.0.0.1:21121",antigravity:"https://127.0.0.1:21122",codex:"http://127.0.0.1:21123",second:"socks4://127.0.0.1:21124"};
    const actualProxy=async(kind:"codex"|"grok"|"antigravity",id?:string)=>page.evaluate(async ({kind,id})=>{
      const rows=kind==="codex"?await window.eco!.openAIAccountsList():kind==="grok"?await window.eco!.listGrokApiKeys():await window.eco!.listAntigravityAccounts();
      const item=id?rows.find(a=>a.id===id):rows[0];
      if(!item)throw Error("No isolated account");
      const detail=kind==="codex"?await window.eco!.openAIAccountsGetDetails(item.id):kind==="antigravity"?await window.eco!.getAntigravityAccountDetails(item.id):item;
      return {id:item.id,count:rows.length,mode:detail.proxyMode??"system",url:detail.proxyUrl??"",name:detail.name};
    },{kind,id});
    const assertNoProxyDraft=async(value:string)=>expect(await page.evaluate(secret=>Object.keys(localStorage).filter(key=>key.startsWith("mori:quick-connection:")).some(key=>(localStorage.getItem(key)??"").includes(secret)),value)).toBe(false);
    const panel=software.locator(".first-run-connection-panel"),proxy=panel.getByLabel(/代理（可选）/);
    const invalidProxy="file://proxy-fixture-invalid-credentials";
    const proxyFacts:any[]=[];
    await app.evaluate(()=>{(globalThis as any).__moriFirstRunFailAuth=true;});
    for(const [brand,kind] of [["Grok","grok"],["Gemini","antigravity"]] as const){
      await card(software,brand).click();await card(software,"在自己的浏览器上授权").click();
      await expect(proxy).toHaveAttribute("type","password");await expect(proxy).toHaveValue("");
      await proxy.fill(invalidProxy);await panel.getByRole("button",{name:"生成授权链接",exact:true}).click();
      await expect(panel.getByRole("alert").locator("p")).toContainText(/有效/);
      await expect(panel.getByRole("alert")).not.toContainText(invalidProxy);
      expect(await accountCount()).toEqual({...counts,...(kind==="antigravity"?{grok:1}:{})});
      await proxy.fill(syntheticProxies[kind]);await panel.getByRole("button",{name:"生成授权链接",exact:true}).click();
      await expect(panel.getByRole("alert").locator("p")).toContainText(/无法连接代理/,{timeout:15000});
      const saved=await actualProxy(kind);expect(saved).toMatchObject({count:1,mode:"manual",url:syntheticProxies[kind]});
      await assertNoProxyDraft(syntheticProxies[kind]);
      await back(software);await back(software);await card(software,brand).click();await card(software,"在自己的浏览器上授权").click();
      await expect(proxy).toHaveValue(syntheticProxies[kind]);
      await proxy.fill("");await panel.getByRole("button",{name:"生成授权链接",exact:true}).click();
      await expect(panel.getByRole("alert").locator("p")).toContainText(/无法连接代理/,{timeout:15000});
      expect(await actualProxy(kind,saved.id)).toMatchObject({id:saved.id,count:1,mode:"system",url:""});
      await proxy.fill(syntheticProxies[kind]);await panel.getByRole("button",{name:"生成授权链接",exact:true}).click();
      await expect(panel.getByRole("alert").locator("p")).toContainText(/无法连接代理/,{timeout:15000});
      expect(await actualProxy(kind,saved.id)).toMatchObject({id:saved.id,count:1,mode:"manual",url:syntheticProxies[kind]});
      proxyFacts.push({kind,sameId:true,modeChangedAndRestored:true,invalidRejectedBeforeCreate:true,noRendererSecret:true});
      await back(software);await back(software);
    }
    const countsWithOtherSubscriptions=await accountCount();
    expect(countsWithOtherSubscriptions).toEqual({...counts,grok:1,agy:1});
    await card(software,"Codex").click();
    await card(software,"在 Mori 内登录").click();
    await card(software,"我需要更安全的多账号隔离").click();
    await expect(software.getByRole("button",{name:"稍后配置",exact:true})).toBeVisible();
    await software.getByRole("button",{name:"稍后配置",exact:true}).click();
    await checkAccess(software);
    await expect(software.getByRole("button",{name:"稍后连接",exact:true})).toBeEnabled();
    await card(software,"已有账号订阅").click();await card(software,"Codex").click();
    expect(await accountCount()).toEqual(countsWithOtherSubscriptions);
    await card(software,"在 Mori 内登录").click();await card(software,"使用 Mori 浏览器").click();
    const login=software.locator(".first-run-connection-panel");
    await expect(login.getByRole("textbox",{name:"账号名称",exact:true})).toHaveCount(0);
    await expect(proxy).toHaveValue("");await expect(proxy).toHaveAttribute("type","password");
    const start=login.getByRole("button",{name:"开始授权",exact:true});
    const proxyBounds=await proxy.boundingBox(),startBounds=await start.boundingBox();
    expect(proxyBounds!.y+proxyBounds!.height).toBeLessThan(startBounds!.y);
    await page.screenshot({path:path.join(root,"first-run-codex-builtin-proxy-empty.png")});
    await proxy.fill(invalidProxy);await start.click();await expect(login.getByRole("alert").locator("p")).toContainText(/有效/);
    await expect(login.getByRole("alert")).not.toContainText(invalidProxy);
    expect(await accountCount()).toEqual(countsWithOtherSubscriptions);
    await proxy.fill(syntheticProxies.codex);await start.click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/无法连接代理/,{timeout:15000});
    const account=await actualProxy("codex");expect(account).toMatchObject({count:1,mode:"manual",url:syntheticProxies.codex});
    await assertNoProxyDraft(syntheticProxies.codex);
    await back(software);await back(software);await back(software);await card(software,"Codex").click();
    await card(software,"在自己的浏览器上授权").click();
    await expect(proxy).toHaveValue(syntheticProxies.codex);
    await expect(login.getByText(/不会改变你自己的浏览器代理/)).toBeVisible();
    const generate=login.getByRole("button",{name:"生成授权链接",exact:true});
    await proxy.fill("");await generate.click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/无法连接代理/,{timeout:15000});
    expect(await actualProxy("codex",account.id)).toMatchObject({id:account.id,count:1,mode:"system",url:""});
    await proxy.fill(syntheticProxies.codex);await generate.click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/无法连接代理/,{timeout:15000});
    expect(await actualProxy("codex",account.id)).toMatchObject({id:account.id,count:1,mode:"manual",url:syntheticProxies.codex});
    await generate.click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/代理/);
    expect(await page.evaluate(async()=> (await window.eco!.openAIAccountsList()).length)).toBe(1);
    proxyFacts.push({kind:"codex",sameId:true,modeChangedAndRestored:true,invalidRejectedBeforeCreate:true,noRendererSecret:true});
    await software.getByRole("button",{name:"Switch to English",exact:true}).click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/proxy/i);
    await page.screenshot({path:path.join(root,"first-run-authorization-proxy-failed-en.png")});
    await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
    // Native synthetic CLI fixture returns a real protocol-generated link.
    // Do not touch the system clipboard: capture only this test renderer's
    // explicit copy action. The generated link is never navigated.
    await app.evaluate(()=>{(globalThis as any).__moriFirstRunFailAuth=false;});
    await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,"writeText",{configurable:true,value:async(text:string)=>{(window as any).__isolatedCopiedAuth=text;}});});
    await login.getByRole("button",{name:"生成授权链接",exact:true}).click();
    const authLink=login.getByRole("textbox",{name:"授权链接",exact:true});
    await expect(authLink).toHaveValue(/^https:\/\/auth\.openai\.com\//,{timeout:15000});
    const firstLink=await authLink.inputValue();
    await login.getByRole("button",{name:/复制链接/}).click();
    expect(await page.evaluate(()=>(window as any).__isolatedCopiedAuth)).toBe(firstLink);
    await page.screenshot({path:path.join(root,"first-run-external-authorization.png")});
    await back(software);await card(software,"在自己的浏览器上授权").click();
    await expect(proxy).toHaveValue(syntheticProxies.codex);
    await login.getByRole("button",{name:"生成授权链接",exact:true}).click();
    await expect(authLink).toHaveValue(/^https:\/\/auth\.openai\.com\//,{timeout:15000});
    const secondLink=await authLink.inputValue();expect(secondLink).not.toBe(firstLink);
    expect(await page.evaluate(async()=> (await window.eco!.openAIAccountsList()).length)).toBe(1);
    const callback=(url:string)=>{const parsed=new URL(url);const result=new URL(parsed.searchParams.get("redirect_uri")!);result.searchParams.set("state",parsed.searchParams.get("state")!);result.searchParams.set("code","isolated-ok");return result.href;};
    const cb=login.getByLabel(/授权回调地址/);
    await cb.fill(callback(firstLink));await login.getByRole("button",{name:"提交授权码",exact:true}).click();
    await expect(login.getByRole("alert").locator("p")).toBeVisible();
    await expect(login.getByRole("textbox",{name:"账号名称",exact:true})).toHaveCount(0);
    await cb.fill(callback(secondLink));await login.getByRole("button",{name:"提交授权码",exact:true}).click();
    await expect(login.getByRole("heading",{name:"给这个账号一个名称，方便你后续认出它",exact:true})).toBeVisible({timeout:20000});
    await expect.poll(()=>page.evaluate(async id=>(await window.eco!.openAIAccountsList()).find(a=>a.id===id)?.isLoggedIn,account.id)).toBe(true);
    await login.getByRole("textbox",{name:"账号名称",exact:true}).fill("隔离已授权 Codex");
    await page.screenshot({path:path.join(root,"first-run-name-after-auth.png")});
    await login.getByRole("button",{name:"保存",exact:true}).click();
    await expect(software.locator(".first-run-harness-list")).toBeVisible();
    await expect(software.getByRole("button",{name:"继续",exact:true})).toBeDisabled();
    expect(await page.evaluate(async id=>(await window.eco!.openAIAccountsList()).filter(a=>a.id===id).map(a=>({name:a.name,logged:a.isLoggedIn})),account.id)).toEqual([{name:"隔离已授权 Codex",logged:true}]);
    await geometryCheck(software,5);
    await software.getByRole("button",{name:"Switch to English",exact:true}).click();await geometryCheck(software,5);await page.screenshot({path:path.join(root,"first-run-aligned-harness-en.png")});
    await software.getByRole("button",{name:"Switch to Simplified Chinese",exact:true}).click();
    await software.getByRole("button",{name:"添加账号",exact:true}).click();
    await expect(software.getByRole("heading",{name:"选择你的订阅账号",exact:true})).toBeVisible();
    // Explicitly starting another Codex account cannot inherit or overwrite
    // the first account's proxy; it starts with the system-default blank field.
    await app.evaluate(()=>{(globalThis as any).__moriFirstRunFailAuth=true;});
    await card(software,"Codex").click();
    await card(software,"在 Mori 内登录").click();await card(software,"使用 Mori 浏览器").click();
    await expect(proxy).toHaveValue("");
    await proxy.fill(syntheticProxies.second);
    await login.getByRole("button",{name:"开始授权",exact:true}).click();
    await expect(login.getByRole("alert").locator("p")).toContainText(/无法连接代理/,{timeout:15000});
    const secondId=await page.evaluate(async first=>(await window.eco!.openAIAccountsList()).find(row=>row.id!==first)?.id,account.id);
    expect(secondId).toBeTruthy();
    expect(await actualProxy("codex",secondId)).toMatchObject({count:2,mode:"manual",url:syntheticProxies.second});
    expect(await actualProxy("codex",account.id)).toMatchObject({id:account.id,count:2,mode:"manual",url:syntheticProxies.codex,name:"隔离已授权 Codex"});
    proxyFacts.push({kind:"codex-second",separateAccount:true,originalUnchanged:true});
    await back(software);await back(software);await back(software);await back(software);await checkAccess(software);
    await app.evaluate(()=>{(globalThis as any).__moriFirstRunFailAuth=false;});
    await fs.writeFile(path.join(root,"first-run-account-proxy-proof.json"),JSON.stringify(proxyFacts,null,2));
    await card(software,"通过 API 接入").click();await card(software,"官方 API").click();
    await card(software,"OpenAI").click();
    await expect(software.getByRole("textbox",{name:"API 地址",exact:true})).toHaveValue("https://api.openai.com/v1");
    await expect(software.getByRole("textbox",{name:"API 地址",exact:true})).not.toBeEditable();
    await page.screenshot({path:path.join(root,"first-run-official-api.png")});
    await back(software);await back(software);await back(software);
    await checkAccess(software);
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
    const connection=await openRelay(software);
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
    // Leave the failed account form, then reopen it without an automatic
    // request or second provider. The actual saved identity must be restored.
    const savedBeforeBack=await page.evaluate(async()=>{const rows=(await window.eco!.getModelSettings()).providers.filter(p=>p.name==="隔离引导服务商");return rows.map(p=>({id:p.id,updatedAt:p.updatedAt}));});
    expect(savedBeforeBack).toHaveLength(1);
    await back(software);await card(software,"中转站或自部署").click();
    await expect(connection.getByRole("button",{name:"重新获取模型",exact:true})).toBeEnabled();
    expect(requests).toEqual(["/wrong/v1/models"]);
    expect(await page.evaluate(async()=>{const rows=(await window.eco!.getModelSettings()).providers.filter(p=>p.name==="隔离引导服务商");return rows.map(p=>({id:p.id,updatedAt:p.updatedAt}));})).toEqual(savedBeforeBack);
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
    await software.locator(".first-run-harness-list").getByRole("button",{name:/Pi/}).click();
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
    await fs.writeFile(path.join(root,"first-run-provider-probe.json"),JSON.stringify({oneProvider:configuredProviderId,oneCandidate:configuredCandidateId,actualRequests:requests,rawErrorNotShown:true,noAccountCreatedOnBack:true,actualPendingAccountId:account.id,actualAccountNamedAfterSyntheticNativeAuthorization:true,loginFailureFixture:"intercepted before browser/WAN; actual account record saved once; synthetic native callback then real credentials and rename"},null,2));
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
      await checkAccess(guide);
      if(darkCompact){
        await expect.poll(()=>guide.locator(".first-run-body").evaluate(el=>el.scrollTop)).toBe(0);
        await expect(guide.getByRole("heading",{name:"你希望先使用哪种方式接入？",exact:true})).toBeInViewport();
        await page.screenshot({path:path.join(root,"first-run-compact-bud-access-dark.png")});
      }
      await card(guide,"已有账号订阅").click();await card(guide,"Codex").click();
      await expect(card(guide,"在自己的浏览器上授权")).toBeVisible();
      await back(guide);await back(guide);
      await guide.getByRole("button",{name:"稍后连接",exact:true}).click();
      await expect(guide.getByText("模型尚未配置；暂时只能浏览，稍后可在对话中选择模型。",{exact:true})).toBeVisible();await page.screenshot({path:path.join(root,"first-run-bud-unconfigured.png")});
      await guide.getByRole("button",{name:"进入助理",exact:true}).click();
    }else await guide.getByRole("button",{name:"先跳过引导",exact:true}).click();
    await expect(guide).toHaveCount(0);await checkState({software:"skipped",assistant:"skipped"});expect((await snap()).settings.enabled).toBe(false);
  }
  else{
    await guide.getByRole("button",{name:"开始设置",exact:true}).click();await guide.getByRole("tab",{name:"海洋系列",exact:true}).click();await guide.getByRole("button",{name:"水母小游",exact:true}).click();
    await guide.getByRole("textbox",{name:"助理名字",exact:true}).fill("Bud 验收");await guide.getByRole("textbox",{name:"角色",exact:true}).fill("研究伙伴");
    await page.screenshot({path:path.join(root,"first-run-bud-identity.png")});
    await guide.getByRole("button",{name:"继续",exact:true}).click();await checkAccess(guide);
    await guide.getByRole("button",{name:"上一步",exact:true}).click();await expect(guide.getByRole("button",{name:"水母小游",exact:true})).toHaveAttribute("aria-pressed","true");await expect(guide.getByRole("textbox",{name:"助理名字",exact:true})).toHaveValue("Bud 验收");
    await guide.getByRole("button",{name:"继续",exact:true}).click();await checkAccess(guide);
    await guide.getByRole("button",{name:"使用已连接的账号或模型",exact:true}).click();await geometryCheck(guide,6);
    await guide.locator(".first-run-choice-list[aria-label=Harness]").getByRole("button",{name:/Pi/}).click();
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
