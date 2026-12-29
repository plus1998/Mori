/** Synthetic fixture for the offline, isolated real Electron smoke harness.
 * Uses the real registry, channel policy, original Inbox receipts/Topic grants,
 * and outbound audit tables. No credentials, no adapter calls, no production hooks. */
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { expect,type Page } from "@playwright/test";
import { AssistantRegistry } from "../src/main/assistant-registry";
import { OperatorHost } from "../src/main/operator-host";
import { MoriAssistantStore } from "../src/main/mori-assistant-store";
import { ConversationStore } from "../src/main/conversation-store";
import { defaultFeishuChannelIdForAssistant } from "../src/shared/mori-assistants";
import { createDefaultWorkAssistantSettings } from "../src/shared/mori-assistant";
import { DEFAULT_FEISHU_CHANNEL_CONFIG } from "../src/shared/im-operator";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import type { NormalizedInboundMessage } from "../src/shared/im-channel";

const NAME="Shell 群消息验收";
const GROUPS=[{id:"synthetic-dev-group",name:"研发讨论群",sender:"小王",actor:"synthetic-wang",body:"@Shell 查一下订单报表。",reply:"订单报表已核对，字段完整。"},
  {id:"synthetic-ops-group",name:"运营协作群",sender:"小李",actor:"synthetic-li",body:"@Shell 整理今日活动。",reply:"已整理活动清单，三项正常。"}] as const;
export type WorkGroupFixture={assistantId:string;threadId:string;draft:string};
export async function seedWorkGroupFixture(profile:string,home:string):Promise<WorkGroupFixture>{
  // Only accept the normal isolated smoke root outside user data. This is a
  // cold seed, never edit the actual running app's database.
  const realProfile=await fs.realpath(profile),realHome=await fs.realpath(home);
  const root=path.dirname(realProfile);
  if(!/^\/(?:private\/)?tmp\/mori-topic-ui-dev-[^/]+$/.test(root)||
    !path.basename(realProfile).startsWith("profileTopicUi")||realHome!==path.join(root,"home"))
    throw Error("Work group fixture requires the isolated topic UI smoke profile.");
  const registry=new AssistantRegistry({dataDir:realProfile,personalWorkspaceDir:path.join(realHome,"Mori Workspace")});
  registry.initialize();
  const entry=registry.createWorkAssistant({name:NAME,roleTitle:"工作助理",description:"仅离线合成验收"});
  const paths=registry.resolvePaths(entry.id);
  const threadId="fixture-desktop-"+randomUUID();
  const oldTaskThreadId="fixture-old-task-"+randomUUID();
  const draft="仅发给助理的固定桌面草稿";
  const now=new Date().toISOString();
  const state=new MoriAssistantStore(paths.stateFilePath);
  state.state.settings={...createDefaultWorkAssistantSettings({name:NAME,roleTitle:"工作助理",roleDescription:"仅离线合成验收"}),
    enabled:true,backgroundEnabled:false,computerUseEnabled:false,builtInBrowserEnabled:false,wechatEnabled:false,floatingEnabled:false,projectScopeMode:"allowlist"};
  state.state.sessions=[{threadId:oldTaskThreadId,title:"旧任务回投",createdAt:"2026-12-13T02:50:00Z"},
    {threadId,title:"桌面主对话",createdAt:"2026-12-13T01:50:00Z"}];
  state.state.currentThreadId=oldTaskThreadId;
  state.state.draft=draft;
  // A newer branch recognizes the primary anchor. Old branches simply retain
  // the same selected desktop thread; no external thread is bound to composer.
  Object.assign(state.state,{primaryDesktopThreadId:oldTaskThreadId});
  const conversationDb=new DatabaseSync(path.join(realProfile,"eco-coding.sqlite"));
  try {
    const conversations=new ConversationStore(conversationDb,{freshStorageMode:"v2_only"});
    conversations.initialize();
    for(const [id,title] of [[threadId,"桌面主对话"],[oldTaskThreadId,"旧任务回投"]] as const)
      conversations.saveThread({id,title,prompt:"",workspacePath:paths.workspaceDir,status:"completed",message:"",
        coreKind:"codex",createdAt:"2026-12-13T02:00:00Z",updatedAt:"2026-12-13T03:00:00Z"});
    const v2=conversations.conversationV2();
    // Real legacy storage semantics: internal task source yields an orphan
    // assistant answer if the task user prompt is hidden. It cannot be primary.
    const write=(id:string,index:number,source:"task"|"desktop",user:string,answer:string)=>{
      const messageId="mori-user-"+randomUUID(),turnId="mori-run-"+randomUUID();
      const at=new Date(Date.now()-24*3600*1000+index*1000).toISOString();
      v2.appendRuntime({conversationId:id,eventId:randomUUID(),turnId,messageId,type:"message.created",occurredAt:at,
        payload:{role:"user",channel:"answer",body:user,status:"final"}});
      v2.appendRuntime({conversationId:id,eventId:randomUUID(),turnId,messageId:"answer-"+randomUUID(),type:"message.created",occurredAt:at,
        payload:{role:"assistant",channel:"answer",body:answer,status:"final"}});
      state.state.sourceByMessage[messageId]=source;
    };
    write(oldTaskThreadId,1,"task","PRIVATE INTERNAL WAKEUP FIXTURE","LEGACY TASK RESULT MUST NOT FILL PRIMARY");
    for(let index=0;index<14;index++)write(threadId,index,"desktop","较早的桌面用户记录 "+index,
      ("这是较早的独立桌面对话，不能遮挡后续实际飞书收发。").repeat(5));

  }finally{conversationDb.close();}
  await state.save();
  const channelId=defaultFeishuChannelIdForAssistant(entry.id);
  const operator=new OperatorHost({assistantId:entry.id,assistantKind:"work",defaultFeishuChannelId:channelId,dataDir:realProfile,
    dbPath:paths.storeDbPath,knowledgeDir:paths.knowledgeDir,projectScopeMode:"allowlist",desktopProjects:()=>[],
    secretCodec:{isAvailable:()=>false,encrypt:()=>{throw Error("No credentials in work-group fixture");},decrypt:()=>{throw Error("No credentials in work-group fixture");}},
    createFeishuAdapter:()=>{throw Error("No channel may connect in work-group fixture");}});
  try {
    await operator.initialize();
    const store=operator.store;
    store.saveChannel({id:channelId,platform:"feishu",displayName:"离线合成飞书",enabled:true,
      config:{...DEFAULT_FEISHU_CHANNEL_CONFIG,appId:"cli_work_group_offline_fixture",processingMode:"active",groupScopeMode:"allowlist",
        allowedChatIds:GROUPS.map(g=>g.id),allowedChatNames:Object.fromEntries(GROUPS.map(g=>[g.id,g.name]))},
      capabilities:FEISHU_CAPABILITIES});
    store.upsertSyncedMembers(channelId,"feishu",GROUPS.map(g=>({platformUserId:g.actor,rawName:g.sender,tenantKey:"offline-fixture-tenant",
      sourceChatIds:[g.id],isExternalTenant:false})));
    for(const [index,g] of GROUPS.entries()){
      const messageId="source-"+g.id,principal=store.findPrincipalByIdentity(channelId,g.actor)!;
      const message:NormalizedInboundMessage={platform:"feishu",channelId,platformEventId:"event-"+g.id,platformMessageId:messageId,
        senderType:"user",senderPlatformId:g.actor,senderTenantKey:"offline-fixture-tenant",mentionedBot:true,text:g.body,attachments:[],
        occurredAt:new Date(Date.now()-(3-index)*60000).toISOString(),rawMeta:{eventTenantKey:"offline-fixture-tenant",messageType:"text",groupDisplayText:g.body},
        address:{platform:"feishu",channelId,chatType:"group",chatId:g.id,threadKey:messageId,replyToMessageId:messageId,inThread:false}};
      const auth=operator.topicAuthority(message,principal);
      if(!operator.verifyTopicAuthority(auth))throw Error("Fixture original grant missing");
      const r=store.stageInbound(message,{platform:"feishu",channelId,targetId:entry.id,sourceId:messageId,scopeId:auth.scopeId,
        principalId:principal.id,authorityVersion:auth.authorityVersion,tenantKey:"offline-fixture-tenant"});
      store.finalizeInboundEvent(message,"accepted",{principalId:principal.id});
      const claim=store.inbox.claim(r.key);
      if(!claim?.attemptId)throw Error("Fixture Inbox claim missing");
      store.inbox.settle(r.key,claim.attemptId,{state:"consumed",receipt:"offline-project-test"});
      store.recordOutboundMessage({channelId,chatType:"group",chatId:g.id,platformMessageId:"reply-"+g.id,
        replyToMessageId:messageId,msgType:"text",contentPreview:g.reply});
    }
    // These are deliberately unpaired audit/legacy rows, not visible authorized messages.
    store.recordOutboundMessage({channelId,chatType:"group",chatId:GROUPS[0].id,platformMessageId:"cross-audit",
      replyToMessageId:"source-"+GROUPS[1].id,contentPreview:"PRIVATE-CROSS-GROUP-FIXTURE"});
    if(store.getActivationState().enabled||store.getChannelPublic(channelId)?.hasSecret)throw Error("Fixture must stay deactivated and credential free");
  }finally{await operator.close();}
  return {assistantId:entry.id,threadId,draft};
}

export async function runWorkGroupScenario(page:Page,root:string,fixture:WorkGroupFixture) {
  // Select through the genuine dock if present; active registry is consumed by the renderer.
  const dock=page.locator(".mori-assistant-dock");
  await expect(dock).toBeVisible();
  await dock.getByRole("button",{name:NAME,exact:true}).click();
  const snapshot=()=>page.evaluate(id=>window.eco!.moriAssistantSnapshot(undefined,false,id),fixture.assistantId);
  await expect.poll(()=>page.evaluate(()=>window.eco!.moriAssistantsActiveGet())).toBe(fixture.assistantId);
  const feed=page.getByRole("region",{name:"飞书群消息",exact:true});
  await expect(feed).toBeVisible({timeout:30000});
  await expect(feed.locator(".work-group-feed-card")).toHaveCount(2);
  // Visibility means actually in viewport, not merely a mounted DOM node.
  // Before the bug fix, old long desktop ActivityLog covered the bottom view.
  await expect.poll(async()=>page.locator(".work-group-feed-card").last().evaluate(el=>{
    const feed=el.closest(".activity-messages")!;const a=el.getBoundingClientRect(),b=feed.getBoundingClientRect();
    return a.bottom<=b.bottom+10&&a.bottom>b.top+30;
  }),{timeout:30000}).toBe(true);
  await expect(page.locator(".activity-feed-content")).not.toContainText("LEGACY TASK RESULT MUST NOT FILL PRIMARY");
  await expect(page.locator(".activity-feed-content")).not.toContainText("PRIVATE INTERNAL WAKEUP FIXTURE");

  for(const g of GROUPS){
    const card=feed.getByRole("article",{name:g.name,exact:true});
    await expect(card).toBeVisible();
    await expect(card.getByText(g.sender,{exact:true})).toBeVisible();
    await expect(card.getByText(g.body,{exact:true})).toBeVisible();
    await expect(card.getByText(NAME,{exact:true})).toBeVisible();
    await expect(card.getByText(g.reply,{exact:true})).toBeVisible();
    await expect(card.getByText("已回复",{exact:true})).toBeVisible();
    await expect(card.locator("time")).toHaveCount(2);
  }
  await expect(feed).not.toContainText("PRIVATE-CROSS-GROUP-FIXTURE");
  const composer=page.locator('.mori-composer-wrap [contenteditable="true"]');
  await expect(composer).toHaveCount(1);
  await expect(composer).toBeVisible();
  await expect(composer).toContainText(fixture.draft);
  expect((await snapshot()).currentThreadId).toBe(fixture.threadId);
  const sidebar=page.locator(".mori-codex-sidebar");
  if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
  // Activity and customization navigation must not replace or retarget the
  // same visible input/authorized group message section.
  const activity=sidebar.getByRole("tab",{name:"活动",exact:true});
  await activity.click();
  await expect(feed).toBeVisible();
  await expect(composer).toContainText(fixture.draft);
  const custom=sidebar.getByRole("tab",{name:"自定义",exact:true});
  await custom.click();
  await expect(feed).toBeVisible();
  await expect(composer).toHaveCount(1);
  await expect(composer).toContainText(fixture.draft);
  expect((await snapshot()).currentThreadId).toBe(fixture.threadId);
  await expect(sidebar.getByRole("tab",{name:"群聊",exact:true})).toHaveCount(0);
  const edge=await sidebar.evaluate(e=>e.getBoundingClientRect().left);
  const metadata=await feed.locator(".work-group-feed-state,.work-group-feed-byline time").evaluateAll(nodes=>nodes.map(e=>e.getBoundingClientRect().right));
  expect(metadata.length).toBe(6);
  expect(Math.max(...metadata)).toBeLessThan(edge);
  await page.screenshot({path:path.join(root,"work-group-main-feed.png")});
  const view=await page.evaluate(id=>window.eco!.moriWorkGroupFeed(id,24),fixture.assistantId);
  await fs.writeFile(path.join(root,"work-group-main-feed.json"),JSON.stringify({view,anchor:(await snapshot()).currentThreadId},null,2));
  console.log("PASS real main work chat: two authorized groups, actual audited replies, one unchanged desktop composer through sidebar switching.");
}
