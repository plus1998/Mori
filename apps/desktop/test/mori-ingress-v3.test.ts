import { describe,expect,test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MoriAssistantInbox, type InboxAcceptInput } from "../src/main/mori-assistant-inbox";
import { classifyJevMessage } from "../src/main/mori-jev-classifier";
import { SharedFeishuSendLimit } from "../src/main/feishu-send-limit";
import { OperatorStore } from "../src/main/operator-store";
import { IMChannelRegistry } from "../src/main/im-channel-registry";
import { OperatorOutboxWorker } from "../src/main/operator-outbox-worker";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import type { IMChannelAdapter,OutboundSendOptions } from "../src/shared/im-channel";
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
