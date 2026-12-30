import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect,type ElectronApplication,type Page } from "@playwright/test";
import type {WorkGroupFixture} from "./topic-work-group-dev-scenario";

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
  await clickTray();
  let tray=app.windows().find(p=>p.url().includes("mori=tray"));
  for(let n=0;n<60&&!tray;n++){await new Promise(r=>setTimeout(r,100));tray=app.windows().find(p=>p.url().includes("mori=tray"));}
  if(!tray)throw Error("Real menu-bar BrowserWindow did not open");
  await tray.waitForFunction(()=>!!window.eco?.moriTraySnapshot);
  // Actual macOS popovers hide when some other native window steals focus.
  // Focus only the already opened, isolated tray BrowserWindow before the
  // interaction; never call show() or bypass the controller's tray click.
  const focusTray=async()=>{
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes("mori=tray"));
      if(win?.isVisible())win.focus();
    });
    await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().includes("mori=tray")&&w.isVisible()&&w.isFocused())),{timeout:10000}).toBe(true);
  };
  await focusTray();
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
  await work.click();
  await tray.getByRole("button",{name:"展开查看消息",exact:true}).click();
  await expect(tray.locator(".work-group-feed").getByText("运营协作群",{exact:true})).toBeVisible({timeout:25000});
  await expect(tray.locator(".work-group-feed").getByText("已整理活动清单，三项正常。",{exact:true})).toBeVisible();
  await expect(tray.getByText("LEGACY TASK RESULT MUST NOT FILL PRIMARY",{exact:true})).toHaveCount(0);
  await expect(tray.locator(".mori-tray-current strong")).toHaveText("助理对话");
  const box=tray.locator(".mori-tray-composer textarea");
  await expect(box).not.toHaveValue("旧历史草稿不能误发");
  expect(await tray.evaluate(async id=>(await window.eco!.moriTraySnapshot(id)).currentThreadId,assistantId)).toBe(threadId);
  const geometry=await tray.evaluate(()=>{
    const feed=document.querySelector(".mori-tray-messages")!.getBoundingClientRect();
    const latest=[...document.querySelectorAll(".work-group-feed-card")].at(-1)!.getBoundingClientRect();
    const composer=document.querySelector(".mori-tray-composer")!.getBoundingClientRect();
    const title=document.querySelector(".mori-tray-current")!.getBoundingClientRect();
    return {width:window.innerWidth,feedTop:feed.top,titleBottom:title.bottom,feedBottom:feed.bottom,latestBottom:latest.bottom,composerTop:composer.top,scrollWidth:document.documentElement.scrollWidth};
  });
  expect(geometry.width).toBe(340);expect(geometry.scrollWidth).toBeLessThanOrEqual(340);
  expect(geometry.feedTop).toBeGreaterThanOrEqual(geometry.titleBottom);
  expect(geometry.feedBottom).toBeLessThanOrEqual(geometry.composerTop);
  expect(geometry.latestBottom).toBeLessThanOrEqual(geometry.composerTop+3);
  await tray.screenshot({path:path.join(root,"tray-primary-group.png")});
  await openHistory();
  await expect(tray.getByRole("button",{name:"旧任务回投",exact:true})).toBeVisible();
  await expect(tray.getByRole("button",{name:"新话题判断",exact:true})).toHaveCount(0);
  await tray.getByRole("button",{name:"旧任务回投",exact:true}).click();
  await expect(tray.getByText("LEGACY TASK RESULT MUST NOT FILL PRIMARY",{exact:true})).toBeVisible();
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
  // Switch personal and back without changing the genuine sending destination.
  await tray.getByRole("tab",{name:/^Mori/}).click();
  await expect(tray.locator(".work-group-feed")).toHaveCount(0);
  await expect(tray.locator(".mori-tray-current strong")).toHaveText("助理对话");
  await work.click();
  await expect(tray.locator(".work-group-feed")).toBeVisible();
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
  await fs.writeFile(path.join(root,"tray-primary-reconciliation.json"),JSON.stringify({canonicalThreadId:threadId,historyThreadId:oldTaskThreadId,geometry,backGeometry,mainPrimaryUnchanged:true,actualTrayInputCanonical:true},null,2));
  console.log("PASS actual native tray: persisted stale old task ignored, current group feed and assistant switch, explicit read-only history + return/close, real canonical desktop input.");
}
