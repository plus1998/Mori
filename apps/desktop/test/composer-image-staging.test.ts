import { expect, test } from "bun:test";
import {
  ComposerDraftWrites,
  ComposerImageStaging,
  appendStagedComposerImage,
  composerImageDestination,
  type ComposerImageScope,
} from "../src/renderer/composer-image-staging";
import type { ComposerImageAttachment } from "../src/renderer/composer-attachments";
import type { PromptImageStageResult } from "../src/shared/ipc";

const image = () => new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], "screen.png", { type: "image/png" });
const scope = (key: string, followUpId?: string): ComposerImageScope => ({ contextKey: key, followUpId });
function defer<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const staged = (id: string): PromptImageStageResult => ({
  path: "/spool/" + id + ".png", contentRef: "sha256:" + "a".repeat(64), byteLength: 7,
});

function fixture() {
  let owner = scope("thread:a");
  let revision = 0;
  const staging = new ComposerImageStaging(() => { revision++; });
  const drafts = new Map<string, ComposerImageAttachment[]>();
  const released: string[] = [];
  const revoked: string[] = [];
  const events: string[] = [];
  const keyFor = (target: ComposerImageScope) => target.followUpId ? "edit:" + target.followUpId : target.contextKey!;
  const attachments = (target: ComposerImageScope) => drafts.get(keyFor(target)) ?? [];
  const add = (target: ComposerImageScope, files: File[], stage: () => Promise<PromptImageStageResult>, ready?: Promise<unknown>) =>
    staging.add({ scope: target, files, ...(ready ? { ready } : {}),
      getCount: () => attachments(target).length, stage,
      release: async (path) => { released.push(path); },
      revoke: (attachment) => { revoked.push(attachment.id); },
      commit: (attachment) => {
        const destination = composerImageDestination(target, owner);
        if (destination === "discard") return false;
        const next = appendStagedComposerImage(attachments(target), attachment);
        if (!next) return false;
        drafts.set(keyFor(target), next);
        events.push(destination);
        return true;
      },
    });
  return { staging, drafts, released, revoked, events, add, attachments, setOwner: (value: ComposerImageScope) => { owner = value; }, revision: () => revision };
}

test("actual async paste/stage handler keeps a delayed screenshot in its original draft after a switch", async () => {
  const f = fixture();
  const started = defer<void>(), finish = defer<PromptImageStageResult>();
  const a = scope("thread:a"), b = scope("thread:b");
  const upload = f.add(a, [image()], () => { started.resolve(); return finish.promise; });
  await started.promise;
  expect(f.staging.hasPending(a)).toBe(true);
  f.setOwner(b);
  expect(f.staging.hasPending(b)).toBe(false);
  finish.resolve(staged("a"));
  await upload;
  expect(f.attachments(b)).toHaveLength(0);
  expect(f.events).toEqual(["inactive-draft"]);
  expect(f.attachments(a).map(a => a.path)).toEqual(["/spool/a.png"]);
  f.setOwner(a);
  expect(f.attachments(a)).toHaveLength(1);
  expect(f.staging.hasPending(a)).toBe(false);
  expect(f.released).toEqual([]);
});

test("finish after navigating away and back merges into the same visible draft exactly once", async () => {
  const f = fixture();
  const a = scope("thread:a"), wait = defer<PromptImageStageResult>(), started = defer<void>();
  const task = f.add(a, [image()], () => { started.resolve(); return wait.promise; });
  await started.promise;
  f.setOwner(scope("thread:b")); f.setOwner(a);
  wait.resolve(staged("back"));
  await task;
  expect(f.events).toEqual(["visible"]);
  expect(f.attachments(a)).toHaveLength(1);
});

test("explicit clear/delete invalidates an old upload even after recreating that same draft", async () => {
  const f = fixture(), a = scope("landing:/project");
  f.setOwner(a);
  const wait = defer<PromptImageStageResult>(), started = defer<void>();
  const task = f.add(a, [image()], () => { started.resolve(); return wait.promise; });
  await started.promise;
  f.staging.cancelContext(a.contextKey);
  await f.add(a, [image()], async () => staged("new"));
  wait.resolve(staged("old"));
  await task;
  expect(f.attachments(a).map(a => a.path)).toEqual(["/spool/new.png"]);
  expect(f.released).toEqual(["/spool/old.png"]);
  expect(f.revoked).toHaveLength(1);
  expect(f.staging.hasPending(a)).toBe(false);
});

test("late follow-up edit upload never enters the ordinary draft; an ordinary pending goes to its saved draft", async () => {
  const f = fixture(), a = scope("thread:a"), edit = scope("thread:a", "followup");
  expect(composerImageDestination(a, edit)).toBe("saved-draft");
  expect(composerImageDestination(edit, a)).toBe("discard");
  f.setOwner(edit);
  const wait = defer<PromptImageStageResult>(), started = defer<void>();
  const task = f.add(edit, [image()], () => { started.resolve(); return wait.promise; });
  await started.promise;
  f.staging.cancelEdit(edit); f.setOwner(a);
  wait.resolve(staged("edit")); await task;
  expect(f.attachments(a)).toHaveLength(0);
  expect(f.released).toEqual(["/spool/edit.png"]);
});

test("concurrent pastes enforce current capacity and release a surplus staged path; removed images are not resurrected", async () => {
  const f = fixture(), a = scope("thread:a");
  const base = Array.from({ length: 4 }, (_, i): ComposerImageAttachment => ({
    id: "base" + i, mediaType: "image/png", data: "AA==", previewUrl: "",
  }));
  f.drafts.set("thread:a", base);
  const first = defer<PromptImageStageResult>(), second = defer<PromptImageStageResult>();
  const s1 = defer<void>(), s2 = defer<void>();
  const one = f.add(a, [image()], () => { s1.resolve(); return first.promise; });
  const two = f.add(a, [image()], () => { s2.resolve(); return second.promise; });
  await Promise.all([s1.promise, s2.promise]);
  first.resolve(staged("one")); await one;
  second.resolve(staged("two")); await two;
  expect(f.attachments(a)).toHaveLength(5);
  expect(f.released).toEqual(["/spool/two.png"]);
  // Removing a visible item while another paste is pending does not restore it.
  f.drafts.set("thread:a", f.attachments(a).filter(i => i.id !== "base0"));
  const wait = defer<PromptImageStageResult>(), started = defer<void>();
  const task = f.add(a, [image()], () => { started.resolve(); return wait.promise; });
  await started.promise;
  f.drafts.set("thread:a", f.attachments(a).filter(i => i.id !== "base1"));
  wait.resolve(staged("three")); await task;
  expect(f.attachments(a).some(i => i.id === "base0" || i.id === "base1")).toBe(false);
  expect(f.attachments(a).map(i => i.path)).toContain("/spool/three.png");
});

test("failed stage retains actual bytes in original inactive draft, and cancellation during read never stages", async () => {
  const f = fixture(), a = scope("thread:a");
  const stagedResult = defer<PromptImageStageResult>(), started = defer<void>();
  const task = f.add(a, [image()], () => { started.resolve(); return stagedResult.promise; });
  await started.promise; f.setOwner(scope("thread:b"));
  stagedResult.reject(new Error("spool offline")); await task;
  expect(f.attachments(a)[0]?.data).toBeTruthy();
  expect(f.attachments(a)[0]?.path).toBeUndefined();
  const read = defer<ComposerImageAttachment | null>(), began = defer<void>();
  let stagedCalls = 0;
  const pending = f.staging.add({ scope: a, files: [image()], getCount: () => 0,
    read: () => { began.resolve(); return read.promise; }, stage: async () => { stagedCalls++; return staged("bad"); },
    commit: () => { throw new Error("cancelled batch committed"); }, revoke: i => { f.revoked.push(i.id); },
  });
  await began.promise; f.staging.cancelContext(a.contextKey);
  read.resolve({ id: "read", mediaType: "image/png", data: "AA==", previewUrl: "" }); await pending;
  expect(stagedCalls).toBe(0); expect(f.revoked).toContain("read");
});

test("per-context persistence queues old snapshot before inactive merge and eventual delete, independent of other contexts", async () => {
  const queue = new ComposerDraftWrites(), first = defer<void>(), order: string[] = [];
  const a = queue.enqueue("thread:a", async () => { order.push("old-a"); await first.promise; });
  const merge = queue.enqueue("thread:a", async () => { order.push("new-a"); });
  const b = queue.enqueue("thread:b", async () => { order.push("new-b"); });
  await b; expect(order).toEqual(["old-a", "new-b"]);
  const deleted = queue.enqueue("thread:a", async () => { order.push("delete-a"); });
  first.resolve(); await Promise.all([a, merge, deleted]);
  expect(order).toEqual(["old-a", "new-b", "new-a", "delete-a"]);
});

test("real draft deletion only releases its referenced spool, not a new upload for the same context", async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { PromptImageFileStore } = await import("../src/main/prompt-image-file-store");
  const { ConversationStore } = await import("../src/main/conversation-store");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "mori-composer-staging-"));
  const db = new DatabaseSync(":memory:");
  try {
    const images = new PromptImageFileStore(directory);
    const store = new ConversationStore(db, { freshStorageMode: "v2_only", promptImageFileStore: images });
    store.initialize();
    const key = "landing:/workspace";
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const old = await images.stageComposerImage({ contextKey: key, imageId: "previous", mediaType: "image/png", dataBase64: bytes.toString("base64") });
    store.saveComposerDraft(key, "old draft", [{ mediaType: "image/png", ...old }]);
    const newImage = await images.stageComposerImage({ contextKey: key, imageId: "next-upload", mediaType: "image/png", dataBase64: bytes.toString("base64") });
    // An outgoing empty draft save may happen during the upload.
    store.saveComposerDraft(key, "", []);
    for (let attempts = 0; attempts < 100; attempts++) {
      if (!await fs.stat(old.path).then(() => true, () => false)) break;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await expect(fs.stat(old.path)).rejects.toMatchObject({ code: "ENOENT" });
    // The pending renderer staging batch still owns this file.
    await expect(fs.readFile(newImage.path)).resolves.toEqual(bytes);
    store.saveComposerDraft(key, "new draft", [{ mediaType: "image/png", ...newImage }]);
    expect(store.getComposerDraft(key)?.attachments?.[0]?.path).toBe(newImage.path);
  } finally {
    db.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
