import { describe,expect,test } from "bun:test";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DEFAULT_FEISHU_CHANNEL_ID,OperatorHost } from "../src/main/operator-host";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import type { IMChannelAdapter,NormalizedInboundMessage,ChannelAddress } from "../src/shared/im-channel";
import type { PreparedAssistantSession } from "../src/main/mori-assistant-session";
import type { TopicAuthority } from "../src/shared/mori-topic";

describe("scoped topic publication host",()=>{
  test("requires two real group approvals, immutable summary and exact original address; repeats verify one receipt",async()=>{
    const temp=mkdtempSync(join(tmpdir(),"mori-share-fixture-"));
    const channelId=DEFAULT_FEISHU_CHANNEL_ID;
    const sent:Array<{address:ChannelAddress;text:string}>=[];
    let entered!:()=>void,release!:()=>void;
    const beforeEffect=new Promise<void>(r=>entered=r),held=new Promise<void>(r=>release=r);
    const adapter:IMChannelAdapter={id:channelId,platform:"feishu",capabilities:FEISHU_CAPABILITIES,start:async()=>{},stop:async()=>{},
      getStatus:()=>({channelId,platform:"feishu",state:"connected"}),sendText:async(address,text,opts)=>{
        if(text==="暂停测试摘要"){entered();await held;}
        opts?.assertBeforeSend?.();sent.push({address,text});return {messageId:"actual-share-"+sent.length};
      }};
    const host=new OperatorHost({assistantId:"work",assistantKind:"work",dbPath:join(temp,"store.sqlite"),dataDir:temp,
      desktopProjects:()=>[],secretCodec:{isAvailable:()=>true,encrypt:s=>s,decrypt:s=>s},
      broadcastChanged:()=>{},createFeishuAdapter:()=>adapter,onAcceptedBatch:async()=>{}});
    const message=(id:string,chatId:string,text:string,parentId?:string):NormalizedInboundMessage=>({
      platform:"feishu",senderType:"user",channelId,platformEventId:"event-"+id,platformMessageId:id,
      senderPlatformId:"owner",mentionedBot:true,text,occurredAt:new Date().toISOString(),attachments:[],
      rawMeta:{...(parentId?{parentId}:{})},
      address:{platform:"feishu",channelId,chatId,chatType:"group",threadKey:"main",replyToMessageId:id}});
    const stage=(m:NormalizedInboundMessage,auth:TopicAuthority)=>host.store.stageInbound(m,{platform:"feishu",channelId,
      targetId:"work",sourceId:m.platformMessageId,scopeId:auth.scopeId,principalId:auth.principalId,authorityVersion:auth.authorityVersion});
    try{
      await host.saveFeishuChannel({config:{appId:"fixture",domain:"feishu",processingMode:"active",groupScopeMode:"allowlist",
        allowedChatIds:["group-a","group-b"],directMessageMode:"owner_only",groupRequireMention:true},appSecret:"fixture"});
      await host.toggleChannel({channelId,enabled:true});
      host.store.seedChatNames(channelId,{"group-a":"来源群","group-b":"目标群"});
      host.store.upsertSyncedMembers(channelId,"feishu",[{platformUserId:"owner",rawName:"负责人",
        tenantKey:"tenant",unionId:"one-human",isExternalTenant:false,sourceChatIds:["group-a","group-b"]}]);
      const owner=host.bindOwnerIdentity({channelId,platformUserId:"owner"});
      const originalA=message("root-a","group-a","跟进订单");
      const authA=host.topicAuthority(originalA,owner),rootA=stage(originalA,authA);
      const topicA=host.store.topics.createTopic({scopeId:authA.scopeId,title:"订单核对",summary:"来源群私密内容",auth:authA,sourceKey:rootA.key,actionKey:"topic"});
      host.store.topics.bindSession({topicId:topicA.id,auth:authA,threadId:"native-a"});
      const item=host.store.createTopicWorkItem({topicId:topicA.id,title:"订单进度",objective:"私密原始数据",auth:authA,
        sourceKey:rootA.key,actionKey:"item"});
      const originalB=message("root-b","group-b","订单同步");
      const authB=host.topicAuthority(originalB,owner),rootB=stage(originalB,authB);
      const topicB=host.store.topics.createTopic({scopeId:authB.scopeId,title:"同步事项",auth:authB,sourceKey:rootB.key,actionKey:"topic"});
      host.store.topics.bindSession({topicId:topicB.id,auth:authB,threadId:"native-b"});
      const summary="已完成核对，等待确认。";
      const source=message("approval-a","group-a","同意向「目标群」共享摘要："+summary,"root-a");
      stage(source,authA);
      expect(host.listTopicShareApprovals().map(c=>c.state)).toEqual(["awaiting_target"]);
      expect(sent).toHaveLength(0);
      const wrong=message("wrong-target","group-b","同意接收来自「其他群」的摘要","root-b");stage(wrong,authB);
      expect(host.listTopicShareApprovals()[0]?.state).toBe("awaiting_target");
      const target=message("approval-b","group-b","同意接收来自「来源群」的摘要","root-b");stage(target,authB);
      const c=host.listTopicShareApprovals()[0]!;
      expect(c).toMatchObject({sourceName:"来源群",targetName:"目标群",summary,state:"ready",itemName:"订单进度"});
      expect(JSON.stringify(c)).not.toContain("私密原始数据");
      expect(JSON.stringify(c)).not.toContain(item.id);
      await expect(host.approveAndSendTopicShare("invented")).rejects.toThrow(/双方/);
      const approved=host.approveTopicShare(c.candidateId);
      expect(approved.approvedSummary).toBe(summary);
      const result=await host.sendApprovedTopicShare(approved.id);
      expect(result).toEqual({sent:true,messageId:"actual-share-1",state:"sent"});
      expect(sent).toEqual([{address:{platform:"feishu",channelId,chatId:"group-b",chatType:"group",threadKey:"main",replyToMessageId:"approval-b"},text:summary}]);
      expect(host.listTopicShareApprovals()[0]?.state).toBe("sent");
      expect(await host.approveAndSendTopicShare(c.candidateId)).toEqual(result);
      expect(sent).toHaveLength(1);
      expect(host.store.topics.listTopicSharedSummaries(topicB.id,authB,a=>host.verifyTopicAuthority(a)).map(s=>s.summary)).toEqual([summary]);
      // A fresh destination consent cannot re-use or retarget the old source approval.
      const freshTarget=message("approval-b2","group-b","同意接收来自「来源群」的摘要","root-b");
      stage(freshTarget,authB);
      expect(host.listTopicShareApprovals()[0]).toMatchObject({candidateId:c.candidateId,state:"sent"});
      expect(await host.approveAndSendTopicShare(c.candidateId)).toEqual(result);
      expect(sent).toHaveLength(1);
      const freshSource=message("approval-a2","group-a","同意向「目标群」共享摘要：暂停测试摘要","root-a");
      stage(freshSource,authA);
      const second=host.listTopicShareApprovals().find(c=>c.summary==="暂停测试摘要")!;
      expect(second.state).toBe("ready");
      const secondGrant=host.approveTopicShare(second.candidateId);
      const sending=host.sendApprovedTopicShare(secondGrant.id);
      await beforeEffect;
      await host.handleInboundRecall({platform:"feishu",channelId,platformMessageId:"approval-a2",chatId:"group-a",occurredAt:new Date().toISOString()});
      release();
      expect(await sending).toMatchObject({sent:false,state:"failed"});
      expect(sent).toHaveLength(1);
      await host.handleInboundRecall({platform:"feishu",channelId,platformMessageId:"approval-b",chatId:"group-b",occurredAt:new Date().toISOString()});
      await expect(host.sendApprovedTopicShare(approved.id)).rejects.toThrow(/授权|变化/);
      expect(host.store.topics.listTopicSharedSummaries(topicB.id,authB,a=>host.verifyTopicAuthority(a))).toEqual([]);
      expect(sent).toHaveLength(1);
    }finally{release();await host.close();rmSync(temp,{recursive:true,force:true});}
  });
  test("same-group verified human quote exposes only B's scoped own-item recording tool, never A's evidence",async()=>{
    const temp=mkdtempSync(join(tmpdir(),"mori-group-topic-fixture-"));
    const channelId=DEFAULT_FEISHU_CHANNEL_ID;
    let sent=0,toolCalls=0,rejectedWrongArgs=0,deniedOtherScope=0;
    const prompts:string[]=[];
    const adapter:IMChannelAdapter={id:channelId,platform:"feishu",capabilities:FEISHU_CAPABILITIES,start:async()=>{},stop:async()=>{},
      getStatus:()=>({channelId,platform:"feishu",state:"connected"}),sendText:async()=>({messageId:"out-"+(++sent)}),
      readInboundMessage:async(id)=>({messageId:id,messageType:"text",text:"A在群中公开的请求",attachments:[]})};
    const prepare=async():Promise<PreparedAssistantSession>=>({
      binding:"configured-runtime",settings:{agent:"codex"} as never,current:()=>true,
      create:async deps=>({
        openThread:async()=> "restricted-native",
        close:async()=>{},cancel:async()=>{},
        send:async(prompt)=>{
          prompts.push(String(prompt));
          expect(deps.tools.some(t=>t.name==="mori_start_task")).toBe(false);
          if(deps.tools.some(t=>t.name==="record_topic_item")){
            try{await deps.callTool("record_topic_item",{title:"B的跟进",topicId:"invented-owner-topic"});}catch{rejectedWrongArgs++;}
            const result=await deps.callTool("record_topic_item",{title:"核对B自己的事项"});
            expect(result).toEqual({recorded:true,title:"核对B自己的事项"});
            toolCalls++;
          }else{
            try{await deps.callTool("record_topic_item",{title:"越权记录"});}catch{deniedOtherScope++;}
          }
          deps.onText("answer","已核对当前请求。",true);
        },
      }),
    });
    const host=new OperatorHost({assistantId:"work",assistantKind:"work",dbPath:join(temp,"store.sqlite"),dataDir:temp,
      colleagueHome:join(temp,"restricted"),prepareColleagueSession:prepare,
      desktopProjects:()=>[],secretCodec:{isAvailable:()=>true,encrypt:s=>s,decrypt:s=>s},
      broadcastChanged:()=>{},createFeishuAdapter:()=>adapter,runOwnerOperator:async()=>""});
    const message=(id:string,chatId:string,sender:string,text:string,parentId?:string):NormalizedInboundMessage=>({
      platform:"feishu",senderType:"user",channelId,platformEventId:"event-"+id,platformMessageId:id,
      senderPlatformId:sender,mentionedBot:true,text,occurredAt:new Date().toISOString(),attachments:[],
      rawMeta:{...(parentId?{parentId}:{})},address:{platform:"feishu",channelId,chatId,chatType:"group",threadKey:"main",replyToMessageId:id}});
    const wait=async(check:()=>boolean)=>{for(let i=0;i<160&&!check();i++)await new Promise(r=>setTimeout(r,5));expect(check()).toBe(true);};
    try{
      await host.saveFeishuChannel({config:{appId:"fixture",domain:"feishu",processingMode:"active",groupScopeMode:"allowlist",
        allowedChatIds:["group-a","group-b"],directMessageMode:"owner_only",groupRequireMention:true},appSecret:"fixture"});
      await host.toggleChannel({channelId,enabled:true});
      host.store.upsertSyncedMembers(channelId,"feishu",[{platformUserId:"A",rawName:"A",isExternalTenant:false,sourceChatIds:["group-a","group-b"]},
        {platformUserId:"B",rawName:"B",isExternalTenant:false,sourceChatIds:["group-a","group-b"]}]);
      const a=host.bindOwnerIdentity({channelId,platformUserId:"A"});
      const b=host.store.findPrincipalByIdentity(channelId,"B")!;
      const original=message("root-a","group-a","A","A群公开请求");
      const authA=host.topicAuthority(original,a);
      const root=host.store.stageInbound(original,{platform:"feishu",channelId,targetId:"work",sourceId:original.platformMessageId,
        scopeId:authA.scopeId,principalId:a.id,authorityVersion:authA.authorityVersion});
      const topic=host.store.topics.createTopic({scopeId:authA.scopeId,title:"A私密名称",summary:"A绝不共享摘要",auth:authA,sourceKey:root.key,actionKey:"topic"});
      host.store.topics.bindSession({topicId:topic.id,auth:authA,threadId:"private-a"});
      host.store.createTopicWorkItem({topicId:topic.id,title:"A私密事项",objective:"A绝不共享材料",auth:authA,sourceKey:root.key,actionKey:"item"});
      const bRequest=message("root-b","group-a","B","请记录我自己的后续核对事项","root-a");
      await host.handleInboundMessage(bRequest);
      await wait(()=>toolCalls===1&&sent>=1);
      const authB=host.topicAuthority(bRequest,b);
      const linked=host.store.topics.getTopic(topic.id,authB);
      expect(linked.title).toBe("已关联话题");expect(linked.summary).toBe("");
      const own=host.store.topics.listWorkItems(topic.id,authB);
      expect(own.map(item=>item.title)).toEqual(["核对B自己的事项"]);
      expect(own[0]?.objective).toBe(bRequest.text);
      expect(prompts.join(" ")).not.toContain("A绝不共享");
      expect(rejectedWrongArgs).toBe(1);
      await host.handleInboundMessage(message("wrong-group","group-b","B","请记录跨群事项","root-a"));
      await wait(()=>deniedOtherScope===1);
      expect(toolCalls).toBe(1);
      await host.handleInboundRecall({platform:"feishu",channelId,platformMessageId:"root-a",chatId:"group-a",occurredAt:new Date().toISOString()});
      await host.handleInboundMessage(message("revoked-quote","group-a","B","再试一下","root-a"));
      await wait(()=>deniedOtherScope===2);
      expect(toolCalls).toBe(1);
      expect(host.store.topics.getCurrentWorkItem(own[0]!.id,authB)?.objective).toBe(bRequest.text);
    }finally{await host.close();rmSync(temp,{recursive:true,force:true});}
  });
});

test("scoped main-timeline response cannot enter another native topic of the same group",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"mori-native-boundary-"));
  const channelId=DEFAULT_FEISHU_CHANNEL_ID;
  const sent:string[]=[];
  const adapter:IMChannelAdapter={id:channelId,platform:"feishu",capabilities:FEISHU_CAPABILITIES,start:async()=>{},stop:async()=>{},
    getStatus:()=>({channelId,platform:"feishu",state:"connected"}),sendText:async(address,text,opts)=>{
      opts?.assertBeforeSend?.();sent.push(address.replyToMessageId??"none");return {messageId:"sent-"+sent.length};
    }};
  const host=new OperatorHost({assistantId:"work",assistantKind:"work",dbPath:join(temp,"store.sqlite"),dataDir:temp,
    desktopProjects:()=>[],secretCodec:{isAvailable:()=>true,encrypt:s=>s,decrypt:s=>s},broadcastChanged:()=>{},
    createFeishuAdapter:()=>adapter,onAcceptedBatch:async()=>{}});
  try{
    await host.saveFeishuChannel({config:{appId:"fixture",domain:"feishu",processingMode:"active",groupScopeMode:"allowlist",allowedChatIds:["same-group"],directMessageMode:"owner_only",groupRequireMention:true},appSecret:"fixture"});
    const owner=host.bindOwnerIdentity({channelId,platformUserId:"owner"});
    await host.setActivation({enabled:true});await host.toggleChannel({channelId,enabled:true});
    const main:NormalizedInboundMessage={platform:"feishu",channelId,platformEventId:"ev-main",platformMessageId:"main-origin",senderType:"user",senderPlatformId:"owner",mentionedBot:true,text:"main request",attachments:[],occurredAt:new Date().toISOString(),rawMeta:{},address:{platform:"feishu",channelId,chatId:"same-group",chatType:"group",threadKey:"main",replyToMessageId:"main-origin"}};
    const native:NormalizedInboundMessage={...main,platformEventId:"ev-native",platformMessageId:"native-request",text:"separate topic request",rawMeta:{inThread:true,platformThreadId:"topic-native"},address:{...main.address,threadKey:"topic-native",platformThreadId:"topic-native",inThread:true,replyToMessageId:"native-request"}};
    for(const message of [main,native]){
      const auth=host.topicAuthority(message,owner);
      host.store.stageInbound(message,{platform:"feishu",channelId,targetId:"work",sourceId:message.platformMessageId,scopeId:auth.scopeId,principalId:auth.principalId,authorityVersion:auth.authorityVersion});
    }
    const a=host.topicAuthority(main,owner);
    const meta={platform:"feishu",channelId,chatId:"same-group",chatType:"group" as const,platformMessageId:"main-origin",senderPlatformId:"owner",senderIsOwner:true};
    await expect(host.executeMoriImTool("mori_im_send_message",{channelId,chatId:"same-group",chatType:"group",replyToMessageId:"native-request",text:"must not cross native context"},meta,a)).rejects.toThrow();
    expect(sent).toEqual([]);
    await host.executeMoriImTool("mori_im_send_message",{channelId,chatId:"same-group",chatType:"group",replyToMessageId:"main-origin",text:"authorized original"},meta,a);
    expect(sent).toEqual(["main-origin"]);
  }finally{await host.close();rmSync(temp,{recursive:true,force:true});}
});
