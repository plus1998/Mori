import {expect,test} from "bun:test";
import {splitFirstRunProviderAddress} from "../src/renderer/first-run-provider-address";
import {buildMessagesUrl,buildResponsesUrl,buildChatCompletionsUrl,buildModelsListUrl} from "../src/main/provider-models";

test("onboarding stores a pasted API root with exactly one real version",()=>{
  for(const root of ["https://api.example.test","https://api.example.test/v1","https://api.example.test/v1/"]){
    const result=splitFirstRunProviderAddress(root)!;
    expect(result).toEqual({baseUrl:"https://api.example.test",requestPath:"",version:"v1"});
    const args=[result.baseUrl,result.requestPath,result.version] as const;
    expect(buildResponsesUrl(...args)).toBe("https://api.example.test/v1/responses");
    expect(buildChatCompletionsUrl(...args)).toBe("https://api.example.test/v1/chat/completions");
    expect(buildMessagesUrl(...args)).toBe("https://api.example.test/v1/messages");
    expect(buildModelsListUrl(...args)).toBe("https://api.example.test/v1/models");
  }
  const prefixed=splitFirstRunProviderAddress("http://127.0.0.1:5555/relay/team/v2/")!;
  expect(prefixed).toEqual({baseUrl:"http://127.0.0.1:5555",requestPath:"/relay/team",version:"v2"});
  expect(buildModelsListUrl(prefixed.baseUrl,prefixed.requestPath,prefixed.version)).toBe("http://127.0.0.1:5555/relay/team/v2/models");
  const agy=splitFirstRunProviderAddress("https://generativelanguage.googleapis.com/v1beta/openai")!;
  expect(agy).toEqual({baseUrl:"https://generativelanguage.googleapis.com",requestPath:"/v1beta",version:"openai"});
  expect(buildChatCompletionsUrl(agy.baseUrl,agy.requestPath,agy.version)).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
});
test("onboarding refuses credential-bearing or operation URLs, not guessing a new destination",()=>{
  for(const address of ["https://u:p@example.test/v1","https://example.test/v1?secret=key","https://example.test/v1#fragment","file:///tmp/model","https://example.test/v1/models","https://example.test/v1/messages","https://example.test/v1/chat/completions","https://example.test/v1/responses"]){
    expect(splitFirstRunProviderAddress(address)).toBeUndefined();
  }
});
