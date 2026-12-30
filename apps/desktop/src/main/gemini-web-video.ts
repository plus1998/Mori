import { setTimeout as delay } from "node:timers/promises";
import { MEDIA_DISPLAY_MAX_BYTES } from "../shared/image-display";
import { GEMINI_WEB_APP } from "../shared/video-generation";
import type { CloakAccountCdpLease } from "./cloakbrowser-runtime";
import { createGeminiFetchSession } from "./gemini-web-fetch";
import type { ImageViewFileData } from "./image-view-reader";
import { inspectDisplayMedia } from "./media-display-reader";
import { type NormalizedVideo, VideoTaskEnded } from "./video-input";

type WebAction =
  | { taskId: string }
  | { input: NormalizedVideo; images: ImageViewFileData[]; recheck(): void };
export interface GeminiWebVideo {
  account(id: string): string | undefined;
  run(
    accountId: string,
    action: WebAction,
    signal: AbortSignal,
    record: (taskId: string) => void,
  ): Promise<Buffer>;
}

type Page = ReturnType<typeof createGeminiFetchSession>;
interface Remote<T> {
  result?: { value?: T; objectId?: string };
  exceptionDetails?: { exception?: { description?: string } };
}
function check<T>(response: Remote<T>) {
  if (response.exceptionDetails) {
    const message = response.exceptionDetails.exception?.description?.split("\n")[0];
    // Do not surface signed URLs, request headers or page stacks.
    throw new Error(
      message?.startsWith("Error: ") && !message.includes("://")
        ? message.slice(7, 220)
        : "Gemini 网页执行失败，请检查登录状态和网页版本。",
    );
  }
  return response.result;
}

// The profile and proxy are managed by the existing account runtime. Only
// this operation's target is closed, never a user's login tab.
export function geminiWebVideo(
  account: GeminiWebVideo["account"],
  open: (id: string) => Promise<CloakAccountCdpLease>,
): GeminiWebVideo {
  return {
    account,
    async run(id, action, signal, record) {
      const resume = "taskId" in action;
      const conversation = resume ? /^gw_([a-z0-9_-]{6,150})$/i.exec(action.taskId)?.[1] : undefined;
      if (resume && !conversation) throw new Error("无效的 Gemini 网页会话。");
      signal.throwIfAborted();
      const lease = await open(id);
      const { client } = lease;
      let targetId: string | undefined;
      let sending = false;
      let recorded = false;
      try {
        signal.throwIfAborted();
        ({ targetId } = await client.send<{ targetId: string }>("Target.createTarget", {
          url: "about:blank",
          background: true,
        }));
        const { sessionId } = await client.send<{ sessionId: string }>("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        const send = <T>(method: string, params: Record<string, unknown>, timeout = 20000) => {
          signal.throwIfAborted();
          return client.send<T>(method, params, sessionId, timeout);
        };
        const navigation = await send<{ errorText?: string }>(
          "Page.navigate",
          { url: GEMINI_WEB_APP },
          45000,
        );
        if (navigation.errorText) throw new Error("Gemini 网页加载失败：" + navigation.errorText);
        const deadline = Date.now() + 60000;
        for (;;) {
          const ready = check(
            await send<Remote<string>>("Runtime.evaluate", {
              expression: `location.origin !== "https://gemini.google.com" ? location.hostname : window.WIZ_global_data?.SNlM0e && typeof window.default_BardChatUi?.Hu === "function" ? "ready" : ""`,
              returnByValue: true,
            }),
          )?.value;
          if (ready === "ready") break;
          if (ready === "accounts.google.com" || Date.now() > deadline)
            throw new Error("请在视频生成设置中重新登录 Gemini 网页，并检查网络。");
          await delay(350, undefined, { signal });
        }
        const page = check(
          await send<Remote<never>>("Runtime.evaluate", {
            expression: "(" + createGeminiFetchSession.toString() + ")()",
          }),
        )?.objectId;
        if (!page) throw new Error("无法连接到 Gemini 网页。");
        async function call<K extends keyof Page>(method: K, ...args: Parameters<Page[K]>) {
          const result = await send<Remote<Awaited<ReturnType<Page[K]>>>>(
            "Runtime.callFunctionOn",
            {
              objectId: page,
              functionDeclaration: "function(method,args) { return this[method](...args); }",
              arguments: [{ value: method }, { value: args }],
              awaitPromise: true,
              returnByValue: true,
            },
            105000,
          );
          return check(result)?.value as Awaited<ReturnType<Page[K]>>;
        }
        if (!resume) {
          const { input, images, recheck } = action;
          await call("prepare", input.ratio);
          for (const [index, image] of images.entries()) {
            recheck();
            const count = await call("upload", image.fileName, image.mimeType, image.dataBase64);
            if (count !== index + 1) throw Error("Gemini 参考图顺序未通过核对。");
          }
          await call("connect");
          recheck();
          sending = true;
          await call("submit", input.prompt, images.length);
        } else if (conversation) {
          await call("resume", conversation);
        }
        const started = Date.now();
        let expected = conversation;
        for (;;) {
          const status = await call("status");
          if (status.id && expected && status.id !== expected)
            throw new Error("Gemini 会话已改变，已停止取回。");
          if (status.failure) {
            if (resume) throw new Error(status.failure);
            throw new VideoTaskEnded(status.failure);
          }
          if (resume && !status.id && Date.now() - started > 30000)
            throw new Error("无法打开原 Gemini 会话，请检查是否登录了生成视频时使用的 Google 账号。");
          if (!expected && status.id && status.ack) {
            expected = status.id;
            record("gw_" + expected);
            recorded = true;
          }
          if (status.error) throw new Error(status.error);
          if (expected && status.id === expected && status.ready) break;
          if (!expected && Date.now() - started > 90000) throw new Error("未收到 Gemini 会话 ID。");
          await delay(expected ? 2500 : 700, undefined, { signal });
        }
        const size = await call("read", MEDIA_DISPLAY_MAX_BYTES);
        if (!Number.isSafeInteger(size) || size <= 0 || size > MEDIA_DISPLAY_MAX_BYTES)
          throw new Error("Gemini 视频大小无效。");
        const data = Buffer.alloc(size);
        const chunk = 1024 * 1024;
        for (let offset = 0; offset < size; offset += chunk) {
          const part = Buffer.from(await call("chunk", offset, chunk), "base64");
          if (part.length !== Math.min(chunk, size - offset)) throw new Error("Gemini 视频传输不完整。");
          part.copy(data, offset);
        }
        if (inspectDisplayMedia(data).mimeType !== "video/mp4") throw new Error("Gemini 未返回 MP4 视频。");
        return data;
      } catch (error) {
        if (sending && !recorded && !(error instanceof VideoTaskEnded)) {
          throw new Error(
            "未能确认 Gemini 网页任务状态，请先查看 Gemini 会话记录，勿重复提交。" +
              (error instanceof Error ? error.message : ""),
          );
        }
        throw error;
      } finally {
        try {
          if (targetId)
            await client.send("Target.closeTarget", { targetId }, undefined, 5000).catch(() => {});
        } finally {
          await lease.close();
        }
      }
    },
  };
}
