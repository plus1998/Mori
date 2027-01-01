import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { spawnColleagueAcp } from "./colleague-acp-sandbox";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import {
  AcpAgentDriver,
  acpPermissionCancelled,
  isAntigravityIndividualQuotaError,
  resolveAcpPermissionSelection,
  splitAcpProviderExhaustion,
  splitAntigravityErrorMessage,
  type AcpMcpServer,
  type AcpProcessLaunch,
} from "@eco/runtime";
import { isGrokQuotaExhaustedError } from "@eco/runtime/grok-usage";
import type { AntigravityAccountQuota, AntigravityModelCatalog, GrokAccountQuota } from "../shared/ipc";
import type { MoriAssistantMessageSource, MoriAssistantSettings } from "../shared/mori-assistant";
import {
  type AssistantSession,
  type AssistantSessionHost,
  AssistantSteerError,
  UnsupportedIsolationError,
  assistantChannelInstructions,
  assistantInstructions,
  assistantImageInstructions,
} from "./mori-assistant-session";
import { checkAssistantTools, requiredAssistantTools, waitForAssistantTools } from "./mori-assistant-tool-readiness";
import { MoriAssistantToolGateway } from "./mori-assistant-tool-gateway";

export interface AssistantAgyBinding {
  accountId: string;
  loginGeneration: string;
  model: string;
  thinkingLevel?: string;
}
export interface AssistantAgyAccountChoice {
  accountId: string;
  label: string;
  connected: boolean;
  loginGeneration?: string;
  quota?: AntigravityAccountQuota;
}

export interface AssistantAgyQuotaResult {
  status: "ok" | "unavailable" | "error";
  source: "live" | "cache" | null;
  quota?: AntigravityAccountQuota;
  error?: string;
}

export interface AssistantGrokAccountChoice {
  accountId: string;
  label: string;
  enabled: boolean;
  authKind: "oauth" | "apiKey";
  selectable: boolean;
  quota?: GrokAccountQuota;
}

export interface AssistantGrokQuotaResult {
  status: "ok" | "unavailable" | "error";
  source: "live" | "cache" | null;
  quota?: GrokAccountQuota;
  error?: string;
}

export interface AssistantGrokAccess {
  env(accountId: string, version: string): Promise<NodeJS.ProcessEnv>;
  accountLabel?(accountId: string): string | undefined;
  listAccounts?(): AssistantGrokAccountChoice[];
  queryQuota?(accountId: string, source: "live" | "cache"): Promise<AssistantGrokQuotaResult>;
  onQuotaExhausted?(input: { accountId: string; reason: string }): Promise<void> | void;
}
export interface AssistantAgyAccess {
  validate(binding: AssistantAgyBinding): Promise<void>;
  launch(binding: AssistantAgyBinding, colleagueHome?: string): Promise<AcpProcessLaunch>;
  accountLabel?(accountId: string): Promise<string | undefined>;
  listAccounts?(): Promise<AssistantAgyAccountChoice[]>;
  /** Actual ACP account catalog, optionally inspect one exact native model. */
  modelCatalog?(accountId:string,loginGeneration:string,modelId?:string):Promise<AntigravityModelCatalog>;
  queryQuota?(accountId: string, source: "live" | "cache"): Promise<AssistantAgyQuotaResult>;
  onQuotaExhausted?(input: { accountId: string; loginGeneration?: string; reason: string }): Promise<void> | void;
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

/**
 * Core Mori Assistant tools kept eagerly loaded in Antigravity (`agy acp` 1.5.26+).
 *
 * Assistant sessions mount 100+ tools on `mori_mcp`. Passing `eagerMcpServers: ["mori_mcp"]`
 * forces every schema into AGY's 20k-token customization budget, where `truncateItemsToFit`
 * evicts and drops the largest schemas (such as `mori_im_send_card` and `mori_im_send_message`)
 * instead of falling back to lazy loading. Keep `eagerMcpServers: []` so the full catalog loads
 * via AGY's native lazy MCP (`call_mcp_tool`), and mark only high-frequency reply/dispatch tools
 * with `_meta["antigravity/alwaysLoad"]: true`.
 */
export const ANTIGRAVITY_ASSISTANT_ALWAYS_LOAD_TOOLS: ReadonlySet<string> = new Set([
  "mori_im_send_message",
  "mori_im_send_card",
  "mori_im_send_image",
  "mori_im_send_file",
  "mori_im_download_file",
  "mori_im_acknowledge_messages",
  "mori_send_wechat",
  "mori_topic_catalog",
  "mori_topic_select",
  "mori_topic_create_item",
  "mori_start_task",
  "mori_send_to_task",
  "mori_start_subtask",
  "mori_steer_subtask",
  "mori_cancel_subtask",
  "mori_resume_subtask",
  "mori_ask_user",
  "mori_ask_subtask",
  "mori_write_subtask_file",
]);

/** Native IDs arrive via session.captured, never substitute the Mori thread ID when resuming. */
export class AssistantAcpSession implements AssistantSession {
  private readonly gateway: MoriAssistantToolGateway;
  private readonly driver: AcpAgentDriver;
  private isolatedHome?: string;
  private readonly key = randomUUID();
  private readonly abort = new AbortController();
  private servers: AcpMcpServer[] = [];
  private resumeId: string | undefined;
  private instructions = "";

  constructor(
    private host: AssistantSessionHost,
    private binding: AssistantAgyBinding,
    private access: AssistantAgyAccess | AssistantGrokAccess,
    private captured: (id: string) => void,
  ) {
    const isAntigravity = !("env" in access);
    this.driver = new AcpAgentDriver(host.restricted ? {
      restrictedSpawn: (command, args, options) => {
        if (!this.isolatedHome) throw new Error("缺少独立会话目录");
        host.restricted!.verify();
        return spawnColleagueAcp(this.isolatedHome, !isAntigravity, command, args, options);
      },
    } : {});
    this.gateway = new MoriAssistantToolGateway(
      host.tools,
      host.callTool,
      "mori_mcp",
      isAntigravity ? { alwaysLoadTools: ANTIGRAVITY_ASSISTANT_ALWAYS_LOAD_TOOLS } : undefined,
    );
  }

  async openThread(settings: MoriAssistantSettings, existing?: string, sessionKey?: string) {
    if (this.host.restricted) {
      if (process.platform !== "darwin")
        throw new UnsupportedIsolationError("当前系统尚未接入同事会话所需的 ACP 进程沙箱。");
      this.host.restricted.verify();
      if (existing || this.isolatedHome) throw new Error("受限 ACP 不能复用旧进程目录");
      this.isolatedHome = await mkdtemp(path.join(await realpath(os.tmpdir()), "mori-colleague-"));
      await mkdir(path.join(this.isolatedHome, "workspace"), { mode: 0o700 });
      if ("env" in this.access) {
        const grok = path.join(this.isolatedHome, ".grok");
        await mkdir(grok, { mode: 0o700 });
        const deny = ["bash", "read", "edit", "grep", "webfetch", "websearch"]
          .map(tool => `  { action = "deny", tool = "${tool}" },`);
        await writeFile(path.join(grok, "config.toml"), ["[permission]", "rules = [", ...deny, "]"].join("\n"),
          { mode: 0o600, flag: "wx" });
      }
    } else await mkdir(this.host.cwd, { recursive: true });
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
    this.instructions = this.host.restricted
      ? [settings.name, settings.roleTitle, this.host.restricted.instructions,
          "仅使用 mori_mcp 提供的工具。禁止访问本机文件、终端、网络或其他工具。能力介绍以本次授权工具为准。",
          ...this.host.tools.map(tool => tool.name + " " + tool.description)].join("\n")
      : assistantInstructions(this.host, settings, sessionKey ?? this.key);
    return existing;
  }

  get canSteer() {
    return this.driver.isMidTurnAccepting(this.key);
  }

  async steer(text: string, source?: MoriAssistantMessageSource, paths: string[] = [], messageId?: string) {
    const required = requiredAssistantTools(this.host.tools, source);
    if (!this.gateway.toolsListed) checkAssistantTools("ACP", required, []);
    const prompt = [assistantChannelInstructions(this.host, source, messageId), text, paths.length && assistantImageInstructions(messageId)].filter(Boolean).join("\n");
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
      assistantChannelInstructions(this.host, source, messageId),
      ...(paths.length ? [assistantImageInstructions(messageId)] : []),
      text,
    ].filter(Boolean).join("\n");
    const access = this.access;
    const grok = "env" in access;
    for await (const event of this.driver.run({
      threadId: this.key,
      workspacePath: this.isolatedHome ? path.join(this.isolatedHome, "workspace") : this.host.cwd,
      acpAgentId: grok ? "grok" : "antigravity",
      accountId: this.binding.accountId,
      model: this.binding.model,
      ...(!grok && this.binding.thinkingLevel ? { thinkingLevel: this.binding.thinkingLevel } : {}),
      ...("env" in access
        ? { env: await access.env(this.binding.accountId, this.binding.loginGeneration) }
        : { prepareAntigravity: () => access.launch(this.binding, this.isolatedHome) }),
      ...(this.resumeId ? { resumeSessionId: this.resumeId } : {}),
      prompt,
      signal,
      attachments: await images(paths),
      mcpServers: this.servers,
      ...(grok ? {} : { eagerMcpServers: this.host.restricted ? ["mori_mcp"] : [] }),
      onSessionOpening: () => this.gateway.resetToolListing(),
      onMidTurnReady: () => this.host.onTurnReady?.(id),
      onRequestPermission: (request) => {
        if (this.host.restricted || signal.aborted || (request.sessionId && request.sessionId !== this.resumeId))
          return acpPermissionCancelled();
        return resolveAcpPermissionSelection(request.options, "allow") ?? acpPermissionCancelled();
      },
    })) {
      signal.throwIfAborted();
      const p = event.payload as Record<string, unknown>;
      if (event.type === "session.captured" && typeof p.sessionId === "string") {
        if (this.resumeId && this.resumeId !== p.sessionId) throw new Error("ACP 恢复的会话 ID 不匹配。");
        this.host.restricted?.verify();
        if (this.isolatedHome && !grok) {
          // Authentication is complete. Never leave the bootstrap token available during a prompt.
          await rm(path.join(this.isolatedHome, "antigravity-cli", "antigravity-oauth-token"), { force: true });
        }
        // The driver yields session.captured before sending session/prompt.
        await waitForAssistantTools(grok ? "Grok" : "Antigravity", required, signal, () => this.gateway.toolsListed);
        signal.throwIfAborted();
        if (grok) this.host.onTurnReady?.(id);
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
        if (p.status !== "completed") {
          const errorText = String(p.error ?? p.reason ?? p.status);
          if (output) {
            const split = grok ? splitAcpProviderExhaustion(output) : splitAntigravityErrorMessage(output);
            if (split) {
              output = split.body;
              this.host.onText(id, output, false);
            }
            this.host.onItemInterrupted?.(id);
          }
          if (!grok && isAntigravityIndividualQuotaError(errorText)) {
            try {
              await access.onQuotaExhausted?.({
                accountId: this.binding.accountId,
                ...(this.binding.loginGeneration ? { loginGeneration: this.binding.loginGeneration } : {}),
                reason: errorText,
              });
            } catch {}
          } else if (grok && isGrokQuotaExhaustedError(errorText)) {
            try {
              await access.onQuotaExhausted?.({
                accountId: this.binding.accountId,
                reason: errorText,
              });
            } catch {}
          }
          throw new Error(errorText);
        }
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
    try {
      await this.gateway.close();
    } finally {
      if (this.isolatedHome) await rm(this.isolatedHome, { recursive: true, force: true });
    }
  }
}
