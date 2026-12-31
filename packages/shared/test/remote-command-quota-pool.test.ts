import { expect, test } from "bun:test";
import { getRemoteCommandDefinition, validateRemoteCommandArgs } from "../src/remote-command-registry";

test("paired mobile quota pool reads and safe membership writes have explicit strict schemas",()=>{
  expect(getRemoteCommandDefinition("quota-pools:mobile-snapshot")).toMatchObject({risk:"read",requiredCapabilities:["rpc:invoke"]});
  expect(getRemoteCommandDefinition("quota-pools:mobile-set-member")).toMatchObject({risk:"write_safe",requiredCapabilities:["rpc:invoke"]});
  expect(validateRemoteCommandArgs("quota-pools:mobile-snapshot",[{}])).toEqual({ok:true});
  expect(validateRemoteCommandArgs("quota-pools:mobile-set-member",[{provider:"codex",id:"a",enabled:true}])).toEqual({ok:true});
  expect(validateRemoteCommandArgs("quota-pools:mobile-set-member",[{provider:"codex",id:"a"}]).ok).toBe(false);
  expect(validateRemoteCommandArgs("quota-pools:mobile-snapshot",["x"]).ok).toBe(false);
});
test("native Harness handoff is explicitly permitted without losing V2 revision and command identity requirements",()=>{
  expect(getRemoteCommandDefinition("thread:switch-harness")).toMatchObject({risk:"write_safe",requiredCapabilities:["rpc:invoke"]});
  const request={principalId:"mobile",clientCommandId:"c",threadId:"t",coreKind:"codex",runtimeConfig:{},expectedHistoryRevision:5};
  expect(validateRemoteCommandArgs("thread:switch-harness",[request])).toEqual({ok:true});
  for(const key of Object.keys(request)){
    const invalid={...request};
    delete invalid[key as keyof typeof request];
    expect(validateRemoteCommandArgs("thread:switch-harness",[invalid]).ok).toBe(false);
  }
  for(const method of ["grok:models-list","grok:quota-snapshot"]){
    expect(validateRemoteCommandArgs(method,[]).ok).toBeTruthy();
    expect(validateRemoteCommandArgs(method,["x"]).ok).toBeTruthy();
    expect(validateRemoteCommandArgs(method,["x","y"]).ok).toBeTruthy();
    expect(validateRemoteCommandArgs(method,[{}]).ok).toBe(false);
    expect(validateRemoteCommandArgs(method,["a","b","c"]).ok).toBe(false);
  }
});
