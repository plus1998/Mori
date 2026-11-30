import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const rendererDir = new URL("../src/renderer/", import.meta.url);
const source = (file: string) => readFileSync(new URL(file, rendererDir), "utf8");

test("Mori and project conversations use the same Composer and Feed components", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  for (const component of [
    "ComposerSurface", "ComposerSkillsInput", "ComposerAttachmentStrip", "ComposerMainModelPicker",
    "LazyActivityLogView", "ConversationWorkspaceLayout",
  ]) {
    expect(mori).toContain(`<${component}`);
    expect(app).toContain(`<${component}`);
  }
  expect(mori).toContain("<ConversationChatShell");
  expect(source("FloatingConversation.tsx")).toContain("<ConversationChatShell");
  expect(mori).not.toContain("<textarea");
});

test("Mori session controls and its browser entry share the workspace cards", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  expect(mori).toContain('className="mori-card-history"');
  expect(mori).toMatch(/id="mori-conversation-history"[\s\S]*?defaultExpanded=\{false\}/);
  expect(mori).toContain('id="mori-work-tasks"');
  expect(mori).toContain('className="mori-card-tasks"');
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
