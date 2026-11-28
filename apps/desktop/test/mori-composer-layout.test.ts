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
  expect(mori).toContain('t("moriUi.moriAssistant.queueHint")');
});

test("Mori session controls and its browser entry share the workspace cards", () => {
  const mori = source("MoriAssistant.tsx");
  const app = source("App.tsx");
  expect(mori).toContain('className="mori-card-history"');
  expect(mori).toMatch(/id="mori-conversation-history"[\s\S]*?defaultExpanded=\{false\}/);
  expect(app).toContain('cardsTarget={moriCardsTarget}');
  expect(app).not.toContain('ref={setMoriCardsTarget}');
  const cards = source("WorkspaceFloatingCards.tsx");
  expect(app).toContain('<WorkspaceFloatingCards moriBrowser=');
  expect(cards).toContain('onClick={moriBrowser.onToggle}');
  expect(cards).toContain('ref={moriBrowser.sessionControlsRef}');
  expect(mori).not.toContain('t("moriUi.moriAssistant.browser")');
  expect(mori).not.toContain('mori-workspace-card');
  expect(mori).not.toContain('<FloatingConversation');
  expect(app).not.toContain('MoriAssistantSurface mode="panel"');
});
