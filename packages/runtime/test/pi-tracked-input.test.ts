import {expect,test} from "bun:test";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PiTrackedInputs} from "../src/pi-tracked-input.js";

test("real Pi AgentSession distinguishes steer queue acceptance from native consumption of two identical bodies",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"mori-pi-input-"));
  const prior=process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR=dir;
  try{
    const {createAgentSession,SessionManager,DefaultResourceLoader,SettingsManager,ModelRuntime}=await import("@earendil-works/pi-coding-agent");
    const {createAssistantMessageEventStream}=await import("@earendil-works/pi-ai");
    const settingsManager=SettingsManager.inMemory({compaction:{enabled:false}});
    const resourceLoader=new DefaultResourceLoader({cwd:dir,agentDir:dir,settingsManager,noExtensions:true,noSkills:true,noThemes:true,noPromptTemplates:true,noContextFiles:true});
    await resourceLoader.reload();
    await writeFile(join(dir,"models.json"),JSON.stringify({providers:{fixture:{baseUrl:"http://127.0.0.1:1/unused",api:"openai-responses",apiKey:"isolated-fixture",
      models:[{id:"fixture",name:"fixture",input:["text"],reasoning:false,contextWindow:10000,maxTokens:1000}]}}}));
    const modelRuntime=await ModelRuntime.create({authPath:join(dir,"auth.json"),modelsPath:join(dir,"models.json"),allowModelNetwork:false,refreshOnCreate:false});
    await modelRuntime.setRuntimeApiKey("fixture","isolated-fixture");
    const model=modelRuntime.getModel("fixture","fixture")!;expect(model).toBeDefined();
    const {session}=await createAgentSession({cwd:dir,agentDir:dir,tools:[],model:model as never,thinkingLevel:"off",resourceLoader,
      settingsManager,sessionManager:SessionManager.inMemory(dir),modelRuntime});
    const seen:string[]=[],unknown:string[]=[];
    const tracker=new PiTrackedInputs(session);
    const listen=(commandId:string)=>({commandId,onConsumed:(id:string)=>{seen.push(commandId+":"+id);},onUnconfirmed:()=>unknown.push(commandId)});
    try{
      const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
      let calls=0,sawBody=false;
      session.agent.streamFunction=(_m,ctx)=>{
        const stream=createAssistantMessageEventStream();
        const first=++calls===1;
        if(first)entered.resolve();else if(JSON.stringify(ctx.messages).includes("same text"))sawBody=true;
        void (async()=>{
          if(first)await release.promise;
          const msg={role:"assistant",api:model.api,model:model.id,provider:model.provider,content:[{type:"text",text:"ok"}],
            usage:{input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},
            stopReason:"stop",timestamp:Date.now()} as const;
          stream.push({type:"start",partial:msg as never});
          stream.push({type:"done",reason:"stop",message:msg as never});stream.end();
        })();
        return stream;
      };
      expect(await tracker.steer("idle",listen("idle"))).toBe("not_delivered");
      const running=session.prompt("synthetic first message");
      await Promise.race([entered.promise,running.then(()=>{throw Error("native stream did not start")})]);
      expect(await tracker.steer("same text",listen("a"))).toBe("accepted");
      expect(await tracker.steer("same text",listen("b"))).toBe("accepted");
      expect(seen).toEqual([]);
      release.resolve();await running;
      expect(unknown).toEqual([]);expect(seen.map(s=>s.split(":")[0])).toEqual(["a","b"]);expect(new Set(seen.map(s=>s.split(":")[1])).size).toBe(2);
      expect(calls).toBeGreaterThan(1);expect(sawBody).toBe(true);
    }finally{tracker.close();session.dispose();}
  }finally{if(prior===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=prior;await rm(dir,{recursive:true,force:true});}
},20000);

test("unmatched native tokens, plain text, settling and losing the native response never prove consumption",async()=>{
  let emit:(e:unknown)=>void=()=>{}, last:unknown, bad=false;
  const tracker=new PiTrackedInputs({isStreaming:true,subscribe:cb=>{emit=cb;return ()=>{};},
    sendCustomMessage:async m=>{last=m;if(bad)throw Error("lost");}});
  let seen=0,lost=0;
  const ob={commandId:"same-key",onConsumed:()=>{seen++;},onUnconfirmed:()=>{lost++;}};
  expect(await tracker.steer("text",ob)).toBe("accepted");
  emit({type:"message_end",message:{role:"user",content:"text"}});
  const source=last as {details:{commandId:string;token:string}};
  emit({type:"message_end",message:{...source,role:"custom",details:{...source.details,commandId:"other"}}});
  expect(seen).toBe(0);
  emit({type:"agent_settled"});expect(lost).toBe(1);
  bad=true;expect(await tracker.steer("same body",ob)).toBe("unknown");
  tracker.close();expect(lost).toBe(2);expect(seen).toBe(0);
});

