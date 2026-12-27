import http from "node:http";
import type { AddressInfo } from "node:net";
import type { CodexMcpServerForConfigSync } from "@eco/runtime";
import type { GenerationExecutionContext } from "../shared/generation-tools";
import {
  buildImageGenerationPromptAppend,
  ECO_IMAGE_GENERATION_FULL_TOOL,
  ECO_IMAGE_GENERATION_MCP_SERVER,
  ECO_IMAGE_GENERATION_TOOL,
  IMAGE_GENERATION_CODEX_TOOL_TIMEOUT_SEC,
  IMAGE_GENERATION_GIF_MAX_DURATION_MS,
  IMAGE_GENERATION_GIF_MAX_FRAMES,
  IMAGE_GENERATION_GIF_MIN_DURATION_MS,
  IMAGE_GENERATION_GIF_MIN_FRAMES,
  IMAGE_GENERATION_MCP_TOOL_TIMEOUT_MS,
  IMAGE_GENERATION_OUTPUT_FORMATS,
  type ImageGenerationArtifact,
  type ImageGenerationCapability,
  ImageGenerationError,
  type ImageGenerationToolInput,
  shouldAutoApproveEcoImageGenerationTools,
} from "../shared/image-generation";
import type { McpSdkConfig } from "../shared/mcp";
import { BrowserMcpAuthRegistry, createBrowserMcpControlSecret } from "./browser-mcp-auth";
import { BrowserMcpToolClaimRouter } from "./browser-mcp-router";
import { generateImagesToWorkspace, normalizeImageGenerationToolInput, type ImagePayload } from "./image-generation-client";
import type { ImageLibraryStore } from "./image-library-store";
import type { ImageGenerationClientConfig, ImageGenerationStore } from "./image-generation-store";
import { detectSupportedImageMimeType } from "./image-view-reader";
import { buildEcoHttpCodexServer, buildEcoHttpInjection } from "./mcp-http-descriptor";
import { handleMcpStreamableHttpRequest, type McpToolDefinition } from "./mcp-streamable-http";

const CONTROL_SECRET_HEADER = "X-Eco-Image-Control-Secret";

export interface ImageGenerationMcpInjection {
  enabled: boolean;
  serverName: typeof ECO_IMAGE_GENERATION_MCP_SERVER;
  sdkEntry?: Record<string, unknown>;
  codexServer?: CodexMcpServerForConfigSync;
  autoApproveTools?: boolean;
  promptAppend?: string;
  unavailableReason?: string;
}

export interface ImageGenerationApprovalInput {
  context: GenerationExecutionContext;
  capability: ImageGenerationCapability;
  target: Pick<ImageGenerationClientConfig, "profileName" | "provider" | "endpoint" | "model" | "chatModel" | "apiCompat">;
  input: Pick<
    ImageGenerationToolInput,
    "prompt" | "count" | "size" | "input_images" | "output_format" | "frame_count" | "frame_duration_ms"
  >;
  signal?: AbortSignal;
}

function imageCapability(input: ImageGenerationToolInput): ImageGenerationCapability {
  return Array.isArray(input.input_images) && input.input_images.length ? "image_edit" : "image_generation";
}

/** Main-process only: compare the complete execution route, not a mutable display name or key. */
function paintTarget(config: ImageGenerationClientConfig, capability: ImageGenerationCapability) {
  return JSON.stringify([
    capability, config.profileId, config.candidateModelId, config.providerId, config.endpointId,
    config.apiCompat, config.provider, config.endpoint, config.model, config.chatModel, config.proxyUrl,
  ]);
}

export interface ImageGenerationGatewayDeps {
  generateCodex?: Parameters<typeof generateImagesToWorkspace>[0]["generateCodex"];
  store: ImageGenerationStore;
  library?: ImageLibraryStore;
  resolveWorkspacePath(threadId: string): string | undefined;
  resolveGenerationRoot(threadId: string): string | undefined;
  onArtifactChanged(artifact: ImageGenerationArtifact): void;
  authorize?(request: ImageGenerationApprovalInput): Promise<void>;
}

export class ImageGenerationMcpGateway {
  private readonly auth = new BrowserMcpAuthRegistry();
  private readonly claims = new BrowserMcpToolClaimRouter();
  private readonly controlSecret = createBrowserMcpControlSecret();
  private server: http.Server | undefined;
  private port: number | undefined;

  constructor(private readonly deps: ImageGenerationGatewayDeps) {}

  /** Import a result produced by Codex's native image_generation tool. */
  async importCodexResult(input: {
    threadId: string;
    toolUseId?: string;
    prompt?: string;
    item: Record<string, unknown>;
  }): Promise<ImageGenerationArtifact | undefined> {
    const result = input.item.result && typeof input.item.result === "object" ? input.item.result as Record<string, unknown> : input.item;
    const encoded = [
      result.data,
      result.result,
      input.item.data,
      typeof input.item.result === "string" ? input.item.result : undefined,
    ].find((value) => typeof value === "string" && value.length > 0) as string | undefined;
    if (!encoded) return undefined;
    const bytes = Buffer.from(encoded.replace(/^data:[^;]+;base64,/, ""), "base64");
    if (!bytes.length) return undefined;
    const workspacePath = this.deps.resolveWorkspacePath(input.threadId)?.trim();
    const generationRoot = this.deps.resolveGenerationRoot(input.threadId)?.trim();
    if (!workspacePath || !generationRoot) return undefined;
    const config = this.deps.store.getActiveClientConfig();
    const artifact = this.deps.store.createArtifact({
      threadId: input.threadId,
      ...(input.toolUseId ? { toolUseId: input.toolUseId } : {}),
      prompt: input.prompt?.trim() || "Codex 原生图片生成",
      parameters: {},
      config,
      workspacePath,
      generationRoot,
    });
    try {
      const detectedMime = detectSupportedImageMimeType(bytes);
      const mimeType =
        detectedMime === "image/png" ||
        detectedMime === "image/jpeg" ||
        detectedMime === "image/webp" ||
        detectedMime === "image/gif"
          ? detectedMime
          : "image/png";
      const ext =
        mimeType === "image/gif"
          ? "gif"
          : mimeType === "image/jpeg"
            ? "jpg"
            : mimeType === "image/webp"
              ? "webp"
              : "png";
      const image = await this.deps.library?.saveGeneratedImage(
        artifact,
        { bytes, mimeType },
        0,
        `${artifact.id}.${ext}`,
      );
      const completed = this.deps.store.completeArtifact(artifact.id, image ? [image] : []);
      this.deps.onArtifactChanged(completed);
      return completed;
    } catch (error) {
      const failed = this.deps.store.failArtifact(artifact.id, "native_import_failed", error instanceof Error ? error.message : String(error));
      this.deps.onArtifactChanged(failed);
      throw error;
    }
  }

  noteUpcomingTool(threadId: string, toolName?: string, toolUseId?: string): void {
    if (
      toolName?.includes(ECO_IMAGE_GENERATION_MCP_SERVER) ||
      toolName?.includes(ECO_IMAGE_GENERATION_TOOL)
    ) {
      this.claims.noteUpcoming(threadId, toolName, toolUseId);
    }
  }

  /** Stable process-global definition written to Codex config.toml. */
  async resolveGlobalCodexServer(): Promise<CodexMcpServerForConfigSync | undefined> {
    const settings = this.deps.store.getSettings();
    if (!settings.enabled || settings.profiles?.find((row) => row.id === settings.activeProfileId)?.candidateUnavailable) {
      return undefined;
    }
    await this.start();
    return buildEcoHttpCodexServer({
      name: ECO_IMAGE_GENERATION_MCP_SERVER,
      controlBaseUrl: this.controlBaseUrl,
      controlSecretHeader: CONTROL_SECRET_HEADER,
      controlSecret: this.controlSecret,
      enabledTools: [ECO_IMAGE_GENERATION_TOOL],
      toolTimeoutSec: IMAGE_GENERATION_CODEX_TOOL_TIMEOUT_SEC,
    });
  }

  async resolveInjection(input: {
    threadId: string;
    sessionEnabled: boolean;
  }): Promise<ImageGenerationMcpInjection> {
    const settings = this.deps.store.getSettings();
    if (!settings.enabled || !input.sessionEnabled) {
      return { enabled: false, serverName: ECO_IMAGE_GENERATION_MCP_SERVER };
    }
    try {
      const config = this.deps.store.getActiveClientConfig();
      const globalCodexServer = await this.resolveGlobalCodexServer();
      if (!globalCodexServer) {
        return { enabled: false, serverName: ECO_IMAGE_GENERATION_MCP_SERVER };
      }
      const auth = this.auth.ensure(input.threadId);
      const http = buildEcoHttpInjection({
        name: ECO_IMAGE_GENERATION_MCP_SERVER,
        controlBaseUrl: this.controlBaseUrl,
        controlSecretHeader: CONTROL_SECRET_HEADER,
        controlSecret: this.controlSecret,
        authToken: auth.token,
        enabledTools: [ECO_IMAGE_GENERATION_TOOL],
        toolTimeoutSec: IMAGE_GENERATION_CODEX_TOOL_TIMEOUT_SEC,
      });
      return {
        enabled: true,
        serverName: ECO_IMAGE_GENERATION_MCP_SERVER,
        sdkEntry: {
          ...http.sdkEntry,
          // Claude Agent SDK: per-server tool-call wall clock (default ~60s via MCP_TOOL_TIMEOUT).
          timeout: IMAGE_GENERATION_MCP_TOOL_TIMEOUT_MS,
          // PI MCP extension: toPiMcpServerConfig prefers requestTimeoutMs and converts it to seconds.
          requestTimeoutMs: IMAGE_GENERATION_MCP_TOOL_TIMEOUT_MS,
        },
        codexServer: http.codexServer,
        // The desktop gate sees the final tool arguments and route, regardless of the harness.
        autoApproveTools: Boolean(this.deps.authorize) || shouldAutoApproveEcoImageGenerationTools(settings.approvalMode),
        promptAppend: buildImageGenerationPromptAppend(config),
      };
    } catch (error) {
      return {
        enabled: false,
        serverName: ECO_IMAGE_GENERATION_MCP_SERVER,
        unavailableReason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  mergeIntoSdkConfig(base: McpSdkConfig, injection: ImageGenerationMcpInjection): McpSdkConfig {
    if (!injection.enabled || !injection.sdkEntry) return base;
    const allowedTools = [...base.allowedTools];
    if (injection.autoApproveTools) {
      if (!allowedTools.includes(ECO_IMAGE_GENERATION_FULL_TOOL)) {
        allowedTools.push(ECO_IMAGE_GENERATION_FULL_TOOL);
      }
      return {
        mcpServers: { ...base.mcpServers, [ECO_IMAGE_GENERATION_MCP_SERVER]: injection.sdkEntry },
        allowedTools: [...new Set(allowedTools)],
      };
    }
    return {
      mcpServers: { ...base.mcpServers, [ECO_IMAGE_GENERATION_MCP_SERVER]: injection.sdkEntry },
      allowedTools: allowedTools.filter((tool) => tool !== ECO_IMAGE_GENERATION_FULL_TOOL),
    };
  }

  disposeThread(threadId: string): void {
    this.auth.revokeThread(threadId);
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = undefined;
    this.port = undefined;
  }

  private async start(): Promise<void> {
    if (this.server) return;
    this.server = http.createServer((request, response) => void this.handle(request, response));
    await new Promise<void>((resolve, reject) => {
      this.server!.listen(0, "127.0.0.1", resolve);
      this.server!.once("error", reject);
    });
    this.port = (this.server.address() as AddressInfo).port;
  }

  private get controlBaseUrl(): string {
    if (!this.port) throw new Error("创意绘画 MCP 控制服务尚未启动。");
    return `http://127.0.0.1:${this.port}`;
  }

  private resolveThread(authToken: string | undefined): { threadId: string; toolUseId?: string } {
    const authenticated = this.auth.resolve(authToken);
    if (authenticated) {
      const claimed = this.claims.claimDetails(ECO_IMAGE_GENERATION_TOOL, authenticated.threadId);
      return {
        threadId: authenticated.threadId,
        ...(claimed?.toolUseId && { toolUseId: claimed.toolUseId }),
      };
    }
    const claimed = this.claims.claimDetails(ECO_IMAGE_GENERATION_TOOL);
    if (claimed) {
      return {
        threadId: claimed.threadId,
        ...(claimed.toolUseId && { toolUseId: claimed.toolUseId }),
      };
    }
    throw new Error("创意绘画 MCP 无法绑定会话：缺少有效线程令牌或 tool.started claim。");
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const urlPath = (request.url ?? "").split("?")[0] ?? "";
    if (urlPath === "/mcp" || urlPath.startsWith("/mcp/")) {
      await handleMcpStreamableHttpRequest(
        request,
        response,
        {
          serverName: ECO_IMAGE_GENERATION_MCP_SERVER,
          instructions:
            "Mori Creative Drawing. Create or edit images, save originals to Mori’s image library and return temporary working copies; approvals follow the current Mori settings.",
          listTools: async () => ({ tools: [imageGenerationToolDefinition()] }),
          callTool: async ({ name, arguments: args, authToken, signal }) =>
            this.executeToolCall(name, args, authToken, signal),
        },
        {
          controlSecretHeader: "x-eco-image-control-secret",
          controlSecret: this.controlSecret,
        },
      );
      return;
    }

    if (request.headers["x-eco-image-control-secret"] !== this.controlSecret) {
      sendJson(response, 401, { error: "unauthorized control secret" });
      return;
    }
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "method not allowed" });
      return;
    }
    const body = await readJsonBody(request).catch((error) => ({ __error: String(error) }));
    if ("__error" in body) {
      sendJson(response, 400, { error: body.__error });
      return;
    }
    const bearer =
      typeof request.headers.authorization === "string" &&
      request.headers.authorization.toLowerCase().startsWith("bearer ")
        ? request.headers.authorization.slice(7).trim()
        : undefined;
    const authToken = typeof body.authToken === "string" ? body.authToken : bearer;
    try {
      if (request.url === "/v1/tools/list") {
        sendJson(response, 200, { tools: [imageGenerationToolDefinition()] });
        return;
      }
      if (request.url !== "/v1/tools/call") {
        sendJson(response, 404, { error: "not found" });
        return;
      }
      const name = typeof body.name === "string" ? body.name : "";
      const rawArgs = isRecord(body.arguments) ? body.arguments : {};
      const controller = new AbortController();
      const cancel = () => controller.abort();
      response.once("close", cancel);
      try {
        if (response.destroyed) controller.abort();
        const result = await this.executeToolCall(name, rawArgs, authToken, controller.signal);
        if (!response.destroyed) sendJson(response, 200, { result });
      } finally {
        response.off("close", cancel);
      }
    } catch (error) {
      if (!response.destroyed) sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async executeToolCall(
    name: string,
    rawArgs: Record<string, unknown>,
    authToken: string | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (name !== ECO_IMAGE_GENERATION_TOOL) {
      throw new Error(`未知创意绘画工具：${name}`);
    }
    const claim = this.resolveThread(authToken);
    const threadId = claim.threadId;
    const workspacePath = this.deps.resolveWorkspacePath(threadId)?.trim();
    const generationRoot = this.deps.resolveGenerationRoot(threadId)?.trim();
    if (!workspacePath || !generationRoot) {
      throw new Error("创意绘画会话缺少 workspace 或运行目录。");
    }
    const result = await this.generate(
      { ...claim, workspacePath, generationRoot },
      rawArgs as unknown as ImageGenerationToolInput,
      { requireMcpApproval: true, ...(signal ? { signal } : {}) },
    );
    const { artifact, providerStatus, requestId } = result;
    const structuredContent =
      artifact.status === "failed"
        ? {
            status: "failed",
            artifactId: artifact.id,
            code: artifact.errorCode,
            message: artifact.errorMessage,
            partialImages: artifact.images,
          }
        : {
            status: "completed",
            artifactId: artifact.id,
            provider: artifact.provider,
            model: artifact.model,
            images: artifact.images,
          };
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ...structuredContent,
              ...(providerStatus ? { providerStatus } : {}),
              ...(requestId ? { requestId } : {}),
            },
            null,
            2,
          ),
        },
      ],
      ...(artifact.status === "failed" ? { isError: true } : {}),
      structuredContent,
    };
  }

  /** Shared generation path for MCP and the explicit desktop tool form. */
  async generate(
    context: GenerationExecutionContext,
    rawInput: ImageGenerationToolInput,
    options: { signal?: AbortSignal; profileId?: string; profileUpdatedAt?: string; requireMcpApproval?: boolean } = {},
  ): Promise<{ artifact: ImageGenerationArtifact; providerStatus?: number; requestId?: string }> {
    const { threadId, workspacePath, generationRoot, toolUseId } = context;
    const { signal } = options;
    signal?.throwIfAborted();
    const settings = this.deps.store.getSettings();
    if (!settings.enabled) throw new Error("创意绘画集成已关闭。");
    const capability = imageCapability(rawInput);
    let config = this.deps.store.getActiveClientConfig(capability);
    const currentProfile = options.profileUpdatedAt
      ? this.deps.store.getSettings().profiles.find((profile) => profile.id === config.profileId)
      : undefined;
    if (
      (options.profileId && options.profileId !== config.profileId) ||
      (options.profileUpdatedAt && options.profileUpdatedAt !== currentProfile?.updatedAt)
    ) {
      throw new Error("生成配置已改变，请刷新工具后重试。");
    }
    const normalized = normalizeImageGenerationToolInput(rawInput, config);
    if (options.requireMcpApproval && settings.approvalMode !== "always_allow") {
      if (!this.deps.authorize) throw new Error("无法确认创意绘画请求；未读取参考图或发送数据。");
      const approvedTarget = paintTarget(config, capability);
      const { profileName, provider, endpoint, model, chatModel, apiCompat } = config;
      await this.deps.authorize({
        context, capability,
        target: { profileName, provider, endpoint, model, chatModel, ...(apiCompat ? { apiCompat } : {}) },
        input: normalized, ...(signal ? { signal } : {}),
      });
      signal?.throwIfAborted();
      if (!this.deps.store.getSettings().enabled) throw new Error("创意绘画集成已关闭。");
      // Refresh the key at the current approved target; never reuse approval for another target.
      const current = this.deps.store.getActiveClientConfig(capability);
      if (paintTarget(current, capability) !== approvedTarget) {
        throw new Error("创意绘画的模型、端点或代理已改变。未发送数据，请重新发起并确认。");
      }
      config = current;
    }
    const { prompt, ...parameters } = normalized;
    const artifact = this.deps.store.createArtifact({
      threadId,
      ...(toolUseId && { toolUseId }),
      prompt,
      parameters,
      config,
      workspacePath,
      generationRoot,
    });
    this.deps.onArtifactChanged(artifact);
    try {
      const library = this.deps.library;
      const images = await generateImagesToWorkspace({
        config,
        toolInput: normalized,
        generationRoot,
        threadDirectory: threadDirectoryName(threadId),
        workspacePath,
        onAccountSelected: (account) => {
          const updated = this.deps.store.recordArtifactAccount(artifact.id, account);
          this.deps.onArtifactChanged(updated);
        },
        ...(library ? {
          persistImage: (payload: ImagePayload, index: number, name: string) =>
            library.saveGeneratedImage(artifact, payload, index, name),
        } : {}),
        ...(this.deps.generateCodex ? { generateCodex: this.deps.generateCodex } : {}),
        ...(signal ? { signal } : {}),
      });
      const completed = this.deps.store.completeArtifact(artifact.id, images);
      this.deps.onArtifactChanged(completed);
      return { artifact: completed };
    } catch (error) {
      const failure =
        error instanceof ImageGenerationError
          ? error
          : new ImageGenerationError(
              "internal_error",
              error instanceof Error ? error.message : String(error),
            );
      const failed = this.deps.store.failArtifact(
        artifact.id,
        failure.code,
        failure.message,
        failure.partialImages,
      );
      this.deps.onArtifactChanged(failed);
      return {
        artifact: failed,
        ...(failure.providerStatus ? { providerStatus: failure.providerStatus } : {}),
        ...(failure.requestId ? { requestId: failure.requestId } : {}),
      };
    }
  }
}

function imageGenerationToolDefinition(): McpToolDefinition {
  return {
    name: ECO_IMAGE_GENERATION_TOOL,
    description:
      "Create or edit images with Mori's active Creative Drawing provider and save originals automatically to Mori’s image library. Returned paths are independent temporary working copies. Pass input_images for image-to-image edits when the active profile supports it. Every call follows the current Mori approval policy.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt"],
      properties: {
        prompt: { type: "string", minLength: 1, maxLength: 32000 },
        input_images: {
          type: "array",
          items: { type: "string", minLength: 1 },
          description:
            "Optional local absolute or workspace-relative PNG/JPEG/WebP paths for image-to-image edits, including outside the workspace (OpenAI up to 16, Gemini up to 3).",
        },
        size: { type: "string", description: "OpenAI: auto or WIDTHxHEIGHT; Gemini: 1K, 2K, or 4K." },
        aspect_ratio: { type: "string", description: "Gemini only, for example 1:1 or 16:9." },
        quality: {
          type: "string",
          enum: ["auto", "low", "medium", "high"],
          description: "OpenAI-style providers only.",
        },
        output_format: {
          type: "string",
          enum: [...IMAGE_GENERATION_OUTPUT_FORMATS],
          description:
            "Output format (png, jpeg, webp, gif). Use 'gif' for native animated GIFs on supported text-to-image profiles (GPT-Image-2.6 / ChatGPT Web); cannot be combined with input_images.",
        },
        frame_count: {
          type: "integer",
          minimum: IMAGE_GENERATION_GIF_MIN_FRAMES,
          maximum: IMAGE_GENERATION_GIF_MAX_FRAMES,
          description: "Animated GIF frame count (2..16, default 9). Only valid when output_format='gif'.",
        },
        frame_duration_ms: {
          type: "integer",
          minimum: IMAGE_GENERATION_GIF_MIN_DURATION_MS,
          maximum: IMAGE_GENERATION_GIF_MAX_DURATION_MS,
          description: "Animated GIF frame delay in milliseconds (20..2000, default 200). Only valid when output_format='gif'.",
        },
        count: { type: "integer", minimum: 1, maximum: 4, default: 1 },
        output_name: {
          type: "string",
          minLength: 1,
          maxLength: 80,
          description: "Safe filename prefix, never a path.",
        },
      },
    },
  };
}

async function readJsonBody(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > 1024 * 1024) throw new Error("request too large");
    chunks.push(bytes);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as unknown;
  if (!isRecord(parsed)) throw new Error("invalid json object");
  return parsed;
}

function sendJson(response: http.ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function threadDirectoryName(threadId: string): string {
  let hash = 0x811c9dc5;
  for (const char of threadId) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return `thread-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
