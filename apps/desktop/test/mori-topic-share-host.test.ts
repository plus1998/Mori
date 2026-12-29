import { describe,expect,test } from "bun:test";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DEFAULT_FEISHU_CHANNEL_ID,OperatorHost } from "../src/main/operator-host";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import type { IMChannelAdapter,NormalizedInboundMessage,ChannelAddress } from "../src/shared/im-channel";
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
});
