import { app, dialog, safeStorage, utilityProcess } from "electron";
import { networkInterfaces } from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateSharePassword } from "../shared/file-share";
import type {
  FileShareRequest,
  ShareItem,
  ShareNetworks,
  ShareNetwork,
  ShareInput,
} from "../shared/file-share";
import { inspectSource } from "./file-share-source";
import { hashPassword, type LocalShare, type ShareEvent } from "./file-share-server";
import type { SupabaseCenterDesktopClient } from "./supabase-center-client";
import { publishFile, revokeFile } from "./file-share-cloud";

type RecordItem = {
  item: ShareItem;
  local?: LocalShare;
  project?: string;
  owner?: string;
  password?: string;
  temporary?: boolean;
};
type Reply = { key: string; port: number; error?: string };
type Worker = Electron.UtilityProcess;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
function lanAddresses(): ShareNetwork[] {
  return Object.entries(networkInterfaces()).flatMap(([name, list]) =>
    (list ?? [])
      .filter(
        (a) =>
          !a.internal &&
          a.family === "IPv4" &&
          /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
      )
      .map((a) => ({ channel: "lan" as const, host: a.address, label: name + " · " + a.address })),
  );
}

export class FileShareManager {
  private records = new Map<string, RecordItem>();
  private uploads = new Map<string, AbortController>();
  private running = new Set<string>();
  private pending = new Map<string, { resolve: (port: number) => void; reject: (error: Error) => void }>();
  private child: Worker | undefined;
  private failure = "";
  private store = path.join(app.getPath("userData"), "file-shares.bin");
  constructor(
    private workerPath: string,
    private tail: () => Promise<{ host: string }>,
    private center: SupabaseCenterDesktopClient,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}
  private async networks(): Promise<ShareNetworks> {
    const addresses = lanAddresses();
    try {
      const { host } = await this.tail();
      addresses.push({ channel: "tailscale", host, label: "Tailscale · " + host });
      return { addresses };
    } catch (e) {
      return { addresses, tailError: message(e) };
    }
  }
  private async checkStore() {
    if (this.failure) throw Error(this.failure);
    // Electron 45 uses the same Keychain-backed v10 format on macOS for both
    // APIs, but initializes each key provider separately. Reuse the sync
    // provider used by the other stores until they can all migrate together.
    const available = this.platform === "darwin"
      ? safeStorage.isEncryptionAvailable()
      : await safeStorage.isAsyncEncryptionAvailable();
    if (!available || (this.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text"))
      throw Error("系统密钥存储不可用，无法安全保存分享");
  }
  private writes = Promise.resolve();
  private save() {
    const write = this.writes.then(async () => {
      const rows = [...this.records.values()].filter((record) => !record.temporary);
      if (!rows.length && !existsSync(this.store)) return;
      await this.checkStore();
      const content = JSON.stringify(rows);
      const encrypted = this.platform === "darwin"
        ? safeStorage.encryptString(content)
        : await safeStorage.encryptStringAsync(content);
      const tmp = this.store + "." + randomUUID();
      writeFileSync(tmp, encrypted, { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.store);
    });
    this.writes = write.catch((e) => {
      this.failure = message(e);
    });
    return write;
  }
  private persist() {
    void this.save().catch((e) => {
      this.failure = message(e);
    });
  }
  async restore() {
    if (!existsSync(this.store)) return;
    try {
      await this.checkStore();
      const encrypted = readFileSync(this.store);
      const content = this.platform === "darwin"
        ? safeStorage.decryptString(encrypted)
        : (await safeStorage.decryptStringAsync(encrypted)).result;
      const rows: RecordItem[] = JSON.parse(content);
      for (const record of rows) {
        const { item, local } = record;
        delete item.bytes;
        if (item.state === "uploading") {
          item.state = "failed";
          item.detail = "上传中断";
        }
        if (item.expires < Date.now() && item.state === "active") item.state = "expired";
        if (item.state !== "active") {
          delete record.password;
          delete record.local;
          item.url = "";
        }
        if (item.state !== "active" && item.expires < Date.now() - 7 * 86400000) continue;
        this.records.set(item.id, record);
        if (item.state !== "active" || !local) continue;
        try {
          await inspectSource(local.source);
          if (!(await this.address(item.channel, local.host)) || !local.port) throw Error("原网络不可用");
          await this.start(local);
        } catch (e) {
          item.state = "paused";
          item.detail = message(e);
        }
      }
      await this.save();
    } catch (e) {
      this.failure = message(e);
    }
  }
  private async address(channel: string, host: string) {
    return channel === "lan"
      ? lanAddresses().some((a) => a.host === host)
      : channel === "tailscale" && (await this.tail()).host === host;
  }
  async networkChanged() {
    for (const { item, local } of this.records.values()) {
      if (!local || item.state !== "active") continue;
      if (!(await this.address(item.channel, local.host).catch(() => false))) {
        item.state = "paused";
        item.detail = "网络地址不可用，请重新分享";
        await this.send({ stop: item.id }).catch((e) => {
          item.detail = message(e);
        });
        this.persist();
      }
    }
  }
  private monitor: ReturnType<typeof setInterval> | undefined;
  private checking = false;
  private disposeIdle() {
    if (!this.pending.size && !this.running.size) this.shutdown();
  }
  shutdown() {
    clearInterval(this.monitor);
    this.child?.kill();
    this.child = undefined;
  }
  private event(event: ShareEvent) {
    const item = this.records.get(event.id)?.item;
    if (event.kind === "idle") {
      this.running.delete(event.id);
      this.disposeIdle();
    } else if (item && event.kind === "progress") {
      item.bytes = event.bytes ?? 0;
    } else if (item) {
      item.state = event.kind === "expired" ? "expired" : "paused";
      if (event.kind === "changed") item.detail = "文件已变化或不可读";
      this.persist();
    }
  }
  private async start(share: LocalShare) {
    if (!this.child) {
      const worker = (this.child = utilityProcess.fork(this.workerPath, [], {
        serviceName: "Mori File Share",
      }));
      this.monitor = setInterval(() => {
        if (this.checking) return;
        this.checking = true;
        void this.networkChanged().finally(() => {
          this.checking = false;
        });
      }, 30000);
      worker.on("message", (data: Reply | ShareEvent) => {
        if (this.child !== worker) return;
        if (!("key" in data)) return this.event(data);
        const wait = this.pending.get(data.key);
        this.pending.delete(data.key);
        if (data.error) wait?.reject(Error(data.error));
        else wait?.resolve(data.port);
      });
      worker.on("exit", () => {
        if (this.child !== worker) return;
        clearInterval(this.monitor);
        this.child = undefined;
        for (const request of this.pending.values()) request.reject(Error("文件服务已退出"));
        this.pending.clear();
        for (const id of this.running) {
          const item = this.records.get(id)?.item;
          if (item?.state === "active") {
            item.state = "paused";
            item.detail = "文件服务异常退出";
          }
        }
        this.running.clear();
        this.persist();
      });
    }
    this.running.add(share.id);
    try {
      share.port = await this.send({ share });
    } catch (e) {
      this.running.delete(share.id);
      this.disposeIdle();
      throw e;
    }
  }
  private async send(data: { share: LocalShare } | { stop: string }) {
    const key = randomUUID();
    try {
      return await new Promise<number>((resolve, reject) => {
        if (!this.child) return reject(Error("文件服务未启动"));
        this.pending.set(key, { resolve, reject });
        this.child.postMessage({ key, ...data });
      });
    } finally {
      this.pending.delete(key);
      this.disposeIdle();
    }
  }
  private async stop(id: string) {
    const record = this.records.get(id);
    if (!record) throw Error("分享不存在");
    const { item } = record;
    if (this.uploads.has(id)) {
      this.uploads.get(id)!.abort();
      return;
    }
    if (record.project && item.state === "active")
      await revokeFile(this.center, record.project, id, record.owner);
    if (this.running.has(id)) await this.send({ stop: id });
    item.state = "stopped";
    item.url = "";
    delete record.local;
    delete record.password;
    if (!record.temporary) await this.save();
  }
  async create(input: ShareInput, threadId?: string, signal?: AbortSignal) {
    const temporary = input.channel !== "supabase" && !input.restore;
    if (!temporary) await this.checkStore();
    const { seconds, password, channel, host } = input;
    if (
      ![600, 3600, 86400, 604800].includes(seconds) ||
      typeof password !== "string" ||
      password.length > 128 ||
      (password && !password.trim()) ||
      !input.source.identity
    )
      throw Error("分享参数无效");
    signal?.throwIfAborted();
    const source = await inspectSource(input.source);
    const id = randomUUID();
    const token = randomBytes(24).toString("base64url");
    const item: ShareItem = {
      id,
      name: source.name,
      size: source.size,
      expires: Date.now() + seconds * 1000,
      channel,
      protected: !!password,
      state: "active",
      url: "",
      ...(threadId ? { threadId } : {}),
    };
    const record: RecordItem = { item, temporary, ...(password ? { password } : {}) };
    if (channel === "supabase") {
      item.state = "uploading";
      const controller = new AbortController();
      const abortUpload = () => controller.abort();
      if (signal?.aborted) controller.abort();
      else signal?.addEventListener("abort", abortUpload, { once: true });
      this.uploads.set(id, controller);
      this.records.set(id, record);
      try {
        await this.save();
        const result = await publishFile(
          this.center,
          { ...input, source },
          id,
          token,
          controller.signal,
          (bytes) => {
            item.bytes = bytes;
          },
        );
        record.project = result.project;
        record.owner = result.owner;
        if (!result.scheduled)
          item.detail = "后端未启用定时清理。链接仍会过期，存储对象需由管理员配置清理任务。";
        item.url = result.url;
        item.expires = result.expires;
        item.state = "active";
      } catch (e) {
        item.state = controller.signal.aborted ? "stopped" : "failed";
        item.detail = message(e);
        this.persist();
        throw e;
      } finally {
        signal?.removeEventListener("abort", abortUpload);
        this.uploads.delete(id);
        delete item.bytes;
      }
    } else {
      if (!(await this.address(channel, host))) throw Error("所选网络不可用");
      const local: LocalShare = {
        id,
        token,
        host,
        port: 0,
        source,
        expires: item.expires,
        tail: channel === "tailscale",
        hash: password ? await hashPassword(password, token) : "",
      };
      await this.start(local);
      item.url = `http://${host}:${local.port}/s/${token}`;
      record.local = local;
      this.records.set(id, record);
    }
    try {
      if (!temporary) await this.save();
    } catch (error) {
      await this.stop(id);
      throw error;
    }
    return item;
  }
  async tool(threadId: string, root: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const owned = this.snapshot().items.filter((i) => i.threadId === threadId);
    const summary = ({ id, name, channel, expires, state }: ShareItem) => ({
      id,
      name,
      channel,
      expires,
      state,
    });
    if (args.action === "list") return { id: undefined, items: owned.map(summary) };
    if (args.action === "stop") {
      const item = owned.find((i) => i.id === args.id);
      if (!item) throw Error("当前会话没有此分享");
      await this.stop(item.id);
      return { id: item.id, state: "stopped" };
    }
    const { channel } = args;
    if (
      args.action !== "create" ||
      typeof args.path !== "string" ||
      !args.path ||
      (channel !== "lan" && channel !== "tailscale" && channel !== "supabase")
    )
      throw Error("请指定文件和分享渠道");
    const source = await inspectSource({ root, path: path.resolve(root, args.path) });
    const seconds = args.seconds ?? 3600;
    if (typeof seconds !== "number" || ![600, 3600, 86400, 604800].includes(seconds))
      throw Error("有效期无效");
    const networks =
      channel === "supabase"
        ? []
        : channel === "lan"
          ? lanAddresses()
          : (await this.networks()).addresses.filter((a) => a.channel === channel);
    const host = channel === "supabase" ? "" : networks.find((n) => !args.host || args.host === n.host)?.host;
    if (host === undefined) throw Error("无法使用所选网络");
    signal?.throwIfAborted();
    return summary(
      await this.create(
        { source, seconds, channel, host, password: generateSharePassword() },
        threadId,
        signal,
      ),
    );
  }
  snapshot() {
    return {
      items: [...this.records.values()]
        .reverse()
        .map(({ item }) =>
          item.state === "active" && item.expires <= Date.now()
            ? { ...item, state: "expired" as const }
            : item,
        ),
      ...(this.failure ? { error: this.failure } : {}),
    };
  }
  async handle(req: FileShareRequest) {
    switch (req.action) {
      case "secret": {
        const record = this.records.get(req.id);
        return record?.item.state === "active" && record.item.expires > Date.now()
          ? (record.password ?? "")
          : "";
      }
      case "pick": {
        const result = await dialog.showOpenDialog({ properties: ["openFile"] });
        return result.filePaths[0] ? inspectSource({ path: result.filePaths[0] }) : undefined;
      }
      case "inspect":
        return inspectSource(req);
      case "networks":
        return this.networks();
      case "list":
        return this.snapshot();
      case "stop":
        return this.stop(req.id);
      case "create":
        return this.create(req.input);
      default:
        throw Error("未知分享操作");
    }
  }
}
