import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const rendererDir = new URL("../src/renderer/", import.meta.url);
const source = (file: string) => readFileSync(new URL(file, rendererDir), "utf8");

test("Mori and project conversations use the same Composer and Feed components", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  for (const component of [
    "ComposerSurface", "ComposerSkillsInput", "ComposerAttachmentStrip",
    "LazyActivityLogView", "ConversationWorkspaceLayout",
  ]) {
    expect(mori).toContain(`<${component}`);
    expect(app).toContain(`<${component}`);
  }
  expect(mori).toContain("<ConversationChatShell");
  expect(source("FloatingConversation.tsx")).toContain("<ConversationChatShell");
  expect(mori).not.toContain("<textarea");
});

test("assistant chats and both setup wizards share the main chat picker without duplicating preferences", () => {
  const picker = source("AssistantModelPicker.tsx");
  expect(source("App.tsx")).toContain("<ComposerMainModelPicker");
  expect(picker).toContain("<ComposerMainModelPicker");
  expect(picker).toContain('purpose="assistant"');
  expect(picker).toContain("includeOAuth={false}");
  expect(picker).toContain("<AssistantModelPicker");
  expect(source("MoriAssistant.tsx")).toContain("<AssistantConversationModelPicker");
  expect(source("MoriAssistant.tsx")).not.toContain("<AssistantModelField");
  expect(source("MoriOperatorSetupWizard.tsx")).toContain("<AssistantModelField");
  expect(source("MoriPersonalSetupWizard.tsx")).toContain("<FirstRunModelChoice");
  expect(source("FirstRunModelChoice.tsx")).toContain("<ComposerMainModelPicker");
  expect(source("MoriFirstRun.tsx")).toContain("<FirstRunModelChoice");
});

test("Mori session controls and its scoped Web tab share one sidebar portal", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  const sidebar = source("MoriAssistantDock.tsx");
  expect(mori).toMatch(/cardsTarget &&\s*createPortal\(\s*panelReady\?<MoriAssistantSidebar[\s\S]*?cardsTarget,/);
  expect(sidebar).not.toContain("onSwitchSession");
  expect(sidebar).toContain("onClick={()=>onOpenSession(s)}");
  expect(sidebar).toContain("moriAssistantTopicSidebar(assistantId)");
  expect(mori).toContain("onOpenTopicSession={openActivityHistory}");
  expect(sidebar).not.toContain("onOpenTask(task.id)");
  expect(app).toContain("moriSidebarTarget={setMoriCardsTarget}");
  expect(mori).not.toContain('className="mori-tasks"');
  expect(app).toContain('cardsTarget={moriCardsTarget}');
  expect(app).not.toContain('ref={setMoriCardsTarget}');
  const cards = source("WorkspaceFloatingCards.tsx");
  expect(app).toContain('<WorkspaceFloatingCards moriSidebarTarget=');
  expect(cards).toContain('ref={moriSidebarTarget}');
  expect(cards).not.toContain('workspace-mori-card-action');
  expect(sidebar).toContain('<MoriBrowserSidebar');
  expect(mori).toContain('onOpenBrowser={onOpenAssistantBrowser}');
  expect(app).toContain('const pages=moriSidebarBrowserTabs(state,assistantId)');
  expect(mori).not.toContain('t("moriUi.moriAssistant.browser")');
  expect(mori).not.toContain('mori-workspace-card');
});

test("the desktop pet window reuses the floating conversation shell", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  // One shell owns the header, Feed slot and Composer slot for both hosts.
  expect(source("FloatingConversation.tsx")).toContain("export function FloatingConversationShell");
  expect(source("FloatingConversation.tsx")).toContain("<FloatingConversationShell");
  expect(mori).toContain('import { FloatingConversationShell } from "./FloatingConversation"');
  expect(mori).toMatch(/<FloatingConversationShell[\s\S]{0,120}variant="window"/);
  // The narrow window keeps the model picker in the same popover as the fullscreen card.
  expect(mori).toContain("<ComposerFloatingSettings>");
  // The pet window mounts the panel instead of the main-workspace Mori view.
  expect(app).toContain('<MoriAssistantSurface mode="panel" />');
  expect(mori).toContain("moriAssistantToggleFloating()");
});

test("Mori model trigger shows only model and thinking effort inline and keeps account in hover tooltip", () => {
  const mori = source("MoriAssistant.tsx");
  const picker = source("ComposerMainModelPicker.tsx");
  expect(mori).not.toContain("showAccountInTrigger");
  expect(picker).not.toContain("composer-model-account-badge");
  expect(picker).toMatch(/const hoverDetails = \[providerName, accountName/);
  expect(picker).toContain("<ComposerHoverTooltip content={hoverDetails}");
});

test("assistant settings live only in contextual dialogs; global settings and existing chat shell remain separate", () => {
  const mori = source("MoriAssistant.tsx"), app = source("App.tsx"), css = source("mori-assistant.css");
  const dock=source("MoriAssistantDock.tsx"),registry=source("mori-assistant-customizations.ts");
  expect(app).not.toContain('settingsSection === "moriAssistant"');
  expect(app).not.toContain('id: "moriAssistant"');
  expect(app).not.toContain("<MoriAssistantSettingsPanel");
  expect(mori).toContain('className="mori-settings-layout is-customization"');
  expect(mori).toContain('className="mori-settings-pane"');
  expect(mori).toContain('className="mori-settings-pane-scroll"');
  expect(css).toMatch(/\.mori-settings-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);[^}]*grid-template-rows:\s*minmax\(0, 1fr\);/s);
  expect(css).toMatch(/\.mori-settings-pane-scroll\s*\{[^}]*overflow-y:\s*auto;/s);
  expect(css).not.toContain(".mori-settings-tabs");
  expect(dock).not.toContain("MoriIdentityModal");
  expect(mori).toContain('onCustomize={() => openCustomization("instructions")}');
  for(const id of ["instructions","conversation","setup","workspace","computer","desktop","collaboration",
    "feishu","wechat","vault","knowledge","memory","skills","mcp","browser","policy","projects","members"])expect(registry).toContain(`id: "${id}"`);
  expect(mori).toContain('deleteData:false');
  expect(mori).not.toContain("AssistantManagement");
  expect(registry).not.toContain('id: "manage"');
  expect(registry).not.toContain('id: "work_tracker"');
  expect(dock).toContain("mori-dock-add");
  expect(dock).toContain("MoriRemoveAssistantAction");
  expect(dock).toContain("mori-sidebar-header");
  expect(source("mori-assistant-dock.css")).toMatch(/\.mori-sidebar-body\s*\{[^}]*overflow-y:\s*auto;/s);
});

test("Mori skills search input overrides SettingsInput base padding to clear the search icon", () => {
  const css = source("mori-assistant.css");
  expect(css).toMatch(
    /\.mori-skills-search-box\s+\.settings-ui-input\.mori-skills-search-input\s*\{[^}]*padding-left:\s*34px;[^}]*padding-right:\s*32px;/s,
  );
});

test("Mori skills uses a two-column card grid without altering Vault list rows", () => {
  const skills = source("MoriSkillsSettings.tsx");
  const css = source("mori-assistant.css");
  expect(skills).toContain('className="mori-skills-grid"');
  expect(skills).toContain("mori-skill-card-header");
  expect(skills).toContain("mori-skill-card-footer");
  expect(css).toMatch(/\.mori-skills-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
  expect(css).toMatch(/@container mori-skills \(max-width: 460px\)/);
  expect(css).toContain(".mori-skills-list {");
});

test("inactive project conversation clears visibility and Electron drag regions behind Mori header", () => {
  const css = source("mori-assistant.css");
  expect(css).toMatch(
    /\.codex-main-scroll\.is-inactive-project-conversation\s*\{[^}]*position:\s*absolute\s*!important;[^}]*visibility:\s*hidden\s*!important;[^}]*pointer-events:\s*none\s*!important;[^}]*-webkit-app-region:\s*initial\s*!important;/s,
  );
  expect(css).toMatch(
    /\.codex-main-scroll\.is-inactive-project-conversation[\s\S]*?\.codex-main-topbar[\s\S]*?visibility:\s*hidden\s*!important;[^}]*pointer-events:\s*none\s*!important;[^}]*-webkit-app-region:\s*initial\s*!important;/s,
  );
  expect(css).toMatch(
    /\.mori-panel-header\s+\.codex-main-topbar-actions[\s\S]*?-webkit-app-region:\s*no-drag\s*!important;/s,
  );
  expect(css).not.toContain(".mori-work-nav");
});

test("assistant navigation has only the four live tabs and defaults to real activity on assistant change and tray link", () => {
  const mori=source("MoriAssistant.tsx"), dock=source("MoriAssistantDock.tsx");
  const tabList=dock.match(/const SIDEBAR_TABS:[\s\S]*?= \[([\s\S]*?)\];/)![1]!;
  expect([...tabList.matchAll(/id: "([^"]+)"/g)].map(x=>x[1])).toEqual(["topics","followups","web","customize"]);
  expect(mori).toContain('navigation?.assistantId === activeAssistantId ? navigation.tab : "topics"');
  expect(mori).toMatch(/setNavigation\(\{\s*assistantId:\s*nextId,\s*tab:\s*"topics"\s*\}\)/);
  expect(mori).toContain('setNavigation({ assistantId: activeAssistantId, tab: "topics" })');
  expect(mori).not.toContain('sidebarTab === "groups"');
  expect(mori).not.toContain('sidebarTab === "approvals"');
  expect(mori).not.toContain("setWorkPage");
  expect(dock).not.toContain("onNewSession");
  expect(dock).not.toContain("searchTopics");
  expect(mori).toContain("moriAssistantOpenMainConversation(activeAssistantId)");
  expect(mori).toContain("if (historyReadOnly) return;");
  expect(mori).not.toContain("WorkHomePanel");
  expect(dock).not.toContain("onOpenTracker");
  expect(dock).not.toContain('activeTab === "home"');
  expect(source("mori-assistant-customizations.ts")).toContain('id: "work_rules"');
  expect(mori).toContain("moriOperatorSetWorkRule(effectiveAssistantId,event,next)");
  expect(mori).toContain("moriAssistantReadTopicSidebarHistory");
  expect(mori).toContain("<MoriScheduledCards");
  expect(mori).toContain("<MoriTopicHistoryDialog");
  expect(dock).toContain("MoriActivityPending");
  expect(dock).toContain("MoriFollowUps");
  expect(source("mori-assistant.css")).not.toContain(".mori-work-home");
});
