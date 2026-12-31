import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect,type ElectronApplication,type Page } from "@playwright/test";
import type {WorkGroupFixture} from "./topic-work-group-dev-scenario";

/** Test-only bridge: the real tray IPC runs first; withhold just its
 * return value to reproduce slow scoped reads without fake UI data. */
export function trayPrimaryReadGate(){
  return `const {ipcMain}=require("electron");globalThis.__trayReadGate={holdNext:new Set(),failNext:new Set(),held:new Map(),counter:0};
  const originalHandle=ipcMain.handle.bind(ipcMain);
  ipcMain.handle=(channel,listener)=>originalHandle(channel,async(event,...args)=>{
    const result=await listener(event,...args);
    const key=channel==="mori-tray:state"?"state":channel==="mori-tray:snapshot"&&args[2]===undefined?"snapshot:"+args[0]:channel==="mori-tray:work-group-feed"?"group:"+args[0]:null;
    if(!key)return result;
    const gate=globalThis.__trayReadGate;
    if(gate.holdNext.delete(key)){const ticket=++gate.counter;gate.held.set(ticket,key);while(gate.held.has(ticket))await new Promise(r=>setTimeout(r,20));}
    if(gate.failNext.delete(key))throw Error("isolated tray read failure");
    return result;
  });`;
}

/** Native tray event, actual BrowserWindow (340 CSS px) and production preload.
 * The caller's isolated bootstrap captures only this test process's Tray object.
 * No production tray, account or external channel is touched. */
export async function runTrayPrimaryScenario(app:ElectronApplication,main:Page,root:string,profile:string,fixture:WorkGroupFixture,port:number){
  const {assistantId,threadId,oldTaskThreadId}=fixture;
  await main.evaluate(async ({assistantId,port,oldTaskThreadId,dark})=>{
    const api=window.eco!;
    await api.saveProvider({id:"mori-topic-fixture",name:"离线托盘",baseUrl:"http://127.0.0.1:"+port+"/v1",enabled:true,defaultModel:"topic-fixture-model",apiCompat:"openai_responses"});
    await api.saveCandidateModel({id:"topic-fixture-candidate",providerId:"mori-topic-fixture",modelId:"topic-fixture-model",displayName:"离线托盘样本",manualSpec:{contextTokens:32768,supportsReasoning:true},apiCompat:"openai_responses"});
    const work=await api.moriAssistantSnapshot(undefined,false,assistantId);
    await api.moriAssistantSaveSettings({...work.settings,enabled:true,agent:"codex",modelSource:"custom",providerId:"mori-topic-fixture",model:"topic-fixture-model",
      reasoningEffort:"high",accountMode:"manual",accountIds:[],skillKeys:[],mcpServerIds:[],backgroundEnabled:false,computerUseEnabled:false,builtInBrowserEnabled:false},assistantId);
    localStorage.setItem("eco.app-theme",dark?"dark":"light");
    localStorage.setItem("mori-tray:selected-assistant","personal");
    localStorage.setItem("mori-tray:last-thread:"+assistantId,oldTaskThreadId);
    localStorage.setItem("mori-tray:draft:"+assistantId+"::"+oldTaskThreadId,"旧历史草稿不能误发");
  },{assistantId,port,oldTaskThreadId,dark:process.argv.includes("--dark")});
  // The old main-window active selection is untouched by ordinary tray switching.
  const primaryBefore=await main.evaluate(async()=> (await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).primaryDesktopThreadId);
  await expect(main.evaluate(()=>window.eco!.moriTrayWorkGroupFeed("personal"))).rejects.toThrow("菜单栏小窗");
  const clickTray=async()=>{await app.evaluate(()=>{
    const tray=(globalThis as unknown as {__moriIsolatedNativeTray?:{emit(name:string):void}}).__moriIsolatedNativeTray;
    if(!tray)throw Error("Actual isolated status tray was not created");
    tray.emit("click");
  });};
  const hold=(key:string)=>app.evaluate((_e,key)=>(globalThis as any).__trayReadGate.holdNext.add(key)&&true,key);
  const fail=(key:string)=>app.evaluate((_e,key)=>(globalThis as any).__trayReadGate.failNext.add(key)&&true,key);
  const ticket=async(key:string)=>{
    const get=()=>app.evaluate((_e,key)=>[...(globalThis as any).__trayReadGate.held.entries()].find((entry:[number,string])=>entry[1]===key)?.[0],key);
    await expect.poll(get,{timeout:15000}).toBeDefined();return (await get()) as number;
  };
  const release=(id:number)=>app.evaluate((_e,id)=>(globalThis as any).__trayReadGate.held.delete(id),id);
  const personalKey="snapshot:personal", workKey="snapshot:"+assistantId;
  await hold(personalKey);
  await clickTray();
  let tray=app.windows().find(p=>p.url().includes("mori=tray"));
  for(let n=0;n<60&&!tray;n++){await new Promise(r=>setTimeout(r,100));tray=app.windows().find(p=>p.url().includes("mori=tray"));}
  if(!tray)throw Error("Real menu-bar BrowserWindow did not open");
  await tray.waitForFunction(()=>!!window.eco?.moriTraySnapshot);
  // Actual macOS popovers hide when some other native window steals focus.
  // Focus only the already opened, isolated tray BrowserWindow before the
  // interaction; never call show() or bypass the controller's tray click.
  const focusTray=async()=>{
    const focused=()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().includes("mori=tray")&&w.isVisible()&&w.isFocused()));
    // An existing unrelated native window can steal focus during the
    // opening animation. If the isolated tray auto-hid, retry through the
    // same actual status item; never show a window outside this harness.
    for(let attempt=0;attempt<3;attempt++){
      const visible=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().includes("mori=tray")&&w.isVisible()));
      if(!visible)await clickTray();
      await app.evaluate(({BrowserWindow})=>{
        const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes("mori=tray"));
        if(win?.isVisible())win.focus();
      });
      if(await focused())return;
      await new Promise(r=>setTimeout(r,250));
    }
    await expect.poll(focused,{timeout:10000}).toBe(true);
  };
  await focusTray();
  const assertLoading=async()=>{
    await expect(tray!.locator(".mori-tray-input-state")).toContainText("正在加载助理");
    await expect(tray!.locator(".mori-tray-composer textarea")).toHaveCount(0);
    await expect(tray!.locator(".mori-tray-disabled")).toHaveCount(0);
    await expect(tray!.locator(".work-group-feed")).toHaveCount(0);
    await expect(tray!.getByText("LEGACY TASK RESULT MUST NOT FILL PRIMARY",{exact:true})).toHaveCount(0);
  };
  const personalCold=await ticket(personalKey);
  await assertLoading();
  await tray.screenshot({path:path.join(root,"tray-loading-compact.png")});
  await release(personalCold);
  await expect(tray.locator(".mori-tray-composer textarea")).toBeEnabled();
  const openHistory=async()=>{
    // After returning from a modal or a native focus transition, wait for
    // the actual expanded viewport, not just React's requested state; a
    // 126px compact popover cannot fit the history search and list.
    const visible=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().includes("mori=tray")&&w.isVisible()));
    if(!visible)await clickTray();
    await focusTray();
    const expand=tray.getByRole("button",{name:"展开查看消息",exact:true});
    if(await expand.isVisible())await expand.click();
    await expect.poll(()=>tray.evaluate(()=>window.innerHeight),{timeout:12000}).toBeGreaterThan(300);
    await tray.getByRole("button",{name:"历史对话",exact:true}).click();
    await expect.poll(()=>tray.locator(".mori-tray-history-list").evaluate(e=>e.getBoundingClientRect().height),{timeout:12000}).toBeGreaterThan(40);
  };
  await expect(tray.locator(".mori-tray")).toBeVisible();
  await expect(tray.locator("html")).toHaveAttribute("data-theme",process.argv.includes("--dark")?"dark":"light");
  const work=tray.getByRole("tab",{name:/Shell 群消息验收/});
  await hold(workKey);
  const groupKey="group:"+assistantId;
  await hold(groupKey);
  await work.click();
  const firstWork=await ticket(workKey);
  await assertLoading();
  await tray.getByRole("button",{name:"展开查看消息",exact:true}).click();
  await assertLoading();
  await release(firstWork);
  const firstGroup=await ticket(groupKey);
  await assertLoading();
  await tray.screenshot({path:path.join(root,"tray-loading-expanded.png")});
  await release(firstGroup);
  await expect(tray.locator(".work-group-feed").getByText("运营协作群",{exact:true})).toBeVisible({timeout:25000});
  await expect(tray.locator(".work-group-feed").getByText("已整理活动清单，三项正常。",{exact:true})).toBeVisible();
  await expect(tray.getByText("LEGACY TASK RESULT MUST NOT FILL PRIMARY",{exact:true})).toHaveCount(0);
  await expect(tray.locator(".mori-tray-current")).toHaveCount(0);
  const box=tray.locator(".mori-tray-composer textarea");
  await expect(box).not.toHaveValue("旧历史草稿不能误发");
  expect(await tray.evaluate(async id=>(await window.eco!.moriTraySnapshot(id)).currentThreadId,assistantId)).toBe(threadId);
  const geometry=await tray.evaluate(()=>{
    const feed=document.querySelector(".mori-tray-messages")!.getBoundingClientRect();
    const latest=[...document.querySelectorAll(".work-group-feed-card")].at(-1)!.getBoundingClientRect();
    const composer=document.querySelector(".mori-tray-composer")!.getBoundingClientRect();
    const header=document.querySelector(".mori-tray-header")!.getBoundingClientRect();
    return {width:window.innerWidth,feedTop:feed.top,headerBottom:header.bottom,feedBottom:feed.bottom,latestBottom:latest.bottom,composerTop:composer.top,scrollWidth:document.documentElement.scrollWidth};
  });
  expect(geometry.width).toBe(340);expect(geometry.scrollWidth).toBeLessThanOrEqual(340);
  expect(geometry.feedTop).toBeLessThan(geometry.headerBottom);
  expect(geometry.feedTop).toBe(0);
  expect(geometry.feedBottom).toBeLessThanOrEqual(geometry.composerTop);
  expect(geometry.latestBottom).toBeLessThanOrEqual(geometry.composerTop+3);
  await tray.screenshot({path:path.join(root,"tray-primary-group.png")});
  const feed=tray.locator(".mori-tray-messages");
  await expect.poll(()=>feed.evaluate(e=>e.scrollHeight-e.clientHeight)).toBeGreaterThan(150);
  // First and last content remain reachable; rolling the actual feed beneath
  // the overlaid header must not move or cover the avatar controls.
  await feed.evaluate(e=>{e.scrollTop=0;});
  await expect.poll(()=>feed.evaluate(e=>e.scrollTop)).toBe(0);
  const firstGeometry=await tray.evaluate(()=>{
    const header=document.querySelector(".mori-tray-header")!.getBoundingClientRect();
    const list=document.querySelector(".mori-tray-messages")!;
    const first=list.firstElementChild!.getBoundingClientRect();
    return {headerBottom:header.bottom,firstTop:first.top,headerTop:header.top};
  });
  expect(firstGeometry.firstTop).toBeGreaterThanOrEqual(firstGeometry.headerBottom);
  await tray.mouse.move(170,Math.min(geometry.feedBottom-20,210));
  await tray.mouse.wheel(0,110);
  await expect.poll(()=>feed.evaluate(e=>e.scrollTop)).toBeGreaterThan(70);
  const scrollGeometry=await tray.evaluate(()=>{
    const header=document.querySelector(".mori-tray-header")!.getBoundingClientRect();
    const list=document.querySelector(".mori-tray-messages")!;
    const messages=[...list.querySelectorAll(".mori-tray-message,.work-group-feed-card,.work-group-feed-post")];
    const rows=messages.map(e=>e.getBoundingClientRect());
    const avatar=document.querySelector(".mori-tray-assistant.is-selected")!.getBoundingClientRect();
    const hit=document.elementFromPoint(avatar.x+avatar.width/2,avatar.y+avatar.height/2);
    const frost=getComputedStyle(document.querySelector(".mori-tray")!,"::before");
    return {headerTop:header.top,headerBottom:header.bottom,scrollTop:list.scrollTop,
      contentBehindHeader:rows.some(r=>r.top<header.bottom-8&&r.bottom>header.top+8),
      avatarClickable:!!hit?.closest(".mori-tray-assistant.is-selected"),
      frost:frost.backgroundColor,frostHeight:frost.height,blur:frost.backdropFilter,
      pointerEvents:frost.pointerEvents};
  });
  expect(scrollGeometry.headerTop).toBe(firstGeometry.headerTop);
  expect(scrollGeometry.headerBottom).toBe(firstGeometry.headerBottom);
  expect(scrollGeometry.contentBehindHeader).toBe(true);
  expect(scrollGeometry.avatarClickable).toBe(true);
  expect(scrollGeometry.frost).toMatch(/(?:0\.35|35%)/);
  expect(scrollGeometry.pointerEvents).toBe("none");
  await tray.screenshot({path:path.join(root,"tray-scrolled-under-glass.png")});
  await openHistory();
  await expect(tray.getByRole("button",{name:"旧任务回投",exact:true})).toBeVisible();
  await expect(tray.getByRole("button",{name:"新话题判断",exact:true})).toHaveCount(0);
  await tray.getByRole("button",{name:"旧任务回投",exact:true}).click();
  await expect(tray.getByText("LEGACY TASK RESULT MUST NOT FILL PRIMARY",{exact:true})).toBeVisible();
  await expect(tray.locator(".mori-tray-current strong")).toHaveText("旧任务回投");
  expect(await tray.locator(".mori-tray-message").first().evaluate(e=>getComputedStyle(e).filter)).toBe("none");
  await expect(tray.getByText("PRIVATE INTERNAL WAKEUP FIXTURE",{exact:true})).toHaveCount(0);
  await expect(tray.locator(".work-group-feed")).toHaveCount(0);
  await expect(box).toHaveCount(0);
  const back=tray.getByRole("button",{name:"返回助理对话",exact:true});
  await expect(back).toBeVisible();
  const backGeometry=await back.evaluate(e=>({width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,nowrap:getComputedStyle(e).whiteSpace}));
  expect(backGeometry.width).toBeGreaterThan(90);expect(backGeometry.scrollWidth).toBeLessThanOrEqual(backGeometry.clientWidth+1);expect(backGeometry.nowrap).toBe("nowrap");
  await tray.screenshot({path:path.join(root,"tray-explicit-read-only-history.png")});
  await back.click();
  await expect(tray.locator(".work-group-feed")).toBeVisible();
  await expect(box).toBeVisible();
  await expect(tray.locator(".mori-tray-current")).toHaveCount(0);
  // Closing a historical view and re-opening always resumes the same canonical entry, even
  // with the stale persisted history selection still present.
  await openHistory();
  await tray.getByRole("button",{name:"旧任务回投",exact:true}).click();
  await tray.getByRole("button",{name:"收起",exact:true}).click();
  await clickTray();
  await focusTray();
  await tray.getByRole("button",{name:"展开查看消息",exact:true}).click();
  await expect(tray.locator(".work-group-feed")).toBeVisible();
  await expect(tray.getByText("LEGACY TASK RESULT MUST NOT FILL PRIMARY",{exact:true})).toHaveCount(0);
  // Rapid A→B→A; a former snapshot must not be allowed to install after
  // switching back. Hold Personal twice, release the first ticket while the
  // second real read stays pending, and verify no old composer/disabled copy.
  const personal=tray.getByRole("tab",{name:/^Mori/});
  await hold(personalKey);await personal.click();
  const oldPersonal=await ticket(personalKey);await assertLoading();
  await work.click();await expect(tray.locator(".work-group-feed")).toBeVisible();
  await hold(personalKey);await personal.click();
  const currentPersonal=await (async()=>{
    const get=()=>app.evaluate((_e,{key,old})=>[...(globalThis as any).__trayReadGate.held.entries()].find((entry:[number,string])=>entry[1]===key&&entry[0]!==old)?.[0],{key:personalKey,old:oldPersonal});
    await expect.poll(get,{timeout:15000}).toBeDefined();return (await get()) as number;
  })();
  await assertLoading();await release(oldPersonal);await assertLoading();await release(currentPersonal);
  await expect(box).toBeEnabled();
  await expect(tray.locator(".work-group-feed")).toHaveCount(0);
  await expect(tray.locator(".mori-tray-current")).toHaveCount(0);
  // An actual bridge failure should have a stable explicit retry, not a
  // continuously disabled composer and not the previous assistant's feed.
  await hold(workKey);await fail(workKey);await work.click();
  const badWork=await ticket(workKey);await assertLoading();await release(badWork);
  await expect(tray.locator(".mori-tray-input-state")).toContainText("读取菜单栏聊天失败");
  await expect(box).toHaveCount(0);
  await expect(tray.locator(".mori-tray-disabled")).toHaveCount(0);
  await tray.screenshot({path:path.join(root,"tray-loading-failed.png")});
  await tray.getByRole("button",{name:"重试",exact:true}).click();
  await expect(tray.locator(".work-group-feed")).toBeVisible();
  await expect(box).toBeEnabled();
  // True disablement is made by the ordinary main settings IPC. The tray
  // removes this assistant from its enabled list and safely falls back to
  // the remaining enabled Personal profile, never leaves a stale sender.
  await main.evaluate(async id=>{
    const snap=await window.eco!.moriAssistantSnapshot(undefined,false,id);
    await window.eco!.moriAssistantSaveSettings({...snap.settings,enabled:false},id);
  },assistantId);
  await focusTray();
  await expect(work).toHaveCount(0,{timeout:15000});
  await expect(personal).toHaveAttribute("aria-selected","true");
  await expect(box).toBeEnabled();
  await expect(tray.locator(".work-group-feed")).toHaveCount(0);
  await main.evaluate(async id=>{
    const snap=await window.eco!.moriAssistantSnapshot(undefined,false,id);
    await window.eco!.moriAssistantSaveSettings({...snap.settings,enabled:true},id);
  },assistantId);
  await focusTray();
  await expect(work).toBeVisible({timeout:15000});
  await work.click();
  await expect(tray.locator(".work-group-feed")).toBeVisible();
  await expect(box).toBeEnabled();
  const msg="合成托盘主对话输入（仅离线）";
  await box.fill(msg);
  await tray.getByRole("button",{name:"发送",exact:true}).click();
  await expect(tray.getByText(msg,{exact:true})).toBeVisible({timeout:25000});
  const db=new DatabaseSync(path.join(profile,"eco-coding.sqlite"),{readOnly:true});
  const read=()=>db.prepare("SELECT conversation_id,role FROM conversation_messages_v2 WHERE role='user' AND body=?").all(msg);
  await expect.poll(()=>read(),{timeout:20000}).toEqual([{conversation_id:threadId,role:"user"}]);
  db.close();
  expect(await main.evaluate(async()=> (await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).primaryDesktopThreadId)).toBe(primaryBefore);
  expect(await tray.evaluate(async id=>(await window.eco!.moriTraySnapshot(id)).currentThreadId,assistantId)).toBe(threadId);
  await tray.screenshot({path:path.join(root,"tray-send-canonical.png")});
  await fs.writeFile(path.join(root,"tray-primary-reconciliation.json"),JSON.stringify({canonicalThreadId:threadId,historyThreadId:oldTaskThreadId,geometry,firstGeometry,scrollGeometry,backGeometry,slowColdLoad:true,slowScopedGroupRead:true,rapidSelectionEpoch:true,realReadFailureRetry:true,actualDisabledAssistantNotSendable:true,mainPrimaryUnchanged:true,actualTrayInputCanonical:true},null,2));
  console.log("PASS actual native tray: persisted stale old task ignored, current group feed and assistant switch, title-free glass header with scroll-under content and working avatar hit targets, explicit read-only history + return/close, real canonical desktop input.");
}
