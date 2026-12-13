import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import {
  AcpAgentDriver,
  acpPermissionCancelled,
  resolveAcpPermissionSelection,
  type AcpMcpServer,
  type AcpProcessLaunch,
} from "@eco/runtime";
import type { MoriAssistantMessageSource, MoriAssistantSettings } from "../shared/mori-assistant";
import {
  type AssistantSession,
  type AssistantSessionHost,
  AssistantSteerError,
  assistantInstructions,
  assistantImageInstructions,
} from "./mori-assistant-session";
import { checkAssistantTools, requiredAssistantTools, waitForAssistantTools } from "./mori-assistant-tool-readiness";
import { MoriAssistantToolGateway } from "./mori-assistant-tool-gateway";

export interface AssistantAgyBinding {
  accountId: string;
  loginGeneration: string;
  model: string;
}
export interface AssistantCursorAccess {
  env(accountId: string, version: string): Promise<NodeJS.ProcessEnv>;
}
export interface AssistantAgyAccess {
  validate(binding: AssistantAgyBinding): Promise<void>;
  launch(binding: AssistantAgyBinding): Promise<AcpProcessLaunch>;
}

async function images(paths: string[]) {
  return Promise.all(
    paths.map(async (file) => {
      const mediaType = /\.png$/i.test(file)
        ? "image/png"
        : /\.jpe?g$/i.test(file)
          ? "image/jpeg"
          : /\.webp$/i.test(file)
            ? "image/webp"
            : /\.gif$/i.test(file)
              ? "image/gif"
              : undefined;
      if (!mediaType) throw new Error("ACP 无法确认此附件的图片格式。");
      return { mediaType, data: await readFile(file, "base64") } as const;
    }),
  );
}

/** Native IDs arrive via session.captured, never substitute the Mori thread ID when resuming. */
export class AssistantAcpSession implements AssistantSession {
  private readonly gateway: MoriAssistantToolGateway;
  private readonly driver = new AcpAgentDriver();
  private readonly key = randomUUID();
  private readonly abort = new AbortController();
  private servers: AcpMcpServer[] = [];
  private resumeId: string | undefined;
  private instructions = "";

  constructor(
    private host: AssistantSessionHost,
    private binding: AssistantAgyBinding,
    private access: AssistantAgyAccess | AssistantCursorAccess,
    private captured: (id: string) => void,
  ) {
    this.gateway = new MoriAssistantToolGateway(host.tools, host.callTool, "mori_mcp");
  }

  async openThread(settings: MoriAssistantSettings, existing?: string, sessionKey?: string) {
    await mkdir(this.host.cwd, { recursive: true });
    if ("validate" in this.access) await this.access.validate(this.binding);
    const config = await this.gateway.start();
    this.servers = [
      {
        name: "mori_mcp",
        type: "http",
        url: String(config.url),
        headers: Object.entries(config.http_headers as Record<string, string>).map(([name, value]) => ({
          name,
          value,
        })),
      },
    ];
    this.resumeId = existing;
    this.instructions = assistantInstructions(this.host, settings, sessionKey ?? this.key);
    return existing;
  }

  get canSteer() {
    return this.driver.isMidTurnAccepting(this.key);
  }

  async steer(text: string, source?: MoriAssistantMessageSource, paths: string[] = [], messageId?: string) {
    const required = requiredAssistantTools(this.host.tools, source);
    if (!this.gateway.toolsListed) checkAssistantTools("ACP", required, []);
    const prompt = [text, paths.length && assistantImageInstructions(messageId)].filter(Boolean).join("\n");
    const result = await this.driver.steer(this.key, prompt, { attachments: await images(paths) });
    if (!result.ok) throw new AssistantSteerError(result.reason, result.deliveryUnknown);
    // ACP acceptance has no per-message consumption echo.
  }

  async send(
    text: string,
    _settings: MoriAssistantSettings,
    source?: MoriAssistantMessageSource,
    paths: string[] = [],
    messageId?: string,
  ) {
    const id = randomUUID();
    let output = "";
    let done = false;
    const signal = this.abort.signal;
    signal.throwIfAborted();
    const required = requiredAssistantTools(this.host.tools, source);
    const prompt = [
      this.instructions,
      source === "feishu" ? "通过 mori_im_send_message 回复原飞书会话。" : "",
      ...(paths.length ? [assistantImageInstructions(messageId)] : []),
      text,
    ].join("\n");
    const access = this.access;
    const cursor = "env" in access;
    for await (const event of this.driver.run({
      threadId: this.key,
      workspacePath: this.host.cwd,
      acpAgentId: cursor ? "cursor" : "antigravity",
      accountId: this.binding.accountId,
      model: this.binding.model,
      ...("env" in access
        ? { env: await access.env(this.binding.accountId, this.binding.loginGeneration) }
        : { prepareAntigravity: () => access.launch(this.binding) }),
      ...(this.resumeId ? { resumeSessionId: this.resumeId } : {}),
      prompt,
      signal,
      attachments: await images(paths),
      mcpServers: this.servers,
      onSessionOpening: () => this.gateway.resetToolListing(),
      onMidTurnReady: () => this.host.onTurnReady?.(id),
      // Same host-side allow_all selection as project ACP sessions. The tool
      // gateway and the individual Mori actions still enforce their own policy.
      onRequestPermission: (request) => {
        if (signal.aborted || (request.sessionId && request.sessionId !== this.resumeId))
          return acpPermissionCancelled();
        return resolveAcpPermissionSelection(request.options, "allow") ?? acpPermissionCancelled();
      },
    })) {
      signal.throwIfAborted();
      const p = event.payload as Record<string, unknown>;
      if (event.type === "session.captured" && typeof p.sessionId === "string") {
        if (this.resumeId && this.resumeId !== p.sessionId) throw new Error("ACP 恢复的会话 ID 不匹配。");
        // The driver yields session.captured before sending session/prompt.
        await waitForAssistantTools(cursor ? "Cursor" : "Antigravity", required, signal, () => this.gateway.toolsListed);
        signal.throwIfAborted();
        if (cursor) this.host.onTurnReady?.(id);
        this.resumeId = p.sessionId;
        this.captured(p.sessionId);
      } else if (
        event.type === "message.delta" &&
        !p.blockKind &&
        !p.parent_tool_use_id &&
        typeof p.text === "string"
      ) {
        output += p.text;
        this.host.onText(id, output, false);
      } else if (event.type === "run.terminal") {
        if (p.status !== "completed") throw new Error(String(p.error ?? p.reason ?? p.status));
        done = true;
      }
    }
    if (!done) throw new Error("ACP 未确认轮次结束。");
    if (output) this.host.onText(id, output, true);
  }

  async cancel() {
    this.abort.abort();
    this.driver.cancel(this.key);
  }
  async close() {
    this.abort.abort();
    this.driver.dispose(this.key);
    await this.gateway.close();
  }
}
