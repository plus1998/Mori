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
import { verifyTopicPanelSurface } from "./topic-panel-style-dev-scenario";

const NAME="Shell 群消息验收";
const GROUPS=[{id:"synthetic-dev-group",name:"研发讨论群",sender:"小王",actor:"synthetic-wang",body:"@Shell 查一下订单报表。",reply:"订单报表已核对，字段完整。"},
  {id:"synthetic-ops-group",name:"运营协作群",sender:"小李",actor:"synthetic-li",body:"@Shell 整理 **今日活动**。",reply:"已整理活动清单，三项正常。"}] as const;
// Screenshot-like Markdown with a long genuine reply and adversarial resource
// syntax. Even the loopback probe must never be requested by the renderer.
function makeLongReply(probe:string) {return [
  "已补接 `main` 并 **未部署上线**：",
  ["- **合并方式**：Fast-forward（`fixture-only`，无冲突）","- **最新提交**：`abc123`（合成验收）","- **同步状态**：*正常*，工作区干净","- **线上状态**：未部署、未重启服务"].join("\n"),
  "第一项：订单明细、客户资料与活动清单已经逐项对账；异常记录单独归档，待负责同事确认。".repeat(5),
  "第二项：当前结果仅来自实际收发记录，后续事项不应自动被标为完成。".repeat(5),
  "第一行保留\n第二行保留；~~旧结论~~ 已更新。",
  ["| 项目 | 状态 | 负责人 | 版本 | 回执 | 时间 | 说明 | 来源 |", "| --- | --- | --- | --- | --- | --- | --- | --- |", "| 合成订单 | **完成** | Shell | v1 | 已核对 | 今日 | 仅验收 | 原群 |"].join("\n"),
  "> 引用说明：这是合成的真实审计回复，不执行命令。",
  "```sh\nprintf '仅展示代码'\n```",
  "长标识："+"synthetic-audit-checkpoint-".repeat(10),
  `危险输入（仅显示）：[查看](${probe}/link) ![远程图片](${probe}/image.png) <${probe}/auto>`,
  `<img src="${probe}/raw.png" onerror="window.__GROUP_MARKDOWN_EXECUTED=true"> <iframe src="${probe}/frame"></iframe> <script>window.__GROUP_MARKDOWN_EXECUTED=true</script>`,
  "[HTTPS](https://example.invalid/not-opened) [脚本](javascript:alert(1)) [本地](file:///PRIVATE-fixture/image.png) [data](data:text/html,payload) [blob](blob:https://example.invalid/123) [工作区](eco-workspace://synthetic-private) [应用](app://private) ![本地图](file:///PRIVATE-fixture/image.png)",
  "长回复末尾：确认记录完整。"].join("\n\n");}
export type WorkGroupFixture={assistantId:string;threadId:string;oldTaskThreadId:string;draft:string;longReply:string;probeUrl:string};
export async function seedWorkGroupFixture(profile:string,home:string,probeUrl="https://example.invalid"):Promise<WorkGroupFixture>{
  const longReply=makeLongReply(probeUrl);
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
      if(index===0){
        // Three genuine audit receipts attached to the same original authorized
        // request: short, long, and attachment. No adapter or secret is used.
        store.recordOutboundMessage({channelId,chatType:"group",chatId:g.id,platformMessageId:"reply-long-"+g.id,
          replyToMessageId:messageId,msgType:"text",contentPreview:longReply});
        // The exact durable sent receipt carries the full >1200-character text;
        // the original audit prefix is never edited or fabricated by the UI.
        const cmd=store.enqueueOutbox({channelId,opType:"send_message",payload:{text:longReply,address:{
          platform:"feishu",channelId,chatType:"group",chatId:g.id,replyToMessageId:messageId}}});
        store.claimOutbox(cmd.id);
        store.updateOutboxStatus(cmd.id,"sent",{messageId:"reply-long-"+g.id,receipt:{messageId:"reply-long-"+g.id}});
        store.recordOutboundMessage({channelId,chatType:"group",chatId:g.id,platformMessageId:"reply-image-"+g.id,
          replyToMessageId:messageId,msgType:"image",contentPreview:"[图片] PRIVATE SYNTHETIC BASENAME"});
      }
    }
    // These are deliberately unpaired audit/legacy rows, not visible authorized messages.
    store.recordOutboundMessage({channelId,chatType:"group",chatId:GROUPS[0].id,platformMessageId:"cross-audit",
      replyToMessageId:"source-"+GROUPS[1].id,contentPreview:"PRIVATE-CROSS-GROUP-FIXTURE"});
    if(store.getActivationState().enabled||store.getChannelPublic(channelId)?.hasSecret)throw Error("Fixture must stay deactivated and credential free");
  }finally{await operator.close();}
  return {assistantId:entry.id,threadId,oldTaskThreadId,draft,longReply,probeUrl};
}

export async function runWorkGroupScenario(page:Page,root:string,fixture:WorkGroupFixture) {
  const probeRequests:string[]=[];
  const onRequest=(request:{url:()=>string})=>{const url=request.url();if(url.startsWith(fixture.probeUrl)||url.startsWith("https://example.invalid/"))probeRequests.push(url);};
  page.on("request",onRequest);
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
    const brand=card.locator(".work-group-feed-group").getByRole("img",{name:"飞书",exact:true});
    await expect(brand).toHaveAttribute("src","./platform-icons/feishu.png");
    await expect.poll(()=>brand.evaluate(e=>(e as HTMLImageElement).complete&&(e as HTMLImageElement).naturalWidth>0)).toBe(true);
    if(g===GROUPS[1]){
      await expect(card.locator(".is-inbound .work-group-markdown strong")).toHaveText("今日活动");
    }else await expect(card.getByText(g.body,{exact:true})).toBeVisible();
    await expect(card.getByText(NAME,{exact:true})).toHaveCount(g===GROUPS[0]?3:1);
    await expect(card.getByText(g.reply,{exact:true})).toBeVisible();
    await expect(card.getByText("已回复",{exact:true})).toBeVisible();
    await expect(card.locator("time")).toHaveCount(g===GROUPS[0]?4:2);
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
  expect(metadata.length).toBe(8);
  expect(Math.max(...metadata)).toBeLessThan(edge);
  await page.getByRole("button",{name:"收起工作区卡片"}).click();
  await page.screenshot({path:path.join(root,"work-group-main-feed.png")});
  const multi=feed.getByRole("article",{name:GROUPS[0].name,exact:true});
  await expect(multi.locator(".work-group-feed-post.is-outbound")).toHaveCount(3);
  await expect(multi.getByText("[已发送图片]",{exact:true})).toBeVisible();
  await expect(multi).not.toContainText("PRIVATE SYNTHETIC BASENAME");
  const long=multi.locator(".work-group-feed-body").filter({hasText:"长回复末尾：确认记录完整。"});
  const assertMarkdown=async()=>{
    await expect(long.locator("strong").filter({hasText:"未部署上线"})).toHaveCount(1);
    await expect(long.locator("code").filter({hasText:"main"})).toHaveCount(1);
    await expect(long.locator("ul > li")).toHaveCount(4);
    await expect(long.locator("em")).toHaveText("正常");
    await expect(long.locator("s")).toHaveText("旧结论");
    await expect(long.locator("table thead th")).toHaveCount(8);
    await expect(long.locator("table tbody td")).toHaveCount(8);
    await expect(long.locator("table tbody strong")).toHaveText("完成");
    const table=long.locator(".work-group-markdown-table");
    await expect(table).toBeVisible();
    expect(await table.evaluate(el=>{
      const overflow=el.scrollWidth>el.clientWidth+4;
      el.scrollLeft=el.scrollWidth;const reached=el.scrollLeft+el.clientWidth>=el.scrollWidth-1;el.scrollLeft=0;return overflow&&reached;
    })).toBe(true);
    await expect(long.locator("blockquote")).toContainText("引用说明");
    await expect(long.locator("pre code")).toContainText("仅展示代码");
    await expect(long.locator("br")).not.toHaveCount(0);
    await expect(long).not.toContainText("**未部署上线**");
    const plain=(await long.textContent())!;
    expect(plain).toContain(`![远程图片](${fixture.probeUrl}/image.png)`);
    expect(plain).toContain(`<img src="${fixture.probeUrl}/raw.png"`);
    expect(plain).toContain("[脚本](javascript:alert(1))");
    expect(plain).toContain("file:///PRIVATE-fixture/image.png");
    expect(plain).toContain("blob:https://example.invalid/123");
    expect(plain).toContain("eco-workspace://synthetic-private");
    await expect(multi.locator(".work-group-feed-body :is(img,a,iframe,script,object,embed,video,audio,svg,form,input,style,link,[href],[src],[onclick],[onerror])")).toHaveCount(0);
    expect(await page.evaluate(()=> (window as unknown as {__GROUP_MARKDOWN_EXECUTED?:boolean}).__GROUP_MARKDOWN_EXECUTED)).toBeUndefined();
    const view=await page.evaluate(id=>window.eco!.moriWorkGroupFeed(id,24),fixture.assistantId);
    const actual=view.messages.find(m=>m.group===GROUPS[0].name)?.replies.find(r=>r.text.includes("长回复末尾"));
    expect(actual?.text).toBe(fixture.longReply);expect(actual?.previewOnly).toBe(false);
    expect(probeRequests).toEqual([]);
  };
  await assertMarkdown();
  // Actual theme preference is restored from the isolated app profile on reload.
  // Never inject colors or override the production stylesheet in this test.
  const styles: unknown[]=[];
  for(const theme of ["light","dark"] as const){
    await page.evaluate(value=>localStorage.setItem("eco.app-theme",value),theme);
    await page.reload();
    await page.waitForFunction(()=>!!window.eco?.moriAssistantSnapshot,undefined,{timeout:30000});
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    if(!await feed.isVisible()){
      if(!await dock.isVisible())await page.getByRole("button",{name:"Mori",exact:true}).click({timeout:30000});
      if(!await feed.isVisible())await dock.getByRole("button",{name:NAME,exact:true}).click();
    }
    if(await sidebar.isVisible())await page.getByRole("button",{name:"收起工作区卡片"}).click();
    await expect(multi).toBeVisible({timeout:30000});
    await expect(multi.locator(".work-group-feed-post.is-outbound")).toHaveCount(3);
    await expect.poll(()=>multi.locator(".work-group-feed-platform-icon").evaluate(e=>(e as HTMLImageElement).complete&&(e as HTMLImageElement).naturalWidth>0)).toBe(true);
    await expect(page.locator('.mori-composer-wrap [contenteditable="true"]')).toContainText(fixture.draft);
    expect((await snapshot()).currentThreadId).toBe(fixture.threadId);
    // Computed geometry verifies the actual resolved styles, not a source
    // stylesheet string. Check all three replies, text tail, no visual rail,
    // neutral card fill, and consistent inset separator alignment.
    const geometry=await multi.evaluate(card=>{
      const head=card.querySelector(".work-group-feed-card-head")!,inbound=card.querySelector(".work-group-feed-post.is-inbound .work-group-feed-body")!,
        cardRect=card.getBoundingClientRect(),incoming=inbound.getBoundingClientRect();
      const background=getComputedStyle(card).backgroundColor;
      const neutral=background.match(/\d+/g)?.slice(0,3).map(Number);
      const icon=head.querySelector(".work-group-feed-platform-icon") as HTMLImageElement,rIcon=icon.getBoundingClientRect();
      return {brand:{src:icon.getAttribute("src"),loaded:icon.complete&&icon.naturalWidth>0,width:rIcon.width,height:rIcon.height},background,neutral:Boolean(neutral&&neutral.length===3&&Math.max(...neutral)-Math.min(...neutral)<=2),
        headDivider:getComputedStyle(head).borderBottomColor,
        replies:Array.from(card.querySelectorAll(".work-group-feed-post.is-outbound"),post=>{
          const css=getComputedStyle(post),body=post.querySelector(".work-group-feed-body")!,r=body.getBoundingClientRect(),pr=post.getBoundingClientRect();
          return {left:css.borderLeftWidth,right:css.borderRightWidth,top:css.borderTopWidth,topColor:css.borderTopColor,
            background:css.backgroundColor,leftAligned:Math.abs(r.left-incoming.left)<1,rightAligned:Math.abs(r.right-incoming.right)<1,
            inset:pr.left>cardRect.left&&pr.right<cardRect.right,
            textWrap:body.scrollWidth<=body.clientWidth+1&&body.scrollHeight<=body.clientHeight+1,
            height:r.height};
        })};
    });
    expect(geometry.brand).toEqual({src:"./platform-icons/feishu.png",loaded:true,width:14,height:14});
    expect(geometry.neutral).toBe(true);
    for(const reply of geometry.replies){
      expect(reply).toMatchObject({left:"0px",right:"0px",top:"1px",topColor:geometry.headDivider,
        background:"rgba(0, 0, 0, 0)",leftAligned:true,rightAligned:true,inset:true,textWrap:true});
    }
    expect(geometry.replies.some(r=>r.height>100)).toBe(true);
    await assertMarkdown();
    // Capture two genuine viewport positions: the long card may be taller than
    // the available reading area, so a locator screenshot can include dock chrome
    // or crop its title. The logo and actual reply tail must both be reachable.
    const brand=multi.locator(".work-group-feed-platform-icon");
    const centerInFeed=async(target:typeof brand)=>{
      await expect.poll(()=>target.evaluate(el=>{
        const feed=el.closest(".mori-messages");if(!feed)return false;
        const r=el.getBoundingClientRect(),f=feed.getBoundingClientRect();
        const dock=document.querySelector(".mori-assistant-dock")?.getBoundingClientRect();
        const top=Math.max(f.top,dock?.bottom??f.top),bottom=f.bottom;
        if(r.top<top+5||r.bottom>bottom-5)feed.scrollTop+=r.y+r.height/2-(top+bottom)/2;
        const b=el.getBoundingClientRect();
        return b.top>=top&&b.bottom<=bottom&&el.contains(document.elementFromPoint(b.x+Math.min(8,b.width/2),b.y+b.height/2));
      }),{timeout:15000}).toBe(true);
    };
    await centerInFeed(brand);
    await page.screenshot({path:path.join(root,`work-group-replies-${theme}.png`)});
    const formatted=long.locator("strong").filter({hasText:"未部署上线"});
    await centerInFeed(formatted);
    await page.screenshot({path:path.join(root,`work-group-markdown-${theme}.png`)});
    await centerInFeed(long.locator("table thead th").first());
    await page.screenshot({path:path.join(root,`work-group-markdown-table-${theme}.png`)});
    const danger=long.locator("p").filter({hasText:"危险输入（仅显示）"});
    await centerInFeed(danger);
    await danger.click(); // literal link/image syntax is not an action
    expect(probeRequests).toEqual([]);
    await page.screenshot({path:path.join(root,`work-group-markdown-inert-${theme}.png`)});
    const attachment=multi.getByText("[已发送图片]",{exact:true});
    await centerInFeed(attachment);
    await page.screenshot({path:path.join(root,`work-group-attachment-${theme}.png`)});
    await long.evaluate(el=>el.scrollIntoView({block:"end",behavior:"instant"}));
    await page.screenshot({path:path.join(root,`work-group-window-${theme}.png`)});
    styles.push({theme,...geometry});
    await verifyTopicPanelSurface(page,root,theme,false,{requireBehindText:true,positionLongGroup:true});
  }
  await fs.writeFile(path.join(root,"work-group-reply-style.json"),JSON.stringify(styles,null,2));
  expect(probeRequests).toEqual([]);
  page.off("request",onRequest);
  await fs.writeFile(path.join(root,"work-group-markdown-security.json"),JSON.stringify({semanticStrongCodeListQuoteTableStrike:true,tableScrollVerified:true,rawAuditPreserved:true,unsafeLiteralOnly:true,networkRequests:probeRequests,unsafeExecution:false},null,2));
  console.log("PASS actual light/dark work group cards: semantic Markdown, three replies, long exact audit, inert HTML/links/images, zero probe requests, attachment receipt and neutral separators.");
  const view=await page.evaluate(id=>window.eco!.moriWorkGroupFeed(id,24),fixture.assistantId);
  await fs.writeFile(path.join(root,"work-group-main-feed.json"),JSON.stringify({view,anchor:(await snapshot()).currentThreadId},null,2));
  console.log("PASS real main work chat: two authorized groups, actual audited replies, one unchanged desktop composer through sidebar switching.");
}
