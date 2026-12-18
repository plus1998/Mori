import { expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const showMessageBox = mock(async () => ({ response: 0, checkboxChecked: false }));
let tempUserData = "";

function sealForTest(value: string): Buffer {
  return Buffer.concat([Buffer.from("fake"), Buffer.from(value)]);
}

function openForTest(value: Buffer): string {
  if (value.subarray(0, 4).toString() !== "fake") throw new Error("Invalid test ciphertext");
  return value.subarray(4).toString();
}

const storage = {
  isEncryptionAvailable: mock(() => true),
  isAsyncEncryptionAvailable: mock(async () => true),
  getSelectedStorageBackend: mock(() => "keychain"),
  encryptString: mock(sealForTest),
  decryptString: mock(openForTest),
  encryptStringAsync: mock(async (value: string) => sealForTest(value)),
  decryptStringAsync: mock(async (value: Buffer) => ({ result: openForTest(value) })),
};

function resetStorageCalls() {
  for (const method of Object.values(storage)) method.mockClear();
}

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
  safeStorage: storage,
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

function shareRow(extras = {}) {
  return {
    item: {
      id: "share_legacy",
      name: "report.txt",
      size: 1,
      expires: Date.now() + 60_000,
      channel: "tailscale",
      state: "active",
      protected: true,
      url: "http://100.64.0.10:43210/s/test-token",
      ...extras,
    },
    password: "test-password",
  };
}

test("macOS restores and writes legacy shares without starting the async provider", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "mori-file-share-sync-"));
  tempUserData = root;
  const file = path.join(root, "file-shares.bin");
  const manager = new FileShareManager("/tmp/fake-worker.js", async () => ({ host: "100.64.0.10" }), {} as never, "darwin");
  try {
    const source = path.join(root, "report.txt");
    await writeFile(source, "report");
    const original = {
      ...shareRow({ bytes: 42 }),
      local: {
        id: "share_legacy",
        source: await manager.handle({ action: "inspect", path: source }),
        owner: "test-owner",
        token: "test-token",
        host: "100.64.0.10",
        port: 43210,
        expires: Date.now() + 60_000,
        tail: true,
        hash: "test-hash",
      },
    };
    await writeFile(file, await storage.encryptStringAsync(JSON.stringify([original])));
    resetStorageCalls();

    await manager.restore();

    expect(storage.isEncryptionAvailable).toHaveBeenCalled();
    expect(storage.decryptString).toHaveBeenCalledTimes(1);
    expect(storage.encryptString).toHaveBeenCalledTimes(1);
    expect(storage.isAsyncEncryptionAvailable).not.toHaveBeenCalled();
    expect(storage.decryptStringAsync).not.toHaveBeenCalled();
    expect(storage.encryptStringAsync).not.toHaveBeenCalled();
    const { bytes: _discardedProgress, ...restoredItem } = original.item;
    expect(await manager.handle({ action: "list" })).toEqual({ items: [restoredItem] });
    expect(await manager.handle({ action: "secret", id: original.item.id })).toBe("test-password");

    const oldReader = await storage.decryptStringAsync(await readFile(file));
    const oldRows = JSON.parse(oldReader.result);
    expect(oldRows[0].item.state).toBe("active");
    expect(oldRows[0].item).not.toHaveProperty("bytes");
    expect(oldRows[0].local.port).toBe(43210);
    expect(oldRows[0].password).toBe("test-password");
  } finally {
    manager.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});

test("macOS denial and unreadable ciphertext leave the old file untouched and do not try a second provider", async () => {
  for (const denied of [true, false]) {
    const root = await mkdtemp(path.join(tmpdir(), "mori-file-share-unavailable-"));
    tempUserData = root;
    resetStorageCalls();
    if (denied) storage.isEncryptionAvailable.mockReturnValueOnce(false);
    const file = path.join(root, "file-shares.bin");
    const original = denied ? sealForTest(JSON.stringify([shareRow()])) : Buffer.from("invalid test ciphertext");
    await writeFile(file, original);
    const manager = new FileShareManager("/tmp/fake-worker.js", async () => ({ host: "100.64.0.10" }), {} as never, "darwin");
    try {
      await manager.restore();
      const snapshot = await manager.handle({ action: "list" });
      const error = denied ? "系统密钥存储不可用，无法安全保存分享" : "Invalid test ciphertext";
      expect(snapshot).toEqual({ error, items: [] });
      await expect(manager.handle({
        action: "create",
        input: { channel: "tailscale", host: "100.64.0.10", seconds: 600, password: "", restore: true, source: { path: file } },
      })).rejects.toThrow(error);
      expect(storage.isEncryptionAvailable).toHaveBeenCalledTimes(1);
      expect(storage.isAsyncEncryptionAvailable).not.toHaveBeenCalled();
      expect(storage.decryptString).toHaveBeenCalledTimes(denied ? 0 : 1);
      expect(storage.decryptStringAsync).not.toHaveBeenCalled();
      expect(storage.encryptString).not.toHaveBeenCalled();
      expect(storage.encryptStringAsync).not.toHaveBeenCalled();
      expect(await readFile(file)).toEqual(original);
      expect(await readdir(root)).toEqual(["file-shares.bin"]);
    } finally {
      manager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  }
});

test("Linux and Windows keep async storage and Linux basic_text cannot write a share", async () => {
  for (const [platform, backend] of [["win32", "unused"], ["linux", "gnome_libsecret"], ["linux", "basic_text"]] as const) {
    const root = await mkdtemp(path.join(tmpdir(), "mori-file-share-non-mac-"));
    tempUserData = root;
    resetStorageCalls();
    storage.getSelectedStorageBackend.mockImplementation(() => backend);
    const file = path.join(root, "file-shares.bin");
    const original = sealForTest(JSON.stringify([shareRow({ bytes: 42 })]));
    await writeFile(file, original);
    const manager = new FileShareManager("/tmp/fake-worker.js", async () => ({ host: "100.64.0.10" }), {} as never, platform);
    try {
      await manager.restore();
      expect(storage.isEncryptionAvailable).not.toHaveBeenCalled();
      expect(storage.decryptString).not.toHaveBeenCalled();
      expect(storage.encryptString).not.toHaveBeenCalled();
      expect(storage.isAsyncEncryptionAvailable).toHaveBeenCalled();
      expect(storage.decryptStringAsync).toHaveBeenCalledTimes(backend === "basic_text" ? 0 : 1);
      expect(storage.encryptStringAsync).toHaveBeenCalledTimes(backend === "basic_text" ? 0 : 1);
      expect(await manager.handle({ action: "list" })).toMatchObject(
        backend === "basic_text" ? { items: [], error: "系统密钥存储不可用，无法安全保存分享" } : { items: [{ id: "share_legacy" }] },
      );
      expect((await readFile(file)).equals(original)).toBe(backend === "basic_text");
    } finally {
      manager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  }
});
