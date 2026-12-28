import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { composerReferences, composerReferenceToken } from "../src/shared/composer-references";
import type { PromptImageAttachment, ThreadSummary } from "../src/shared/ipc";
import { projectTodoReference } from "../src/shared/project-todos";
import {
  encodeMergedFollowUpEnvelope,
  formatMergedFollowUpCopyText,
  parseMergedFollowUpEnvelope,
  sliceMergedFollowUpAttachments,
} from "../src/shared/thread-follow-up-merge";
import { executeFollowUpMutationCommand } from "../src/main/conversation-follow-up-command";
import { ConversationStore } from "../src/main/conversation-store";
import { ProjectTodoAgentService } from "../src/main/project-todo-agent-service";
import { ProjectTodoStore } from "../src/main/project-todo-store";
import { materializeMergedFollowUpPromptForAgent } from "../src/main/thread-follow-up-merge";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function createHarness() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "eco-follow-up-merge-"));
  cleanup.push(() => fs.rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, "eco.sqlite");
  const conversationDb = new DatabaseSync(filename);
  const conversations = new ConversationStore(conversationDb, {
    freshStorageMode: "v2_only",
    requiredStorageMode: "v2_only",
  });
  conversations.initialize();
  cleanup.push(() => conversationDb.close());

  const todoDb = new DatabaseSync(filename);
  const thumbnail = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`;
  const todos = new ProjectTodoStore(todoDb, thumbnail);
  cleanup.push(() => todos.close());

  let todoChangedCalls = 0;
  const todoAgent = new ProjectTodoAgentService({
    store: todos,
    workspacePath: () => "/project/app",
    changed: () => {
      todoChangedCalls += 1;
    },
    imageDirectory: path.join(directory, "todo-images"),
  });

  conversations.saveThread({
    id: "thread-1",
    title: "Merge Queue",
    prompt: "start",
    workspacePath: "/project/app",
    status: "running",
    message: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } satisfies ThreadSummary);

  const v2 = conversations.conversationV2();
  const imageBytesByRef = new Map<string, Buffer>();
  let seq = 0;

  const enqueue = (prompt: string, imageLabels: string[] = []) => {
    seq += 1;
    const attachments: PromptImageAttachment[] = imageLabels.map((label, idx) => {
      const hex = `${seq}${idx}`.padEnd(64, "a").slice(0, 64);
      const ref = `sha256:${hex}`;
      const bytes = Buffer.from(`png:${label}`);
      imageBytesByRef.set(ref, bytes);
      return { mediaType: "image/png", contentRef: ref, byteLength: bytes.length };
    });
    const message = v2.sendMessage({
      principalId: "desktop-local",
      conversationId: "thread-1",
      clientCommandId: `enqueue-${seq}`,
      text: prompt,
      ...(attachments.length ? { attachments } : {}),
    });
    const followUp = conversations.enqueueThreadFollowUp({
      threadId: "thread-1",
      prompt,
      ...(attachments.length ? { attachments } : {}),
      conversationMessageId: message.messageId,
    });
    return { followUp, message, attachments };
  };

  return {
    directory,
    conversations,
    v2,
    todos,
    todoAgent,
    thumbnail,
    getTodoChangedCalls: () => todoChangedCalls,
    enqueue,
    readAttachment: async (attachment: PromptImageAttachment) => {
      const bytes = attachment.contentRef ? imageBytesByRef.get(attachment.contentRef) : undefined;
      if (!bytes) throw new Error(`Missing image ${attachment.contentRef}`);
      return bytes.toString("base64");
    },
  };
}

test("merge, partial eject, and full split preserve per-item text, images, order and V2 integrity", async () => {
  const h = await createHarness();
  const a = h.enqueue("形象的视觉跟随不够灵动，眼睛动就行了");
  const b = h.enqueue("Hover到形象上显示编辑ICON", ["img-avatar"]);
  const c = h.enqueue("展开侧边栏放到这个位置", ["img-sidebar"]);
  const d = h.enqueue("保留在队列末尾的独立消息");

  const merged = h.conversations.mergeQueuedThreadFollowUps({
    threadId: "thread-1",
    followUpIds: [a.followUp.id, b.followUp.id, c.followUp.id],
    note: "这三处细节一起改",
  });

  expect(merged.cancelled).toHaveLength(3);
  expect(h.v2.getMessage("thread-1", a.message.messageId)?.isDeleted).toBe(true);
  expect(h.v2.getMessage("thread-1", b.message.messageId)?.isDeleted).toBe(true);
  expect(h.v2.getMessage("thread-1", c.message.messageId)?.isDeleted).toBe(true);
  expect(h.v2.getMessage("thread-1", d.message.messageId)?.isDeleted).toBe(false);

  const queuedAfterMerge = h.conversations.listThreadFollowUps("thread-1", { statuses: ["queued"] });
  expect(queuedAfterMerge.map((row) => row.id)).toEqual([merged.merged.id, d.followUp.id]);
  expect(merged.merged.attachments).toHaveLength(2);
  // No ephemeral todos are created while still queued!
  expect(h.todos.list()).toHaveLength(0);

  const env = parseMergedFollowUpEnvelope(merged.merged.prompt);
  expect(env?.note).toBe("这三处细节一起改");
  expect(env?.items.map((item) => item.imageCount)).toEqual([0, 1, 1]);
  expect(formatMergedFollowUpCopyText(env!)).toContain("这三处细节一起改");

  // Eject middle item (b) -> bundle retains 2 items, ejected item sits right after it.
  const ejected = h.conversations.splitQueuedThreadFollowUp({
    threadId: "thread-1",
    followUpId: merged.merged.id,
    removeItemId: env!.items[1]!.id,
  });
  expect(ejected.restored).toHaveLength(1);
  expect(ejected.restored[0]?.prompt).toBe("Hover到形象上显示编辑ICON");
  expect(ejected.restored[0]?.attachments).toEqual(b.attachments);
  expect(ejected.updated?.attachments).toEqual(c.attachments);

  const queuedAfterEject = h.conversations.listThreadFollowUps("thread-1", { statuses: ["queued"] });
  expect(queuedAfterEject).toHaveLength(3);
  expect(queuedAfterEject[1]?.prompt).toBe("Hover到形象上显示编辑ICON");
  expect(queuedAfterEject[2]?.id).toBe(d.followUp.id);

  // Full split remaining 2-item bundle -> restores a and c with exact attachments.
  const split = h.conversations.splitQueuedThreadFollowUp({
    threadId: "thread-1",
    followUpId: merged.merged.id,
  });
  expect(split.restored).toHaveLength(2);
  expect(split.restored[0]?.prompt).toBe("形象的视觉跟随不够灵动，眼睛动就行了");
  expect(split.restored[0]?.attachments).toBeUndefined();
  expect(split.restored[1]?.prompt).toBe("展开侧边栏放到这个位置");
  expect(split.restored[1]?.attachments).toEqual(c.attachments);
  expect(() => h.v2.validateIntegrity("thread-1")).not.toThrow();
});

test("materializing a merged prompt inlines short text and isolates imaged/long items as hidden read-only ephemeral todos", async () => {
  const h = await createHarness();
  const formal = h.todos.save({
    projectPath: "/project/app",
    text: "已有正式待办",
    images: [],
    completed: false,
    status: "pending",
  });
  const formalToken = composerReferenceToken(projectTodoReference(formal));

  const a = h.enqueue("眼睛动就行了");
  const b = h.enqueue(`Hover到形象上显示编辑ICON，顺便参考 ${formalToken}`, ["img-avatar"]);
  const c = h.enqueue("展开侧边栏放到这个位置", ["img-sidebar"]);

  const merged = h.conversations.mergeQueuedThreadFollowUps({
    threadId: "thread-1",
    followUpIds: [a.followUp.id, b.followUp.id, c.followUp.id],
  });

  const materialized = await materializeMergedFollowUpPromptForAgent(
    {
      workspacePath: "/project/app",
      prompt: merged.merged.prompt,
      attachments: merged.merged.attachments,
    },
    {
      todos: h.todos,
      readAttachment: h.readAttachment,
      thumbnail: h.thumbnail,
    },
  );

  expect(materialized.materialized).toBe(true);
  // Top-level attachments are cleared so images never mix in main context.
  expect(materialized.attachments).toBeUndefined();
  // Short plain text item 1 is directly inlined.
  expect(materialized.prompt).toContain("1. 眼睛动就行了");

  // Two ephemeral todos were created (for items 2 & 3), plus nested formal todo reference preserved.
  const refs = composerReferences(materialized.prompt).filter((ref) => ref.kind === "todo");
  const ephemeralIds = refs.map((ref) => ref.id).filter((id) => id !== formal.id);
  expect(ephemeralIds).toHaveLength(2);
  expect(refs.some((ref) => ref.id === formal.id)).toBe(true);

  // Ephemeral todos MUST NEVER appear in project todo lists, counts, search, or @todo references!
  expect(h.todos.list().map((item) => item.id)).toEqual([formal.id]);
  const page = h.todos.query({ completed: false });
  expect(page.items.map((item) => item.id)).toEqual([formal.id]);
  expect(page.counts).toEqual({ pending: 1, completed: 0 });
  expect(h.todoAgent.references().map((ref) => ref.id)).toEqual([formal.id]);
  const listResult = JSON.parse(
    (h.todoAgent.invoke("thread-1", "list_todos", {}).content[0] as { text: string }).text,
  );
  expect(listResult.items.map((item: { todoId: string }) => item.todoId)).toEqual([formal.id]);

  // Resolving an ephemeral reference returns lean read-only metadata (no status/revision/statusTool)
  // and does not emit project-todo changed events.
  const beforeChanged = h.getTodoChangedCalls();
  const resolvedB = h.todoAgent.resolveReference("thread-1", ephemeralIds[0]!);
  const resolvedC = h.todoAgent.resolveReference("thread-1", ephemeralIds[1]!);
  expect(h.getTodoChangedCalls()).toBe(beforeChanged);
  expect(resolvedB).toMatchObject({
    type: "todo",
    todoId: ephemeralIds[0],
    ephemeral: true,
    imageCount: 1,
    readTool: "mori_context.read_todo",
  });
  expect("statusTool" in resolvedB).toBe(false);
  expect("status" in resolvedB).toBe(false);
  expect("revision" in resolvedB).toBe(false);

  // Agent reads each ephemeral item with includeImages=true and gets its exact bound image!
  const readB = h.todoAgent.invoke("thread-1", "read_todo", { todoId: ephemeralIds[0], includeImages: true }, "inline");
  const readC = h.todoAgent.invoke("thread-1", "read_todo", { todoId: ephemeralIds[1], includeImages: true }, "inline");
  expect(readB.content[1]).toMatchObject({ type: "image", data: Buffer.from("png:img-avatar").toString("base64") });
  expect(readC.content[1]).toMatchObject({ type: "image", data: Buffer.from("png:img-sidebar").toString("base64") });

  // Another thread without grant cannot read the ephemeral todo.
  expect(() =>
    h.todoAgent.invoke("thread-other", "read_todo", { todoId: ephemeralIds[0] }),
  ).toThrow("只能读取当前会话中引用的临时合并条目");

  // Ephemeral todos are strictly read-only.
  expect(() =>
    h.todoAgent.invoke("thread-1", "update_todo_status", { todoId: ephemeralIds[0], revision: 1, status: "completed" }),
  ).toThrow("只读临时条目");
  expect(() =>
    h.todos.updateStatus({ id: ephemeralIds[0]!, revision: 1, status: "completed" }),
  ).toThrow("read-only");
});

test("merge rejects stale/claimed rows and transport retries reuse the committed receipt", async () => {
  const h = await createHarness();
  const a = h.enqueue("消息 A");
  const b = h.enqueue("消息 B");
  const c = h.enqueue("消息 C");

  // Claim a before merging -> attempting to merge [a, b] must fail cleanly without mutating b.
  h.conversations.claimQueuedThreadFollowUps("thread-1", { followUpId: a.followUp.id });
  expect(() =>
    h.conversations.mergeQueuedThreadFollowUps({
      threadId: "thread-1",
      followUpIds: [a.followUp.id, b.followUp.id],
    }),
  ).toThrow("部分排队消息已发送或不存在");
  expect(h.conversations.getThreadFollowUp("thread-1", b.followUp.id)?.status).toBe("queued");

  // Idempotent command retry for merging [b, c].
  const command = {
    principalId: "mobile:phone-1",
    clientCommandId: "merge-cmd-1",
    conversationId: "thread-1",
    expectedHistoryRevision: h.v2.head("thread-1").historyRevision,
    operation: "merge",
    request: { followUpIds: [b.followUp.id, c.followUp.id] },
  };
  const deps = {
    v2: h.v2,
    execute: () =>
      h.conversations.mergeQueuedThreadFollowUps({
        threadId: "thread-1",
        followUpIds: [b.followUp.id, c.followUp.id],
      }),
    errorMessage: (error: unknown) => String(error),
  };
  const first = await executeFollowUpMutationCommand(command, deps);
  const retry = await executeFollowUpMutationCommand(command, deps);
  expect(retry.merged.id).toBe(first.merged.id);
  expect(h.conversations.listThreadFollowUps("thread-1", { statuses: ["queued"] })).toHaveLength(1);
});

test("sliceMergedFollowUpAttachments partitions flat attachments accurately", () => {
  const env = parseMergedFollowUpEnvelope(
    encodeMergedFollowUpEnvelope({
      items: [
        { id: "1", prompt: "a", imageCount: 0 },
        { id: "2", prompt: "b", imageCount: 2 },
        { id: "3", prompt: "c", imageCount: 1 },
      ],
    }),
  )!;
  expect(sliceMergedFollowUpAttachments(env.items, ["p1", "p2", "p3"])).toEqual([
    [],
    ["p1", "p2"],
    ["p3"],
  ]);
});
