import fs from "node:fs/promises";
import path from "node:path";
import {expect,type Page,type ElectronApplication} from "@playwright/test";
import {DatabaseSync} from "node:sqlite";
import {ConversationStore} from "../src/main/conversation-store";
import {AssistantRegistry} from "../src/main/assistant-registry";
import {MoriAssistantStore} from "../src/main/mori-assistant-store";
import type {WorkGroupFixture} from "./topic-work-group-dev-scenario";

/** Test-only adapter in the isolated Electron bootstrap; real handlers always
 * run, but their results can be withheld or a read failed before returning. */
export function initialLoadGate(workId:string){
  return `const {ipcMain}=require("electron");globalThis.__loadGate={holds:new Set(["active","snapshot:"+${JSON.stringify(workId)},"group:"+${JSON.stringify(workId)}]),fail:new Set(),arrived:[]};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(event,...args)=>{
 const key=channel==="mori-assistants:active-get"?"active":channel==="mori-assistant:snapshot"&&args[1]===true?"snapshot:"+args[2]:channel==="mori-assistants:work-group-feed"?"group:"+args[0]:null;
 if(!key)return listener(event,...args);
 const result=await listener(event,...args);const gate=globalThis.__loadGate;gate.arrived.push(key);
 while(gate.holds.has(key))await new Promise(r=>setTimeout(r,20));
 if(gate.fail.delete(key))throw Error("isolated snapshot read failure");
 return result;});`;
}
export async function seedInitialLoad(profile:string,home:string,primary:string,fixture:WorkGroupFixture){
  const registry=new AssistantRegistry({dataDir:profile,personalWorkspaceDir:path.join(home,"Mori Workspace")});
  registry.initialize();registry.setActiveAssistantId(fixture.assistantId);
  const state=new MoriAssistantStore(path.join(profile,"mori-assistant.json"));await state.load();
  const db=new DatabaseSync(path.join(profile,"eco-coding.sqlite"));const conv=new ConversationStore(db,{freshStorageMode:"v2_only"});conv.initialize();
  const v2=conv.conversationV2();
  // A verified primary owner source plus an actually unrecognized queued
  // request. It must be retained and remain visible even after navigation.
  const now=new Date().toISOString(),messageId="initial-load-desktop-proof",turnId="initial-load-desktop-turn";
  v2.appendRuntime({conversationId:primary,eventId:"initial-load-owner-proof",type:"message.created",messageId,turnId,occurredAt:now,payload:{role:"user",channel:"answer",body:"个人真实桌面合成记录",status:"final"}});
  state.state.sourceByMessage[messageId]="desktop";state.state.draft="个人合成草稿";await state.save();
  const unknown="mori-user-initial-load-unconfirmed-main";
  v2.sendMessage({principalId:"mori-assistant",conversationId:primary,clientCommandId:"initial-load-unconfirmed-main",messageId:unknown,turnId:"mori-run-initial-load-unconfirmed-main",text:"合成原请求未确认"});
  const other="mori-user-initial-load-unconfirmed-old";
  v2.sendMessage({principalId:"mori-assistant",conversationId:fixture.oldTaskThreadId,clientCommandId:"initial-load-unconfirmed-old",messageId:other,turnId:"mori-run-initial-load-unconfirmed-old",text:"旧非主会话合成未确认"});
  db.close();
  return {unknown,other};
}
export async function runInitialLoadScenario(app:ElectronApplication,page:Page,root:string,profile:string,fixture:WorkGroupFixture,ids:{unknown:string;other:string}){
  const main=page.locator(".mori-panel");
  const loading=main.locator(".mori-initial-loading");
  const composer=main.locator(".mori-composer-wrap");
  const warning=main.getByText("上次退出留下未确认的执行请求，已保留记录，避免重复执行。",{exact:true});
  const group=page.getByRole("region",{name:"飞书群消息",exact:true});
  const snapshotKey="snapshot:"+fixture.assistantId,groupKey="group:"+fixture.assistantId;
  const configure=(operation:"hold"|"release"|"fail",key:string)=>app.evaluate((_e,{operation,key})=>{
    const gate=(globalThis as any).__loadGate;
    if(operation==="hold")gate.holds.add(key);
    else if(operation==="release")gate.holds.delete(key);
    else gate.fail.add(key);
  },{operation,key});
  const observed=(key:string)=>expect.poll(()=>app.evaluate((_e,key)=>(globalThis as any).__loadGate.arrived.some((x:string)=>x===key),key),{timeout:15000}).toBe(true);
  const assertLoading=async()=>{await expect(loading).toBeVisible();await expect(composer).toHaveCount(0);await expect(warning).toHaveCount(0);await expect(group).toHaveCount(0);await expect(main.getByText("个人真实桌面合成记录",{exact:true})).toHaveCount(0);};
  await observed("active");await assertLoading();
  await page.screenshot({path:path.join(root,"initial-load-light.png")});
  await configure("release","active");await observed(snapshotKey);await observed(groupKey);await assertLoading();
  await configure("release",snapshotKey);await assertLoading(); // authorized group still pending
  await configure("release",groupKey);
  await expect(group).toBeVisible({timeout:15000});await expect(composer).toBeVisible();
  await expect(warning).toHaveCount(0);await expect(loading).toHaveCount(0);
  await expect(composer.locator("[contenteditable=true]")).toContainText(fixture.draft);
  // Work -> Personal blocked read -> Work again: late Personal result cannot
  // reappear or overwrite the scoped input. Real primary still retains unknown.
  const personalKey="snapshot:personal";
  await configure("hold",personalKey);
  const switchTo=async(name:string)=>{
    const header=page.getByRole("button",{name:"切换到 "+name,exact:true});
    if(await header.isVisible())await header.click();else await page.locator(".mori-assistant-dock").getByRole("button",{name,exact:true}).click();
  };
  await switchTo("Mori");await observed(personalKey);await assertLoading();
  await switchTo("Shell 群消息验收");await expect(group).toBeVisible({timeout:15000});
  await configure("release",personalKey);await expect(group).toBeVisible();await expect(warning).toHaveCount(0);
  await expect(composer.locator("[contenteditable=true]")).toContainText(fixture.draft);
  // Explicit first-read failure is recoverable, without an old feed or composer.
  await configure("hold",personalKey);await configure("fail",personalKey);await switchTo("Mori");await assertLoading();
  await configure("release",personalKey);await expect(loading).toContainText("暂时无法加载助理，请重试。",{timeout:15000});
  await expect(composer).toHaveCount(0);
  await page.screenshot({path:path.join(root,"initial-load-failed.png")});
  await loading.getByRole("button",{name:"重试",exact:true}).click();
  await expect(composer).toBeVisible({timeout:15000});await expect(warning).toBeVisible();
  await expect(composer.locator("[contenteditable=true]")).toContainText("个人合成草稿");
  await page.evaluate(()=>window.eco!.moriAssistantOpenMainConversation("personal"));
  await expect(warning).toBeVisible();
  await page.screenshot({path:path.join(root,"initial-load-verified-warning.png")});
  // Dirty edits on each assistant stay under that original target even
  // when the user switches faster than the debounce timer.
  await composer.locator("[contenteditable=true]").fill("个人新草稿");await switchTo("Shell 群消息验收");
  await expect(group).toBeVisible({timeout:15000});
  await expect(composer.locator("[contenteditable=true]")).toContainText(fixture.draft);
  await composer.locator("[contenteditable=true]").fill("工作新草稿");await switchTo("Mori");
  await expect(composer.locator("[contenteditable=true]")).toContainText("个人新草稿",{timeout:15000});
  await expect.poll(()=>page.evaluate(id=>window.eco!.moriAssistantSnapshot(undefined,false,id).then(s=>s.draft),fixture.assistantId)).toBe("工作新草稿");
  // Dark cold renderer read: hold the current target before reloading.
  await configure("hold",personalKey);await page.evaluate(()=>localStorage.setItem("eco.app-theme","dark"));await page.reload();
  await page.waitForFunction(()=>!!window.eco?.moriAssistantSnapshot);
  if(!await main.isVisible())await page.getByRole("button",{name:"Mori",exact:true}).click({timeout:30000});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");await assertLoading();
  await page.screenshot({path:path.join(root,"initial-load-dark.png")});
  await configure("release",personalKey);
  await expect(composer).toBeVisible({timeout:15000});await expect(warning).toBeVisible();
  const db=new DatabaseSync(path.join(profile,"eco-coding.sqlite"),{readOnly:true});
  const status=(id:string)=>db.prepare("SELECT status FROM conversation_messages_v2 WHERE message_id=?").get(id);
  expect(status(ids.unknown)).toMatchObject({status:"queued"});expect(status(ids.other)).toMatchObject({status:"queued"});db.close();
  await fs.writeFile(path.join(root,"initial-load-reconciliation.json"),JSON.stringify({coldRegistryWait:true,snapshotAndGroupWait:true,stableNoComposer:true,rapidSwitch:true,retry:true,verifiedUnknownRetained:true,otherScopeWarningNotLeaked:true,bothOriginalQueueRowsPreserved:true,draftIsolation:true,dark:true},null,2));
  console.log("PASS actual initial assistant readiness: held registry/snapshot/group, no stale content/composer, rapid scope switch, fail/retry, true scoped unknown retained, light/dark.");
}
