import { moriBrowserScopeId, type BrowserInstanceView, type BrowserViewState } from "../shared/browser";

/** Owner-visible, already surfaced live tabs in the active assistant's exact scope.
 * The global state also includes project pages and other assistants; never read
 * `allInstances` here, nor expose hidden guest warmup shells. */
export function moriSidebarBrowserTabs(state:BrowserViewState|undefined,assistantId:string):BrowserInstanceView[]|undefined {
  const scopeId=moriBrowserScopeId(assistantId);
  if(!state||state.uiScopeId!==scopeId)return undefined;
  const guests=new Set(state.guestInstances.map(guest=>guest.id));
  return state.instances.filter(tab=>tab.threadId===scopeId&&guests.has(tab.id));
}

/** Show a genuine page title and only the network host, never a URL path,
 * query, credentials, local path, or browser guest ID. No favicon fetches. */
export function moriSidebarBrowserLabel(tab:Pick<BrowserInstanceView,"title"|"url">):{title:string|undefined;host:string|undefined;blank:boolean;local:boolean} {
  const blank=tab.url==="about:blank";
  let host:string|undefined,local=false;
  try{
    const url=new URL(tab.url);
    if(url.protocol==="http:"||url.protocol==="https:")host=url.hostname||undefined;
    else local=url.protocol==="file:"||url.protocol==="data:";
  }catch{/* The host has not reported a valid URL yet. */}
  const raw=tab.title.trim();
  // Chromium may return the URL as the page title for sites without one.
  const title=raw&&raw!==tab.url&&!/^(?:https?:\/\/|file:|data:|about:)/i.test(raw)?raw.replace(/\s+/g," "):undefined;
  return {title,host,blank,local};
}
