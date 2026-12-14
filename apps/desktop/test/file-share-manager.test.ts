import { expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const showMessageBox = mock(async () => ({ response: 0, checkboxChecked: false }));
let tempUserData = "";

class FakeUtilityProcess extends EventEmitter {
  killed = false;
  postMessage(payload: { key: string; share?: unknown; stop?: string }) {
    queueMicrotask(() => {
      this.emit("message", { key: payload.key, port: 43210 });
    });
  }
  kill() {
    this.killed = true;
    return true;
  }
}

mock.module("electron", () => ({
  app: { getPath: () => tempUserData },
  dialog: {
    showMessageBox,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptStringAsync: async (value: string) => Buffer.from(value, "utf8"),
    decryptStringAsync: async (value: Buffer) => ({ result: value.toString("utf8") }),
  },
  utilityProcess: {
    fork: () => new FakeUtilityProcess(),
  },
}));

const { FileShareManager } = await import("../src/main/file-share-manager");

test("FileShareManager.tool creates shares without blocking on dialog.showMessageBox", async () => {
  showMessageBox.mockClear();
  const root = await mkdtemp(path.join(tmpdir(), "mori-file-share-tool-"));
  tempUserData = root;
  const filePath = path.join(root, "artifact.txt");
  await writeFile(filePath, "hello share");

  const tail = mock(async () => ({ host: "100.64.0.10" }));
  const manager = new FileShareManager("/tmp/fake-worker.js", tail, {} as never);
  try {
    const created = await manager.tool("thr_1", root, {
      action: "create",
      path: "artifact.txt",
      channel: "tailscale",
    });

    expect(showMessageBox).not.toHaveBeenCalled();
    expect(created).toMatchObject({
      name: "artifact.txt",
      channel: "tailscale",
      state: "active",
    });
    expect("password" in created).toBe(false);
    expect("url" in created).toBe(false);

    const shareId = created.id ?? "";
    expect(shareId).not.toBe("");

    const secret = await manager.handle({ action: "secret", id: shareId });
    expect(secret).toMatch(/^[0-9]{4}$/);

    const listed = await manager.tool("thr_1", root, { action: "list" });
    expect(listed.items).toHaveLength(1);

    await manager.tool("thr_1", root, { action: "stop", id: shareId });
    expect(await manager.handle({ action: "secret", id: shareId })).toBe("");
  } finally {
    manager.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});

test("FileShareManager.tool for lan channel does not query Tailscale", async () => {
  showMessageBox.mockClear();
  const root = await mkdtemp(path.join(tmpdir(), "mori-file-share-lan-"));
  tempUserData = root;
  const filePath = path.join(root, "report.txt");
  await writeFile(filePath, "lan share");

  const tail = mock(async () => {
    throw new Error("should not query tailscale for lan");
  });
  const manager = new FileShareManager("/tmp/fake-worker.js", tail, {} as never);
  try {
    await manager
      .tool("thr_lan", root, {
        action: "create",
        path: "report.txt",
        channel: "lan",
        host: "192.0.2.1",
      })
      .catch(() => undefined);

    expect(tail).not.toHaveBeenCalled();
    expect(showMessageBox).not.toHaveBeenCalled();
  } finally {
    manager.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});
