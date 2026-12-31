import { afterEach, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { ConversationStore } from "../src/main/conversation-store";

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const REF_A = `sha256:${"a".repeat(64)}`;

function createStore() {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  const store = new ConversationStore(db, { freshStorageMode: "v2_only" });
  store.initialize();
  return store;
}

test("listLandingComposerDrafts returns only non-empty landing drafts", () => {
  const store = createStore();
  store.saveComposerDraft("thread:t1", "已有会话草稿");
  store.saveComposerDraft("landing:/workspace/worktree-only", "   ", [], undefined, "wt_1");
  store.saveComposerDraft("landing:/workspace/text-draft", "做一个 checkin skills");
  store.saveComposerDraft("landing:/workspace/image-draft", "", [
    { mediaType: "image/png", contentRef: REF_A },
  ]);

  const drafts = store.listLandingComposerDrafts();
  expect(drafts.map((item) => ({
    projectPath: item.projectPath,
    prompt: item.prompt,
    hasAttachments: item.hasAttachments,
  }))).toEqual(
    expect.arrayContaining([
      { projectPath: "/workspace/text-draft", prompt: "做一个 checkin skills", hasAttachments: false },
      { projectPath: "/workspace/image-draft", prompt: "", hasAttachments: true },
    ]),
  );
  expect(drafts).toHaveLength(2);
  expect(drafts.every((item) => item.updatedAt.length > 0)).toBe(true);

  store.deleteComposerDraft("landing:/workspace/text-draft");
  expect(store.listLandingComposerDrafts().map((item) => item.projectPath)).toEqual([
    "/workspace/image-draft",
  ]);
});
