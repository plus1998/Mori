import { translateCatalog } from "../shared/i18n-catalogs";
import type { AppLocale } from "../shared/locale";
import { currentAssistantSettingsInput } from "./mori-retired-settings";
import { readQueueControl, readQueueEdit, readQueueReorder } from "../shared/mori-queue-control";
import { isPromptImageAttachmentRecord, PromptImageFileStore } from "./prompt-image-file-store";
import path from "node:path";
import { BrowserWindow, dialog, ipcMain, type NativeImage } from "electron";
import { MORI_ASSISTANT_CHANNELS as C, type MoriAssistantNotice } from "../shared/mori-assistant";
import type { MoriPetHitMap } from "../shared/mori-pet";
import { type MoriAssistantDeps, MoriAssistantService, isWechatDecisionReply } from "./mori-assistant-service";
import type { WechatNotification } from "./mori-assistant-wechat";
import { MoriAssistantWechat } from "./mori-assistant-wechat";
import { MoriAssistantWindows } from "./mori-assistant-windows";
import { MoriPets } from "./mori-pets";
import { appendUpstreamLogLine } from "./upstream-log";

export class MoriAssistantHost {
  readonly service: MoriAssistantService;
  readonly windows: MoriAssistantWindows;
  readonly wechat: MoriAssistantWechat;
  readonly pets: MoriPets;
  private unsubscribe: (() => void) | undefined;
  private readonly handlers: string[] = [];
  private ready: Promise<void> | undefined;
  private closed = false;
  constructor(
    deps: Omit<MoriAssistantDeps, "changed" | "settingsChanged"> & {
      moriShortcut(): string;
      moriShortcutConflict(accelerator: string): void;
      preload: string;
      renderer: string;
      getLocale?(): AppLocale;
      icon?: NativeImage;
      showMain(): Promise<void>;
      subscribeTasks(callback: (threadId: string) => void): () => void;
      hasPendingApproval?(threadId: string): boolean;
      hasPendingQuestion?(threadId: string): boolean;
      onPanelFocus?(): void;
      onNoticeDismissed?(notice: MoriAssistantNotice): void;
      reportError(error: unknown): void;
      /** Set false when MoriAssistantManager owns multi-assistant IPC registration. Default true. */
      registerIpc?: boolean;
      onChanged?: () => void;
    },
  ) {
    this.pets = new MoriPets(deps.dataDir);
    let lastWechatStatus: string | undefined;
    const changed = () => {
      if (this.closed) return;
      this.service?.scheduledActions.reconcileWechatNotifications(id => this.wechat.hasSentNotification(id));
      this.wechat.setWaitingForInput(this.service.topicStore?this.service.isWaitingForWechatInput:this.service.isWaitingForInput);
      this.service.wechatStatus = this.wechat.status;
      const wechatStatus = this.wechat.status.status;
      const retryWechat =
        lastWechatStatus === undefined ? wechatStatus === "connected" : lastWechatStatus !== wechatStatus;
      lastWechatStatus = wechatStatus;
      if (retryWechat)
        void this.service.retryWechatFollowNotifications().catch(deps.reportError);
      if (deps.registerIpc !== false) {
        for (const window of BrowserWindow.getAllWindows())
          if (!window.isDestroyed()) window.webContents.send(C.changed);
      }
      deps.onChanged?.();
    };
    this.service = new MoriAssistantService({
      ...deps,
      changed,
      settingsChanged: async (settings) => {
        const conflict = await this.windows.apply({ ...settings, shortcut: deps.moriShortcut() });
        if (conflict) deps.moriShortcutConflict(conflict);
        await this.wechat.setEnabled(settings.enabled && settings.wechatEnabled);
      },
    });
    this.wechat = new MoriAssistantWechat(path.join(deps.dataDir, "mori-wechat.json"), {
      changed,
      canSendFollowNotification: (threadId, requestId) => {
        const thread = deps.conversations.getThread(threadId);
        if (!thread?.wechatFollowEnabled || thread.status !== "completed") return false;
        const v2 = deps.conversations.conversationV2();
        return (v2.latestUserMessageId(threadId) ?? v2.latestRun(threadId)?.runId ?? thread.updatedAt) === requestId;
      },
      // Always retain presence diagnostics in packaged builds, without payloads or credentials.
      typingDiagnostic: (event, fields) =>
        appendUpstreamLogLine(
          `[mori-wechat-typing] ${JSON.stringify({ time: new Date().toISOString(), pid: process.pid, event, ...fields })}\n`,
        ),
      scopedQueue:()=>!!this.service.topicStore,
      resumeMessage: (id,pairingKey,signal)=>this.service.resumeWechatReceipt(id,pairingKey,signal),
      receive: async (text, id, images, pairingKey) => {
        if(this.service.topicStore&&isWechatDecisionReply(text)&&!images.length)
          return "这项确认已结束、未送达或不属于当前微信请求，未执行任何操作。";
        const result = await this.service.sendWechat(text, id, images,pairingKey);
        return {
          reply: result.reply,
          ...(result.unconfirmedSteerCommandIds.length
            ? { unconfirmedSteerIds: result.unconfirmedSteerCommandIds }
            : {}),
        };
      },
      respondIfPending: async (text,_id,originalId,pairingKey) => {
        if(this.service.topicStore){
          if(!originalId||!pairingKey)return false;
          return this.service.respondWechatPending(text,originalId,pairingKey);
        }
        const snapshot = await this.service.snapshot();
        if (!snapshot.pendingInput) return false;
        if (snapshot.pendingInput.kind === "vault_save") {
          throw new Error("请回到电脑端 Mori 窗口安全录入密码箱条目，切勿在微信中直接发送密码或密钥。");
        }
        await this.service.respond(snapshot.pendingInput.id, text, "wechat");
        return true;
      },
      steerIfRunning: async (text, id, images) => {
        if(this.service.topicStore)return {status:"not_steerable"};
        const result = await this.service.trySteerWechat(text, id, images);
        if (result.status === "steered") return { status: "steered" };
        if (result.status === "duplicate") return { status: "duplicate" };
        if (result.status === "delivery_unknown") return { status: "delivery_unknown", reason: result.reason };
        return { status: "not_steerable" };
      },
    });
    this.windows = new MoriAssistantWindows({
      preload: deps.preload,
      renderer: deps.renderer,
      ...(deps.getLocale ? { getLocale: deps.getLocale } : {}),
      ...(deps.icon ? { icon: deps.icon } : {}),
      store: this.service.store,
      showMain: deps.showMain,
      ...(deps.onPanelFocus ? { onPanelFocus: deps.onPanelFocus } : {}),
      reportError: deps.reportError,
    });
    this.service.canNotifyWechat = () => this.wechat.canNotify;
    this.service.onWechatReply = (text, messageId, id) => {
      this.wechat.setWaitingForInput(this.service.topicStore?this.service.isWaitingForWechatInput:this.service.isWaitingForInput);
      return this.wechat.enqueueNotification(text, messageId, id);
    };
    this.service.onWechatNotification = (notification, messageId, id) => {
      this.wechat.setWaitingForInput(this.service.topicStore?this.service.isWaitingForWechatInput:this.service.isWaitingForInput);
      return this.wechat.enqueueMediaNotification(notification, messageId, id);
    };
    const initialThreads = deps.conversations.listThreads();
    const previousStatuses = new Map(initialThreads.map((thread) => [thread.id, thread.status]));
    const runningThreads = new Set(
      initialThreads.filter((thread) => thread.status === "running").map((thread) => thread.id),
    );
    const pendingThreads = new Set(
      initialThreads
        .filter((thread) => thread.status === "awaiting_plan" || deps.hasPendingTaskInput?.(thread.id))
        .map((thread) => thread.id),
    );
    this.unsubscribe = deps.subscribeTasks((id) => {
      const wasRunning = runningThreads.size > 0;
      const wasPending = pendingThreads.size > 0;
      const status = deps.conversations.getThread(id)?.status;
      const previousStatus = previousStatuses.get(id);
      if (status) previousStatuses.set(id, status);
      else {
        previousStatuses.delete(id);
        this.windows.dismissNoticesByThread(id);
      }
      if (previousStatus && previousStatus !== status && (status === "completed" || status === "failed"))
        this.windows.showPetReaction(status === "completed" ? "completion" : "failed");
      if (status === "running") runningThreads.add(id);
      else runningThreads.delete(id);
      if (deps.hasPendingApproval && !deps.hasPendingApproval(id)) {
        this.windows.dismissNoticesByThread(id, new Set(["approval"]));
      }
      if (deps.hasPendingQuestion && !deps.hasPendingQuestion(id)) {
        this.windows.dismissNoticesByThread(id, new Set(["question"]));
      }
      if (status === "awaiting_plan" || deps.hasPendingTaskInput?.(id)) pendingThreads.add(id);
      else pendingThreads.delete(id);
      if (wasRunning !== runningThreads.size > 0 || wasPending !== pendingThreads.size > 0)
        this.service.capabilitiesChanged();
      void this.service.taskChanged(id).catch(deps.reportError);
    });
    if (deps.registerIpc === false) {
      return;
    }
    const handle = <Args extends unknown[]>(channel: string, callback: (...args: Args) => unknown) => {
      ipcMain.handle(channel, async (_event, ...args) => {
        await this.ready;
        return callback(...(args as Args));
      });
      this.handlers.push(channel);
    };
    handle(C.snapshot, (cursor?: string, includeFeed?: boolean) => this.service.snapshot(cursor, includeFeed === true));
    handle(C.saveSettings, async (value) => {
      await this.service.saveSettings(currentAssistantSettingsInput(value, this.service.settings));
      return this.service.snapshot();
    });
    const promptImages = new PromptImageFileStore(deps.dataDir);
    handle(C.send, async (request: { text: string; commandId: string; attachments?: unknown; deliveryMode?: unknown }) => {
      if (!request || typeof request.text !== "string" || typeof request.commandId !== "string")
        throw new Error("助手消息参数无效。");
      if (!this.service.settings.enabled) throw new Error("请先在设置中启用助手。");
      const deliveryMode = request.deliveryMode === "queue" ? "queue" : "steer";
      // A turn outlives the IPC acknowledgement. Progress and errors arrive as state.
      const attachments = request.attachments ?? [];
      if (!Array.isArray(attachments) || attachments.length > 5) throw new Error("最多可附加 5 张图片。");
      const images = await Promise.all(attachments.map(attachment => {
        if (!isPromptImageAttachmentRecord(attachment) || !attachment.data || attachment.data.length > Math.ceil(5 * 1024 * 1024 / 3) * 4) {
          throw new Error("图片格式无效或超过 5 MB。");
        }
        return promptImages.persistImageBytes(Buffer.from(attachment.data, "base64"), attachment.mediaType);
      }));
      const accepted = await this.service.sendDesktop(request.text, request.commandId, images, deliveryMode);
      void accepted.completion.catch((error) => {
        if (!MoriAssistantService.isQueueCancelledError(error)) deps.reportError(error);
      });
      return { accepted: true, delivery: accepted.delivery };
    });
    handle(C.cancel, () => this.service.cancel());
    handle(C.followUpCancel, (raw: unknown) => {
      const req = readQueueControl(raw);
      return this.service.cancelFollowUp(req.followUpId, req.expectedContentVersion);
    });
    handle(C.followUpEdit, (raw: unknown) => {
      const req = readQueueEdit(raw);
      return this.service.editFollowUp(req.followUpId, req.prompt, req.expectedContentVersion);
    });
    handle(C.followUpReorder, (raw: unknown) => {
      const req = readQueueReorder(raw);
      return this.service.reorderFollowUps(req.followUpIds, req.expectedVersions);
    });
    handle(C.followUpPause, (paused: unknown) => {
      if (typeof paused !== "boolean") throw new Error("队列暂停参数无效。");
      this.service.setFollowUpQueuePaused(paused);
    });
    handle(C.followUpEscalate, (raw: unknown) => {
      const req = readQueueControl(raw);
      return this.service.escalateFollowUp(req.followUpId, req.expectedContentVersion);
    });
    handle(C.draft, (value) => this.service.setDraft(value));
    handle(C.newSession, () => this.service.openMainDesktopConversation());
    handle(C.openMainConversation, () => this.service.openMainDesktopConversation());
    handle(C.selectSession, (id:string)=>{
      if(this.service.primaryDesktopThreadId()!==id)throw Error("请在活动中查看原会话。");
      return this.service.openMainDesktopConversation();
    });
    handle(C.respond, (request: { id: string; answer: string }) =>
      this.service.respond(request.id, request.answer),
    );
    handle(C.vaultList, () => this.service.listVaultEntries());
    handle(C.vaultReveal, (id: string) => {
      if (typeof id !== "string" || !id.trim()) throw new Error("密码箱条目 ID 无效。");
      return this.service.revealVaultEntry(id);
    });
    handle(C.vaultSave, (input: import("../shared/mori-vault").MoriVaultSaveInput) =>
      this.service.saveVaultEntry(input),
    );
    handle(C.vaultDelete, (id: string) => {
      if (typeof id !== "string" || !id.trim()) throw new Error("密码箱条目 ID 无效。");
      return this.service.deleteVaultEntry(id);
    });
    handle(C.vaultSaveRespond, (input: import("../shared/mori-vault").MoriVaultSaveRespondInput) =>
      this.service.respondVaultSave(input),
    );
    handle(C.floating, (visible: boolean) => (visible ? this.windows.showPanel() : this.windows.hidePanel()));
    handle(C.toggleFloating, () => this.windows.togglePanel());
    handle(C.show, async () => {
      this.windows.hidePanel();
      await deps.showMain();
    });
    handle(C.openTask, async (id: string) => {
      this.windows.hidePanel();
      await deps.openThread(id);
    });
    handle(C.wechatBind, () => this.wechat.bind());
    handle(C.wechatDisconnect, () => this.wechat.disconnect());
    handle(C.ballMove, (delta: { x: number; y: number }) => this.windows.moveBall(delta.x, delta.y));
    const handlePet = <T>(channel: string, callback: (value: T) => void) => {
      ipcMain.handle(channel, async (event, value: T) => {
        await this.ready;
        if (!this.windows.isPetSender(event.sender.id)) throw new Error("仅宠物窗口可以更新点击范围。");
        callback(value);
      });
      this.handlers.push(channel);
    };
    handlePet(C.petHitMap, (map: MoriPetHitMap) => this.windows.setPetHitMap(map));
    handlePet(C.petDragging, (active: boolean) => this.windows.setPetDragging(active));
    handle(C.noticeGet, () => this.windows.currentNotice);
    handle(C.noticeOpen, async (id: unknown, dismiss: unknown) => {
      if (typeof id !== "number") return;
      const notice = this.windows.takeNotice(id);
      if (notice && dismiss === true) {
        deps.onNoticeDismissed?.({
          ...notice,
          pending: this.windows.currentNotice?.pending ?? 0,
        });
      } else if (notice) {
        if (
          this.service.settings.enabled &&
          this.service.store.state.sessions.some((item) => item.threadId === notice.threadId)
        ) {
          if (this.service.store.state.currentThreadId !== notice.threadId) {
            await this.service.selectSession(notice.threadId);
          }
          await this.windows.showPanel({ revealChat: true });
          return;
        }
        await deps.openThread(notice.threadId);
      }
    });
    handle(C.petList, () => this.pets.list());
    handle(C.petAsset, (key: string) => this.pets.asset(key));
    handle(C.petImport, async () => {
      const result = await dialog.showOpenDialog({
        title: translateCatalog(deps.getLocale?.() ?? "en-US", "native.pickPets"),
        properties: ["openDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) return undefined;
      return this.pets.import(result.filePaths[0]);
    });
  }

  initialize(): Promise<void> {
    this.ready ??= (async () => {
      await this.wechat.load();
      await this.service.initialize();
    })();
    return this.ready;
  }

  async sendWechatNotification(
    notification: WechatNotification,
    id: string,
    signal?: AbortSignal,
  ): Promise<void> {
    signal?.throwIfAborted();
    if (!this.service.canNotifyWechat?.()) throw new Error("微信通知不可用，请重新连接后重试。");
    await this.wechat.enqueueMediaNotification(notification, undefined, id);
    signal?.throwIfAborted();
  }
  get keepsBackground(): boolean {
    return this.service.settings.enabled && this.service.settings.backgroundEnabled;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe?.();
    for (const channel of this.handlers) ipcMain.removeHandler(channel);
    this.windows.close();
    await this.wechat.setEnabled(false);
    await this.service.close();
    await this.wechat.close();
  }
}
