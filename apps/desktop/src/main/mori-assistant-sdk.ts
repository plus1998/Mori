import { AssistantImageResult, detectInboundImageMediaType } from "./inbound-image";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { buildCodexGatewayModelAlias } from "@eco/runtime/codex-config-sync";
import { buildEcoPiModel, mapApiCompatToPiAuthProvider } from "@eco/runtime/pi-model-bridge";
import type { MoriAssistantMessageSource, MoriAssistantSettings } from "../shared/mori-assistant";
import type { AssistantCustomProviderRoute } from "./mori-assistant-runtime";
import {
  type AssistantSession,
  type AssistantSessionHost,
  AssistantSteerError,
  assistantChannelInstructions,
  assistantInstructions,
} from "./mori-assistant-session";
import { checkAssistantTools, requiredAssistantTools, waitForAssistantTools } from "./mori-assistant-tool-readiness";
import { MoriAssistantToolGateway } from "./mori-assistant-tool-gateway";

/** SDKs see only the local bridge and session-scoped tools. No provider credentials or user CLI settings. */
export class AssistantSdkSession implements AssistantSession {
  private readonly abort = new AbortController();
  private readonly gateway: MoriAssistantToolGateway;
  private pi?: AgentSession;
  private claudeServer?: { type: "http"; url: string; headers: Record<string, string> };
  private resume: string | undefined;
  private model = "";
  private instructions = "";
  private readonly base: string;
  private readonly localKey = randomUUID();

  constructor(
    private host: AssistantSessionHost,
    private agent: "pi" | "claude",
    private home: string,
    private route: AssistantCustomProviderRoute,
    private captured: (id: string) => void,
    private executable?: string,
  ) {
    this.base = route.gatewayBaseUrl.replace(/\/v1\/?$/, "");
    this.gateway = new MoriAssistantToolGateway(host.tools, host.callTool, "mori");
  }

  async openThread(settings: MoriAssistantSettings, existing?: string, key?: string) {
    await mkdir(this.host.cwd, { recursive: true });
    await mkdir(this.home, { recursive: true, mode: 0o700 });
    const route = this.route;
    const candidate = route.candidateModelIds?.[settings.model];
    if (route.candidateModelIds && !candidate) throw new Error("所选模型已从供应商配置移除。");
    this.model = buildCodexGatewayModelAlias(route.providerId, settings.model, route.apiCompat, candidate);
    this.instructions = assistantInstructions(this.host, settings, key ?? this.home);
    if (this.agent === "claude") {
      const config = await this.gateway.start();
      this.claudeServer = {
        type: "http",
        url: String(config.url),
        headers: config.http_headers as Record<string, string>,
      };
      this.resume = existing;
      return existing;
    }
    const restricted = this.host.restricted;
    const pi = await import("@earendil-works/pi-coding-agent");
    const modelRuntime = await pi.ModelRuntime.create({
      authPath: path.join(this.home, "auth.json"),
      modelsPath: path.join(this.home, "models.json"),
      allowModelNetwork: false,
      refreshOnCreate: false,
    });
    await modelRuntime.setRuntimeApiKey(mapApiCompatToPiAuthProvider(route.apiCompat), this.localKey);
    const settingsManager = pi.SettingsManager.inMemory({ retry: { enabled: false }, cacheWarming: "off" });
    const opts = { cwd: this.host.cwd, agentDir: this.home, settingsManager };
    const loader = new pi.DefaultResourceLoader({
      ...opts,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPrompt: this.instructions,
    });
    await loader.reload();
    const dir = path.join(this.home, "sessions");
    if (existing) {
      if (path.basename(existing) !== existing || !existing.endsWith(".jsonl"))
        throw new Error("Pi 会话路径无效。");
      await access(path.join(dir, existing));
    }
    const manager = existing
      ? pi.SessionManager.open(path.join(dir, existing), dir, opts.cwd)
      : pi.SessionManager.create(opts.cwd, dir);
    const model = buildEcoPiModel({
      bridgeBaseUrl: route.apiCompat === "anthropic" ? this.base : route.gatewayBaseUrl,
      bridgeModelId: this.model,
      apiCompat: route.apiCompat,
      ...(restricted ? { headers: { "x-eco-omit-log-content": "1" } } : {}),
    });
    if (restricted) {
      // Pin the Bridge protocol. Pi's built-in OpenAI provider otherwise selects Responses.
      model.provider = "mori-colleague";
      modelRuntime.registerProvider(model.provider, {
        baseUrl: model.baseUrl, api: model.api, apiKey: this.localKey, models: [model as never],
      });
      await modelRuntime.setRuntimeApiKey(model.provider, this.localKey);
    }
    const result = await pi.createAgentSession({
      ...opts,
      modelRuntime,
      sessionManager: manager,
      resourceLoader: loader,
      model: model as never,
      thinkingLevel: "off",
      noTools: "builtin",
      tools: this.host.tools.map((t) => t.name),
      customTools: this.host.tools.map((tool) => ({
        name: tool.name,
        label: tool.name,
        description: tool.description,
        parameters: tool.inputSchema as never,
        execute: async (id, args, signal) => {
          const output = await this.host.callTool(tool.name, args as Record<string, unknown>, id, signal);
          if (output instanceof AssistantImageResult)
            return { content: output.images, details: {} };
          return { content: [{ type: "text" as const, text: JSON.stringify(output) }], details: {} };
        },
      })),
    });
    this.pi = result.session;
    if (result.modelFallbackMessage || result.session.model?.id !== this.model)
      throw new Error(result.modelFallbackMessage || "Pi 恢复的模型与当前配置不一致。");
    if (restricted) {
      const agent = this.pi.agent;
      const transform = agent.transformContext;
      agent.transformContext = async (messages, signal) => {
        restricted.verify();
        return transform ? transform(messages, signal) : messages;
      };
      const active = new Set(this.pi.getActiveToolNames());
      if (active.size !== this.host.tools.length || this.host.tools.some(tool => !active.has(tool.name)))
        throw new Error("受限会话工具与授权范围不一致");
    }
    const file = manager.getSessionFile();
    if (!file) throw new Error("Pi 未创建持久化会话。");
    this.resume = path.basename(file);
    return this.resume;
  }

  get canSteer() {
    return Boolean(this.pi?.isStreaming);
  }

  async steer(text: string, source?: MoriAssistantMessageSource, paths: string[] = [], messageId?: string) {
    if (paths.length) throw new AssistantSteerError("当前 SDK 助理仅接入文字消息。", false);
    if (!this.pi?.isStreaming) throw new AssistantSteerError("当前 Agent 不支持本轮中途插话。", false);
    checkAssistantTools("Pi", requiredAssistantTools(this.host.tools, source), this.pi.getActiveToolNames());
    await this.pi.steer([assistantChannelInstructions(this.host, source, messageId), text].filter(Boolean).join("\n"));
  }

  async send(
    text: string,
    _settings: MoriAssistantSettings,
    source?: MoriAssistantMessageSource,
    paths: string[] = [],
    messageId?: string,
  ) {
    const images = await Promise.all(paths.map(async file => {
      const bytes = await readFile(file);
      return { type: "image" as const, data: bytes.toString("base64"), mimeType: detectInboundImageMediaType(bytes) };
    }));
    this.host.restricted?.verify();
    this.abort.signal.throwIfAborted();
    const required = requiredAssistantTools(this.host.tools, source);
    const prompt = [assistantChannelInstructions(this.host, source, messageId), text].filter(Boolean).join("\n");
    const id = randomUUID();
    if (this.pi) {
      checkAssistantTools("Pi", required, this.pi.getActiveToolNames());
      let output = "";
      let failure = "";
      const off = this.pi.subscribe((event) => {
        if (event.type === "agent_start") this.host.onTurnReady?.(id);
        if ((this.host.worker || this.host.restricted) && event.type === "message_start" && event.message.role === "assistant")
          output = "";
        if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
          output += event.assistantMessageEvent.delta;
          this.host.onText(id, output, false);
        }
        if (event.type === "message_end" && event.message.role === "assistant") {
          if (["error", "aborted"].includes(event.message.stopReason))
            failure = event.message.errorMessage || event.message.stopReason;
        }
      });
      try {
        await this.pi.prompt(prompt, { expandPromptTemplates: false, images });
        if (this.host.restricted) {
          const last = this.pi.messages.at(-1);
          if (last?.role !== "assistant" || last.stopReason !== "stop")
            throw new Error(failure || "Pi 会话没有完成回复");
          output = last.content.flatMap(part => part.type === "text" ? [part.text] : []).join("");
        }
        if (failure) throw new Error(failure);
        this.captured(this.resume!);
        if (output) this.host.onText(id, output, true);
      } finally {
        off();
        this.pi.clearQueue();
      }
      return;
    }
    if (!this.claudeServer) throw new Error("Claude Code 工具服务未就绪。");
    const { query } = await import("@anthropic-ai/claude-agent-sdk");
    // String prompts are submitted immediately. Hold the first user message
    // until this query's own MCP connection reports its tools.
    let release!: (send: boolean) => void;
    const permitted = new Promise<boolean>((resolve) => { release = resolve; });
    async function* input() {
      if (await permitted) yield {
        type: "user" as const,
        message: { role: "user" as const, content: [
          ...images.map(({ data, mimeType }) => ({ type: "image" as const,
            source: { type: "base64" as const, media_type: mimeType, data } })),
          { type: "text" as const, text: prompt },
        ] },
        parent_tool_use_id: null,
      };
    }
    const stream = query({
      prompt: required.length || images.length ? input() : prompt,
      options: {
        cwd: this.host.cwd,
        model: this.model,
        abortController: this.abort,
        systemPrompt: this.instructions,
        ...(this.executable ? { pathToClaudeCodeExecutable: this.executable } : {}),
        ...(this.resume ? { resume: this.resume } : {}),
        settingSources: [],
        tools: [],
        strictMcpConfig: true,
        verbatimPrompts: true,
        mcpServers: { mori: this.claudeServer },
        allowedTools: this.host.tools.map((tool) => "mcp__mori__" + tool.name),
        permissionMode: "dontAsk",
        ...(this.host.restricted ? { persistSession: true, extraArgs: { "disable-slash-commands": null } } : {}),
        env: {
          PATH: process.env.PATH,
          HOME: this.home,
          CLAUDE_CONFIG_DIR: this.home,
          ANTHROPIC_BASE_URL: this.base,
          ANTHROPIC_API_KEY: this.localKey,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        },
      },
    });
    try {
      await waitForAssistantTools("Claude Code", required, this.abort.signal, async () => {
        const server = (await stream.mcpServerStatus()).find(({ name }) => name === "mori");
        if (server?.status === "pending") return false;
        if (server?.status !== "connected")
          throw new Error(`Claude Code 工具服务 mori 连接失败（${server?.status ?? "未注册"}），消息未提交给模型。`);
        checkAssistantTools("Claude Code", required, server.tools?.map(({ name }) => name) ?? []);
        return true;
      });
      this.abort.signal.throwIfAborted();
      release(true);
      for await (const message of stream) {
        if (message.type === "system" && message.subtype === "init") {
          if (this.resume && this.resume !== message.session_id)
            throw new Error("Claude Code 恢复的会话不匹配。");
          this.resume = message.session_id;
          this.captured(message.session_id);
          this.host.onTurnReady?.(id);
        }
        if (message.type === "result") {
          if (message.subtype !== "success") throw new Error(message.errors.join("\n") || message.subtype);
          if (message.is_error) throw new Error(message.result);
          this.host.onText(id, message.result, true);
          return;
        }
      }
      throw new Error("Claude Code 未返回最终结果。");
    } finally {
      release(false);
      stream.close();
    }
  }

  async cancel() {
    this.abort.abort();
    await this.pi?.abort();
  }
  async close() {
    this.abort.abort();
    this.pi?.dispose();
    await this.gateway.close();
  }
}
