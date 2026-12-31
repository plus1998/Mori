import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { GenerationExecutionContext } from "../shared/generation-tools";
import type { ImageDisplayArtifact } from "../shared/image-display";
import {
  GEMINI_WEB_APP,
  GEMINI_WEB_PREFIX,
  isVideoTool,
  VIDEO_RESUME_TOOL,
  VIDEO_SERVER,
  VIDEO_TOOL,
  type VideoReview,
  type VideoSettingsSnapshot,
} from "../shared/video-generation";
import { BrowserMcpToolClaimRouter } from "./browser-mcp-router";
import { downloadGeminiVideo, geminiVideoRequestBody, submitGeminiVideo } from "./gemini-video-client";
import type { GeminiWebVideo } from "./gemini-web-video";
import type { ImageDisplayStore } from "./image-display-store";
import type { McpHubServer } from "./mcp-hub";
import type { MediaCandidateService, ResolvedMediaCandidate } from "./media-candidates";
import { downloadVideo, seedanceRequestBody, submitVideo } from "./seedance-client";
import {
  type NormalizedVideo,
  normalizeVideo,
  taskIdSchema,
  VideoTaskEnded,
  videoImages,
  videoSchemas,
} from "./video-input";

const videoClients = {
  ark_seedance: {
    label: "Seedance",
    body: seedanceRequestBody,
    submit: submitVideo,
    download: downloadVideo,
  },
  gemini_interactions_video: {
    label: "Gemini Omni",
    body: geminiVideoRequestBody,
    submit: submitGeminiVideo,
    download: downloadGeminiVideo,
  },
};

const resumeSchema = z.strictObject({ task_id: taskIdSchema });
const settingsSchema = z.strictObject({
  candidateModelId: z.string().trim(),
  enabled: z.boolean(),
  approvalMode: z.enum(["always_ask", "always_allow"]),
});

export interface VideoApproval {
  videoReview: VideoReview;
  context: GenerationExecutionContext;
  command: string;
  description: string;
  reason: string;
  signal: AbortSignal;
}

interface Dependencies {
  web?: GeminiWebVideo;
  catalog: Pick<MediaCandidateService, "resolve">;
  display: Pick<ImageDisplayStore, "ingestFromToolInput">;
  onArtifactChanged(artifact: ImageDisplayArtifact): void;
  authorize(approval: VideoApproval): Promise<void>;
  agentRoot(threadId: string): string | undefined;
  fetchImpl?: typeof fetch;
  pollMs?: number;
}

type VideoRoute =
  | (ResolvedMediaCandidate & { apiCompat: keyof typeof videoClients })
  | {
      apiCompat: "gemini_web";
      candidateModelId: string;
      providerId: string;
      providerName: string;
      modelId: string;
      endpoint: string;
    };
function routeId(route: VideoRoute) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        route.candidateModelId,
        route.providerId,
        route.endpoint,
        route.modelId,
        route.apiCompat === "gemini_web" ? undefined : route.proxyUrl,
        // Preserve the fingerprints of existing Seedance tasks.
        ...(route.apiCompat === "ark_seedance" ? [] : [route.apiCompat]),
      ]),
    )
    .digest("hex");
}

export class VideoGeneration implements McpHubServer {
  readonly name = VIDEO_SERVER;
  readonly requestTimeoutMs = 35 * 60_000;
  private readonly claims = new BrowserMcpToolClaimRouter();
  private readonly active = new Set<string>();
  private readonly approvalImages = new Map<
    string,
    { paths: string[]; hashes: string[]; signal: AbortSignal }
  >();
  private readonly reviews = new Map<
    string,
    {
      id: string;
      target: string;
      root: string;
      input: NormalizedVideo;
      hashes: string[];
      approvalMode: string;
    }
  >();

  constructor(
    private readonly db: DatabaseSync,
    private readonly deps: Dependencies,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS video_generation_settings (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), candidate_model_id TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 0, approval_mode TEXT NOT NULL DEFAULT 'always_ask'
      );
      INSERT OR IGNORE INTO video_generation_settings(singleton) VALUES(1);
      CREATE TABLE IF NOT EXISTS pending_video_tasks (
        thread_id TEXT NOT NULL, task_id TEXT NOT NULL, route_id TEXT NOT NULL, title TEXT NOT NULL,
        PRIMARY KEY(thread_id,task_id)
      );
    `);
  }

  private preferences() {
    const row = this.db.prepare("SELECT * FROM video_generation_settings WHERE singleton=1").get();
    if (!row) throw new Error("视频生成设置不存在。");
    return {
      candidateModelId: String(row.candidate_model_id),
      enabled: row.enabled === 1,
      approvalMode:
        row.approval_mode === "always_allow" ? ("always_allow" as const) : ("always_ask" as const),
    };
  }

  private route(id: string): VideoRoute {
    if (id.startsWith(GEMINI_WEB_PREFIX)) {
      const accountId = id.slice(GEMINI_WEB_PREFIX.length);
      const label = this.deps.web?.account(accountId);
      if (!label) throw new Error("请在视频生成设置中登录 Gemini 网页并检测登录状态。");
      return {
        candidateModelId: id,
        providerId: accountId,
        providerName: label,
        modelId: "Gemini Web",
        apiCompat: "gemini_web",
        endpoint: GEMINI_WEB_APP,
      };
    }
    const route = this.deps.catalog.resolve(id, "video_generation");
    const { apiCompat } = route;
    if (apiCompat !== "ark_seedance" && apiCompat !== "gemini_interactions_video")
      throw new Error("请选择视频生成端点。");
    return { ...route, apiCompat };
  }

  settings(): VideoSettingsSnapshot {
    const settings = this.preferences();
    if (!settings.candidateModelId) return settings;
    try {
      const { providerName, modelId, apiCompat } = this.route(settings.candidateModelId);
      return { ...settings, providerName, model: modelId, apiCompat };
    } catch (error) {
      return { ...settings, unavailableReason: error instanceof Error ? error.message : String(error) };
    }
  }

  save(raw: unknown) {
    const next = settingsSchema.parse(raw);
    if (
      next.enabled ||
      (next.candidateModelId && next.candidateModelId !== this.preferences().candidateModelId)
    )
      this.route(next.candidateModelId);
    this.db
      .prepare(
        "UPDATE video_generation_settings SET candidate_model_id=?, enabled=?, approval_mode=? WHERE singleton=1",
      )
      .run(next.candidateModelId, Number(next.enabled), next.approvalMode);
    return this.settings();
  }

  available(threadId: string) {
    if (!this.deps.agentRoot(threadId)) return false;
    const settings = this.settings();
    return Boolean(settings.enabled && settings.model);
  }

  private recordTask(threadId: string, id: string, target: string, title: string) {
    this.db.prepare("INSERT INTO pending_video_tasks VALUES (?,?,?,?)").run(threadId, id, target, title);
  }

  pending(threadId: string) {
    return this.db
      .prepare("SELECT task_id FROM pending_video_tasks WHERE thread_id=?")
      .all(threadId)
      .map((row) => String(row.task_id));
  }

  // Only a live approval may request a preview. Do not put image bytes into
  // the conversation event or accept an arbitrary path from the renderer.
  async readApprovalImage(id: string, index: number) {
    const pending = this.approvalImages.get(id);
    const file = Number.isInteger(index) && pending?.paths[index];
    if (!pending || !file) throw new Error("视频审批已结束或参考图不存在。");
    const [image] = await videoImages([file], pending.signal);
    if (!image || this.approvalImages.get(id) !== pending) throw new Error("视频审批已结束。");
    const hash = createHash("sha256").update(image.dataBase64).digest("hex");
    if (pending.hashes[index] && pending.hashes[index] !== hash)
      throw new Error("参考图已更改，请重新提交审批。");
    pending.hashes[index] = hash;
    return { mimeType: image.mimeType, dataBase64: image.dataBase64 };
  }

  private videoReview(id: string, route: VideoRoute, input: NormalizedVideo): VideoReview {
    return {
      id,
      providerName: route.providerName,
      model: route.modelId,
      endpoint: route.endpoint,
      apiCompat: route.apiCompat,
      input: structuredClone(input),
    };
  }

  // Only the desktop panel can request a review. The agent never receives a review ID.
  review(
    context: GenerationExecutionContext,
    raw: unknown,
    candidateId: string,
    hashes: unknown,
  ): VideoReview {
    const settings = this.preferences();
    if (!settings.enabled || candidateId !== settings.candidateModelId)
      throw new Error("视频模型已更改或已关闭，请刷新后重试。");
    const route = this.route(candidateId);
    const input = normalizeVideo(raw, context.generationRoot, route.apiCompat);
    const checked = z
      .array(z.string().regex(/^[0-9a-f]{64}$/))
      .length(input.input_images.length)
      .parse(hashes);
    const id = randomUUID();
    this.reviews.set(context.threadId, {
      id,
      target: routeId(route),
      root: context.generationRoot,
      input,
      hashes: checked,
      approvalMode: settings.approvalMode,
    });
    return this.videoReview(id, route, input);
  }

  discardReview(threadId: string, id: string) {
    if (this.reviews.get(threadId)?.id === id) this.reviews.delete(threadId);
  }

  deleteThread(threadId: string) {
    this.reviews.delete(threadId);
    this.db.prepare("DELETE FROM pending_video_tasks WHERE thread_id=?").run(threadId);
  }

  noteUpcoming(threadId: string, name: string, toolUseId?: string) {
    if (isVideoTool(name)) this.claims.noteUpcoming(threadId, name, toolUseId);
  }

  async listTools() {
    const { apiCompat, enabled } = this.settings();
    if (!enabled || !apiCompat) return { tools: [] };
    return {
      tools: [
        {
          name: VIDEO_TOOL,
          description: `Create one ${apiCompat === "gemini_web" ? "Gemini Web video using subscription quota (saved to Gemini history)" : "paid " + videoClients[apiCompat].label + " video"} (MP4). Requires explicit user intent. Never retry submission automatically.`,
          inputSchema: z.toJSONSchema(videoSchemas[apiCompat], { io: "input" }),
        },
        {
          name: VIDEO_RESUME_TOOL,
          description:
            "Retrieve an interrupted video task from this conversation. No new generation or charge.",
          inputSchema: z.toJSONSchema(resumeSchema),
        },
      ],
    };
  }

  async callTool({ name, arguments: args, session, signal }: Parameters<McpHubServer["callTool"]>[0]) {
    const threadId = session.sessionId;
    const generationRoot = this.deps.agentRoot(threadId);
    if (!generationRoot || (name !== VIDEO_TOOL && name !== VIDEO_RESUME_TOOL))
      throw new Error("视频生成工具未授权。");
    const toolUseId = this.claims.claimDetails(name, threadId)?.toolUseId;
    try {
      const artifact = await this.execute(
        { threadId, generationRoot, workspacePath: generationRoot, ...(toolUseId && { toolUseId }) },
        name === VIDEO_TOOL ? { input: args } : { taskId: resumeSchema.parse(args).task_id },
        signal,
      );
      const result = {
        status: "completed",
        artifactId: artifact.id,
        path: artifact.sourceRef,
        bytes: artifact.bytes,
      };
      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
      };
    }
  }

  async execute(
    context: GenerationExecutionContext,
    action: { input: unknown } | { taskId: string } | { reviewId: string },
    parent: AbortSignal,
    direct = false,
  ) {
    const { threadId, generationRoot } = context;
    const signal = AbortSignal.any([parent, AbortSignal.timeout(30 * 60_000)]);
    const current = () => {
      signal.throwIfAborted();
      const settings = this.preferences();
      if (!settings.enabled || (!direct && this.deps.agentRoot(threadId) !== generationRoot))
        throw new Error("视频生成已关闭或会话已改变。");
      return { ...settings, route: this.route(settings.candidateModelId) };
    };
    if (this.active.has(threadId)) throw new Error("本会话已有视频任务正在处理，请等待完成。");
    this.active.add(threadId);
    let taskId: string | undefined;
    try {
      const initial = current();
      const { approvalMode } = initial;
      let route = initial.route;
      const target = routeId(route);
      const web = route.apiCompat === "gemini_web";
      let webInput: { input: NormalizedVideo; images: Awaited<ReturnType<typeof videoImages>> } | undefined;
      const recheck = () => {
        const latest = current();
        if (routeId(latest.route) !== target || latest.approvalMode !== approvalMode)
          throw new Error("视频账号、模型、端点、代理或审批设置已更改，请重新核对。");
        return latest.route;
      };
      let title: string;
      if (!("taskId" in action)) {
        let input: NormalizedVideo;
        let hashes: string[] | undefined;
        if ("reviewId" in action) {
          const review = this.reviews.get(threadId);
          if (!direct || !review || review.id !== action.reviewId)
            throw new Error("请重新核对视频生成信息。");
          this.reviews.delete(threadId);
          if (
            review.root !== generationRoot ||
            review.target !== target ||
            review.approvalMode !== approvalMode
          )
            throw new Error("视频模型、端点、工作目录或审批设置已更改，请重新核对。");
          input = review.input;
          hashes = review.hashes;
        } else {
          if (direct) throw new Error("请先核对视频生成信息。");
          input = normalizeVideo(action.input, generationRoot, route.apiCompat);
        }
        const { prompt, duration, resolution, ratio, generate_audio, input_images, image_mode } = input;
        title =
          (route.apiCompat === "gemini_web" ? "Gemini Web" : videoClients[route.apiCompat].label) +
          " · " +
          (web ? prompt.slice(prompt.indexOf("\n") + 1) : prompt).slice(0, 100);
        if (!direct && approvalMode !== "always_allow") {
          const id = `video-approval-${randomUUID()}`;
          const previews = { paths: input_images, hashes: [] as string[], signal };
          this.approvalImages.set(id, previews);
          try {
            await this.deps.authorize({
              videoReview: this.videoReview(id, route, input),
              context,
              signal,
              command: [
                web ? "使用 Gemini 网页订阅额度生成 1 个视频" : "付费生成 1 个视频",
                duration + " 秒",
                resolution,
                ratio,
                generate_audio ? "有声" : "无声",
              ].join(" · "),
              description: [route.providerName, route.modelId, route.endpoint].join(" · "),
              reason: [
                web
                  ? "将向所选账号的 Gemini 网页提交提示词和参考图，并保留会话记录。停止等待仍可能消耗订阅额度。"
                  : "本次将向服务商提交付费任务，停止等待仍可能计费。",
                ...(route.apiCompat === "gemini_interactions_video"
                  ? ["Gemini 将在服务端保存本次交互，以便取回视频。"]
                  : []),
                prompt,
                ...(input_images.length
                  ? [image_mode === "frames" ? "首帧 / 尾帧" : "参考图", ...input_images]
                  : []),
              ].join("\n"),
            });
            // A file replaced after preview must never be submitted as the approved image.
            if (previews.hashes.length) hashes = previews.hashes;
          } finally {
            this.approvalImages.delete(id);
          }
        }
        route = recheck();
        if (route.apiCompat === "gemini_web") {
          webInput = { input, images: await videoImages(input.input_images, signal, hashes) };
        } else {
          const client = videoClients[route.apiCompat];
          const body = await client.body(input, route.modelId, signal, hashes);
          const latest = recheck();
          if (latest.apiCompat !== route.apiCompat) throw new Error("视频服务已更改。");
          taskId = await client.submit(latest, body, signal, this.deps.fetchImpl);
          route = latest;
          this.recordTask(threadId, taskId, target, title);
        }
      } else {
        const id = taskIdSchema.parse(action.taskId);
        const row = this.db
          .prepare("SELECT title FROM pending_video_tasks WHERE thread_id=? AND task_id=? AND route_id=?")
          .get(threadId, id, target);
        if (!row) throw new Error("当前会话和模型没有此待取回的视频任务。");
        taskId = id;
        title = String(row.title);
      }
      let data: Buffer;
      if (route.apiCompat === "gemini_web") {
        if (!this.deps.web) throw new Error("Gemini 网页服务未就绪。");
        const webAction = webInput ? { ...webInput, recheck } : { taskId: taskIdSchema.parse(taskId) };
        data = await this.deps.web.run(route.providerId, webAction, signal, (id) => {
          taskId = taskIdSchema.parse(id);
          this.recordTask(threadId, taskId, target, title);
        });
      } else {
        if (!taskId) throw new Error("未取得视频任务 ID。");
        data = await videoClients[route.apiCompat].download(
          route,
          taskId,
          signal,
          this.deps.fetchImpl,
          this.deps.pollMs,
        );
      }
      if (!taskId) throw new Error("未取得视频任务 ID。");
      signal.throwIfAborted();
      const directory = path.join(
        generationRoot,
        ".eco",
        "generated-video",
        "thread-" + createHash("sha256").update(threadId).digest("hex").slice(0, 16),
      );
      await fs.mkdir(directory, { recursive: true });
      const root = await fs.realpath(generationRoot);
      const real = await fs.realpath(directory);
      if (!real.startsWith(root + path.sep)) throw new Error("视频目录超出当前项目。");
      const file = path.join(real, randomUUID() + ".mp4");
      await fs.writeFile(file, data, { flag: "wx" });
      const artifact = await this.deps.display.ingestFromToolInput({
        threadId,
        ...(context.toolUseId && { toolUseId: context.toolUseId }),
        toolInput: { source: "path", path: file, title },
      });
      this.db
        .prepare("DELETE FROM pending_video_tasks WHERE thread_id=? AND task_id=?")
        .run(threadId, taskId);
      this.deps.onArtifactChanged(artifact);
      return artifact;
    } catch (error) {
      if (!taskId) throw error;
      if (error instanceof VideoTaskEnded) {
        this.db
          .prepare("DELETE FROM pending_video_tasks WHERE thread_id=? AND task_id=?")
          .run(threadId, taskId);
        throw new Error("视频任务 " + taskId + "：" + error.message);
      }
      throw new Error(
        "视频任务 " + taskId + " 已提交，请勿重复创建。可用 resume_video 查询原任务。" + String(error),
      );
    } finally {
      this.active.delete(threadId);
    }
  }
}
