import { expect,test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createMoriSdkTestBridge } from "./helpers/mori-sdk-test-bridge";
import { AssistantSdkSession } from "../src/main/mori-assistant-sdk";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import { globalClaudeBridgeBindingRegistry } from "../src/main/claude-bridge-binding";
import { createAssistantSdkBindingFactory } from "../src/main/mori-assistant-sdk-binding";
import type { AssistantSdkGatewayBinding } from "../src/main/mori-assistant-sdk-binding";

const response=(model:string)=>Response.json({id:"completion",object:"chat.completion",model,created:1,
  choices:[{index:0,message:{role:"assistant",content:"verified"},finish_reason:"stop"}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
const chatSse=(model:string)=>new Response("data: "+JSON.stringify({id:"reply",object:"chat.completion.chunk",created:1,model,
  choices:[{index:0,delta:{role:"assistant",content:"ok"},finish_reason:null}]})+"\n\ndata: "+
  JSON.stringify({id:"reply",object:"chat.completion.chunk",created:1,model,
    choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}})+"\n\ndata: [DONE]\n\n",
  {headers:{"Content-Type":"text/event-stream"}});

test("real Gateway rejects unknown, inactive, wrong-model, wrong-face and revoked SDK credentials, pins actual endpoint",async()=>{
  const calls:{model:string;authorization:string|null}[]=[];
  const upstream=Bun.serve({hostname:"127.0.0.1",port:0,async fetch(req){
    const body=await req.json() as {model:string};
    calls.push({model:body.model,authorization:req.headers.get("authorization")});
    return response(body.model);
  }});
  const bridge=await createMoriSdkTestBridge(upstream.url.origin,"openai_chat_completions");
  const baseline=globalClaudeBridgeBindingRegistry.size();
  let first:AssistantSdkGatewayBinding|undefined,second:AssistantSdkGatewayBinding|undefined;
  try{
    const sibling=bridge.store.saveProvider({id:"sibling",name:"Sibling",baseUrl:upstream.url.origin,version:"v1",apiCompat:"openai_chat_completions",
      apiKey:"sibling-upstream-secret",defaultModel:"custom-model",enabled:true});
    const siblingCandidate=bridge.store.saveCandidateModel({providerId:sibling.id,modelId:"custom-model"});
    let active=true,allowed=true;
    first=await bridge.route.openSdkBinding({model:"custom-model",agent:"pi",verify(){if(!allowed)throw new Error("revoked");},active:()=>active});
    second=await createAssistantSdkBindingFactory(bridge.store,sibling.id,bridge.server.url.origin)({model:"custom-model",agent:"pi",verify(){},active:()=>true});
    expect(first.apiKey).not.toBe(second.apiKey);expect(globalClaudeBridgeBindingRegistry.size()).toBe(baseline+2);
    const post=(model:string,key:string,face="chat/completions")=>bridge.handler(new Request(bridge.server.url.origin+"/v1/"+face,{method:"POST",
      headers:{"content-type":"application/json",authorization:"Bearer "+key},body:JSON.stringify({model,messages:[{role:"user",content:"hi"}],max_tokens:8})}));
    expect((await post(first.aliasModelId,"unknown")).status).toBe(401);
    expect((await post(siblingCandidate.id,first.apiKey)).status).toBe(403);
    expect((await post(first.aliasModelId,first.apiKey,"responses")).status).toBe(403);
    expect(calls).toHaveLength(0);
    active=false;expect((await post(first.aliasModelId,first.apiKey)).status).toBe(403);active=true;
    const good=await post(first.aliasModelId,first.apiKey);expect(good.status).toBe(200);await good.text();
    const good2=await post(second.aliasModelId,second.apiKey);expect(good2.status).toBe(200);await good2.text();
    expect(calls).toEqual([{model:"custom-model",authorization:"Bearer test-upstream-secret"},
      {model:"custom-model",authorization:"Bearer sibling-upstream-secret"}]);
    allowed=false;expect((await post(first.aliasModelId,first.apiKey)).status).toBe(403);allowed=true;
    // An edited credential/endpoint no longer authorizes an already-open SDK lease.
    bridge.store.saveProvider({...bridge.provider,apiKey:"rotated-secret"});
    expect((await post(first.aliasModelId,first.apiKey)).status).toBe(403);
    expect(calls).toHaveLength(2);
    const closedCredential=first.apiKey;await first.close();
    expect((await post(bridge.candidate.id,closedCredential)).status).toBe(401);
    expect(globalClaudeBridgeBindingRegistry.getByCredential(closedCredential)).toBeUndefined();
  }finally{await first?.close();await second?.close();bridge.close();upstream.stop(true);}
  expect(globalClaudeBridgeBindingRegistry.size()).toBe(baseline);
});

test("actual Pi main and worker use different registered OpenAI Chat bindings, reuse own session and revoke on close",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mori-sdk-bound-"));
  const calls:string[]=[];
  const upstream=Bun.serve({hostname:"127.0.0.1",port:0,async fetch(req){
    expect(new URL(req.url).pathname).toBe("/v1/chat/completions");
    expect(req.headers.get("authorization")).toBe("Bearer test-upstream-secret");
    const body=await req.json() as {model:string};
    calls.push(body.model);return chatSse(body.model);
  }});
  const bridge=await createMoriSdkTestBridge(upstream.url.origin,"openai_chat_completions");
  const baseline=globalClaudeBridgeBindingRegistry.size();
  const settings={...DEFAULT_MORI_ASSISTANT_SETTINGS,agent:"pi" as const,modelSource:"custom" as const,model:"custom-model",providerId:"custom"};
  let allowed=true;
  const outputs:string[]=[];
  const host=(worker:boolean)=>({worker,cwd:root,tools:[],verifyModelRequest(){if(worker&&!allowed)throw new Error("revoked worker");},
    callTool:async()=>{throw new Error("Unexpected tool");},onActivity(){},onText(_id:string,text:string,final:boolean){if(final)outputs.push(text);}});
  const main=new AssistantSdkSession(host(false),"pi",path.join(root,"main"),bridge.route,()=>{});
  const worker=new AssistantSdkSession(host(true),"pi",path.join(root,"worker"),bridge.route,()=>{});
  try{
    await Promise.all([main.openThread(settings),worker.openThread(settings)]);
    const live=globalClaudeBridgeBindingRegistry.listBindingsForTests().filter(b=>b.routes.some(r=>r.candidateModelId===bridge.candidate.id));
    expect(live).toHaveLength(2);expect(live[0]!.credential).not.toBe(live[1]!.credential);
    await Promise.all([main.send("main",settings),worker.send("worker",settings)]);
    expect(outputs).toEqual(["ok","ok"]);
    await main.send("continuation",settings);
    expect(calls).toEqual(["custom-model","custom-model","custom-model"]);
    expect(globalClaudeBridgeBindingRegistry.size()).toBe(baseline+2);
    allowed=false;await expect(worker.send("denied",settings)).rejects.toThrow("revoked worker");
    expect(calls).toHaveLength(3);
    expect(globalClaudeBridgeBindingRegistry.size()).toBe(baseline+1);
    // Runtime keys are not recorded in the native session/auth/model files.
    const collect=async(dir:string):Promise<string>=>{
      const entries=await fs.readdir(dir,{withFileTypes:true});let all="";
      for(const entry of entries)all+=entry.isDirectory()?await collect(path.join(dir,entry.name)):
        await fs.readFile(path.join(dir,entry.name),"utf8");return all;
    };
    const bytes=await collect(root);
    for(const binding of live)expect(bytes).not.toContain(binding.credential);
    expect(bytes).not.toContain("test-upstream-secret");
    await worker.close();
    await main.close();
    expect(globalClaudeBridgeBindingRegistry.size()).toBe(baseline);
    const failed=new AssistantSdkSession(host(false),"pi",path.join(root,"bad"),bridge.route,()=>{});
    await expect(failed.openThread(settings,"../not-valid.jsonl")).rejects.toThrow("路径无效");
    expect(globalClaudeBridgeBindingRegistry.size()).toBe(baseline);
  }finally{await Promise.allSettled([main.close(),worker.close()]);bridge.close();upstream.stop(true);await fs.rm(root,{recursive:true,force:true});}
});
