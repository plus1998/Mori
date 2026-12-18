import { expect, test } from "bun:test";
import { createElement } from "react";
import { AgentResourceEditorModal } from "../src/renderer/agent-resource-editor-modal";
import { createBlankSubagentOrchestrationForm, createResourceAgentFormFromTemplate } from "../src/renderer/agent-resource-form";
import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";
import type { ProviderConfigView } from "../src/shared/ipc";
import { renderLocalized } from "./i18n-test";

const provider: ProviderConfigView = {
  id: "provider_1",
  name: "Provider One",
  baseUrl: "https://example.test",
  requestPath: "",
  version: "v1",
  apiCompat: "anthropic",
  defaultModel: "model-default",
  enabled: true,
  hasApiKey: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const templates = [{ ...createBuiltInAgentTemplates()[0]!, id: "user.fixture.reader", name: "Reader", source: "user" as const, builtIn: false }];

function renderOrchestrationEditor(includeReader: boolean, locale: "zh-CN" | "en-US" = "zh-CN"): string {
  const form = createBlankSubagentOrchestrationForm({ providers: [provider], templates });
  if (includeReader) form.agents.push(createResourceAgentFormFromTemplate(templates[0]!));
  return renderLocalized(
    createElement(AgentResourceEditorModal, {
      form,
      setForm: () => {},
      providers: [provider],
      templates,
      mcpServers: [],
      mode: "create",
      scope: "orchestration",
      onClose: () => {},
      onSave: () => {},
    }),
    locale,
  );
}

test("Orchestration editor renders roster list with explicitly added Reader", () => {
  const markup = renderOrchestrationEditor(true);
  expect(markup).toContain('aria-label="SubAgents roster"');
  expect(markup).toContain("Reader");
  expect(markup).toContain('aria-label="编辑 Reader"');
  expect(markup).toContain('aria-label="移除 Reader"');
  expect(markup).not.toContain('aria-label="Agent 库"');
});

test("Orchestration editor exposes available custom Reader in add-template select", () => {
  const markup = renderOrchestrationEditor(false);
  expect(markup).toContain('value="user.fixture.reader"');
  expect(markup).toContain("Reader");
  expect(markup).not.toContain('aria-label="移除 Reader"');
});
