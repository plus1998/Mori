import { expect, test } from "bun:test";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveAssistantPaths } from "../src/main/assistant-registry";
import { ConversationStore } from "../src/main/conversation-store";
import { createAssistantWorkspaceMatcher, legacyMoriAssistantWorkspace } from "../src/main/mori-assistant-workspace";

const dataDir = path.resolve("/tmp/visibility-test/data");
const personal = path.resolve("/tmp/visibility-test/Mori Workspace Dev");
const isAssistantWorkspace = createAssistantWorkspaceMatcher(dataDir, personal);
const work = (id: string) => resolveAssistantPaths(dataDir, personal, id).workspaceDir;
const hidden = [personal, legacyMoriAssistantWorkspace(dataDir), work("work_default"), work("work_ops-2")];
const project = path.resolve("/tmp/visibility-test/projects/work_default/workspace");

test("only reserved assistant directories are hidden, including unregistered work profiles", () => {
  for (const workspace of hidden) expect(isAssistantWorkspace(workspace + path.sep)).toBe(true);
  expect(isAssistantWorkspace(project)).toBe(false);
  expect(isAssistantWorkspace(personal + " copy")).toBe(false);
  expect(isAssistantWorkspace(path.join(dataDir, "assistants-backup", "work_default", "workspace"))).toBe(false);
  expect(isAssistantWorkspace(path.join(dataDir, "assistants", "work_default", "workspace-copy"))).toBe(false);
});

test("assistant chats stay available internally but not in desktop, mobile, @ references or history search", () => {
  const db = new DatabaseSync(":memory:");
  const store = new ConversationStore(db, { isAssistantWorkspace });
  try {
    store.initialize();
    const v2 = store.conversationV2();
    for (const [index, workspacePath] of [project, ...hidden].entries()) {
      const id = index === 0 ? "dispatched-task" : "assistant-" + index;
      const now = new Date(Date.UTC(2026, 11, 1 + index)).toISOString();
      store.saveThread({
        id, workspacePath, title: "同步进度", prompt: "同步进度", message: "",
        status: index === 0 ? "completed" : "running", createdAt: now, updatedAt: now,
      });
      v2.appendBatch([{
        conversationId: id, turnId: "turn-" + id, runId: "run-" + id, eventId: "event-" + id,
        messageId: "msg-" + id, type: "message.created", occurredAt: now,
        payload: { role: "assistant", channel: "answer", body: "同步进度", status: "final" },
      }]);
    }

    expect(store.listThreads()).toHaveLength(hidden.length + 1);
    expect(store.getThread("assistant-3")?.workspacePath).toBe(work("work_default"));
    expect(store.getProjectThread("assistant-3")).toBeUndefined();
    expect(store.getProjectThread("dispatched-task")?.workspacePath).toBe(project);
    expect(store.listProjectThreads().map((t) => t.id)).toEqual(["dispatched-task"]);
    const first = store.listInitialThreads(1);
    expect(first.threads.map((t) => t.id)).toEqual(["dispatched-task"]);
    expect(Object.keys(first.pages)).toEqual([project]);
    for (const workspace of hidden) expect(() => store.listThreadPage(workspace)).toThrow("助手入口");
    expect(store.listThreadPage(project).totalCount).toBe(1);
    expect(store.searchThreadReferences("同步", 1).map((t) => t.id)).toEqual(["dispatched-task"]);
    expect(store.searchConversationHistoryFts({ query: "同步", limit: 1 }).map((t) => t.conversationId))
      .toEqual(["dispatched-task"]);
    expect(store.searchConversationHistoryFts({ query: "同步", projectPath: work("work_default") })).toEqual([]);
  } finally {
    db.close();
  }
});
