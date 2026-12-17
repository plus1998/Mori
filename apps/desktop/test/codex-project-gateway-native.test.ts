import { test } from "bun:test";
import os from "node:os";
import path from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import {spawn} from "node:child_process";
import assert from "node:assert/strict";
import {CodexProjectTurnAuthority} from "../src/main/codex-project-subagents";
import {proveTrackedNativeCodexRosterReleased} from "../src/main/codex-runtime-run";
import {createProjectSubagentTurnGate} from "../src/main/project-subagent-turn-gate";
import {CodexAppServerClient,CodexAppServerDriver,syncOrchestrationAgentsToCodexRoles,syncEcoCodexHooks,buildCodexModelProviderSlug,buildCodexGatewayModelAlias} from "@eco/runtime";
import {buildCodexGatewayProviderTomlLines} from "../../../packages/runtime/src/codex-config-sync";
import {createBuiltInAgentTemplates} from "../src/shared/agent-orchestration";
import {parseCodexTurnMetadataHeader} from "@eco/gateway";
import {createGatewayFetchHandler} from "@eco/gateway";
import {startEcoSdkBridge} from "../src/main/eco-sdk-bridge";
import {resolveChatGptGatewayAccountId} from "../src/main/chatgpt-gateway-account";
import {resolveCodexGatewayUsageBilling} from "../src/main/codex-gateway-usage-billing";
import {resolveCandidateModelRequestRoute} from "../src/main/candidate-model-request-route";
import {resolveCodexThreadAttribution} from "../src/main/codex-thread-map";
import {dequeueCodexSpawnPayloadMatchingSync} from "../../../packages/runtime/src/codex-spawn-role-queue";
import {CODEX_PROJECT_GATEWAY_HEADER, CodexProjectGatewayRoutes} from "../src/main/codex-project-gateway-routes";
import {projectSubagentDefinitions, projectSubagentEndpointFingerprint} from "../src/main/project-subagent-runtime";

// Explicit integration suite: uses only synthetic data, loopback, the shipped Bridge and the pinned Codex binary.
const cases = [
  ["v1", "api-api", "same-name"], ["v2", "api-api", "auto"],
  ["v1", "oauth-oauth", "same-name"], ["v2", "oauth-oauth", "same-name"],
  ["v1", "oauth-api", "direct"], ["v2", "oauth-api", "direct"],
  ["v2", "oauth-oauth", "forbidden"], ["v2", "oauth-api", "reject-encrypted"],
  ["v2", "api-api", "manual"],
  ["v1", "api-chat", "tool-roundtrip"],
  ["v1", "chat-api", "retire"],
  ["v2", "api-chat", "opaque"],
  ["v1", "api-chat", "compact-blocked"],
  ["v1", "api-api", "parent-first"],
  ["v2", "api-api", "parent-first"],
  ["v1", "oauth-oauth", "parent-first"],
  ["v2", "oauth-api", "parent-first"],
  ["v2", "api-api", "same-name", "default"], ["v2", "api-api", "same-name", "explorer"],
  ["v2", "api-api", "same-name", "worker"],
  ["v1", "api-api", "same-name", "default"], ["v1", "api-api", "same-name", "explorer"],
  ["v1", "api-api", "same-name", "worker"],
  ["v1", "api-api", "same-name", "default", "implicit-role"],
  ["v2", "api-api", "same-name", "default", "implicit-role"],
] as const;
for (const [version, route, mode, nativeRole, agentTypeInput] of cases) {
  test.skipIf(process.env.ECO_CODEX_REAL_APP_SERVER_TEST !== "1")(
    "native Codex binding " + [version, route, mode, nativeRole, agentTypeInput].filter(Boolean).join(" / "),
    async () => {
      const v2=version==="v2", model=v2?'gpt-6.2-sol':'gpt-5.2-codex';
      const d=realpathSync(mkdtempSync(path.join(os.tmpdir(),"mori-codex-routed-subagents-"))), cx=d+"/cx", ws=d+"/ws", home=d+"/home";
      for(const dir of [cx,ws,home])mkdirSync(dir);
      const rootOAuth=route.startsWith("oauth"), oauth=route.endsWith("-oauth"), authA=rootOAuth?"oauth-A":"api-A", authB=oauth?"oauth-B":"api-B";
      const parentChat = route.startsWith("chat-"), childChat = route.endsWith("-chat");
      const parentApiCompat = parentChat ? "openai_chat_completions" : "openai_responses";
      const childApiCompat = childChat ? "openai_chat_completions" : "openai_responses";
      const parentEffort = "medium";
      const childEffort = mode === "reject-encrypted" || mode === "manual" || childChat ? null : oauth ? "low" : "high";
      const toolPath = path.join(ws, "read-only-fixture.png");
      // Mathematically tiny 1x1 PNG, no local user data.
      writeFileSync(toolPath, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAEElEQVR4nGP4z8AAQQxYWACPjgj4kWPEuQAAAABJRU5ErkJggg==", "base64"));
      const apiRoot="api-root", oauthId="eco-coding-chatgpt", parentProvider=rootOAuth?oauthId:apiRoot, providerId=oauth?oauthId:"api-child";
      const childModel=mode==="same-name"?model:v2?"gpt-6.1-terra":"gpt-5.1-codex";
      const parentId="cand-02345678-1234-4567-9876-123456789abc", childId="cand-12345678-1234-4567-9876-123456789abc";
      const slug=buildCodexModelProviderSlug(parentProvider), alias=buildCodexGatewayModelAlias(providerId,childModel,childApiCompat,oauth?undefined:childId);
      const mainAlias=buildCodexGatewayModelAlias(parentProvider,model,parentApiCompat,rootOAuth?undefined:parentId);
      const sentinel="CHILD_TASK_SENTINEL", parentMarker="MORI_PARENT_PRIVATE_SENTINEL", messageMarker="MORI_USER_TASK_SENTINEL";
      const templates=createBuiltInAgentTemplates();
      const nativeDefinition=nativeRole && projectSubagentDefinitions(undefined,templates,undefined,"codex")
        .find(def=>def.agentKey===nativeRole && def.source==="codex-native");
      const roleName=nativeRole ?? "Reviewer", roleKey=nativeRole ?? "reviewer";
      const template=nativeDefinition?.template ?? templates.find(t=>t.name==="Reviewer")!;
      if(nativeRole){assert(nativeDefinition);templates.push(template);}else template.prompt=sentinel;
      const role={agentKey:roleKey,templateId:template.id,modelRef:{providerId,modelId:childModel,apiCompat:childApiCompat,...(oauth?{accountId:"oauth-B"}:{candidateModelId:childId})},tools:template.defaultTools,skills:[],mcpServers:[],enabled:true};
      const orch={mainAgent:{...role,agentKey:"main",templateId:"main",modelRef:{providerId:parentProvider,modelId:model,apiCompat:parentApiCompat,...(rootOAuth?{accountId:"oauth-A"}:{candidateModelId:parentId})}},agents:[role],strategy:{kind:"autonomous"}};
      const synced=await syncOrchestrationAgentsToCodexRoles({codexHomeDir:cx,orchestration:orch as any,templates,
        resolveSupportsImageInput: () => true, nativeRoleReasoningEfforts: { [roleKey]: childEffort }});
      const toml = readFileSync(synced.roles[0]!.rolePath, "utf8");
      if (childEffort) assert(toml.includes(`model_reasoning_effort = "${childEffort}"`));
      else assert(!toml.includes("model_reasoning_effort"));
      if(nativeRole){
        assert.deepEqual(synced.roles.map(role=>role.roleId),[nativeRole]);
        assert(!readFileSync(synced.roles[0]!.rolePath,"utf8").includes("developer_instructions ="));
      }
      const compat=await syncEcoCodexHooks({codexHomeDir:cx,enableSpawnAgent:true});
      const authority = new CodexProjectTurnAuthority(), gateResources=await authority.prepare(cx,synced.roles);
      let n=0,pn=0,cn=0,threadId="",childDone="",parGot=false,parLeak=false,compactTarget="",compactDone="",childCompacts=0,parentCompacts=0;
      let parentTerminated = false, childFetchedAfterParent = false, dormant = false;
      const nativeErrors: string[] = [];
      let parentDrain: ReturnType<ReturnType<CodexProjectGatewayRoutes["begin"]>["finishParent"]> | undefined;

      function send(items:any[],model:string){
       const now=++n;
       const inflate=items.some((i:any)=>i.id==="fc_child");
       const base={id:"resp_"+now,model,object:"response"};
       const events=[{type:"response.created",response:{...base,status:"in_progress",output:[]}},...items.map((item,output_index)=>({type:"response.output_item.done",output_index,item})),{type:"response.completed",response:{...base,status:"completed",output:items,usage:{input_tokens:inflate?56000:10,output_tokens:3,total_tokens:inflate?56003:13}}}];
       return new Response(events.map((x,i)=>"event: "+x.type+"\ndata: "+JSON.stringify({...x,sequence_number:i})+"\n\n").join(""),{headers:{"content-type":"text/event-stream"}});
      }
      const sendChat = (upstreamModel: string, output: string | { name: string; args: string; callId: string },
        inflate = false) => {
        const base = { id: "chatcmpl-fixture-" + ++n, object: "chat.completion.chunk", model: upstreamModel,
          created: 1, choices: [] };
        const delta = typeof output === "string" ? { content: output } : {
          tool_calls: [{ index: 0, id: output.callId, type: "function",
            function: { name: output.name, arguments: output.args } }],
        };
        const input = inflate ? 56000 : 10;
        const chunks = [{ ...base, choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }] },
          { ...base, choices: [{ index: 0, delta: {}, finish_reason: typeof output === "string" ? "stop" : "tool_calls" }],
            usage: { prompt_tokens: input, completion_tokens: 3, total_tokens: input + 3 } }];
        return new Response(chunks.map(chunk => "data: " + JSON.stringify(chunk) + "\n\n").join("") +
          "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
      };
      const initHeaders=(h:Headers)=>({auth:h.get("authorization")?.replace(/^Bearer mock-/,""),account:h.get("chatgpt-account-id")??h.get("x-openai-account-id"),meta:parseCodexTurnMetadataHeader(h)});
      const msg=(text:string)=>({type:"message",id:"m"+n,role:"assistant",status:"completed",content:[{type:"output_text",text,annotations:[]}]});
      const serve=async(req:Request,endpoint:string)=>{
       const url=new URL(req.url), h=req.headers;
       if(req.method!=="POST"||(!url.pathname.endsWith("/responses")&&!url.pathname.endsWith("/chat/completions"))){

         if(url.pathname.endsWith("/models"))return Response.json({models:[]});

         return new Response("fixture control route",{status:h.get("upgrade")?426:404});
       }
       const raw=new Uint8Array(await req.arrayBuffer()), text=new TextDecoder().decode(h.get("content-encoding")==="zstd"?Bun.zstdDecompressSync(raw):raw); const body=JSON.parse(text);
       const isChild=Boolean(parseCodexTurnMetadataHeader(h)?.parentThreadId)||endpoint==="child-provider";
       if (url.pathname.endsWith("/chat/completions")) {
         const tool = (suffix: string) => body.tools.find((t: any) => t.function.name.endsWith(suffix))?.function.name ?? suffix;
         if (isChild) {
           if (++cn === 1) {
             return sendChat(body.model, { name: tool("view_image"), args: JSON.stringify({ path: toolPath }),
               callId: "chat-child-tool" }, mode === "compact-blocked");
           }
           return sendChat(body.model, "CHILD_RESULT_OK");
         }
         parGot ||= text.includes("CHILD_RESULT_OK");
         if (dormant) return sendChat(body.model, "PLAIN_TURN_OK");
         if (pn++ === 0) return sendChat(body.model, { name: tool("spawn_agent"), callId: "chat-spawn", args: JSON.stringify({
           agent_type: roleKey, task_name: "check", message: messageMarker, fork_turns: "all",
         }) });
         if (pn === 2) {
           const latest = body.messages.filter((message: any) => message.role === "tool").at(-1);
           const child = JSON.parse(latest.content);
           return sendChat(body.model, { name: tool("wait_agent"), callId: "chat-wait",
             args: JSON.stringify({ targets: [child.agent_id], timeout_ms: 10000 }) });
         }
         return sendChat(body.model, "PARENT_RESULT_OK");
       }
       if(body.input.some((i:any)=>i.type==="compaction_trigger")){
         if(isChild)childCompacts++;else parentCompacts++;
         return send([{type:"compaction",id:"cmp_"+n,encrypted_content:isChild?"COMPACT_B":"COMPACT_A"}],body.model);
       }
       if(!isChild){parGot=parGot||text.includes("CHILD_RESULT_OK");parLeak=parLeak||text.includes("ENC_CHILD_FIXTURE");}

       if(isChild){cn++;
          childFetchedAfterParent ||= parentTerminated;
          if(mode==="parent-first"&&cn===1){
             return send([{type:"function_call",name:"no_such_fixture_tool",id:"fixture_child_call",
               call_id:"fixture_child_call",arguments:"{}",status:"completed"}],body.model);
          }
          if(mode==="auto"&&cn===1){
             return send([{type:"reasoning",id:"rs_ca",summary:[],encrypted_content:"ENC_CHILD_FIXTURE"},{type:"function_call",name:"view_image",id:"fc_child",call_id:"child-read-fixture",arguments:JSON.stringify({path:toolPath}),status:"completed"}],body.model);
          }

          if(mode==="forbidden")return Response.json({error:{message:"fixture provider refused",code:"model_not_authorized",type:"invalid_request_error"}},{status:403});
          if(mode==="reject-encrypted"&&text.includes('"type":"encrypted_content"'))return Response.json({error:{message:"fixture does not support opaque agent_message",code:"unsupported_item",type:"invalid_request_error"}},{status:400});
          return send([{type:"reasoning",id:"rs_c"+n,summary:[],encrypted_content:"ENC_CHILD_FIXTURE"},msg("CHILD_RESULT_OK")],body.model);
       }
       if(pn++===0){
         return send([{type:"reasoning",id:"rs_0",summary:[],encrypted_content:"ENC_PARENT_FIXTURE"},{type:"function_call",name:"spawn_agent",namespace:v2?"collaboration":"multi_agent_v1",id:"fc0",call_id:"call_0",arguments:JSON.stringify({...(agentTypeInput === "implicit-role" ? {} : {agent_type:roleKey}),task_name:"check",message:messageMarker,fork_turns:"all"}),status:"completed"}],body.model);
       }
       if(pn===2 && mode!=="parent-first"){
         const info=JSON.parse(body.input.filter((i:any)=>i.type==="function_call_output").at(-1).output);
         const args=v2?{timeout_ms:10000}:{targets:[info.agent_id],timeout_ms:10000};
         return send([{type:"function_call",name:"wait_agent",namespace:v2?"collaboration":"multi_agent_v1",id:"fc_1",call_id:"call_1",arguments:JSON.stringify(args),status:"completed"}],body.model)
       }
       return send([msg("PARENT_RESULT_OK")],body.model);
      };
      const login=Bun.serve({hostname:"127.0.0.1",port:0,fetch:r=>serve(r,"main-provider")});
      const childProvider=Bun.serve({hostname:"127.0.0.1",port:0,fetch:r=>serve(r,"child-provider")});
      const rootUrl="http://127.0.0.1:"+login.port, childUrl="http://127.0.0.1:"+childProvider.port;
      const bindings=new Map<string,any>(); const hostTurns = new Set<string>();
      const threadMap:any={getEcoThreadId:(id:string)=>id===threadId?"mori-1":undefined,getThreadAttribution:(id:string)=>bindings.get(id)};
      const attribution=(id:string)=>resolveCodexThreadAttribution(threadMap,id);
      const getThread=(id:string)=>id==="mori-1"?{runtimeConfig:{orchestrationSelection:{mainModel:orch.mainAgent.modelRef},resolvedOrchestrationSnapshot:{agents:[role]}}}:undefined;
      const sampleAccountCalls:string[]=[],usages:any[]=[],bills:any[]=[],upstreamCalls:any[]=[];
      const mkApi=(id:string, url:string, model:string, key:string, chat = false)=>({id,name:id,apiCompat:chat?"openai_chat_completions":"openai_responses",defaultModel:model,baseUrl:url,requestPath:"",version:"v1",enabled:true,upstreamKind:chat?"openai-chat":"responses",upstreamModelId:model,models:[model],apiKey:"mock-"+key,authMethod:"api_key"});
      const apiA=mkApi(apiRoot,rootUrl,model,"api-A",parentChat),apiB=mkApi("api-child",childUrl,childModel,"api-B",childChat);
      const oa={...mkApi(oauthId,"https://api.openai.com",model,"none"), apiKey:"",models:[model,childModel],authMethod:"chatgpt_subscription",credentialPoolId:"chatgpt-default"};
      const providers:any=Object.fromEntries([apiA,apiB,oa].map(p=>[p.id,p]));
      const makeCandidate=(p:any,id:string)=>({id,providerId:p.id,modelId:p.upstreamModelId,baseUrl:p.baseUrl,requestPath:"",version:"v1",apiCompat:p.apiCompat,capabilities:["chat"]});
      const candidates:any={[parentId]:makeCandidate(apiA,parentId),[childId]:{
        ...makeCandidate(apiB,childId), codexGatewayReasoningEfforts: ["high"],
      }};
      const routeRegistry=new CodexProjectGatewayRoutes();
      const rootActor={providerId:parentProvider,modelId:model,wireModel:mainAlias,apiCompat:parentApiCompat,...(rootOAuth?{accountId:"oauth-A"}:{candidateId:parentId,endpointFingerprint:projectSubagentEndpointFingerprint(candidates[parentId])})};
      const childActor={providerId,modelId:childModel,wireModel:alias,apiCompat:childApiCompat,childReasoningEffort:childEffort,...(oauth?{accountId:"oauth-B"}:{candidateId:childId,endpointFingerprint:projectSubagentEndpointFingerprint(candidates[childId])})};
      const lease=routeRegistry.begin("mori-1",{revision:1,main:rootActor,agents:{[roleKey]:childActor}});
      const handleRequest=createGatewayFetchHandler({host:"127.0.0.1",port:0,providers:[apiA,apiB,oa] as any,
       resolveCredential:async({request,boundAccountId})=>{
        const selected=resolveChatGptGatewayAccountId(request?.headers,getThread as any,attribution);
        assert.equal(selected,boundAccountId);assert(["oauth-A","oauth-B"].includes(selected));
        sampleAccountCalls.push(selected);return {accessToken:"mock-"+selected,accountId:selected}
       }},async(url,init)=>{
        const target=new URL(String(url)),req=new Request(url,init),text=await req.clone().text(),body=JSON.parse(text),headers=req.headers;
        const auth=initHeaders(headers).auth, isChild=auth===authB;
        assert.equal(target.origin,isChild?(oauth?"https://api.openai.com":childUrl):(rootOAuth?"https://api.openai.com":rootUrl));
        if (!dormant) assert.equal(init?.redirect,"error");
        const items = body.input ?? body.messages;
        assert.equal(target.pathname, (isChild ? childChat : parentChat) ? "/v1/chat/completions" : "/v1/responses");
        assert.equal(headers.get("x-mori-codex-project-route"),null);
        if(isChild){
          assert.equal(auth,authB);assert(!text.includes(parentMarker)&&!text.includes("ENC_PARENT_FIXTURE"));
          for(const header of ["openai-organization","openai-project","x-parent-should-not-pass","x-codex-turn-metadata","x-session-id"])
            assert.equal(headers.get(header),null,header);
          for(const key of ["previous_response_id","conversation","client_metadata","prompt_cache_key","metadata"])
            assert.equal(body[key]??null,null,key);
        }else assert.equal(auth,authA);
        const event={url:String(url),isChild,auth,model:body.model,effort:body.reasoning?.effort ?? body.reasoning_effort,
          hasToolImage: JSON.stringify(items).includes("data:image/png;base64"),
          toolOutput: items.filter((item: any) => item.type === "function_call_output" || item.role === "tool")
            .map((item: any) => item.output ?? item.content),
          types:items.map((i:any)=>i.type),hasTask:text.includes(messageMarker),
          taskEncrypted:JSON.stringify(items).includes('"encrypted_content":"'+messageMarker+'"'),
          hasPrivateChild:text.includes("ENC_CHILD_FIXTURE"),hasChildCompact:text.includes("COMPACT_B")};
        upstreamCalls.push(event);
        // Local simulation: no outbound traffic even when the configured physical origin is official OAuth.
        return serve(req,isChild?"child-provider":"main-provider");
       },()=>{},e=>{
        usages.push(e);
        const bill=resolveCodexGatewayUsageBilling({event:e,resolveThreadAttribution:attribution,resolveParentCodexThreadId:id=>bindings.get(id)?.parentThreadId,resolveRuntimeRoutes:()=>[
         {role:"main",provider:providers[parentProvider],modelId:model,apiCompat:parentApiCompat,...(rootOAuth?{accountId:"oauth-A"}:{candidateModelId:parentId})},
         {role:roleKey,provider:providers[providerId],modelId:childModel,apiCompat:childApiCompat,...(oauth?{accountId:"oauth-B"}:{candidateModelId:childId})}] as any});
        bills.push(bill);
       });
      const seenToken: string[]=[];
      const mux=await startEcoSdkBridge("127.0.0.1",0,{
        gateway:{handleRequest} as any,
        resolveCandidateModel:id=>resolveCandidateModelRequestRoute({getCandidateModel:key=>candidates[key],getProviderWithSecret:id=>providers[id]} as any,id),
        resolveEcoThreadIdFromCodex:id=>attribution(id)?.ecoThreadId,onLog:()=>{},
        admitCodexProjectRoute:input=>{
          if (!dormant) assert.equal(input.token,lease.token);
          seenToken.push(parseCodexTurnMetadataHeader(input.headers)?.parentThreadId?"child":"root");
          return routeRegistry.admit({...input,threads:threadMap,revision:id=>id==="mori-1"?1:undefined,
            matchesHostTurn:(nativeID,turnID)=>nativeID===threadId&&hostTurns.has(turnID),
            matchesOrdinaryMainTurn:(nativeID,turnID, wire)=>nativeID===threadId&&hostTurns.has(turnID)&&wire===mainAlias});
        },
      });
      const loginUrl="http://127.0.0.1:"+mux.port;

      writeFileSync(cx+"/config.toml",[
       'model_provider = '+JSON.stringify(slug),'model_auto_compact_token_limit = 20000','cli_auth_credentials_store = "file"',
       'openai_base_url = "'+loginUrl+'/v1"','chatgpt_base_url = "'+loginUrl+'/backend-api"',
       'check_for_update_on_startup = false','[analytics]','enabled = false','[feedback]','enabled = false',
       ...buildCodexGatewayProviderTomlLines(parentProvider,{gatewayBaseUrl:loginUrl+"/v1",streamIdleTimeoutMs:5000,remoteCompaction:rootOAuth||parentChat||mode==="tool-roundtrip"?"unsupported":"v2"}),

       '[features]','hooks = true','multi_agent = true','multi_agent_v2 = '+String(v2),'[agents]','max_depth = 1','max_threads = 16',compat.trustTomlBlock
      ].join("\n")+"\n");
      const child=spawn(process.env.CODEX_EXECUTABLE ?? path.resolve(import.meta.dir,"../node_modules/.bin/codex"),["app-server","--stdio"],{cwd:ws,env:{PATH:process.env.PATH,HOME:home,USER:"tester",CODEX_HOME:cx,
          HTTP_PROXY:"http://127.0.0.1:1",HTTPS_PROXY:"http://127.0.0.1:1",ALL_PROXY:"http://127.0.0.1:1",
          NO_PROXY:"localhost,127.0.0.1",RUST_LOG:"error"},stdio:["pipe","pipe","pipe"]});
      child.stderr.resume();
      const c=CodexAppServerClient.attachToProcess(child,{timeoutMs:8000});
      lease.setOwner(c);
      let release:(()=>void)|undefined;
      let delayedAttribution: ReturnType<typeof setTimeout> | undefined;
      try{
       await c.initialize();
       const thread:any=await c.request("thread/start",{cwd:ws,modelProvider:slug,model:mainAlias,config:{...synced.threadConfig,
         ...(agentTypeInput === "implicit-role" ? { thread_unload_delay_secs: 0 } : {}),
         model_reasoning_effort: parentEffort, hooks:gateResources.hooks,model_providers:{[slug]:{request_max_retries:0,stream_max_retries:0,http_headers:{[CODEX_PROJECT_GATEWAY_HEADER]:lease.token,"openai-organization":"parent-only","openai-project":"parent-only","x-parent-should-not-pass":"parent-only","x-session-id":"parent-only"}}}}});
       threadId=thread.thread.id; assert.equal(thread.modelProvider,slug);
       await gateResources.verify(c,threadId);
       let success=false,childFinished=false;
       const pendingAttributions = new Set<string>();
       c.addNotificationHandler((method,p:any)=>{
         if(method==="turn/started" && p.threadId===threadId) hostTurns.add(p.turn.id);
         if((method==="turn/started" || method==="turn/completed") && p.threadId && p.turn?.id)
           routeRegistry.noteNativeTurn(c,p.threadId,p.turn.id,method==="turn/completed");
         if(method==="error" || method==="turn/completed") nativeErrors.push(JSON.stringify(p?.error ?? p?.turn?.error ?? null));
         if(method==="turn/completed"){
            if(p.threadId!==threadId)childDone=p.turn.status;
            if(p.threadId===compactTarget)compactDone=p.turn.status;
         }
         const item=p?.item;
         const id=item?.type==="collabAgentToolCall"&&item?.tool==="spawnAgent"?item.receiverThreadIds?.[0]:item?.type==="subAgentActivity"&&item.kind==="started"?item.agentThreadId:undefined;
         if(id&&p.threadId===threadId&&!bindings.has(id)&&!pendingAttributions.has(id)) {
            const payload=dequeueCodexSpawnPayloadMatchingSync(cx,{toolUseId:item.id,sessionId:p.threadId,turnId:p.turnId,projectOnly:true});
            if(!payload?.agentRole)throw Error("Missing role from official hook");
            const record = {parentThreadId:p.threadId,agentRole:payload.agentRole,spawnCallId:item.id};
            const persist = () => {
              bindings.set(id,record);
              routeRegistry.noteChildAttribution(id,record,p.turnId);
            };
            if (mode === "parent-first") {
              pendingAttributions.add(id);
              delayedAttribution = setTimeout(persist, 550);
            } else persist();
         }

         if(method==="turn/completed"){
           if(p.threadId===threadId){
             success=true;
             if(mode==="parent-first"){
               parentTerminated=true;
               release?.();
               parentDrain=lease.finishParent();
             }
           }else childFinished=true;
         }
       });
       const input="请用 SubAgents「"+roleName+"」："+parentMarker;
       const turn:any=await c.request("turn/start",{threadId,input:[{type:"text",text:input}],model:mainAlias,effort:parentEffort,approvalPolicy:"never",sandboxPolicy:{type:"readOnly"}});
       hostTurns.add(turn.turn.id); const gate=createProjectSubagentTurnGate({userText:input,roles:[{roleId:roleKey,names:[roleName],...(nativeDefinition ? {selectionId:nativeDefinition.roleId} : {})}],
         ...(nativeDefinition ? {pickedRoleId:nativeDefinition.roleId} : {})});
       release=authority.bind(threadId,turn.turn.id,gate,undefined,
         (role,callId)=>routeRegistry.recordAuthorizedSpawn({ threadId:"mori-1",parentId:threadId,parentTurnId:turn.turn.id,owner:c,role,callId }));
       routeRegistry.notifyHostEvidence("mori-1");
       for(let j=0;j<220 && !(success&&childFinished);j++)await Bun.sleep(45);
       assert.equal(parLeak,false);
       const expectedBlock=(mode==="forbidden"||mode==="reject-encrypted"&&v2||mode==="opaque"||mode==="compact-blocked");
       assert.equal(parGot,!expectedBlock&&mode!=="parent-first");
       assert.equal(childDone,expectedBlock?"failed":"completed");
       assert.equal(success,true);assert.equal(childFinished,true);
       if(mode==="parent-first") {
         assert(parentDrain);
         assert.equal(await parentDrain,"finished");
         assert.equal(childFetchedAfterParent,true,"the genuine child fetch still runs after the normal parent terminal event");
       }
       assert(seenToken.includes("root")&&seenToken.includes("child"));
       const aRequests=upstreamCalls.filter(x=>!x.isChild), bRequests=upstreamCalls.filter(x=>x.isChild);
       assert(aRequests.every(x=>x.auth===authA&&x.model===model));
       assert.deepEqual(sampleAccountCalls.sort(), upstreamCalls
         .filter(request => request.auth.startsWith("oauth-")).map(request => request.auth).sort());
       assert(bRequests.every(x=>x.auth===authB&&x.model===childModel));
       if(mode==="parent-first") assert(bRequests.length>=2,"the same authorized child can continue its tool flow after its parent finishes");
       if (!parentChat) assert(aRequests.every(req => req.effort === parentEffort), "only child effort may change");
       assert(bRequests.every(req => req.effort === (childEffort ?? undefined)), "the child uses the selected effort or omits it");
       if (mode !== "opaque") {
         assert.equal(bRequests[0].taskEncrypted,v2);if(!v2) assert(bRequests[0].hasTask);
       }
       if (mode === "opaque") {
         assert.equal(bRequests.length, 0);
         assert(nativeErrors.some(error => error.includes("agent_message.encrypted_content")), JSON.stringify(nativeErrors));
       } else if (expectedBlock) assert.equal(bRequests.length,1);
       if (mode === "compact-blocked")
         assert(nativeErrors.some(error => error.includes("does not support Responses compaction")), JSON.stringify(nativeErrors));
       if (mode === "tool-roundtrip") assert(bRequests.some(req => req.toolOutput.length > 0));
       assert.equal(bRequests.some(x=>x.types.includes("compaction_trigger")),mode==="auto"&&!rootOAuth);
       if(mode==="auto"&&!rootOAuth) {
         assert(bRequests.at(-1).hasChildCompact);
         assert(bRequests.some(req => req.hasToolImage), "the real read-only tool returned fixture content: " + JSON.stringify(bRequests.map(req => req.toolOutput)));
       }
       const childBills=bills.filter(b=>b.billingRole===roleKey);
       if(expectedBlock && mode !== "compact-blocked")assert.equal(childBills.length,0);else {
         assert(childBills.length>0);assert(childBills.every(b=>b.status==="resolved"&&b.billingInput.providerId===providerId));
         assert.equal(usages[bills.findIndex(b=>b.billingRole===roleKey)]?.accountId,oauth?"oauth-B":undefined);
       }
       if (agentTypeInput === "implicit-role") {
         const before = await c.request<{thread:{turns:Array<{id:string}>}}>("thread/read",{threadId,includeTurns:true});
         assert(before.thread.turns.length > 0);
         assert(await proveTrackedNativeCodexRosterReleased(c,threadId));
         const after = await c.request<{thread:{status:{type:string};turns:Array<{id:string}>}}>("thread/read",{threadId,includeTurns:true});
         assert.equal(after.thread.status.type,"notLoaded");
         assert.deepEqual(after.thread.turns.map(item=>item.id),before.thread.turns.map(item=>item.id));
       }
       if (mode === "retire") {
         assert.equal(await lease.finishParent(), "finished");
         lease.release();
         assert(routeRegistry.deactivateIfIdle("mori-1"));
         dormant = true;
         let subsequent: any;
         const off = c.addNotificationHandler((method, payload: any) => {
           if (method === "turn/completed" && payload.threadId === threadId) subsequent = payload.turn;
         });
         try {
           const extra: any = await c.request("turn/start", { threadId, input: [{type:"text", text: "Plain follow-up"}], model: mainAlias });
           for (let i=0; i<100 && !subsequent; i++) await Bun.sleep(30);
           assert.equal(subsequent?.id, extra.turn.id);
           assert.equal(subsequent?.status, "completed", JSON.stringify(subsequent?.error));
           assert.equal(cn, bRequests.length);
           assert.equal(upstreamCalls.length, aRequests.length + bRequests.length + 1);
           assert.equal(upstreamCalls.at(-1).auth, authA);
           assert(upstreamCalls.at(-1).url.endsWith("/chat/completions"));
         } finally { off(); }
       }
       if(mode==="manual") {
         compactTarget=threadId;
         await c.request("thread/compact/start",{threadId});
         for(let i=0;i<100&&!compactDone;i++)await Bun.sleep(30);
         assert.equal(compactDone,"completed");
         assert.equal(parentCompacts,1); assert.equal(childCompacts,0);
       }
      }finally{
       if (delayedAttribution) clearTimeout(delayedAttribution);
       release?.();lease.release();authority.close();mux.stop();login.stop(true);childProvider.stop(true);child.kill("SIGTERM");
       rmSync(d,{recursive:true,force:true});
      }
    }, 25_000,
  );
}
