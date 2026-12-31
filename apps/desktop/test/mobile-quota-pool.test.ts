import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { DesktopEventCenter } from "../src/main/event-center";
import { dispatchRemoteRequest } from "../src/main/remote-control";
import { QuotaPoolStore } from "../src/main/quota-pool-store";
import { buildMobileQuotaSnapshot, readMobileQuotaRequest, registerMobileQuotaBridge, resolveGrokQuotaReadTarget, publishQuotaPoolsChange, assertMobileHarnessSwitchTarget, type MobileQuotaAccountSources, type MobileQuotaSnapshot } from "../src/main/mobile-quota-pool";
import type { ThreadSummary, CoreAvailabilitySnapshot } from "../src/shared/ipc";
import type { OpenAIAccount } from "../src/shared/openai-account";

const now = 1_800_000_000_000;
const availability: CoreAvailabilitySnapshot = { codex: { available: true }, claude: { available: true }, pi: { available: true }, grok: { available: true }, antigravity: { available: true } };
const pools = { codex: { ids: ["a", "b", "stale", "unknown"] }, antigravity: { ids: ["g1", "g2"] }, grok: { ids: ["x1", "x2"] } };
const codex = (id: string, fiveHour?: number, weekly = 70, resetAt = now + 10_000): OpenAIAccount => ({
  id, name: id, proxyMode: "manual", proxyUrl: "http://secret-proxy:fixture-password@fake.invalid", isLoggedIn: true, authState: "configured", createdAt: "2026-01-01", hasProfileData: true, email: "private-email@fake.invalid",
  ...(fiveHour !== undefined ? { quota: { planType: "plus", fetchedAt: now - 5000, email: "private-email@fake.invalid",
  rateLimit: { allowed: true, limitReached: false, primaryWindow: { usedPercent: 100-fiveHour, limitWindowSeconds: 18000, resetAfterSeconds: 0, resetAt: Math.floor(resetAt / 1000) }, secondaryWindow: { usedPercent: 100-weekly, limitWindowSeconds: 604800, resetAfterSeconds: 0, resetAt: Math.floor((now+50000)/1000) } } } } : {}),
});
const accountSources = (current?:number): MobileQuotaAccountSources => ({
  codex:[codex("a",current),codex("b",80),codex("stale",90,90,now-3000),codex("unknown"),codex("outside",100)],
  antigravity:["g1","g2"].map((id,i)=>({id,name:id,proxyMode:"system",connected:true,loginGeneration:id+"-gen",quota:{ fetchedAt:now-1000,windows:[{id:"q",group:"Gemini Models",name:"Gemini weekly",window:"weekly",remainingFraction:i?0.8:0.01,resetAt:now+20000}],countedBuckets:[{id:"d",group:"Gemini Models",name:"Messages",window:"daily",remainingAmount:i?5:0,resetAt:now+10000}] }})),
  grok:["x1","x2"].map((id,i)=>({id,name:id,enabled:true,apiKeyPreview:"fixture-secret-preview",proxyUrl:"http://fixture-secret@fake.invalid",oauthExpiresAt:now+600000,createdAt:"c",updatedAt:"v"+i,quota:{planType:"pro",fetchedAt:now-1000,resetAt:now+30000,buckets:[{kind:"total",usedPercent:i?10:100}]}})),
});
function thread(coreKind:ThreadSummary["coreKind"]="codex"):ThreadSummary {
  return {id:"thread", title:"fixture",prompt:"",message:"",workspacePath:"/fixture",createdAt:"",updatedAt:"",status:"idle",coreKind, ...(coreKind==="acp" ? {acpAgentId:"antigravity" as const}:{}),
    runtimeConfig:{sessionMode:"autonomous",bashReviewMode:"allow_all",subagentEnabled:{} as never,
      orchestrationSelection:{ mainModel:{providerId:"openai",modelId:"fixture-model",accountId:"a"} } as never,
      antigravityAccountId:"g1",antigravityModelId:"gemini-4-neon",grokAccountId:"x1"} };
}
const request = {threadId:"thread"};
test("mobile recommendation matches desktop thresholds, includes outside membership without stale candidates, and redacts all account internals", () => {
  const low=buildMobileQuotaSnapshot(pools,accountSources(4),{request,thread:thread(),availability},now);
  expect(low.providers.codex.recommendedId).toBe("b");
  expect(low.providers.codex.poolRecommendedId).toBe("b");
  expect(low.providers.codex.currentId).toBe("a");
  expect(low.providers.codex.accounts.map(a=>a.id)).toEqual(["b","a","stale","unknown","outside"]);
  expect(low.providers.codex.accounts.find(a=>a.id==="outside")?.canSwitch).toBe(false);
  expect(low.providers.codex.accounts.find(a=>a.id==="b")?.refreshable).toBe(true);
  expect(low.providers.codex.accounts.find(a=>a.id==="stale")?.quotaState).toBe("unknown");
  expect(low.providers.codex.accounts.find(a=>a.id==="unknown")?.quotaState).toBe("unknown");
  expect(low.providers.codex.accounts.find(a=>a.id==="b")?.windows).toContainEqual(expect.objectContaining({kind:"fiveHour",remainingPercent:80}));
  expect(JSON.stringify(low)).not.toMatch(/secret-proxy|fixture-password|private-email|fixture-secret-preview|proxyUrl|apiKeyPreview/);
  const keep=buildMobileQuotaSnapshot(pools,accountSources(5),{request,thread:thread(),availability},now);
  expect(keep.providers.codex.recommendedId).toBeUndefined();
  const unknown=buildMobileQuotaSnapshot(pools,accountSources(),{request,thread:thread(),availability},now);
  expect(unknown.providers.codex.recommendedId).toBeUndefined();
  expect(unknown.providers.codex.poolRecommendedId).toBe("b");
});
test("AGY model group/counts, Grok real balance, failure and uninitialized contexts remain distinct", () => {
  const agy=buildMobileQuotaSnapshot(pools,accountSources(60),{request,thread:thread("acp"),availability},now);
  expect(agy.providers.antigravity.recommendedId).toBe("g2");
  const counted=agy.providers.antigravity.accounts.find(a=>a.id==="g2")?.windows?.find(w=>w.remainingCount!==undefined);
  expect(counted).toMatchObject({remainingCount:5});
  expect(counted?.remainingPercent).toBeUndefined();
  const grokThread={...thread("acp"), acpAgentId:"grok" as const};
  const grok=buildMobileQuotaSnapshot(pools,accountSources(),{request,thread:grokThread,availability},now);
  expect(grok.providers.grok.recommendedId).toBe("x2");
  const failed=buildMobileQuotaSnapshot(pools,{...accountSources(),grokRefreshFailures:new Set(["x2"]),antigravityRefreshFailures:new Set(["g2"])},{request,thread:grokThread,availability},now);
  expect(failed.providers.grok.recommendedId).toBeUndefined();
  expect(failed.providers.grok.accounts.find(a=>a.id==="x2")?.quotaState).toBe("unknown");
  const busy=buildMobileQuotaSnapshot(pools,accountSources(1),{request,thread:{...thread(),status:"running"},runBusy:true,availability},now);
  expect(busy.providers.codex.recommendedId).toBeUndefined();
  expect(busy.providers.codex.blockedReason?.kind).toBe("conversationBusy");
  expect(busy.providers.codex.accounts.every(a=>!a.canSwitch)).toBe(true);
  const mori=buildMobileQuotaSnapshot(pools,accountSources(),{request,thread:thread(),moriOwned:true,availability},now);
  expect(mori.providers.codex.blockedReason?.kind).toBe("moriOpen");
  expect(mori.canSwitchHarness).toBe(false);
  expect(mori.providers.codex.accounts.every(a=>!a.canSwitch)).toBe(true);
  const draft=readMobileQuotaRequest({draft:{ coreKind:"acp",acpAgentId:"grok",runtimeConfig:{grokAccountId:"x2"} }});
  expect(buildMobileQuotaSnapshot(pools,accountSources(),{request:draft,availability},now).providers.grok.currentId).toBe("x2");
});
test("paired mobile JSON-RPC reads actual store, refuses unauthorized/mismatched membership, publishes exactly one shared change", async () => {
  const db=new DatabaseSync(":memory:");
  try {
    const store=new QuotaPoolStore(db);
    store.snapshot(pools);
    const center=new DesktopEventCenter();
    let publishCount=0;
    const events:unknown[]=[];
    const localChanges:unknown[]=[];
    center.subscribe({publish(e){events.push(e);}});
    registerMobileQuotaBridge(center,{store,listAccounts:async()=>accountSources(4),resolveContext:async request=>({request, ...(request.threadId==="thread"?{thread:thread()}:{}),availability}),now:()=>now,
      publish(p){publishCount++;publishQuotaPoolsChange(center,p,state=>localChanges.push(state));}});
    let n=0;
    const invoke=(channel:string,payload:unknown,capabilities=["rpc:invoke"],desktopId="host")=>dispatchRemoteRequest(center,"host",capabilities,{jsonrpc:"2.0",id:++n,method:"eco.invoke",params:{desktopDeviceId:desktopId,channel,args:[payload]}} as never);
    const readable=await invoke("quota-pools:mobile-snapshot",{threadId:"thread",draft:{coreKind:"acp"}});
    expect(readable).not.toHaveProperty("error");
    const serialized=JSON.stringify(readable);
    expect(serialized).not.toMatch(/secret-proxy|fixture-password|private-email|fixture-secret-preview/);
    expect(serialized).toContain('"currentHarness":"codex"');
    expect(await invoke("quota-pools:mobile-snapshot",{threadId:"missing"})).toHaveProperty("error");
    expect(await invoke("quota-pools:mobile-set-member",{provider:"codex",id:"outside",enabled:true},[])).toHaveProperty("error");
    expect(await invoke("quota-pools:mobile-set-member",{provider:"codex",id:"outside",enabled:true},["rpc:invoke"],"wrong")).toHaveProperty("error");
    expect(await invoke("quota-pools:mobile-set-member",{provider:"grok",id:"outside",enabled:true})).toHaveProperty("error");
    expect(await invoke("quota-pools:mobile-set-member",{provider:"codex",id:"outside",enabled:"true"})).toHaveProperty("error");
    expect(store.read("codex")).not.toContain("outside");
    expect(await invoke("quota-pools:mobile-set-member",{provider:"codex",id:"outside",enabled:true,expectedMember:false})).not.toHaveProperty("error");
    expect(store.read("codex")).toContain("outside");
    expect(new QuotaPoolStore(db).snapshot().codex.ids).toContain("outside");
    expect(await invoke("quota-pools:mobile-set-member",{provider:"codex",id:"outside",enabled:true,expectedMember:false})).not.toHaveProperty("error");
    expect(publishCount).toBe(1);
    expect(localChanges).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({kind:"quota-pools.changed",aggregateKey:"quota-pools",payload:{pools:{codex:{ids:expect.arrayContaining(["outside"])}}}});
    // Desktop-originated publication uses the same real event helper.
    const localUpdate=store.setMember("grok","x1",false);
    publishQuotaPoolsChange(center,localUpdate,state=>localChanges.push(state));
    expect(events).toHaveLength(2);
    expect(localChanges).toHaveLength(2);
    expect(events[1]).toMatchObject({kind:"quota-pools.changed",payload:{pools:{grok:{ids:["x2"]}}}});
    const broken={...localUpdate,codex:{ids:[],error:"private storage path"}};
    publishQuotaPoolsChange(center,broken,state=>localChanges.push(state));
    expect(JSON.stringify(events[2])).not.toContain("private storage path");
    expect(events[2]).toMatchObject({payload:{pools:{codex:{error:"quota_pool_unavailable"}}}});
  } finally { db.close(); }
});


test("Grok draft explicitly selects actual account; existing thread cannot fake the current binding",()=>{
  const valid=(id:string)=>id==="x1"||id==="x2";
  const find=(id:string)=>id==="thread"?thread("acp"):undefined;
  expect(resolveGrokQuotaReadTarget("", "x2",find,valid)).toEqual({ selectedId:"x2" });
  expect(resolveGrokQuotaReadTarget("thread", undefined,find,valid)).toEqual({ threadId:"thread",selectedId:"x1" });
  expect(resolveGrokQuotaReadTarget("thread", "x1",find,valid)).toEqual({ threadId:"thread",selectedId:"x1" });
  expect(()=>resolveGrokQuotaReadTarget("thread","x2",find,valid)).toThrow();
  expect(()=>resolveGrokQuotaReadTarget("missing","x2",find,valid)).toThrow();
  expect(()=>resolveGrokQuotaReadTarget("","missing",find,valid)).toThrow();
  expect(()=>resolveGrokQuotaReadTarget("",undefined,find,valid)).toThrow();
});


test("remote native handoff refuses Mori ownership even with whitespace around the same actual session ID",()=>{
  const isMori=(id:string)=>id==="assistant-thread";
  expect(()=>assertMobileHarnessSwitchTarget({source:"mobile"},{threadId:"assistant-thread"},isMori)).toThrow();
  expect(()=>assertMobileHarnessSwitchTarget({source:"mobile"},{threadId:"  assistant-thread  ",moriOpen:false},isMori)).toThrow();
  expect(()=>assertMobileHarnessSwitchTarget(undefined,{threadId:"project"},isMori)).toThrow();
  expect(()=>assertMobileHarnessSwitchTarget({source:"mobile"},{threadId:"project"},isMori)).not.toThrow();
});
