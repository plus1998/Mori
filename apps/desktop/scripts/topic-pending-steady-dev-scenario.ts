import fs from "node:fs/promises";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {expect,type Page} from "@playwright/test";
import {MoriAssistantStore} from "../src/main/mori-assistant-store";
import {ConversationStore} from "../src/main/conversation-store";
import {OperatorStore} from "../src/main/operator-store";
import {AssistantRegistry} from "../src/main/assistant-registry";
import {createDefaultWorkAssistantSettings} from "../src/shared/mori-assistant";
import type {TopicAuthority} from "../src/shared/mori-topic";

function openFixtureStore(sqlite:string){
  if(!/^\/(?:private\/)?tmp\/mori-topic-ui-dev-[^/]+\/profileTopicUi[^/]+\/mori-personal\.sqlite$/.test(sqlite))
    throw Error("Pending scenario requires an isolated synthetic profile.");
  const db=new DatabaseSync(sqlite);
  db.exec("PRAGMA busy_timeout=5000");
  const store=new OperatorStore(db,{isAvailable:()=>false,encrypt(){throw Error("No credentials");},decrypt(){throw Error("No credentials");}});
  return {db,store};
}
export type PendingFixture={sqlite:string;threadId:string;legacyId:string;topicId:string;itemId:string;auth:TopicAuthority;otherAssistantId:string};
export async function seedPendingSteadyFixture(profile:string,workspace:string,threadId:string):Promise<PendingFixture>{
  const sqlite=path.join(await fs.realpath(profile),"mori-personal.sqlite");
  const op=openFixtureStore(sqlite),now=new Date().toISOString(),otherThreadId="thr_"+randomUUID();
  const state=new MoriAssistantStore(path.join(profile,"mori-assistant.json"));
  state.state.settings={...state.state.settings,enabled:true,projectScopeMode:"allowlist",name:"Mori",backgroundEnabled:false,
    builtInBrowserEnabled:false,computerUseEnabled:false,wechatEnabled:false,floatingEnabled:false};
  state.state.sessions=[{threadId,title:"主对话稳定性验收",createdAt:now},{threadId:otherThreadId,title:"原独立验收",createdAt:now}];
  state.state.currentThreadId=threadId;state.state.primaryDesktopThreadId=threadId;state.state.primaryDesktopEntryVersion=1;
  await state.save();
  // Cold seed a second real registered assistant, leaving personal active.
  // The live scenario switches through the same header button as the user.
  const registry=new AssistantRegistry({dataDir:profile,personalWorkspaceDir:workspace});
  registry.initialize();
  const other=registry.createWorkAssistant({name:"隔离待处理助理",roleTitle:"验收",description:"仅离线合成"});
  const otherPaths=registry.resolvePaths(other.id),otherState=new MoriAssistantStore(otherPaths.stateFilePath);
  otherState.state.settings={...createDefaultWorkAssistantSettings({name:other.name,roleTitle:other.roleTitle,roleDescription:other.description}),
    enabled:true,backgroundEnabled:false,computerUseEnabled:false,builtInBrowserEnabled:false,wechatEnabled:false,floatingEnabled:false,projectScopeMode:"allowlist"};
  await otherState.save();
  registry.setActiveAssistantId("personal");
  const convDb=new DatabaseSync(path.join(profile,"eco-coding.sqlite"));
  try{
    const conv=new ConversationStore(convDb,{freshStorageMode:"v2_only"});conv.initialize();
    for(const [id,title] of [[threadId,"主对话稳定性验收"],[otherThreadId,"原独立验收"]])
      conv.saveThread({id:id!,title:title!,prompt:"",workspacePath:workspace,status:"completed",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
  }finally{convDb.close();}
  try{
    const settings=state.state.settings,authorityVersion=createHash("sha256").update(JSON.stringify([settings.enabled,settings.projectScopeMode,settings.skillKeys,
      settings.mcpServerIds,settings.computerUseEnabled,settings.builtInBrowserEnabled,[]])).digest("hex");
    const scope=op.store.topics.resolveScope({platform:"desktop",channelId:"personal",chatId:otherThreadId,threadKey:otherThreadId,chatType:"local",principalId:"owner",authorityVersion});
    const auth:TopicAuthority={scopeId:scope.id,principalId:"owner",authorityVersion,contextFingerprint:authorityVersion,isOwner:true};
    const topic=op.store.topics.createTopic({scopeId:scope.id,title:"可撤权的原话题",auth});
    op.store.topics.bindSession({topicId:topic.id,threadId:otherThreadId,auth});
    // Initially just a received task: it is not a decision until real
    // execution evidence arrives later in the scenario.
    const item=op.store.createTopicWorkItem({topicId:topic.id,title:"撤权前实际验收",objective:"合成执行证据",auth,sourceKey:"pending-steady-original",actionKey:"create"});
    const legacy=op.store.saveWorkItem({title:"合成普通记录",objective:"产生正常 operator changed，无需审批",visibilityScope:"owner_only",notifyChannel:"desktop"});
    return {sqlite,threadId,auth,topicId:topic.id,itemId:item.id,legacyId:legacy.id,otherAssistantId:other.id};
  }finally{op.db.close();}
}

export async function runPendingSteadyScenario(page:Page,root:string,fixture:PendingFixture){
  const sidebar=page.locator(".mori-codex-sidebar");
  if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
  await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
  const pending=sidebar.getByRole("region",{name:"待处理",exact:true});
  const empty=()=>expect(pending.getByText("暂无待处理",{exact:true})).toBeVisible();
  const mainThread=()=>page.evaluate(async()=> (await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).currentThreadId);
  const changed=async(count:number)=>{
    // Real existing desktop owner legacy edit IPC produces genuine operator
    // broadcasts without creating a new approval or using any external service.
    await page.evaluate(async({id,count})=>{
      await Promise.all(Array.from({length:count},()=>window.eco!.moriOperatorSaveWorkItem({id,title:"合成普通记录"},"personal")));
    },{id:fixture.legacyId,count});
  };
  await empty();
  const feed=await page.locator(".mori-messages").elementHandle(),composer=await page.locator(".mori-composer-wrap").elementHandle();
  await page.evaluate(()=>{
    const observation={loads:0,missing:0,samples:0};
    const observer=new MutationObserver(()=>{
      const node=document.querySelector(".mori-activity-pending");
      observation.samples++;
      if(!node)observation.missing++;
      if(node?.textContent?.includes("正在读取待处理事项…"))observation.loads++;
    });
    observer.observe(document.body,{subtree:true,childList:true,characterData:true});
    Object.assign(window,{__pendingSteadyFixture:{observation,observer}});
  });
  await changed(35);await page.waitForTimeout(650);
  const observed=await page.evaluate(()=>{
    const t=(window as unknown as {__pendingSteadyFixture:{observation:{loads:number;missing:number;samples:number};observer:MutationObserver}}).__pendingSteadyFixture;
    t.observer.disconnect();return t.observation;
  });
  expect(observed.loads).toBe(0);expect(observed.missing).toBe(0);await empty();
  await page.screenshot({path:path.join(root,"pending-steady-empty.png")});
  const seedMemory=(id:string,title:string)=>{
    const {db,store}=openFixtureStore(fixture.sqlite);const now=new Date().toISOString();
    try{store.saveMemoryProposal({id,type:"fact",visibilityScope:"owner_only",title,content:"离线合成真实审批",importance:.5,pinned:false,
      proposalKind:"ordinary",reason:"用户尚未决定",status:"pending_owner",createdAt:now,updatedAt:now});}
    finally{db.close();}
  };
  seedMemory("pending-steady-memory","稳定性真实待确认记忆");await changed(1);
  await expect(pending.getByRole("button",{name:/待确认记忆：稳定性真实待确认记忆/})).toBeVisible();
  await changed(25);
  await expect(pending.getByRole("button",{name:/待确认记忆：稳定性真实待确认记忆/})).toBeVisible();
  await pending.getByRole("button",{name:/待确认记忆：稳定性真实待确认记忆/}).click();
  const dialog=page.locator("dialog.mori-pending-dialog[open]");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button",{name:"不保存",exact:true}).click();
  await dialog.getByRole("button",{name:"确认",exact:true}).click();
  await empty();
  await expect(dialog.getByRole("button",{name:"关闭",exact:true})).toBeEnabled();
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  const rejected=()=>{const {db,store}=openFixtureStore(fixture.sqlite);try{return store.getMemoryProposal("pending-steady-memory")?.status;}finally{db.close();}};
  await expect.poll(rejected).toBe("rejected");
  // Actual result evidence becomes pending; revocation removes its row
  // and hides an already-open detail from the live authoritative push.
  {
    const {db,store}=openFixtureStore(fixture.sqlite);
    try{
      const facts={itemId:fixture.itemId,topicId:fixture.topicId,executionKey:"actual-complete",specRevision:1,attempt:"actual",auth:fixture.auth};
      store.topics.registerExecution({...facts,execution:{key:facts.executionKey,status:"queued"}});
      store.topics.recordExecution({...facts,state:"succeeded",receipt:{status:"completed",result:"合成真实结果"}});
    }finally{db.close();}
  }
  await changed(1);
  await empty(); // The native result alone is not a request for user action.
  {
    const {db,store}=openFixtureStore(fixture.sqlite);
    try{
      const current=store.topics.getCurrentWorkItem(fixture.itemId,fixture.auth)!;
      store.topics.requestOwnerReview({itemId:fixture.itemId,topicId:fixture.topicId,expectedRevision:current.revision,expectedSpecRevision:current.specRevision,
        auth:fixture.auth,prompt:"请本人明确核对合成执行结果",sourceKey:"explicit-owner-review",actionKey:"request"});
    }finally{db.close();}
  }
  await changed(1);
  await pending.getByRole("button",{name:/待你验收：撤权前实际验收/}).click();
  await expect(dialog.getByText("合成执行证据",{exact:true})).toBeVisible();
  {
    const {db,store}=openFixtureStore(fixture.sqlite);
    try{store.topics.revokeScopePrincipal(fixture.auth.scopeId,fixture.auth.principalId);}finally{db.close();}
  }
  await changed(1);
  await empty();
  await expect(dialog.getByText("合成执行证据",{exact:true})).toHaveCount(0);
  await expect(dialog.getByText("原记录或权限已改变，请重新查看。",{exact:true})).toBeVisible();
  await dialog.getByRole("button",{name:"关闭",exact:true}).click();
  expect(await mainThread()).toBe(fixture.threadId);
  expect(await feed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
  expect(await composer!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
  // Same main window, different assistant: old private approval may not
  // linger across the actual native assistant switch.
  seedMemory("pending-steady-personal-only","仅个人助理的待确认事项");await changed(1);
  await expect(pending.getByRole("button",{name:/仅个人助理的待确认事项/})).toBeVisible();
  // Workspace selection may legitimately collapse its card surface. Drive
  // the real opener after each switch and wait for a stable Activity view,
  // rather than treating the old surface's brief appearance as readiness.
  const switchTo=async(name:string,id:string,expected:()=>Promise<boolean>)=>{
    await page.locator(".mori-header-switcher").getByRole("button",{name:"切换到 "+name,exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>window.eco!.moriAssistantsActiveGet())).toBe(id);
    const opener=page.getByRole("button",{name:"打开工作区卡片",exact:true});
    const hero=sidebar.locator(".mori-sidebar-hero-name");
    const activity=sidebar.getByRole("tab",{name:"活动",exact:true});
    let stableSince=0;
    await expect.poll(async()=>{
      if(await opener.isVisible()){
        stableSince=0;await opener.click();return false;
      }
      if(!await sidebar.isVisible()||!(await hero.isVisible())||(await hero.textContent())?.trim()!==name||!await activity.isVisible()){
        stableSince=0;return false;
      }
      if(await activity.getAttribute("aria-selected")!=="true"){
        stableSince=0;await activity.click();return false;
      }
      if(!await expected()){stableSince=0;return false;}
      stableSince ||= Date.now();
      return Date.now()-stableSince>=800;
    },{timeout:20000,intervals:[100,150,200]}).toBe(true);
    await expect(hero).toHaveText(name);
    await expect(activity).toHaveAttribute("aria-selected","true");
  };
  await switchTo("隔离待处理助理",fixture.otherAssistantId,()=>pending.getByText("暂无待处理",{exact:true}).isVisible());
  await empty();
  await expect(pending.getByRole("button",{name:/仅个人助理的待确认事项/})).toHaveCount(0);
  await switchTo("Mori","personal",()=>pending.getByRole("button",{name:/仅个人助理的待确认事项/}).isVisible());
  await expect(pending.getByRole("button",{name:/仅个人助理的待确认事项/})).toBeVisible();
  expect(await mainThread()).toBe(fixture.threadId);
  await fs.writeFile(path.join(root,"pending-steady-reconciliation.json"),JSON.stringify({operatorBurst:observed,approval:"rejected",revokedItemHidden:true,
    mainFeedAndComposerSameNodes:true,assistantSwitchIsolated:true,mainThreadUnchanged:true},null,2));
  await page.screenshot({path:path.join(root,"pending-steady-restored.png")});
}
