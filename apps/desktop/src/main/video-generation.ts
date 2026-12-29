import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { GenerationExecutionContext } from "../shared/generation-tools";
import type { ImageDisplayArtifact } from "../shared/image-display";
import {
  isVideoTool,
  VIDEO_RESUME_TOOL,
  VIDEO_SERVER,
  VIDEO_TOOL,
  type VideoSettingsSnapshot,
} from "../shared/video-generation";
import { BrowserMcpToolClaimRouter } from "./browser-mcp-router";
import type { ImageDisplayStore } from "./image-display-store";
import type { McpHubServer } from "./mcp-hub";
import type { MediaCandidateService, ResolvedMediaCandidate } from "./media-candidates";
import {
  downloadVideo,
  normalizeVideo,
  seedanceRequestBody,
  submitVideo,
  taskIdSchema,
  VideoTaskEnded,
  videoSchema,
} from "./seedance-client";

const resumeSchema = z.strictObject({ task_id: taskIdSchema });
const settingsSchema = z.strictObject({
  candidateModelId: z.string().trim(),
  enabled: z.boolean(),
  approvalMode: z.enum(["always_ask", "always_allow"]),
});

export interface VideoApproval {
  context: GenerationExecutionContext;
  command: string;
  description: string;
  reason: string;
  signal: AbortSignal;
  direct: boolean;
}

interface Dependencies {
  catalog: Pick<MediaCandidateService, "resolve">;
  display: Pick<ImageDisplayStore, "ingestFromToolInput">;
  onArtifactChanged(artifact: ImageDisplayArtifact): void;
  authorize(approval: VideoApproval): Promise<void>;
  agentRoot(threadId: string): string | undefined;
  fetchImpl?: typeof fetch;
  pollMs?: number;
}

function routeId(route: ResolvedMediaCandidate) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        route.candidateModelId,
        route.providerId,
        route.endpoint,
        route.modelId,
        route.proxyUrl,
      ]),
    )
    .digest("hex");
}

export class VideoGeneration implements McpHubServer {
  readonly name = VIDEO_SERVER;
  readonly requestTimeoutMs = 35 * 60_000;
  private readonly claims = new BrowserMcpToolClaimRouter();
  private readonly active = new Set<string>();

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

  private route(id: string) {
    const route = this.deps.catalog.resolve(id, "video_generation");
    if (route.apiCompat !== "ark_seedance") throw new Error("请选择方舟 Seedance 视频端点。");
    return route;
  }

  settings(): VideoSettingsSnapshot {
    const settings = this.preferences();
    if (!settings.candidateModelId) return settings;
    try {
      const { providerName, modelId } = this.route(settings.candidateModelId);
      return { ...settings, providerName, model: modelId };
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

  pending(threadId: string) {
    return this.db
      .prepare("SELECT task_id FROM pending_video_tasks WHERE thread_id=?")
      .all(threadId)
      .map((row) => String(row.task_id));
  }

  deleteThread(threadId: string) {
    this.db.prepare("DELETE FROM pending_video_tasks WHERE thread_id=?").run(threadId);
  }

  noteUpcoming(threadId: string, name: string, toolUseId?: string) {
    if (isVideoTool(name)) this.claims.noteUpcoming(threadId, name, toolUseId);
  }

  async listTools() {
    return {
      tools: [
        {
          name: VIDEO_TOOL,
          description:
            "Create one paid Seedance video (MP4). Requires explicit user intent. Never retry submission automatically.",
          inputSchema: z.toJSONSchema(videoSchema, { io: "input" }),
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
    action: { input: unknown } | { taskId: string },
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
      let title: string;
      if ("input" in action) {
        const input = normalizeVideo(action.input, generationRoot);
        const { prompt, duration, resolution, ratio, generate_audio, input_images, image_mode } = input;
        title = "Seedance · " + prompt.slice(0, 100);
        if (approvalMode !== "always_allow") {
          await this.deps.authorize({
            context,
            direct,
            signal,
            command: [
              "付费生成 1 个视频",
              duration + " 秒",
              resolution,
              ratio,
              generate_audio ? "有声" : "无声",
            ].join(" · "),
            description: [route.providerName, route.modelId, route.endpoint].join(" · "),
            reason: [
              "本次将向服务商提交付费任务，停止等待仍可能计费。",
              prompt,
              ...(input_images.length
                ? [image_mode === "frames" ? "首帧 / 尾帧" : "参考图", ...input_images]
                : []),
            ].join("\n"),
          });
        }
        const recheck = () => {
          const latest = current();
          if (routeId(latest.route) !== target || latest.approvalMode !== approvalMode)
            throw new Error("视频模型、端点、代理或审批设置已更改，未提交任务。");
          return latest.route;
        };
        recheck();
        const body = await seedanceRequestBody(input, route.modelId, signal);
        route = recheck();
        taskId = await submitVideo(route, body, signal, this.deps.fetchImpl);
        this.db
          .prepare("INSERT INTO pending_video_tasks VALUES (?,?,?,?)")
          .run(threadId, taskId, target, title);
      } else {
        const id = taskIdSchema.parse(action.taskId);
        const row = this.db
          .prepare("SELECT title FROM pending_video_tasks WHERE thread_id=? AND task_id=? AND route_id=?")
          .get(threadId, id, target);
        if (!row) throw new Error("当前会话和模型没有此待取回的视频任务。");
        taskId = id;
        title = String(row.title);
      }
      const data = await downloadVideo(route, taskId, signal, this.deps.fetchImpl, this.deps.pollMs);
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
