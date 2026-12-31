import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { MoriAssistantSnapshot } from "../shared/mori-assistant";
import { downloadWechatImage, WECHAT_CDN_BASE, type WechatInboundImage } from "./mori-assistant-wechat-image";
import { MoriWechatTyping, type WechatTypingDiagnostic } from "./mori-assistant-wechat-typing";
import { PromptImageFileStore, PROMPT_IMAGE_UPLOAD_MAX_BYTES as MAX_IMAGE_BYTES, type PersistedPromptImage } from "./prompt-image-file-store";

const BASE = "https://ilinkai.weixin.qq.com";
const TEXT_ITEM_TYPE = 1;
const IMAGE_ITEM_TYPE = 2;
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}
interface WechatMessage {
  id: string;
  userId: string;
  contextToken: string;
  text: string;
  images?: WechatInboundImage[];
  /** Never re-dispatch raw input after an uncertain host attempt. */
  resumeOnly?:boolean;
  status: "queued" | "running" | "done" | "failed";
  error?: string;
}
export interface WechatNotificationMedia {
  /** Absolute local image path. */
  path?: string;
  /** HTTP(S) image URL. */
  url?: string;
}
export interface WechatNotification {
  text?: string;
  image?: WechatNotificationMedia;
  /** Host-owned cancellation guard for a manual completion subscription. */
  followThreadId?: string;
  followRequestId?: string;
}
type WechatItem = {
  type: number;
  text_item?: { text: string };
  image_item?: {
    media: { encrypt_query_param: string; aes_key: string; encrypt_type: number };
    mid_size: number;
  };
};
interface WechatOutbox {
  id: string;
  userId: string;
  contextToken: string;
  text: string;
  itemList?: WechatItem[];
  sentItemCount?: number;
  error?: string;
  followThreadId?: string;
  followRequestId?: string;
}
interface WechatState {
  sentNotificationIds?: string[];
  token?: string;
  baseUrl?: string;
  userId?: string;
  cursor: string;
  inbox: WechatMessage[];
  outbox: WechatOutbox[];
}

export function validateWechatBaseUrl(raw: string): string {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    (url.hostname !== "ilinkai.weixin.qq.com" && !url.hostname.endsWith(".weixin.qq.com")) ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443")
  )
    throw new Error("微信返回了不受信任的服务器地址。");
  return url.origin;
}

export function parseWechatJson(raw: string): Record<string, unknown> {
  // Message IDs are opaque integers and can exceed Number.MAX_SAFE_INTEGER.
  const value = JSON.parse(
    raw.replace(/("(?:message_id|msg_id|svr_id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g, '$1"$2"'),
  );
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("微信返回了无效的响应。");
  return value;
}

export interface WechatReceiveResult {
  reply: string;
  unconfirmedSteerIds?: string[];
}

export type WechatSteerResult =
  | { status: "steered" }
  | { status: "duplicate" }
  | { status: "not_steerable" }
  | { status: "delivery_unknown"; reason: string };

interface ActiveWechatBatch {
  generation: number;
  originalMessageId:string;
  userId: string;
  steeredMessages: WechatMessage[];
  latestContextToken: string;
}

export class MoriAssistantWechat {
  private state: WechatState = { cursor: "", inbox: [], outbox: [] };
  private writes: Promise<void> = Promise.resolve();
  private controller: AbortController | undefined;
  private loop: Promise<void> | undefined;
  private draining = false;
  private enabled = false;
  private generation = 0;
  private drainWork: Promise<void> | undefined;
  private steerWork: Promise<void> | undefined;
  private answeringMessageId: string | undefined;
  private activeBatch: ActiveWechatBatch | undefined;
  private readonly downloadedImages = new Map<string, PersistedPromptImage[]>();
  private binding: AbortController | undefined;
  private typing: MoriWechatTyping | undefined;
  private waitingForInput = false;
  private feedbackError: string | undefined;
  private readonly imageStore: PromptImageFileStore;
  private readonly enqueueWork = new Map<string, Promise<void>>();
  private readonly outboxControllers = new Map<string, AbortController>();
  status: MoriAssistantSnapshot["wechat"] = { status: "disconnected" };
  constructor(
    private readonly file: string,
    private readonly deps: {
      changed(): void;
      receive(text: string, id: string, images: PersistedPromptImage[],pairingKey:string): Promise<string | WechatReceiveResult>;
      scopedQueue?():boolean;
      resumeMessage?(id:string,pairingKey:string,signal:AbortSignal):Promise<WechatReceiveResult>;
      respondIfPending?(text: string,id:string,originalId:string|undefined,pairingKey:string): Promise<boolean>;
      steerIfRunning?(text: string, id: string, images: PersistedPromptImage[]): Promise<WechatSteerResult>;
      canSendFollowNotification?(threadId: string, requestId: string | undefined): boolean;
      typingDiagnostic?: WechatTypingDiagnostic;
    },
  ) {
    this.imageStore = new PromptImageFileStore(path.dirname(file));
  }

  async load(): Promise<void> {
    try {
      const state = JSON.parse(await fs.readFile(this.file, "utf8")) as WechatState;
      if (!Array.isArray(state.inbox) || !Array.isArray(state.outbox) || typeof state.cursor !== "string")
        throw new Error("微信连接状态文件无效，原文件已保留。");
      if (
        state.outbox.some(
          (item) =>
            !item ||
            typeof item !== "object" ||
            typeof item.id !== "string" ||
            typeof item.userId !== "string" ||
            typeof item.contextToken !== "string" ||
            typeof item.text !== "string" ||
            (item.itemList !== undefined && !Array.isArray(item.itemList)) ||
            (item.sentItemCount !== undefined &&
              (!Number.isSafeInteger(item.sentItemCount) || item.sentItemCount < 0)),
        )
      )
        throw new Error("微信待发送通知无效，原文件已保留。");
      if (state.sentNotificationIds !== undefined && (!Array.isArray(state.sentNotificationIds) || state.sentNotificationIds.some(id => typeof id !== "string")))
        throw new Error("微信通知回执无效，原文件已保留。");
      if (state.baseUrl) validateWechatBaseUrl(state.baseUrl);
      this.state = state;
      let changed=false;
      for (const message of this.state.inbox) {
        if (message.text === "[此消息没有可处理的文字]") {message.text = "";changed=true;}
        if (message.status === "running") {
          changed=true;
          if(this.deps.scopedQueue?.()&&this.deps.resumeMessage&&!this.isDecisionReply(message.text)){
            message.status="queued";message.resumeOnly=true;
          }else{
            message.status = "failed";
            message.error = "应用退出中断了处理；原消息和附件保留，执行结果待核对，不会重复执行。";
          }
        }
      }
      if(changed)await this.save();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  /** Internal owner-navigation proof only. Never infer a prior pairing from desktop identity. */
  currentTopicPairingKey(): string | undefined {
    return this.enabled && this.state.token && this.state.userId && this.status.status==="connected"
      ? this.pairingKey(this.state.userId) : undefined;
  }

  private pairingKey(userId:string):string {
    return createHash("sha256").update(userId).digest("hex");
  }
  private isDecisionReply(text:string):boolean {
    return /^(?:允许|拒绝|回答)\s+[0-9A-F]{8}(?:\s|$)/i.test(text.trim());
  }

  private save(): Promise<void> {
    const content = JSON.stringify(this.state);
    const work = this.writes.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, content, { mode: 0o600 });
        await fs.rename(temp, this.file);
      } finally {
        await fs.rm(temp, { force: true });
      }
    });
    this.writes = work.catch(() => {});
    return work;
  }

  private update(status: MoriAssistantSnapshot["wechat"]): void {
    this.status = { ...status };
    delete this.status.feedbackError;
    if (this.feedbackError) this.status.feedbackError = this.feedbackError;
    this.deps.changed();
  }

  private async api(
    endpoint: string,
    body?: unknown,
    signal?: AbortSignal,
    login = false,
    loginBase = BASE,
    timeoutMs = 45_000,
    connection: Pick<WechatState, "token" | "baseUrl"> = this.state,
  ): Promise<Record<string, unknown>> {
    const uint = randomBytes(4).readUInt32BE(0).toString();
    const response = await fetch(`${login ? loginBase : (connection.baseUrl ?? BASE)}${endpoint}`, {
      method: body === undefined ? "GET" : "POST",
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)]),
      headers: {
        "Content-Type": "application/json",
        AuthorizationType: "ilink_bot_token",
        "X-WECHAT-UIN": Buffer.from(uint).toString("base64"),
        "iLink-App-Id": "bot",
        "iLink-App-ClientVersion": String(0x00020408),
        ...(!login && connection.token ? { Authorization: `Bearer ${connection.token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`微信请求失败（HTTP ${response.status}）。`);
    const value = parseWechatJson(await response.text());
    if (
      (value.ret !== undefined && typeof value.ret !== "number") ||
      (value.errcode !== undefined && typeof value.errcode !== "number")
    )
      throw new Error("微信返回了无效的状态码。");
    if (
      (typeof value.ret === "number" && value.ret !== 0) ||
      (typeof value.errcode === "number" && value.errcode !== 0)
    )
      throw new Error(
        `微信返回错误 ${value.ret || value.errcode}：${typeof value.errmsg === "string" ? value.errmsg : "请求未成功"}`,
      );
    return value;
  }

  private imageMimeType(value: string): string {
    const ext = path.extname(value).toLowerCase();
    if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
    if (ext === ".png") return "image/png";
    if (ext === ".gif") return "image/gif";
    if (ext === ".webp") return "image/webp";
    if (ext === ".bmp") return "image/bmp";
    throw new Error("微信图片只支持 PNG、JPEG、GIF、WEBP 或 BMP。");
  }

  private async readImage(media: WechatNotificationMedia): Promise<{ bytes: Buffer; mimeType: string }> {
    const local = media.path?.trim();
    const remote = media.url?.trim();
    if ((local ? 1 : 0) + (remote ? 1 : 0) !== 1)
      throw new Error("微信图片必须提供一个绝对路径或图片 URL。");
    if (local) {
      if (!path.isAbsolute(local)) throw new Error("微信图片路径必须是绝对路径。");
      const mimeType = this.imageMimeType(local);
      const stat = await fs.stat(local);
      if (!stat.isFile()) throw new Error("微信图片路径不是文件。");
      if (stat.size > MAX_IMAGE_BYTES) throw new Error("微信图片不能超过 20 MB。");
      return { bytes: await fs.readFile(local), mimeType };
    }
    if (!remote) throw new Error("微信图片必须提供一个绝对路径或图片 URL。");
    const url = new URL(remote);
    if (url.protocol !== "https:" && url.protocol !== "http:")
      throw new Error("微信图片 URL 必须使用 HTTP 或 HTTPS。");
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`微信图片下载失败（HTTP ${response.status}）。`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error("微信图片不能超过 20 MB。");
    const headerType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    const mimeType =
      headerType && /^image\/(?:png|jpe?g|gif|webp|bmp)$/.test(headerType)
        ? headerType === "image/jpg" ? "image/jpeg" : headerType
        : this.imageMimeType(url.pathname);
    return { bytes, mimeType };
  }

  private async uploadImage(media: WechatNotificationMedia, userId: string): Promise<WechatItem> {
    const { bytes } = await this.readImage(media);
    const rawSize = bytes.length;
    const cipherSize = Math.ceil((rawSize + 1) / 16) * 16;
    const fileKey = randomBytes(16).toString("hex");
    const aesKey = randomBytes(16);
    const upload = await this.api("/ilink/bot/getuploadurl", {
      filekey: fileKey,
      media_type: 1,
      to_user_id: userId,
      rawsize: rawSize,
      rawfilemd5: createHash("md5").update(bytes).digest("hex"),
      filesize: cipherSize,
      no_need_thumb: true,
      aeskey: aesKey.toString("hex"),
      base_info: { channel_version: "2.4.8", bot_agent: "Mori/1" },
    });
    const uploadFullUrl = typeof upload.upload_full_url === "string" ? upload.upload_full_url.trim() : "";
    const uploadParam = typeof upload.upload_param === "string" ? upload.upload_param : "";
    const uploadUrl =
      uploadFullUrl ||
      (uploadParam
        ? `${WECHAT_CDN_BASE}/upload?encrypted_query_param=${encodeURIComponent(uploadParam)}&filekey=${encodeURIComponent(fileKey)}`
        : "");
    if (!uploadUrl) throw new Error("微信没有返回图片上传地址。");
    const cipher = createCipheriv("aes-128-ecb", aesKey, null);
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    let downloadParam = "";
    let lastError: unknown;
    for (let attempt = 0; attempt < 3 && !downloadParam; attempt++) {
      try {
        const response = await fetch(uploadUrl, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: encrypted,
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) {
          const detail = response.headers.get("x-error-message") || `HTTP ${response.status}`;
          if (response.status >= 400 && response.status < 500)
            throw Object.assign(new Error(`微信图片上传失败：${detail}`), { retryable: false });
          throw new Error(`微信图片上传暂时失败：${detail}`);
        }
        downloadParam = response.headers.get("x-encrypted-param")?.trim() ?? "";
        if (!downloadParam) throw new Error("微信图片上传响应缺少下载参数。");
      } catch (error) {
        lastError = error;
        if (attempt === 2 || (error as { retryable?: boolean }).retryable === false) throw error;
      }
    }
    if (!downloadParam) throw lastError instanceof Error ? lastError : new Error("微信图片上传失败。");
    return {
      type: IMAGE_ITEM_TYPE,
      image_item: {
        media: {
          encrypt_query_param: downloadParam,
          // Match Tencent/ClawBot's outgoing media encoding: base64 of the hex key.
          aes_key: Buffer.from(aesKey.toString("hex")).toString("base64"),
          encrypt_type: 1,
        },
        mid_size: encrypted.length,
      },
    };
  }

  async bind(): Promise<void> {
    this.binding?.abort();
    const binding = new AbortController();
    this.binding = binding;
    const result = await this.api(
      "/ilink/bot/get_bot_qrcode?bot_type=3",
      { local_token_list: [] },
      binding.signal,
      true,
    );
    if (typeof result.qrcode !== "string" || typeof result.qrcode_img_content !== "string")
      throw new Error("微信未返回有效二维码。");
    this.update({ status: "waiting", qrContent: result.qrcode_img_content });
    void this.waitForLogin(result.qrcode, binding).catch((error) => {
      if (!binding.signal.aborted)
        this.update({ status: "error", error: error instanceof Error ? error.message : String(error) });
    });
  }

  private async waitForLogin(qrcode: string, binding: AbortController): Promise<void> {
    const deadline = Date.now() + 180_000;
    let loginBase = BASE;
    while (!binding.signal.aborted && Date.now() < deadline) {
      const result = await this.api(
        `/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`,
        undefined,
        binding.signal,
        true,
        loginBase,
      );
      if (result.status === "confirmed") {
        if (typeof result.bot_token !== "string" || typeof result.ilink_user_id !== "string")
          throw new Error("扫码成功但微信登录凭据不完整。");
        this.controller?.abort();
        await this.loop;
        await this.stopTyping("rebind");
        this.feedbackError = undefined;
        this.generation += 1;
        this.activeBatch = undefined;
        this.downloadedImages.clear();
        this.state = {
          token: result.bot_token,
          userId: result.ilink_user_id,
          baseUrl: validateWechatBaseUrl(typeof result.baseurl === "string" ? result.baseurl : loginBase),
          cursor: "",
          inbox: [],
          outbox: [],
        };
        await this.save();
        this.update({ status: "connected" });
        if (this.enabled) this.start();
        return;
      }
      if (result.status === "expired") throw new Error("二维码已过期，请重新生成。");
      if (result.status === "need_verifycode")
        throw new Error("微信要求输入验证码，第一版暂不支持此验证方式，请重新扫码。");
      if (result.status === "scaned_but_redirect" || result.status === "binded_redirect") {
        if (typeof result.redirect_host !== "string" || !result.redirect_host)
          throw new Error("微信登录重定向缺少目标地址。");
        loginBase = validateWechatBaseUrl(
          result.redirect_host.startsWith("https://")
            ? result.redirect_host
            : `https://${result.redirect_host}`,
        );
      }
      await pause(1000, binding.signal);
    }
    if (!binding.signal.aborted) throw new Error("二维码等待超时，请重新生成。");
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (this.enabled !== enabled)
      this.deps.typingDiagnostic?.("enabled", { enabled, hasToken: Boolean(this.state.token) });
    this.enabled = enabled;
    if (enabled && this.state.token) this.start();
    else if (!enabled) {
      await this.stopTyping("disabled");
      this.controller?.abort();
      await this.loop;
      this.update({ status: "disconnected" });
    }
  }

  setWaitingForInput(waiting: boolean): void {
    const wasWaiting = this.waitingForInput;
    this.waitingForInput = waiting;
    this.typing?.setWaiting(waiting);
    if (
      wasWaiting &&
      !waiting &&
      !this.answeringMessageId &&
      this.draining &&
      this.controller &&
      !this.controller.signal.aborted
    ) {
      this.scheduleSteer(this.controller.signal);
    }
  }

  private async stopTyping(reason: string): Promise<void> {
    const typing = this.typing;
    this.typing = undefined;
    await typing?.stop(reason);
  }

  private start(): void {
    if (this.loop) return;
    const controller = new AbortController();
    this.controller = controller;
    this.loop = this.poll(controller).finally(() => {
      this.loop = undefined;
    });
    void this.loop.catch((error) =>
      this.update({ status: "error", error: error instanceof Error ? error.message : String(error) }),
    );
  }

  private async poll(controller: AbortController): Promise<void> {
    let failures = 0;
    while (!controller.signal.aborted) {
      try {
        const data = await this.api(
          "/ilink/bot/getupdates",
          {
            get_updates_buf: this.state.cursor,
            base_info: { channel_version: "2.4.8", bot_agent: "Mori/1" },
          },
          controller.signal,
        );
        // iLink may omit the zero-valued ret field, including on successful polls.
        if (
          (data.msgs !== undefined && !Array.isArray(data.msgs)) ||
          (data.get_updates_buf !== undefined && typeof data.get_updates_buf !== "string") ||
          (data.ret === undefined && !Array.isArray(data.msgs) && typeof data.get_updates_buf !== "string")
        )
          throw new Error("微信返回了无效的消息拉取结果。");
        const msgs = Array.isArray(data.msgs) ? data.msgs : [];
        for (const raw of msgs) {
          const msg = raw as {
            message_id?: string | number;
            msg_id?: string | number;
            from_user_id?: string;
            context_token?: string;
            item_list?: Array<{
              type: number;
              text_item?: { text?: string };
              voice_item?: { text?: string };
              image_item?: WechatInboundImage;
            }>;
          };
          const messageId = msg.message_id ?? msg.msg_id;
          if (
            !msg.from_user_id ||
            msg.from_user_id !== this.state.userId ||
            !msg.context_token ||
            messageId === undefined
          )
            continue;
          const id = String(messageId);
          if (this.state.inbox.some((item) => item.id === id)) continue;
          const items = Array.isArray(msg.item_list) ? msg.item_list : [];
          const text = items
            .map((item) => item?.text_item?.text ?? item?.voice_item?.text)
            .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
            .join("\n");
          const images = items
            .filter((item) => item?.type === IMAGE_ITEM_TYPE)
            .map((item) => item.image_item ?? {});
          this.state.inbox.push({
            id,
            userId: msg.from_user_id,
            contextToken: msg.context_token,
            text,
            ...(images.length ? { images } : {}),
            status: "queued",
          });
        }
        if (typeof data.get_updates_buf === "string" && data.get_updates_buf)
          this.state.cursor = data.get_updates_buf;
        await this.save(); // Cursor and inbound queue are committed together before processing.
        if (this.draining) {
          if (this.deps.respondIfPending) {
            for (const message of this.state.inbox) {
              // A picture or caption must not be consumed as an answer to a pending approval.
              if (message.status !== "queued" || !message.text.trim() || message.images?.length||message.resumeOnly) continue;
              const scoped=this.deps.scopedQueue?.()===true;
              const batch=this.activeBatch;
              if(scoped&&(!batch||batch.userId!==message.userId||message.userId!==this.state.userId||
                 batch.generation!==this.generation||!this.isDecisionReply(message.text)))continue;
              this.answeringMessageId = message.id;
              let answered = false;
              if(scoped){message.status="running";await this.save();}
              try {
                answered = await this.deps.respondIfPending(message.text,message.id,batch?.originalMessageId,this.pairingKey(message.userId));
              } catch(error){
                if(!scoped)throw error;
                message.status="failed";
                message.error="这项确认没有得到有效授权或送达回执，未自动重试。";
                this.state.outbox.push({id:"mori-error-"+message.id,userId:message.userId,contextToken:message.contextToken,text:message.error});
                await this.save();
                continue;
              } finally {
                this.answeringMessageId = undefined;
              }
              if (answered||scoped) {
                if(!answered)this.state.outbox.push({id:"mori-error-"+message.id,userId:message.userId,contextToken:message.contextToken,
                  text:"这项确认已结束、确认码不匹配或不属于当前微信请求，未执行任何操作。"});
                message.status = "done";
                await this.save();
                break;
              }
            }
          }
          if (!this.waitingForInput) this.scheduleSteer(controller.signal);
        }
        this.update({ status: "connected" });
        failures = 0;
        this.drainWork ??= this.drain(controller.signal).finally(() => {
          this.drainWork = undefined;
        });
        await this.flushOutbox();
      } catch (error) {
        if (controller.signal.aborted) break;
        this.update({ status: "error", error: error instanceof Error ? error.message : String(error) });
        failures += 1;
        await pause(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)), controller.signal);
      }
    }
  }

  private async downloadMessageImages(
    message: WechatMessage,
    signal: AbortSignal,
  ): Promise<PersistedPromptImage[]> {
    const images: PersistedPromptImage[] = [];
    for (const image of message.images ?? []) {
      const { bytes, mediaType } = await downloadWechatImage(image, signal);
      signal.throwIfAborted();
      try {
        images.push(await this.imageStore.persistImageBytes(bytes, mediaType));
      } catch (cause) {
        const code = (cause as NodeJS.ErrnoException).code;
        throw new Error(`微信图片保存失败${code ? `（${code}）` : ""}。`, { cause });
      }
    }
    return images;
  }

  private scheduleSteer(signal: AbortSignal): void {
    if (this.deps.scopedQueue?.()||!this.deps.steerIfRunning || !this.draining || !this.activeBatch || this.waitingForInput) return;
    if (this.steerWork) return;
    const work = this.steerQueuedMessages(signal).finally(() => {
      if (this.steerWork === work) this.steerWork = undefined;
    });
    this.steerWork = work;
  }

  private async steerQueuedMessages(signal: AbortSignal): Promise<void> {
    const generation = this.generation;
    while (
      this.draining &&
      this.enabled &&
      !signal.aborted &&
      !this.waitingForInput &&
      generation === this.generation
    ) {
      const batch = this.activeBatch;
      if (!batch || batch.generation !== generation || !this.deps.steerIfRunning) break;
      const message = this.state.inbox.find(
        (item) =>
          item.status === "queued" &&
          item.id !== this.answeringMessageId &&
          item.userId === batch.userId &&
          Boolean(item.text.trim() || item.images?.length),
      );
      if (!message) break;
      message.status = "running";
      await this.save();
      if (generation !== this.generation) return;
      let images: PersistedPromptImage[];
      try {
        images = this.downloadedImages.get(message.id) ?? (await this.downloadMessageImages(message, signal));
        if (generation !== this.generation) return;
        if (images.length) {
          signal.throwIfAborted();
          this.downloadedImages.set(message.id, images);
        }
      } catch (error) {
        if (generation !== this.generation) return;
        if (signal.aborted && message.images?.length) {
          message.status = "queued";
          await this.save();
          return;
        }
        delete message.images;
        this.downloadedImages.delete(message.id);
        message.status = "failed";
        message.error = error instanceof Error ? error.message : String(error);
        this.state.outbox.push({
          id: `mori-error-${message.id}`,
          userId: message.userId,
          contextToken: message.contextToken,
          text: `Mori 处理未完成：${message.error}`,
        });
        await this.save();
        await this.flushOutbox();
        continue;
      }
      try {
        const outcome = await this.deps.steerIfRunning(message.text, message.id, images);
        if (generation !== this.generation) return;
        if (outcome.status === "steered") {
          delete message.images;
          this.downloadedImages.delete(message.id);
          if (this.activeBatch === batch) {
            batch.steeredMessages.push(message);
            batch.latestContextToken = message.contextToken;
          } else if (message.status === "running") {
            message.status = "done";
          }
          await this.save();
          continue;
        }
        if (outcome.status === "duplicate") {
          delete message.images;
          this.downloadedImages.delete(message.id);
          message.status = "done";
          await this.save();
          continue;
        }
        if (outcome.status === "delivery_unknown") {
          delete message.images;
          this.downloadedImages.delete(message.id);
          message.status = "failed";
          message.error = `中途发送状态未确认，为避免重复执行未自动重试：${outcome.reason}`;
          this.state.outbox.push({
            id: `mori-error-${message.id}`,
            userId: message.userId,
            contextToken: message.contextToken,
            text: `Mori 处理未完成：${message.error}`,
          });
          await this.save();
          await this.flushOutbox();
          continue;
        }
        message.status = "queued";
        await this.save();
        break;
      } catch (error) {
        if (generation !== this.generation) return;
        delete message.images;
        this.downloadedImages.delete(message.id);
        message.status = "failed";
        message.error = error instanceof Error ? error.message : String(error);
        this.state.outbox.push({
          id: `mori-error-${message.id}`,
          userId: message.userId,
          contextToken: message.contextToken,
          text: `Mori 处理未完成：${message.error}`,
        });
        await this.save();
        await this.flushOutbox();
      }
    }
  }

  private async drain(signal: AbortSignal): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    const generation = this.generation;
    try {
      while (this.enabled && generation === this.generation) {
        const message = this.state.inbox.find((item) => item.status === "queued");
        if (!message) break;
        message.status = "running";
        await this.save();
        if (generation !== this.generation) return;
        const connection = this.state;
        const traceId = randomUUID();
        const diagnostic: WechatTypingDiagnostic = (event, fields) =>
          this.deps.typingDiagnostic?.(event, { ...fields, traceId });
        const supported = Boolean(message.text.trim() || message.images?.length);
        diagnostic("processing", {
          waitingForInput: this.waitingForInput,
          enabled: this.enabled,
          supported,
        });
        const typing =
          this.enabled && supported
            ? new MoriWechatTyping({
                userId: message.userId,
                contextToken: message.contextToken,
                diagnostic,
                request: (endpoint, body, signal, timeoutMs) =>
                  this.api(endpoint, body, signal, false, BASE, timeoutMs, connection),
                report: (error) => {
                  if (generation !== this.generation) return;
                  this.feedbackError = error;
                  this.update(this.status);
                },
              })
            : undefined;
        this.typing = typing;
        typing?.setWaiting(this.waitingForInput);
        const batch: ActiveWechatBatch = {
          generation,
          originalMessageId:message.id,
          userId: message.userId,
          steeredMessages: [],
          latestContextToken: message.contextToken,
        };
        let cleanup: Promise<void> | undefined;
        const scoped=this.deps.scopedQueue?.()===true;
        let dispatched=false;
        try {
          const images = message.resumeOnly?[]:this.downloadedImages.get(message.id) ?? (await this.downloadMessageImages(message, signal));
          this.downloadedImages.delete(message.id);
          if (generation !== this.generation) return;
          if (images.length) signal.throwIfAborted();
          if (!scoped)delete message.images;
          if (supported||message.resumeOnly) {
            this.activeBatch = batch;
            if (!this.waitingForInput) this.scheduleSteer(signal);
          }
          if(message.userId!==this.state.userId)throw new Error("原微信配对身份已改变，原消息待核对。");
          dispatched=true;
          const received = message.resumeOnly
            ? await (this.deps.resumeMessage?.(message.id,this.pairingKey(message.userId),signal) ??
              Promise.reject(new Error("原微信消息缺少恢复入口，待核对。")))
            : supported ? await this.deps.receive(message.text, message.id, images,this.pairingKey(message.userId))
            : "Mori 暂不支持这类微信消息，请发送文字、图片或微信已转写的语音。";
          this.activeBatch = undefined;
          const reply = typeof received === "string" ? received : received.reply;
          const unconfirmed = new Set(typeof received === "string" ? [] : (received.unconfirmedSteerIds ?? []));
          cleanup = typing?.stop("reply-ready");
          if (generation !== this.generation) return;
          if (!reply.trim()) throw new Error("助手没有生成可发送的文字回复，请在桌面端检查任务状态。");
          const replyId=`mori-${message.id}`;
          if(!this.hasSentNotification(replyId)&&!this.state.outbox.some(item=>item.id===replyId))this.state.outbox.push({
            id: replyId,
            userId: message.userId,
            contextToken: batch.latestContextToken,
            text: reply,
          });
          message.status = "done";
          delete message.images;delete message.resumeOnly;
          for (const steered of batch.steeredMessages) {
            if (!unconfirmed.has(steered.id)) steered.status = "done";
          }
          for (const unconfirmedId of unconfirmed) {
            const item = this.state.inbox.find((entry) => entry.id === unconfirmedId);
            if (!item) continue;
            item.status = "failed";
            item.error = "这条中途发送的消息在上一轮结束前未被模型确认接收，请检查上述回复后决定是否重新发送。";
            this.state.outbox.push({
              id: `mori-error-${item.id}`,
              userId: item.userId,
              contextToken: item.contextToken,
              text: `Mori 提醒：${item.error}`,
            });
          }
        } catch (error) {
          this.activeBatch = undefined;
          cleanup = typing?.stop("processing-failed");
          if (generation !== this.generation) return;
          if (signal.aborted && (scoped||message.images?.length)) {
            message.status = "queued";
            if(scoped&&dispatched)message.resumeOnly=true;
            await this.save();
            return;
          }
          if(!scoped)delete message.images;
          this.downloadedImages.delete(message.id);
          message.status = "failed";
          message.error = error instanceof Error ? error.message : String(error);
          for (const steered of batch.steeredMessages) {
            steered.status = "failed";
            steered.error = message.error;
          }
          this.state.outbox.push({
            id: `mori-error-${message.id}`,
            userId: message.userId,
            contextToken: batch.latestContextToken,
            text: `Mori 处理未完成：${message.error}`,
          });
        } finally {
          if (this.activeBatch === batch) this.activeBatch = undefined;
          // Stop renewal immediately, but never hold the reply behind presence cleanup.
          cleanup ??= typing?.stop();
          void cleanup?.then(() => {
            if (this.typing === typing) this.typing = undefined;
          });
        }
        await this.save();
        await this.flushOutbox();
        // A previous cancel must not clear the next message's typing state.
        await cleanup;
        // Wait for any in-flight steer attempt to settle (e.g. restoring queued state) before picking next message.
        await this.steerWork;
      }
    } catch (error) {
      this.update({ status: "error", error: error instanceof Error ? error.message : String(error) });
    } finally {
      this.activeBatch = undefined;
      this.draining = false;
    }
  }

  private sending = false;
  private flushWork: Promise<void> | undefined;
  private async flushOutbox(): Promise<void> {
    if (this.flushWork) return this.flushWork;
    const work = this.flushOutboxOnce();
    this.flushWork = work;
    try { await work; } finally { this.flushWork = undefined; }
  }
  private async flushOutboxOnce(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.state.outbox.length && this.enabled && this.state.token) {
        const message = this.state.outbox[0];
        if (!message) break;
        if (message.followThreadId && !this.deps.canSendFollowNotification?.(message.followThreadId, message.followRequestId)) {
          this.state.outbox.shift();
          await this.save();
          continue;
        }
        const itemList = message.itemList?.length
          ? message.itemList
          : [{ type: TEXT_ITEM_TYPE, text_item: { text: message.text } } satisfies WechatItem];
        const sentItemCount = Math.max(0, Math.min(message.sentItemCount ?? 0, itemList.length));
        const item = itemList[sentItemCount];
        if (!item) {
          this.state.outbox.shift();
          continue;
        }
        const controller = new AbortController();
        const generation = this.generation;
        this.outboxControllers.set(message.id, controller);
        try {
          await this.api("/ilink/bot/sendmessage", {
            msg: {
              from_user_id: "",
              to_user_id: message.userId,
              client_id: itemList.length === 1 ? message.id : `${message.id}:${sentItemCount}`,
              message_type: 2,
              message_state: 2,
              context_token: message.contextToken,
              item_list: [item],
            },
            base_info: { channel_version: "2.4.8", bot_agent: "Mori/1" },
          }, AbortSignal.any([controller.signal, ...(this.controller ? [this.controller.signal] : [])]));
        } finally {
          this.outboxControllers.delete(message.id);
        }
        if (generation !== this.generation || this.state.outbox[0] !== message) continue;
        if (sentItemCount + 1 < itemList.length) {
          message.itemList = itemList;
          message.sentItemCount = sentItemCount + 1;
          await this.save();
          continue;
        }
        this.state.outbox.shift();
        this.state.sentNotificationIds = [...(this.state.sentNotificationIds ?? []), message.id].slice(-2000);
        await this.save();
        this.deps.changed();
      }
    } catch (error) {
      this.update({
        status: "error",
        error: `微信结果发送失败：${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      this.sending = false;
    }
  }

  async disconnect(): Promise<void> {
    this.binding?.abort();
    this.generation += 1;
    this.activeBatch = undefined;
    this.downloadedImages.clear();
    await this.setEnabled(false);
    this.state = { cursor: "", inbox: [], outbox: [] };
    this.feedbackError = undefined;
    this.update({ status: "disconnected" });
    await this.save();
  }

  get canNotify(): boolean {
    return Boolean(this.state.token && this.state.inbox.length && this.enabled && this.status.status === "connected");
  }

  async enqueueNotification(text: string, messageId: string | undefined, id: string): Promise<void> {
    await this.enqueueMediaNotification({ text }, messageId, id);
  }

  enqueueMediaNotification(
    notification: WechatNotification,
    messageId: string | undefined,
    id: string,
  ): Promise<void> {
    const existing = this.enqueueWork.get(id);
    if (existing) return existing;
    const work = this.enqueueMediaNotificationOnce(notification, messageId, id);
    this.enqueueWork.set(id, work);
    void work.finally(() => this.enqueueWork.delete(id)).catch(() => {});
    return work;
  }

  private async enqueueMediaNotificationOnce(
    notification: WechatNotification,
    messageId: string | undefined,
    id: string,
  ): Promise<void> {
    if (this.hasSentNotification(id)) return;
    if (!this.enabled) throw new Error("微信渠道未在线，请连接后重试。");
    const generation = this.generation;
    const qualified=messageId? /^wx:([a-f0-9]{64}):(.+)$/.exec(messageId):undefined;
    if(qualified&&(!this.state.userId||this.pairingKey(this.state.userId)!==qualified[1]))
      throw new Error("原微信配对身份已改变，不向其他会话发送。");
    const original = messageId
      ? this.state.inbox.find((item) => item.id === (qualified?qualified[2]:messageId)&&item.userId===this.state.userId)
      : this.state.inbox.findLast(item=>item.userId===this.state.userId);
    if (!original || !this.state.token) throw new Error("没有可回复的微信会话，请先从微信向 Mori 发消息。");
    const latest = this.state.inbox.findLast((item) => item.userId === original.userId) ?? original;
    const text = notification.text?.trim() ?? "";
    if (!text && !notification.image) throw new Error("微信通知至少需要文字或图片。");
    if (!this.state.outbox.some((item) => item.id === id)) {
      const itemList: WechatItem[] = [];
      if (text) itemList.push({ type: TEXT_ITEM_TYPE, text_item: { text } });
      if (notification.image) itemList.push(await this.uploadImage(notification.image, original.userId));
      if (generation !== this.generation || !this.enabled) throw new Error("微信连接已关闭，本次通知未入队。");
      if (notification.followThreadId && !this.deps.canSendFollowNotification?.(notification.followThreadId, notification.followRequestId))
        throw new Error("微信关注已关闭或任务状态已改变，本次通知已取消。");
      this.state.outbox.push({
        id,
        userId: original.userId,
        contextToken: latest.contextToken,
        text,
        itemList,
        ...(notification.followThreadId ? { followThreadId: notification.followThreadId } : {}),
        ...(notification.followRequestId ? { followRequestId: notification.followRequestId } : {}),
      });
    }
    await this.save();
    await this.flushOutbox();
    if (!this.hasSentNotification(id))
      throw new Error(this.status.error ?? "微信通知已入队，尚未确认送达。");
  }

  async cancelFollowNotifications(threadId: string): Promise<void> {
    const cancelled = this.state.outbox.filter(item => item.followThreadId === threadId);
    for (const item of cancelled) this.outboxControllers.get(item.id)?.abort();
    this.state.outbox = this.state.outbox.filter(item => item.followThreadId !== threadId);
    if (cancelled.length) await this.save();
  }

  hasSentNotification(id: string): boolean { return this.state.sentNotificationIds?.includes(id) === true; }

  async close(): Promise<void> {
    this.binding?.abort();
    await this.setEnabled(false);
    await this.steerWork;
    await this.drainWork;
    await this.flushWork;
    await Promise.allSettled([...this.enqueueWork.values()]);
    await this.writes;
  }
}
