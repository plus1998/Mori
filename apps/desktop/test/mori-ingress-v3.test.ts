import { describe,expect,spyOn,test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MoriAssistantInbox, type InboxAcceptInput } from "../src/main/mori-assistant-inbox";
import { classifyJevAttention,classifyJevMessage } from "../src/main/mori-jev-classifier";
import { SharedFeishuSendLimit } from "../src/main/feishu-send-limit";
import { OperatorStore } from "../src/main/operator-store";
import { IMChannelRegistry } from "../src/main/im-channel-registry";
import { OperatorOutboxWorker } from "../src/main/operator-outbox-worker";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import type { IMChannelAdapter,IMChannelHandlers,NormalizedInboundMessage,OutboundSendOptions } from "../src/shared/im-channel";
import { MoriCollaborationCoordinator, type MoriCollaborationBus } from "../src/main/mori-collaboration";
import type { ManagedAssistantInstance } from "../src/main/mori-assistant-manager";
import { DEFAULT_FEISHU_CHANNEL_ID, OperatorHost } from "../src/main/operator-host";
import { DEFAULT_OPERATOR_POLICY_BUNDLE } from "../src/shared/im-operator";
import type { TriageModelRoute } from "../src/main/operator-triage-model-route";

const item=(id:number,targetId="shell"):InboxAcceptInput=>({
  platform:"feishu",channelId:"app-a",tenantKey:"tenant-a",targetId,sourceId:"message-"+id,
  scopeId:"scope-"+id%4,principalId:"member-"+id%2,authorityVersion:"v1",sourceRef:targetId+"-event-"+id,
});
describe("v3 channel intake",()=>{
  test("100 original receipts, transport retries and non-target do not steal another target's command",async()=>{
    const db=new DatabaseSync(":memory:"); const inbox=new MoriAssistantInbox(db);
    try{
      const other=inbox.accept(item(0,"not-target"));
      expect(other.inserted).toBe(true);
      const results=await Promise.all(Array.from({length:100},(_,i)=>Promise.resolve(inbox.accept(item(i)))));
      expect(results.every(r=>r.inserted)).toBe(true);
      for(let i=0;i<100;i++){
        expect(inbox.accept({...item(i),sourceRef:"replayed-event-"+i}).inserted).toBe(false);
      }
      expect(inbox.listPending(1000)).toHaveLength(101);
      const first=results[0]!.record;
      expect(first.key).not.toBe(other.record.key);
      const claim=inbox.claim(first.key)!;
      expect(inbox.claim(first.key)).toBeUndefined();
      expect(inbox.settle(first.key,claim.attemptId!,{state:"pending",reason:"ACP 明确未投递"})?.state).toBe("pending");
      const next=inbox.claim(first.key)!;
      expect(next.attemptId).not.toBe(claim.attemptId);
      expect(inbox.settle(first.key,claim.attemptId!,{state:"consumed"})).toBeUndefined();
      expect(inbox.settle(first.key,next.attemptId!,{state:"accepted"})?.state).toBe("accepted");
      expect(inbox.recoverInterrupted()).toBe(1);
      expect(inbox.get(first.key)?.state).toBe("unknown");
      expect(inbox.listPending(1000)).toHaveLength(100);
    }finally{db.close();}
  });
  test("edit CAS/retraction prior to receipt, replay and late consume are distinct",()=>{
    const db=new DatabaseSync(":memory:"); const inbox=new MoriAssistantInbox(db);
    try{
      const first=inbox.accept(item(1)).record;
      expect(inbox.edit(first.key,1,"edited-event")?.contentVersion).toBe(2);
      expect(inbox.edit(first.key,1,"stale-edit")).toBeUndefined();
      expect(inbox.claim(first.key,{contentVersion:1})).toBeUndefined();
      const claim=inbox.claim(first.key,{contentVersion:2})!;
      inbox.recall(first.identity,"original-chat",[first.scopeId]);
      expect(inbox.get(first.key)?.state).toBe("unknown");
      // A late definite rejection cannot reactivate a recalled message.
      expect(inbox.settle(first.key,claim.attemptId!,{state:"pending"})?.state).toBe("cancelled");
      const prior=item(2);
      inbox.recall(prior,"original-chat");
      expect(inbox.accept(prior).record.state).toBe("cancelled");
      expect(inbox.accept({...prior,sourceRef:"duplicate-event"}).record.state).toBe("cancelled");
      const done=inbox.accept(item(3)).record;
      const attempt=inbox.claim(done.key)!;
      inbox.settle(done.key,attempt.attemptId!,{state:"consumed",receipt:"completed-turn"});
      inbox.recall(done.identity,"original-chat",[done.scopeId]);
      expect(inbox.get(done.key)?.state).toBe("consumed");
      expect(inbox.get(done.key)?.receipt).toBe("completed-turn");
    }finally{db.close();}
  });
  test("adapter ACK follows durable original receipt and does not wait for a busy assistant", async()=>{
    const temp=mkdtempSync(join(tmpdir(),"mori-intake-ack-"));
    let handlers:IMChannelHandlers|undefined, starts=0, finish!:()=>void;
    const blocked=new Promise<void>(resolve=>finish=resolve);
    let entered!:()=>void;
    const inModel=new Promise<void>(resolve=>entered=resolve);
    const channelId=DEFAULT_FEISHU_CHANNEL_ID;
    const adapter:IMChannelAdapter={id:channelId,platform:"feishu",capabilities:FEISHU_CAPABILITIES,
      start:async value=>{handlers=value;},stop:async()=>{},
      getStatus:()=>({channelId,platform:"feishu",state:"connected"}),sendText:async()=>({messageId:"unused"})};
    const host=new OperatorHost({dbPath:join(temp,"receipt.sqlite"),dataDir:temp,desktopProjects:()=>[],
      secretCodec:{isAvailable:()=>true,encrypt:value=>value,decrypt:value=>value},
      broadcastChanged:()=>{},createFeishuAdapter:()=>adapter,
      onAcceptedBatch:async()=>{starts++;entered();await blocked;}});
    const message:NormalizedInboundMessage={platform:"feishu",channelId,platformEventId:"event-original",
      platformMessageId:"original",senderType:"user",senderPlatformId:"verified-owner",mentionedBot:false,
      text:"检查当前进度",attachments:[],occurredAt:new Date().toISOString(),rawMeta:{},
      address:{platform:"feishu",channelId,chatId:"owner-dm",chatType:"direct",threadKey:"dm",replyToMessageId:"original"}};
    try{
      await host.saveFeishuChannel({config:{appId:"fake-app",domain:"feishu",processingMode:"active",
        groupScopeMode:"allowlist",allowedChatIds:[],directMessageMode:"owner_only",groupRequireMention:true},appSecret:"fixture"});
      host.bindOwnerIdentity({channelId,platformUserId:"verified-owner"});
      host.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,flowControl:{...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
        debounceWindowMs:0,debounceMaxWaitMs:0}},requireTriageModel:false});
      await host.toggleChannel({channelId,enabled:true});
      expect(handlers).toBeDefined();
      const ack=await Promise.race([handlers!.onMessage(message).then(()=>"ack"),new Promise(resolve=>setTimeout(()=>resolve("timeout"),250))]);
      expect(ack).toBe("ack");
      const source=host.store.findInboundEventByPlatformMessageId(channelId,"original")!;
      expect(source).toBeDefined();
      const persisted=host.store.inbox.getBySourceRef(source.id)!;
      expect(persisted).toBeDefined();
      expect(persisted.identity.sourceId).toBe("original");
      expect(["pending","claimed"]).toContain(persisted.state);
      await Promise.race([inModel,new Promise((_,reject)=>setTimeout(()=>reject(Error("model not entered")),300))]);
      await handlers!.onMessage({...message,platformEventId:"transport-duplicate"});
      expect(starts).toBe(1);
      expect(host.store.inbox.get(persisted.key)?.state).toBe("claimed");
      finish();
      for(let i=0;i<100&&host.store.inbox.get(persisted.key)?.state!=="consumed";i++)await new Promise(resolve=>setTimeout(resolve,3));
      expect(host.store.inbox.get(persisted.key)?.state).toBe("consumed");
      expect(starts).toBe(1);
      const auth=host.topicAuthority(message,host.store.findPrincipalByIdentity(channelId,"verified-owner")!);
      for(const [name,args] of [
        ["mori_im_send_message",{text:"已完成 topic_25f79891-117e-4eef-9415-1d7bc6e05a61"}],
        ["mori_im_send_card",{title:"事项 W-001",markdownBody:"已完成"}],
        ["mori_im_send_card",{title:"进度",markdownBody:"reply_25f79891-117e-4eef-9415-1d7bc6e05a61"}]
      ] as const){
        await expect(host.executeMoriImTool(name,args,undefined,auth)).rejects.toThrow(/自然名称/);
      }
    }finally{finish();await host.close();rmSync(temp,{recursive:true,force:true});}
  });
  test("structured collaboration grants have root budget, stable action+target and fenced result receipt",()=>{
    const db=new DatabaseSync(":memory:"), inbox=new MoriAssistantInbox(db);
    const base={sourceKey:"original-private-command",actionKey:"specific-delegation",targetId:"team-helper",
      payload:{scopeId:"authorized-public",material:"public subset"},budget:2,expiresAt:Date.now()+1000};
    try {
      const a=inbox.reserveCollaboration(base);
      expect(inbox.reserveCollaboration(base).id).toBe(a.id);
      expect(()=>inbox.reserveCollaboration({...base,payload:{...base.payload,material:"private secret"}})).toThrow(/授权/);
      const b=inbox.reserveCollaboration({...base,targetId:"other-helper"});
      expect(b.id).not.toBe(a.id);
      expect(()=>inbox.reserveCollaboration({...base,actionKey:"third"})).toThrow(/预算/);
      expect(inbox.setCollaborationState(a.id,["prepared"],"accepted")).toBe(true);
      expect(inbox.setCollaborationState(a.id,["prepared"],"accepted")).toBe(false);
      expect(inbox.setCollaborationState(a.id,["accepted"],"result_ready","authorized result")).toBe(true);
      expect(inbox.listCollaborationResults().map(row=>row.id)).toEqual([a.id]);
      expect(inbox.setCollaborationState(a.id,["result_ready"],"returning")).toBe(true);
      expect(inbox.recoverCollaborationGrants()).toBe(1);
      expect(inbox.getCollaboration(a.id)?.state).toBe("unknown");
      expect(inbox.getCollaboration(a.id)?.result).toBe("authorized result");
      expect(inbox.listCollaborationResults()).toHaveLength(0);
    }finally{db.close();}
  });
  test("real host collaboration authenticates two app identities, restricts target input and only acknowledges when original Main consumes",async()=>{
    const temp=mkdtempSync(join(tmpdir(),"mori-collaboration-fixture-"));
    const channelId=DEFAULT_FEISHU_CHANNEL_ID;
    const instances=new Map<string,ManagedAssistantInstance>();
    const hosts:OperatorHost[]=[];
    const observed:{body:string,target:string}[]=[];
    const outcomes:string[]=[];
    const errors:unknown[]=[];
    let mainStarted=false, mainCount=0, targetRuns=0, finishMain!:()=>void;
    let allowMain=new Promise<void>(r=>finishMain=r);
    let release=finishMain;
    const adapters=new Map<string,Parameters<MoriCollaborationBus["registerCollaborationAdapter"]>[2]>();
    const deliveries=new Set<string>();
    const bus:MoriCollaborationBus={
      registerCollaborationAdapter:(source,target,adapter)=>{const id=source+":"+target;adapters.set(id,adapter);return()=>{adapters.delete(id);};},
      dispatchCollaboration:async(source,target,input)=>{
        const adapter=adapters.get(source+":"+target)!;
        const id=source+":"+target+":"+input.actionKey;
        const command={...input,assistantId:source+":"+target,from:{kind:"assistant",id:source},to:{kind:"assistant",id:target}};
        if(!adapter.authorize(command))throw Error("coordinator refused command");
        if(deliveries.has(id))return {busMessageId:id,state:"accepted"};
        deliveries.add(id);
        const ack=await adapter.deliver(command,{busMessageId:id});
        return {busMessageId:id,state:ack.state};
      },
      recordEndpointReceipt:(_owner,id,ack)=>{outcomes.push(id+":"+ack.state);return {busMessageId:id,state:ack.state};},
    };
    const coordinator=new MoriCollaborationCoordinator(id=>instances.get(id),bus,e=>errors.push(e));
    const settings=(name:string)=>({name,enabled:true,groupPeerCollaboration:{enabled:true,maxHops:2}});
    async function setup(id:string,name:string,user:string){
      const adapter:IMChannelAdapter={id:channelId,platform:"feishu",capabilities:FEISHU_CAPABILITIES,
        start:async()=>{},stop:async()=>{},getStatus:()=>({channelId,platform:"feishu",state:"connected"}),
        sendText:async()=>{throw Error("collaboration must not send to external IM");}};
      const operator=new OperatorHost({assistantId:id,assistantKind:"work",dbPath:join(temp,id+".sqlite"),dataDir:temp,
        desktopProjects:()=>[],secretCodec:{isAvailable:()=>true,encrypt:v=>v,decrypt:v=>v},
        broadcastChanged:()=>{},createFeishuAdapter:()=>adapter,onAcceptedBatch:async()=>{}});
      hosts.push(operator);
      await operator.saveFeishuChannel({config:{appId:id,domain:"feishu",processingMode:"active",
        groupScopeMode:"allowlist",allowedChatIds:["shared-group"],groupRequireMention:true,directMessageMode:"owner_only"},appSecret:"fixture"});
      await operator.toggleChannel({channelId,enabled:true});
      operator.store.upsertSyncedMembers(channelId,"feishu",[{platformUserId:user,unionId:"same-human",tenantKey:"same-tenant",
        rawName:"共同请求人",isExternalTenant:false,sourceChatIds:["shared-group"]}]);
      const principal=operator.bindOwnerIdentity({channelId,platformUserId:user});
      const service={settings:settings(name),
        resolveOrCreateImSession:async()=>"original-main-thread",
        send:async(body:string,_source:string,_id:string,_images:unknown,options:{topicId:string;targetThreadId:string})=>{
          expect(id).toBe("source");mainStarted=true;mainCount++;
          expect(options.targetThreadId).toBe("original-main-thread");
          expect(body).toContain("已授权协作返回材料");
          expect(body).toContain("公开结论 42");
          await allowMain;
        },
        prepareColleagueSession:async()=>({settings:{},current:()=>true,create:async(config:{
          tools:unknown[];onText:(id:string,text:string,final:boolean)=>void;callTool:()=>Promise<never>})=>{
          expect(config.tools).toEqual([]);
          await expect(config.callTool()).rejects.toThrow(/未授权/);
          return {openThread:async()=>{},close:async()=>{},send:async(body:string)=>{
            targetRuns++;observed.push({body,target:id});config.onText("answer","公开结论 42",true);
          }};
        }}),
      };
      instances.set(id,{id,kind:"work",operator,service} as unknown as ManagedAssistantInstance);
      return {operator,principal};
    }
    const waitUntil=async (check:()=>boolean)=>{
      for(let i=0;i<200&&!check();i++)await new Promise(r=>setTimeout(r,3));
      expect(check()).toBe(true);
    };
    try{
      const source=await setup("source","协同甲","app-a-human");
      await setup("target","协同乙","app-b-human");
      const message:NormalizedInboundMessage={platform:"feishu",channelId,platformEventId:"original-event",
        platformMessageId:"original-message",senderType:"user",senderPlatformId:"app-a-human",mentionedBot:true,
        text:"请协同乙协作核对公开数字 42",attachments:[],occurredAt:new Date().toISOString(),
        rawMeta:{eventTenantKey:"same-tenant"},address:{platform:"feishu",channelId,chatId:"shared-group",chatType:"group",threadKey:"main"}};
      const auth=source.operator.topicAuthority(message,source.principal);
      const root=source.operator.store.stageInbound(message,{platform:"feishu",channelId,tenantKey:"same-tenant",
        targetId:"source",sourceId:message.platformMessageId,scopeId:auth.scopeId,principalId:auth.principalId,authorityVersion:auth.authorityVersion});
      const topic=source.operator.store.topics.createTopic({scopeId:auth.scopeId,title:"公开核对",summary:"不可出域的主助理私有摘要",auth});
      const item=source.operator.store.createTopicWorkItem({topicId:topic.id,title:"核对",objective:"内部不共享目标",
        auth,sourceKey:root.key,actionKey:"item"});
      const request={targetAssistantId:"target",topicId:topic.id,itemId:item.id,objective:"私有目标不得复制",sourceKey:root.key,
        actionKey:"delegation-1",materialSummary:"公开数字 42"};
      await expect(coordinator.request("source",{...request,materialSummary:"私人材料"},auth)).rejects.toThrow(/共享范围/);
      expect(targetRuns).toBe(0);
      await coordinator.request("source",request,auth);
      await waitUntil(()=>mainStarted);
      expect(observed).toHaveLength(1);
      expect(observed[0]!.body).toContain("公开数字 42");
      expect(observed[0]!.body).not.toContain("私有目标");
      expect(observed[0]!.body).not.toContain("私有摘要");
      expect(outcomes.some(r=>r.endsWith("delegation-1:result:consumed"))).toBe(false);
      await coordinator.request("source",request,auth);
      expect(targetRuns).toBe(1);
      expect(mainCount).toBe(1);
      release();
      await waitUntil(()=>outcomes.some(r=>r.endsWith("delegation-1:result:consumed")));
      expect(errors).toHaveLength(0);
      const next={...request,actionKey:"delegation-2"};
      mainStarted=false;allowMain=new Promise<void>(r=>finishMain=r);release=finishMain;
      await coordinator.request("source",next,auth);
      await waitUntil(()=>mainStarted);
      source.operator.unbindOwnerIdentity({channelId,platformUserId:message.senderPlatformId});
      release();
      await waitUntil(()=>outcomes.some(r=>r.endsWith("delegation-2:result:unknown")));
      expect(outcomes.some(r=>r.endsWith("delegation-2:result:consumed"))).toBe(false);
      expect(targetRuns).toBe(2);expect(mainCount).toBe(2);
    }finally{release();coordinator.close();await Promise.all(hosts.map(host=>host.close()));rmSync(temp,{recursive:true,force:true});}
  });
  test("JEV only returns related/urgent/correction/risk hints; fallback cannot decide an action",async()=>{
    const route={kind:"system_one",modelId:"jev-test",provider:{baseUrl:"https://example.invalid",requestPath:"",version:"v1",apiKey:"test"}} as TriageModelRoute;
    const captured:string[]=[];
    const result=await classifyJevMessage({route,text:"等等先别发",fetcher:(async(url,init)=>{
      captured.push(String(url),String(init?.body));
      return Response.json({answers:{related:{type:"noul",noul:0.96},urgent:{type:"noul",noul:0.9},correction:{type:"noul",noul:0.98},risk:{type:"noul",noul:0.02}}});
    }) as typeof fetch});
    expect(result).toEqual({status:"classified",related:0.96,urgent:0.9,correction:0.98,risk:0.02});
    expect(captured.join(" ")).toContain("/systemone");
    expect(captured.join(" ")).not.toContain("target_project");
    expect(captured.join(" ")).not.toContain("target_thread");
    expect((await classifyJevMessage({text:"普通请求"})).status).toBe("unavailable");
  });
  test("attention accepts its longer explicit budgets while lightweight urgency retains its own limits",async()=>{
    const route={kind:"system_one",modelId:"jev-test",provider:{baseUrl:"https://example.invalid",requestPath:"",version:"v1",apiKey:"test"}} as TriageModelRoute;
    const nativeTimeout=AbortSignal.timeout.bind(AbortSignal), budgets:number[]=[];
    const spy=spyOn(AbortSignal,"timeout").mockImplementation(ms=>{budgets.push(ms);return nativeTimeout(ms);});
    const fetcher=(async(_url,init)=>{
      expect(init?.signal).toBeDefined();
      return Response.json({answers:{
        attention:{type:"choice",choice:"engage",confidence:0.95,probabilities:{engage:0.95,ignore:0.05}},
        related:{type:"noul",noul:0.95},urgent:{type:"noul",noul:0.9},
        correction:{type:"noul",noul:0.8},risk:{type:"noul",noul:0.02},
      }});
    }) as typeof fetch;
    try{
      const attention={route,text:"测试",senderRole:"owner",fetcher};
      expect((await classifyJevAttention(attention)).status).toBe("classified");
      expect((await classifyJevAttention({...attention,timeoutMs:1234})).status).toBe("classified");
      expect((await classifyJevAttention({...attention,timeoutMs:15_000})).status).toBe("classified");
      expect((await classifyJevAttention({...attention,timeoutMs:50_000})).status).toBe("classified");
      expect((await classifyJevMessage({route,text:"测试",fetcher})).status).toBe("classified");
      expect((await classifyJevMessage({route,text:"测试",fetcher,timeoutMs:2400})).status).toBe("classified");
      expect((await classifyJevMessage({route,text:"测试",fetcher,timeoutMs:15_000})).status).toBe("classified");
      expect(budgets).toEqual([10_000,1234,15_000,15_000,1800,2400,5000]);
    }finally{spy.mockRestore();}
  });
  test("exact quoted hold fences an active not-yet-sent effect and does not stop another scope",async()=>{
    const temp=mkdtempSync(join(tmpdir(),"mori-send-hold-"));
    const channelId=DEFAULT_FEISHU_CHANNEL_ID;
    let handlers:IMChannelHandlers|undefined, release!:()=>void, entered!:()=>void;
    const gate=new Promise<void>(r=>release=r), rateWait=new Promise<void>(r=>entered=r);
    const actual:string[]=[];
    const adapter:IMChannelAdapter={id:channelId,platform:"feishu",capabilities:FEISHU_CAPABILITIES,
      start:async h=>{handlers=h;},stop:async()=>{},getStatus:()=>({channelId,platform:"feishu",state:"connected"}),
      sendText:async(address,text,options)=>{
        if(text==="held payload"){entered();await gate;}
        options?.assertBeforeSend?.();
        actual.push(text);return {messageId:"receipt-"+actual.length};
      }};
    const host=new OperatorHost({assistantId:"test-assistant",assistantKind:"work",dbPath:join(temp,"operator.db"),
      dataDir:temp,desktopProjects:()=>[],secretCodec:{isAvailable:()=>true,encrypt:s=>s,decrypt:s=>s},
      broadcastChanged:()=>{},createFeishuAdapter:()=>adapter,onAcceptedBatch:async()=>{}});
    const original:NormalizedInboundMessage={platform:"feishu",channelId,platformEventId:"root-event",platformMessageId:"root-message",
      senderType:"user",senderPlatformId:"verified-owner",mentionedBot:true,text:"请发送报告",attachments:[],occurredAt:new Date().toISOString(),
      rawMeta:{},address:{platform:"feishu",channelId,chatId:"group-a",chatType:"group",threadKey:"main",replyToMessageId:"root-message"}};
    const other={...original,platformEventId:"other-event",platformMessageId:"other-root",address:{...original.address,chatId:"group-b",replyToMessageId:"other-root"}};
    const meta=(m:NormalizedInboundMessage)=>({platform:"feishu" as const,channelId,chatId:m.address.chatId,chatType:m.address.chatType,
      platformMessageId:m.platformMessageId,senderPlatformId:m.senderPlatformId,inThread:false});
    const send=(m:NormalizedInboundMessage,text:string)=>{
      const auth=host.topicAuthority(m,host.store.findPrincipalByIdentity(channelId,"verified-owner")!);
      return host.executeMoriImTool("mori_im_send_message",{channelId,chatId:m.address.chatId,chatType:m.address.chatType,
        replyToMessageId:m.platformMessageId,text},meta(m),auth);
    };
    try{
      await host.saveFeishuChannel({config:{appId:"fixture",domain:"feishu",processingMode:"active",
        groupScopeMode:"allowlist",allowedChatIds:["group-a","group-b"],directMessageMode:"owner_only",groupRequireMention:true},appSecret:"fixture"});
      host.bindOwnerIdentity({channelId,platformUserId:"verified-owner"});
      await host.toggleChannel({channelId,enabled:true});
      await handlers!.onMessage(original);await handlers!.onMessage(other);
      const running=send(original,"held payload");void running.catch(()=>{});
      await rateWait;
      // A different audience and an unquoted phrase cannot acquire the root hold.
      const hold={...original,platformEventId:"hold-1",platformMessageId:"hold-message",mentionedBot:false,text:"先别发送",
        rawMeta:{parentId:original.platformMessageId}};
      await handlers!.onMessage({...hold,platformEventId:"wrong-event",platformMessageId:"wrong-message",address:other.address});
      await handlers!.onMessage({...hold,platformEventId:"ambiguous-event",platformMessageId:"ambiguous-message",rawMeta:{}});
      const principal=host.store.findPrincipalByIdentity(channelId,"verified-owner")!;
      const auth=host.topicAuthority(original,principal);
      expect(host.store.inbox.outboundHeld(auth.scopeId,auth.principalId,original.platformMessageId)).toBe(false);
      await handlers!.onMessage(hold);
      expect(host.store.inbox.outboundHeld(auth.scopeId,auth.principalId,original.platformMessageId)).toBe(true);
      const otherReceipt=await send(other,"safe other scope") as {messageId:string};
      expect(otherReceipt.messageId).toBe("receipt-1");
      release();
      await expect(running).rejects.toThrow(/暂停/);
      await expect(send(original,"different attempt")).rejects.toThrow(/暂停/);
      expect(actual).toEqual(["safe other scope"]);
      const records=host.store.listOutboxByStatus(["failed","unknown","sent"]);
      expect(records.some(r=>r.payload.text==="held payload"&&r.status==="failed")).toBe(true);
      expect(records.some(r=>r.payload.text==="safe other scope"&&r.status==="sent")).toBe(true);
    }finally{release();await host.close();rmSync(temp,{recursive:true,force:true});}
  });
  test("all app adapters share a destination rate budget",async()=>{
    const delayed:number[]=[];
    const limit=new SharedFeishuSendLimit(()=>1000,async ms=>{delayed.push(ms);});
    await Promise.all(Array.from({length:7},()=>limit.acquire("same-group")));
    expect(delayed).toEqual([205,410,615,820,1025,1230]);
    await limit.acquire("another-group");
    expect(delayed).toHaveLength(6);
  });
});

describe("v3 original-address Outbox",()=>{
  test("hold after an ambiguous prior platform effect preserves unknown and cannot retry",async()=>{
    const store=new OperatorStore(":memory:",{isAvailable:()=>true,encrypt:s=>s,decrypt:s=>s});
    let now=Date.now()+200,held=false,effects=0;
    const registry=new IMChannelRegistry({onMessage:async()=>{},onCardAction:async()=>({}),onStatusChanged:()=>{}});
    registry.register({id:"app",platform:"feishu",capabilities:FEISHU_CAPABILITIES,start:async()=>{},stop:async()=>{},
      getStatus:()=>({channelId:"app",platform:"feishu",state:"connected"}),sendText:async()=>{effects++;throw Error("response lost after transport");}});
    const worker=new OperatorOutboxWorker({store,registry,now:()=>now,authorizeSend:()=>held?"用户已暂停":true});
    try{
      const record=store.enqueueOutbox({channelId:"app",opType:"send_message",intentKey:"original-action",payload:{text:"result",
        address:{channelId:"app",platform:"feishu",chatId:"group",chatType:"group",threadKey:"main",replyToMessageId:"root"}},nextAttemptAt:new Date(now).toISOString()});
      await worker.deliverIntent(record.id);
      expect(store.getOutboxRecord(record.id)?.status).toBe("pending");expect(effects).toBe(1);
      held=true;now+=100000;
      await worker.deliverIntent(record.id);
      expect(store.getOutboxRecord(record.id)?.status).toBe("unknown");expect(effects).toBe(1);
      await worker.deliverIntent(record.id);expect(effects).toBe(1);
    }finally{worker.stop();store.close();}
  });
  test("ambiguous first reply reuses same UUID and intent; after expiry stays unknown, never widens scope",async()=>{
    const temp=mkdtempSync(join(tmpdir(),"mori-ingress-fixture-"));
    const store=new OperatorStore(join(temp,"operator.db"),{isAvailable:()=>true,encrypt:s=>s,decrypt:s=>s});
    const calls:{opts?:OutboundSendOptions;reply?:string;chat:string}[]=[];
    let effects=0,fail=true;
    const registry=new IMChannelRegistry({onMessage:async()=>{},onCardAction:async()=>({}),onStatusChanged:()=>{}});
    const seen=new Set<string>();
    const adapter:IMChannelAdapter={id:"app",platform:"feishu",capabilities:FEISHU_CAPABILITIES,
      start:async()=>{},stop:async()=>{},getStatus:()=>({channelId:"app",platform:"feishu",state:"connected"}),
      sendText:async(address,text,opts)=>{
        calls.push({opts,reply:address.replyToMessageId,chat:address.chatId});
        const uuid=opts!.deliveryUuid!;if(!seen.has(uuid)){effects++;seen.add(uuid);}
        if(fail)throw new Error("fixture lost response after platform accepted");
        return {messageId:"real-platform-receipt"};
      }
    };
    registry.register(adapter);
    let now=Date.now()+100;
    const worker=new OperatorOutboxWorker({store,registry,now:()=>now,baseBackoffMs:1000,maxAttempts:6});
    const address={channelId:"app",platform:"feishu",chatType:"group",chatId:"group",threadKey:"thread-a",inThread:true,replyToMessageId:"original-a"};
    try{
      const input={channelId:"app",opType:"send_message" as const,intentKey:"stable-original-subscription",payload:{address,text:"result",opts:{replyInThread:true}},nextAttemptAt:new Date(now).toISOString()};
      const receipt=store.enqueueOutbox(input);
      expect(store.enqueueOutbox(input).id).toBe(receipt.id);
      await worker.deliverIntent(receipt.id);
      expect(store.getOutboxRecord(receipt.id)?.status).toBe("pending");
      expect(effects).toBe(1);
      fail=false;now+=5000;
      await worker.deliverIntent(receipt.id);
      expect(store.getOutboxRecord(receipt.id)?.messageId).toBe("real-platform-receipt");
      expect(calls[0]?.opts?.deliveryUuid).toBe(calls[1]?.opts?.deliveryUuid);
      expect(calls.every(c=>c.reply==="original-a"&&c.chat==="group"&&c.opts?.replyInThread)).toBe(true);
      expect(effects).toBe(1);
      fail=true;
      const second=store.enqueueOutbox({...input,intentKey:"next-occurrence",nextAttemptAt:new Date(now).toISOString()});
      await worker.deliverIntent(second.id);
      now+=3600_001;
      await worker.deliverIntent(second.id);
      expect(store.getOutboxRecord(second.id)?.status).toBe("unknown");
      expect(calls).toHaveLength(3);
    }finally{worker.stop();store.close();rmSync(temp,{recursive:true,force:true});}
  });
});
