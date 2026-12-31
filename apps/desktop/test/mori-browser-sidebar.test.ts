import { expect,test } from "bun:test";
import { moriBrowserScopeId,type BrowserInstanceView,type BrowserViewState } from "../src/shared/browser";
import { moriSidebarBrowserLabel,moriSidebarBrowserTabs } from "../src/renderer/mori-browser-sidebar";
const scope=moriBrowserScopeId("personal");
const tab=(id:string,threadId=scope):BrowserInstanceView=>({id,threadId,partition:"fixture",url:"https://user:password@example.invalid/path?secret=1",title:"真实网页",isLoading:false,canGoBack:false,canGoForward:false,focused:false,source:"human",createdAt:1});
const guest=(id:string)=>({id,partition:"fixture"});
test("Mori Web sidebar only lists surfaced live tabs in the exact selected assistant scope",()=>{
  const valid=tab("valid"),other=tab("other",moriBrowserScopeId("work-fixture")),global=tab("global","project-scope"),closed=tab("closed");
  const state:BrowserViewState={uiScopeId:scope,instances:[valid,other,global,closed],allInstances:[valid,other,global,closed,tab("hidden")],guestInstances:[guest("valid"),guest("other"),guest("global"),guest("hidden")],allGuestInstances:[guest("valid"),guest("other")],url:"about:blank",title:"",canGoBack:false,canGoForward:false,isLoading:false,visible:false,agentIntegrationEnabled:true,agentBrowserAvailable:true};
  expect(moriSidebarBrowserTabs(state,"personal")).toEqual([valid]);
  expect(moriSidebarBrowserTabs(state,"work-fixture")).toBeUndefined();
  expect(moriSidebarBrowserTabs(undefined,"personal")).toBeUndefined();
  expect(moriSidebarBrowserTabs({...state,instances:[]},"personal")).toEqual([]);
});
test("Mori Web labels are title and hostname without raw URL, credentials, local path or query",()=>{
  expect(moriSidebarBrowserLabel(tab("valid"))).toEqual({title:"真实网页",host:"example.invalid",blank:false,local:false});
  const url=tab("valid").url;
  expect(moriSidebarBrowserLabel({title:url,url})).toEqual({title:undefined,host:"example.invalid",blank:false,local:false});
  expect(moriSidebarBrowserLabel({title:"file:///PRIVATE/local",url:"file:///PRIVATE/local"})).toEqual({title:undefined,host:undefined,blank:false,local:true});
  expect(moriSidebarBrowserLabel({title:"",url:"about:blank"}).blank).toBe(true);
});
