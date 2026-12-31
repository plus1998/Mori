/** Real Electron web tab acceptance. Uses only loopback pages and the real
 * browser host, existing task panel and genuine per-assistant customization. */
import fs from "node:fs/promises";
import path from "node:path";
import { createServer } from "node:http";
import { expect,type Page } from "@playwright/test";
import { moriBrowserScopeId } from "../src/shared/browser";
import type { WorkGroupFixture } from "./topic-work-group-dev-scenario";

export async function runWebSidebarScenario(page:Page,root:string,personalThreadId:string,work:WorkGroupFixture,theme:"light"|"dark"){
  const hits:string[]=[];
  const server=createServer((req,res)=>{
    const pathname=new URL(req.url??"/","http://127.0.0.1").pathname;
    const title=pathname==="/alpha"?"隔离网页 Alpha":pathname==="/beta"?"隔离网页 Beta":pathname==="/shell"?"Shell 独立网页":"隔离网页";
    hits.push(pathname);res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
    res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>`);
  });
  await new Promise<void>((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  const address=server.address();if(!address||typeof address==="string")throw Error("No local test server");
  const base=`http://127.0.0.1:${address.port}`;
  try{
    const sidebar=page.locator(".mori-codex-sidebar");
    const cards=page.locator("#workspace-cards-panel");
    const ensureSidebar=async()=>{
      if(await cards.getAttribute("aria-hidden")!=="false")await page.getByRole("button",{name:"打开工作区卡片"}).click();
      await expect(cards).toHaveAttribute("aria-hidden","false");await expect(sidebar).toBeVisible();
    };
    const web=sidebar.getByRole("tab",{name:"网页",exact:true});
    const custom=sidebar.getByRole("tab",{name:"自定义",exact:true});
    const rows=sidebar.locator(".mori-sidebar-web-page");
    const active=()=>page.evaluate(()=>window.eco!.moriAssistantsActiveGet());
    const state=()=>page.evaluate(()=>window.eco!.getBrowserState());
    const snap=(id:string)=>page.evaluate(assistantId=>window.eco!.moriAssistantSnapshot(undefined,false,assistantId),id);
    const scope=async(id:string)=>expect.poll(async()=> (await state()).uiScopeId).toBe(moriBrowserScopeId(id));
    const currentName=()=>sidebar.locator(".mori-sidebar-hero-name").innerText();
    const openButton=()=>sidebar.locator(".mori-sidebar-web-open");
    // Establish the real theme before opening any guests. Reloading a live
    // embedded browser guest could cause a page request unrelated to Web-tab
    // navigation. Each theme is tested in its own disposable Electron run.
    await page.evaluate(value=>localStorage.setItem("eco.app-theme",value),theme);
    await page.reload();await page.waitForFunction(()=>!!window.eco?.moriAssistantSnapshot,undefined,{timeout:30000});
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    if(!await page.locator(".mori-composer-wrap").isVisible())await page.getByRole("button",{name:"Mori",exact:true}).click({timeout:30000});
    const verifyTheme=async()=>{
      await expect.poll(()=>sidebar.evaluate(el=>getComputedStyle(el).color)).toBe(theme==="dark"?"rgb(237, 237, 237)":"rgb(36, 36, 36)");
      await expect.poll(()=>sidebar.evaluate(el=>getComputedStyle(el.closest(".workspace-floating-cards")!).backgroundColor)).toBe(theme==="dark"?"rgb(39, 39, 39)":"rgb(255, 255, 255)");
    };
    const enable=async(id:string)=>{
      await custom.click();await sidebar.getByRole("button",{name:"浏览器",exact:true}).click();
      const dialog=page.locator("dialog.mori-customization-dialog[open]");
      const toggle=dialog.getByRole("switch");await expect(toggle).toHaveCount(1);
      if(await toggle.getAttribute("aria-checked")==="false"){
        await toggle.click();await dialog.getByRole("button",{name:"保存设置",exact:true}).click();
        await expect.poll(async()=> (await snap(id)).settings.builtInBrowserEnabled).toBe(true);
      }
      if(await dialog.isVisible())await dialog.getByRole("button",{name:"关闭",exact:true}).click();
      await expect(dialog).toHaveCount(0);await expect.poll(async()=> (await snap(id)).settings.builtInBrowserEnabled).toBe(true);
      await web.click();await expect(openButton()).toBeEnabled();
    };
    const draft=await page.locator(".mori-composer-wrap").elementHandle();
    const main=await page.locator(".mori-messages").elementHandle();
    await ensureSidebar();await scope("personal");await verifyTheme();
    expect(await sidebar.getByRole("tab").allTextContents()).toEqual(["活动","跟进","网页","自定义"]);
    await expect(sidebar.locator(".workspace-mori-card-action")).toHaveCount(0);
    await expect(page.getByText("你的 Mori 浏览器",{exact:true})).toHaveCount(0);
    await web.click();await expect(openButton()).toHaveText(`打开${await currentName()}浏览器`);
    await expect(openButton()).toBeDisabled();await expect(rows).toHaveCount(0);expect(hits).toEqual([]);
    await enable("personal");await expect(sidebar.getByText("暂无打开的网页。",{exact:true})).toBeVisible();
    const before=await snap("personal");expect(before.currentThreadId).toBe(personalThreadId);
    await openButton().click();
    const task=page.locator("#task-panel");
    await expect(task).toBeVisible({timeout:30000});
    const addressInput=()=>task.locator(".subagent-task-panel-tab-pane.is-active .browser-panel input").first();
    // Actual browser start page opened without a navigation or a new live guest.
    await expect(task.locator(".task-panel-new-tab")).toBeVisible();
    expect((await state()).instances).toHaveLength(0);expect(hits).toEqual([]);
    const navigate=async(suffix:string)=>{
      const input=addressInput();await expect(input).toBeVisible();await input.fill(base+suffix);await input.press("Enter");
    };
    await navigate("/alpha?private-test=keep-out-of-label");
    await expect.poll(async()=> (await state()).instances.some(x=>x.title==="隔离网页 Alpha"&&!x.isLoading),{timeout:45000}).toBe(true);
    await task.getByRole("button",{name:"新标签页",exact:true}).click();
    await navigate("/beta");
    await expect.poll(async()=> (await state()).instances.filter(x=>!x.isLoading).length,{timeout:45000}).toBe(2);
    await ensureSidebar();await web.click();await expect(rows).toHaveCount(2);
    await expect(sidebar.getByText("活跃",{exact:false}).first()).toBeVisible();
    const alpha=rows.filter({hasText:"隔离网页 Alpha"}),beta=rows.filter({hasText:"隔离网页 Beta"});
    await expect(alpha).toBeVisible();await expect(beta).toBeVisible();
    await expect(alpha).toContainText("127.0.0.1");await expect(sidebar).not.toContainText("private-test");
    const urlsBefore=(await state()).instances.map(x=>x.url).sort();const hitsBefore=hits.length;
    await alpha.click();await expect.poll(async()=> (await state()).instances.find(x=>x.title==="隔离网页 Alpha")?.focused).toBe(true);
    await beta.click();await expect.poll(async()=> (await state()).instances.find(x=>x.title==="隔离网页 Beta")?.focused).toBe(true);
    expect((await state()).instances.map(x=>x.url).sort()).toEqual(urlsBefore);expect(hits.length).toBe(hitsBefore);
    expect((await snap("personal")).currentThreadId).toBe(personalThreadId);
    expect(await draft!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
    expect(await main!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
    // Use real task tab close, not renderer-local deletion. The sidebar should
    // follow the browser host events and never revive a closed page.
    await verifyTheme();await page.screenshot({path:path.join(root,`web-sidebar-two-tabs-${theme}.png`)});
    expect(hits.length).toBe(hitsBefore);
    await task.getByRole("button",{name:/关闭.*隔离网页 Alpha/}).click();
    await expect(rows).toHaveCount(1);await expect(alpha).toHaveCount(0);
    // Actual assistant switch via dock/header, retaining the original scope's page.
    if(await sidebar.isVisible())await page.getByRole("button",{name:"收起工作区卡片"}).click();
    const workName=(await page.evaluate(id=>window.eco!.moriAssistantsList().then(list=>list.find(x=>x.id===id)?.name),work.assistantId))!;
    await page.locator(".mori-assistant-dock").getByRole("button",{name:workName,exact:true}).click();
    await expect.poll(active).toBe(work.assistantId);await scope(work.assistantId);await ensureSidebar();
    await web.click();await expect(rows).toHaveCount(0);await expect(openButton()).toHaveText(`打开${workName}浏览器`);
    await expect(openButton()).toBeDisabled();await enable(work.assistantId);await expect(rows).toHaveCount(0);
    await openButton().click();await expect(task.locator(".task-panel-new-tab")).toBeVisible();await navigate("/shell");
    await expect.poll(async()=> (await state()).instances.some(x=>x.title==="Shell 独立网页"&&!x.isLoading),{timeout:45000}).toBe(true);
    await ensureSidebar();await web.click();await expect(rows).toHaveCount(1);await expect(rows.first()).toContainText("Shell 独立网页");await expect(sidebar).not.toContainText("隔离网页 Beta");
    const workState=await state();expect(workState.instances.every(x=>x.threadId===moriBrowserScopeId(work.assistantId))).toBe(true);
    expect((await snap(work.assistantId)).currentThreadId).toBe(work.threadId);
    // Actual browser states are isolated even though the host retains both.
    expect(workState.allInstances.some(x=>x.threadId===moriBrowserScopeId("personal")&&x.title==="隔离网页 Beta")).toBe(true);
    await page.screenshot({path:path.join(root,"web-sidebar-work.png")});
    // Return to personal; exact original remaining page, no work title. Close
    // it and verify empty. Theme reloads read existing scope without navigating.
    if(await sidebar.isVisible())await page.getByRole("button",{name:"收起工作区卡片"}).click();
    const personalName=(await snap("personal")).settings.name;
    await page.locator(".mori-assistant-dock").getByRole("button",{name:personalName,exact:true}).click();
    await expect.poll(active).toBe("personal");await scope("personal");await ensureSidebar();await web.click();
    await expect(rows).toHaveCount(1);await expect(rows.first()).toContainText("隔离网页 Beta");await expect(sidebar).not.toContainText("Shell 独立网页");
    await rows.first().click();await task.getByRole("button",{name:/关闭.*隔离网页 Beta/}).click();
    await expect(rows).toHaveCount(0);await expect(sidebar.getByText("暂无打开的网页。",{exact:true})).toBeVisible();
    expect((await state()).instances).toHaveLength(0);
    // The Web tab itself must never initiate a page load or new live instance.
    const afterClose=hits.length;
    await custom.click();await web.click();await expect(rows).toHaveCount(0);expect(hits.length).toBe(afterClose);
    await verifyTheme();await expect(rows).toHaveCount(0);
    await expect(openButton()).toBeEnabled();await page.screenshot({path:path.join(root,`web-sidebar-empty-${theme}.png`)});
    expect((await snap("personal")).currentThreadId).toBe(personalThreadId);
    expect(hits.length).toBe(afterClose);
    await fs.writeFile(path.join(root,"web-sidebar-reconciliation.json"),JSON.stringify({twoLivePages:true,focusNoNavigation:true,closeUpdates:true,assistantIsolation:true,disabledPolicy:true,mainComposerUnchanged:true,theme,emptyVerified:true,loopbackHits:hits},null,2));
    console.log(`PASS real ${theme} Web tab: scope-safe browser pages, explicit open, two real loopback tabs, focus without navigation, close, assistant isolation and unchanged composer.`);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}
