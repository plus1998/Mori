import { Globe, ExternalLink, ChevronRight, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AssistantProfileSummary } from "../shared/mori-assistants";
import { moriBrowserScopeId } from "../shared/browser";
import { useBrowserStateSelector } from "./browser-state-store";
import { moriSidebarBrowserLabel, moriSidebarBrowserTabs } from "./mori-browser-sidebar";

export function MoriBrowserSidebar({assistant,enabled,onOpenBrowser}:{
  assistant:AssistantProfileSummary;enabled:boolean|undefined;
  onOpenBrowser?: ((assistantId:string,browserId?:string)=>void)|undefined;
}){
  const {t}=useTranslation();
  const scope=moriBrowserScopeId(assistant.id);
  const state=useBrowserStateSelector(value=>value?.uiScopeId===scope?value:undefined);
  const pages=enabled===true?moriSidebarBrowserTabs(state,assistant.id):undefined;
  const ready=enabled===true&&pages!==undefined&&Boolean(onOpenBrowser);
  return <div className="mori-sidebar-web">
    <button type="button" className="mori-sidebar-link mori-sidebar-web-open" disabled={!ready}
      onClick={()=>onOpenBrowser?.(assistant.id)}>
      <Globe size={16} aria-hidden/><span>{t("moriSidebar.openBrowser",{name:assistant.name})}</span><ExternalLink size={14} aria-hidden/>
    </button>
    <section className="mori-sidebar-group" aria-label={t("moriSidebar.webActive")}>
      <div className="mori-sidebar-group-title">{t("moriSidebar.webActive")}{pages!==undefined?<span className="mori-sidebar-web-count">{pages.length}</span>:null}</div>
      {enabled===false?<p className="mori-sidebar-empty">{t("moriSidebar.browserDisabled")}</p>:
        !ready?<p className="mori-sidebar-empty" role="status">{t("moriSidebar.browserPending")}</p>:
        !pages?.length?<p className="mori-sidebar-empty">{t("moriSidebar.noWebPages")}</p>:
        <ul className="mori-sidebar-web-list">
          {pages.map(page=>{
            const label=moriSidebarBrowserLabel(page);
            const title=label.title||label.host||t(label.blank?"browser.newTab":label.local?"moriSidebar.localWebPage":"moriSidebar.untitledWebPage");
            const status=page.isLoading?t("moriSidebar.webLoading"):page.loadError?t("moriSidebar.webLoadError"):page.windowed?t("moriSidebar.webWindow"):page.focused?t("moriSidebar.webSelected"):undefined;
            return <li key={page.id}>
              <button type="button" className="mori-sidebar-web-page" onClick={()=>onOpenBrowser?.(assistant.id,page.id)}>
                {page.isLoading?<LoaderCircle className="spinning" size={15} aria-hidden/>:<Globe size={15} aria-hidden/>}
                <span className="mori-sidebar-web-copy"><strong>{title}</strong>
                  {label.host&&label.host!==title?<small>{label.host}</small>:null}</span>
                {status?<small className="mori-sidebar-web-status">{status}</small>:null}<ChevronRight size={13} aria-hidden/>
              </button>
            </li>;
          })}
        </ul>}
    </section>
  </div>;
}
