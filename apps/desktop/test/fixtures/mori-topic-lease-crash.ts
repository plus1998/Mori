/* Disposable process-boundary fixture. All DBs, credentials and native transport
 * are synthetic. Exits happen at actual service acquire/finally boundaries. */
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs/promises";
import path from "node:path";
import {ConversationStore} from "../../src/main/conversation-store";
import {OperatorStore} from "../../src/main/operator-store";
import {MoriAssistantService} from "../../src/main/mori-assistant-service";
import {MoriAssistantMcp} from "../../src/main/mori-assistant-mcp";
import {McpStore} from "../../src/main/mcp-store";
import {McpHubGateway} from "../../src/main/mcp-hub-gateway";
import {SchedulingStore} from "../../src/main/scheduling-store";
import {createDefaultWorkAssistantSettings} from "../../src/shared/mori-assistant";
import {defaultSubagentAvailability} from "@eco/runtime/subagent-availability";
import type {OpenAIAccountService} from "../../src/main/openai-account-service";
import type {TopicAuthority} from "../../src/shared/mori-topic";

const [rootArg,phase,mode]=process.argv.slice(2);
if(!rootArg||!path.basename(rootArg).startsWith("mori-lease-native-")||!["known","unknown","prestart","normal","legacy"].includes(mode??""))
  throw Error("Requires disposable synthetic lease fixture");
const root=await fs.realpath(rootArg),native=path.join(root,"native.cjs");
if(phase==="first")await fs.writeFile(native,`#!/usr/bin/env node
const fs=require('node:fs'),readline=require('node:readline'),path=require('node:path');
const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');
const epoch=require('node:crypto').randomUUID();
let thread='synthetic-native-'+epoch,turn=0;
readline.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(!m.method||m.method==='initialized')return;
 let result={};
 if(m.method==='model/list')result={data:[{model:'gpt-6-luna'}]};
 if(m.method==='thread/read')result={thread:{id:m.params.threadId,status:{type:'notLoaded'},modelProvider:'openai'}};
 if(m.method==='thread/start'||m.method==='thread/resume'){
  if(m.method==='thread/resume')thread=m.params.threadId;
  if(m.params.config?.mcp_servers?.mori_tasks)send({method:'mcpServer/startupStatus/updated',params:{threadId:thread,name:'mori_tasks',status:'ready'}});
  result={thread:{id:thread}};
 }
 if(m.method==='turn/start'){
   turn++;const text=m.params.input[0].text;
   fs.appendFileSync(path.join(__dirname,'starts.txt'),'start\\n');
   send({id:m.id,result:{turn:{id:'turn-'+turn}}});
   if(text.includes('AUDIT_NATIVE_UNRESOLVED'))return;
   const answer='合成实际完成回执';
   send({method:'item/agentMessage/delta',params:{threadId:thread,itemId:'answer-'+epoch+'-'+turn,delta:answer}});
   send({method:'item/completed',params:{threadId:thread,item:{id:'answer-'+epoch+'-'+turn,type:'agentMessage',text:answer}}});
   send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn-'+turn,status:'completed'}}});return;
 }
 send({id:m.id,result});
});
`,{mode:0o700});
const codec={isAvailable:()=>false,encrypt(){throw Error("offline");},decrypt(){throw Error("offline");}};
const db=new DatabaseSync(path.join(root,"conversation.sqlite"));
const conversations=new ConversationStore(db);conversations.initialize();
const operator=new OperatorStore(path.join(root,"operator.sqlite"),codec,true);
operator.inbox.recoverInterrupted();
const mcpStore=new McpStore(db);mcpStore.initialize();
const schedules=new SchedulingStore(path.join(root,"schedule.sqlite"));
const config=()=>({subagentEnabled:defaultSubagentAvailability(),sessionMode:"agent" as const,bashReviewMode:"auto" as const});
const service=new MoriAssistantService({
  assistantKind:"work",defaultSettings:createDefaultWorkAssistantSettings(),dataDir:root,workspacePath:path.join(root,"workspace"),
  foregroundTimeoutMs:8000,schedules,notifyScheduled:async()=>{throw Error("unexpected schedule");},
  vaultSecretCodec:codec,runGit:async()=>({exitCode:0,stdout:"",stderr:""}),conversations,
  accounts:async()=>({getPendingAccountId:()=>undefined,getSyncStatus:()=>({state:"ok"}),
    listAccounts:async()=>[{id:"fixture",name:"Synthetic",authState:"configured",isLoggedIn:true,proxyMode:"direct"}],
    getAccountProxyConfig:async()=>({mode:"direct"}),
    getExternalChatGptTokens:async()=>({accessToken:"synthetic-not-a-secret",chatgptAccountId:"synthetic-account"})}) as unknown as OpenAIAccountService,
  quotaPools:()=>({codex:{ids:["fixture"]},antigravity:{ids:[]},grok:{ids:[]}}),executable:()=>native,
  resolveSystemProxy:async()=>"DIRECT",invoke:async()=>{throw Error("unexpected external IPC");},
  defaultRuntimeConfig:config,defaultScheduleProfile:()=>({coreKind:"codex",runtimeConfig:config()}),
  modelSettings:()=>({}),manageModels:async()=>{throw Error("unexpected model registry");},customProviders:()=>[],
  prepareCustomProvider:async()=>{throw Error("unexpected provider");},currentProject:()=>undefined,
  skills:{discover:()=>[]},mcp:new MoriAssistantMcp(mcpStore,new McpHubGateway()),
  computerUse:{status:()=>({enabled:false,available:false,actionApprovalMode:"always_ask"}),listTools:async()=>({tools:[]}),
    callTool:async()=>{throw Error("unexpected computer");},viewScreenshot:async()=>({content:[]}),close:()=>{}},
  openThread:async()=>{},changed:()=>{},settingsChanged:async()=>{},
});
Object.assign(service,{topicStore:operator.topics,inbox:operator.inbox,verifyTopicAuthority:()=>true,
  createTopicWorkItem:(input:Parameters<typeof operator.createTopicWorkItem>[0])=>operator.createTopicWorkItem(input)});
await service.initialize();
await service.saveSettings({...service.settings,enabled:true,accountMode:"manual",accountIds:["fixture"]});
const starts=async()=>{try{return (await fs.readFile(path.join(root,"starts.txt"),"utf8")).trim().split("\n").filter(Boolean).length;}catch{return 0;}};
const leases=()=>operator.topics.recoveryCandidates();
const log=(data:unknown)=>console.log(JSON.stringify(data));
const close=async()=>{await service.close();operator.close();schedules.close();db.close();};
const grantPath=path.join(root,"binding.json");
const v2=conversations.conversationV2();
if(phase==="first"){
  const thread=await service["resolveTraySendTarget"](undefined,"合成租约审计");
  await service.selectSession(thread);
  const auth=service.resolveDesktopTopicAuthorityForMigration(thread)!;
  const topic=operator.topics.createTopic({scopeId:auth.scopeId,title:"合成原话题",auth});
  operator.topics.bindSession({topicId:topic.id,threadId:thread,auth});
  await fs.writeFile(grantPath,JSON.stringify({thread,auth,topicId:topic.id}));
  const cmd="original",send=()=>service.send(mode==="unknown"?"AUDIT_NATIVE_UNRESOLVED":"AUDIT_NATIVE_COMPLETED",
    mode==="prestart"?"task":"desktop",cmd,[],{topicAuthority:auth,topicId:topic.id,targetThreadId:thread,sourceKey:cmd});
  if(mode==="known"||mode==="legacy"){
    const release=service["releaseTopicLeases"].bind(service);
    service["releaseTopicLeases"]=(lane)=>{
      if(!lane.topicLeases.has(topic.id))return release(lane);
      if(v2.getRun(thread,"mori-run-"+cmd)?.status!=="completed")throw Error("expected actual completed receipt");
      if(mode==="legacy"){
        // Synthetic downgrade of the lease row only, representing the old
        // schema which persisted the original owner but had no body binding.
        const old=new DatabaseSync(path.join(root,"operator.sqlite"));
        old.prepare("DELETE FROM assistant_topic_lease_bindings WHERE token=?").run(leases()[0]!.token);old.close();
      }
      log({mode,status:"completed",leases:leases().length,bound:!!leases()[0]?.body});process.exit(77);
    };
  }
  if(mode==="prestart"){
    const select=service["selectTopic"].bind(service);
    service["selectTopic"]=async(id)=>{
      await select(id);if(id!==topic.id)return;
      if(v2.getMessage(thread,"mori-user-"+cmd)?.status!=="queued"||v2.getRun(thread,"mori-run-"+cmd))throw Error("expected exact not started");
      log({mode,status:"queued",leases:leases().length,bound:!!leases()[0]?.body});process.exit(79);
    };
  }
  const pending=send();
  if(mode==="unknown"){
    void pending.catch(()=>{});
    for(let n=0;n<400;n++){
      if(v2.getRun(thread,"mori-run-"+cmd)?.status==="running"&&await starts()===1){
        log({mode,status:"running",leases:leases().length,bound:!!leases()[0]?.body});process.exit(78);
      }
      await Bun.sleep(10);
    }
    throw Error("native did not start");
  }
  await pending;
  log({mode,status:v2.getRun(thread,"mori-run-"+cmd)?.status,leases:leases().length,starts:await starts()});
  await close();
}else{
  const {thread,auth,topicId}=JSON.parse(await fs.readFile(grantPath,"utf8")) as {thread:string;auth:TopicAuthority;topicId:string};
  const before=await starts(),retained=leases().length;
  const status=operator.topics.turnReconciliation(topicId,auth);
  let error="";
  try{await service.send("AUDIT_NATIVE_COMPLETED","desktop","next",[],{topicAuthority:auth,topicId,targetThreadId:thread,sourceKey:"next"});}
  catch(e){error=(e as Error).message;}
  const after=await starts();
  let independent=false;
  if(mode==="unknown"){
    const other=operator.topics.createTopic({scopeId:auth.scopeId,title:"独立合成话题",auth});
    const physical=await service.createScopedDesktopDecisionSession(auth,other.title,other.id);
    await service.send("AUDIT_NATIVE_COMPLETED","desktop","independent",[],{topicAuthority:auth,topicId:other.id,targetThreadId:physical,sourceKey:"independent"});
    independent=v2.getRun(physical,"mori-run-independent")?.status==="completed";
  }
  log({mode,retained,visible:status?.state??null,error,original:v2.getRun(thread,"mori-run-original")?.status??null,
    next:v2.getRun(thread,"mori-run-next")?.status??null,before,after,remaining:leases().length,independent});
  await close();
}
