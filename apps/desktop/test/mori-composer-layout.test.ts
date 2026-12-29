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
  for (const file of ["MoriPersonalSetupWizard.tsx", "MoriOperatorSetupWizard.tsx"]) {
    expect(source(file)).toContain("<AssistantModelField");
    expect(source(file)).not.toContain("!modelChoices.length");
  }
});

test("Mori session controls and its browser entry share the workspace cards", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  const sidebar = source("MoriAssistantDock.tsx");
  expect(mori).toMatch(/cardsTarget &&\s*createPortal\(\s*<MoriAssistantSidebar[\s\S]*?cardsTarget,/);
  expect(sidebar).toContain("onClick={() => onSwitchSession(item.threadId)}");
  expect(sidebar).toContain("onClick={()=>onOpenSession(s)}");
  expect(sidebar).toContain("moriAssistantTopicSidebar(assistantId)");
  expect(mori).toContain("moriAssistantOpenTopicSidebarSession(activeAssistantId,id,topicKind)");
  expect(sidebar).not.toContain("onOpenTask(task.id)");
  expect(app).toContain("sessionControlsRef: setMoriCardsTarget");
  expect(mori).not.toContain('className="mori-tasks"');
  expect(app).toContain('cardsTarget={moriCardsTarget}');
  expect(app).not.toContain('ref={setMoriCardsTarget}');
  const cards = source("WorkspaceFloatingCards.tsx");
  expect(app).toContain('<WorkspaceFloatingCards moriBrowser=');
  expect(cards).toContain('onClick={moriBrowser.onToggle}');
  expect(cards).toContain('ref={moriBrowser.sessionControlsRef}');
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

test("Mori settings locks page shell and scrolls only the active tab content", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  const css = source("mori-assistant.css");
  const styles = source("styles.css");
  expect(app).toContain('settingsSection === "moriAssistant" ? "settings-main is-fixed-shell" : "settings-main"');
  expect(app).toContain('"settings-content is-wide is-fixed-shell"');
  expect(mori).toContain('className="mori-toggle mori-header-enable"');
  expect(mori).toContain('className={modalTab ? "mori-settings-layout is-customization" : "mori-settings-layout"}');
  expect(css).toMatch(/\.mori-settings-layout\.is-customization\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);[^}]*grid-template-rows:\s*minmax\(0, 1fr\);/s);
  expect(mori).toContain('className="mori-settings-pane"');
  expect(mori).toContain('className="mori-settings-pane-scroll"');
  expect(styles).toMatch(/\.settings-main\.is-fixed-shell\s*\{[^}]*overflow:\s*hidden;/s);
  expect(css).toMatch(/\.mori-settings\s*\{[^}]*overflow:\s*hidden;/s);
  expect(css).toMatch(/\.mori-settings-layout\s*\{[^}]*grid-template-columns:\s*164px minmax\(0, 1fr\)/s);
  expect(css).toMatch(/\.mori-settings-tabs\s*\{[^}]*flex-direction:\s*column;/s);
  expect(css).toMatch(/\.mori-settings-pane-scroll\s*\{[^}]*overflow-y:\s*auto;/s);
  expect(css).toMatch(/\.mori-embedded-settings-body\s*\{[^}]*overflow:\s*hidden;/s);
  expect(css).toMatch(/@container mori-settings \(max-width: 580px\)/);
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
  expect(css).toMatch(/\.mori-work-nav\s*\{[^}]*-webkit-app-region:\s*no-drag\s*!important;/s);
});
