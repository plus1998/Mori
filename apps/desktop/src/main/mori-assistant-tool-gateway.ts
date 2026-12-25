import { AssistantImageResult } from "./inbound-image";
import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { buildCodexMcpServerOverride } from "@eco/runtime";
import { handleMcpStreamableHttpRequest, type McpToolCallResult } from "./mcp-streamable-http";
import type { AssistantTool } from "./mori-assistant-runtime";

export const MORI_COMPUTER_MCP_SERVER = "mori_computer";
export const MORI_TASK_MCP_SERVER = "mori_tasks";
export const MORI_MODEL_MCP_SERVER = "mori_models";
export const MORI_SCHEDULING_MCP_SERVER = "mori_scheduling";
export const MORI_EXTERNAL_MCP_SERVER = "mori_mcp";
export const MORI_BROWSER_MCP_SERVER = "mori_browser";
const SECRET_HEADER = "x-mori-tool-secret";

export interface MoriAssistantToolGatewayOptions {
  /**
   * Optional per-tool names to annotate with `_meta: { "antigravity/alwaysLoad": true }`
   * in `tools/list`, allowing Antigravity 1.5.26+ to keep only core tools eager while
   * lazy-loading the rest of the catalog via `call_mcp_tool`.
   */
  alwaysLoadTools?: ReadonlySet<string>;
}

/** Runtime-local capability endpoint. Existing native threads gain these tools on resume. */
export class MoriAssistantToolGateway {
  private readonly secret = randomBytes(24).toString("base64url");
  private server: http.Server | undefined;
  private catalog = { listed: false };

  resetToolListing() {
    this.catalog = { listed: false };
  }

  get toolsListed() {
    return this.catalog.listed;
  }

  constructor(
    private readonly tools: AssistantTool[],
    private readonly call: (
      name: string,
      args: Record<string, unknown>,
      id: string,
      signal: AbortSignal,
    ) => Promise<unknown>,
    private readonly serverName: string = MORI_COMPUTER_MCP_SERVER,
    private readonly options?: MoriAssistantToolGatewayOptions,
  ) {}
  async start(): Promise<Record<string, unknown>> {
    if (this.server) throw new Error("Mori 工具入口已经启动。");
    const server = http.createServer(async (req, res) => {
      const catalog = this.catalog;
      const handled = await handleMcpStreamableHttpRequest(
        req,
        res,
        {
          serverName: this.serverName,
          listTools: async () => {
            res.once("finish", () => {
              if (res.statusCode === 200) catalog.listed = true;
            });
            const alwaysLoad = this.options?.alwaysLoadTools;
            return {
              tools: this.tools.map((tool) =>
                alwaysLoad?.has(tool.name)
                  ? { ...tool, _meta: { "antigravity/alwaysLoad": true } }
                  : { ...tool },
              ),
            };
          },
          callTool: async ({ name, arguments: args, signal }) => {
            signal.throwIfAborted();
            if (!this.tools.some((tool) => tool.name === name)) throw new Error("未知的 Mori 工具入口。");
            try {
              const result = await this.call(name, args, `${this.serverName}-${randomUUID()}`, signal);
              if (result instanceof AssistantImageResult) return { content: result.images };
              if (name === "mori_mcp_call_tool") return result as McpToolCallResult;
              const text = this.serverName === MORI_BROWSER_MCP_SERVER && typeof result === "string"
                ? result
                : JSON.stringify(result);
              return { content: [{ type: "text", text }] };
            } catch (error) {
              return {
                isError: true,
                content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
              };
            }
          },
        },
        { controlSecretHeader: SECRET_HEADER, controlSecret: this.secret },
      );
      // AGY waits for OAuth discovery responses before requesting tools/list.
      if (!handled) res.writeHead(404).end();
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    return {
      ...buildCodexMcpServerOverride({
        name: this.serverName,
        transport: "http",
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
        httpHeaders: { [SECRET_HEADER]: this.secret },
        enabledTools: this.tools.map((tool) => tool.name),
        toolTimeoutSec: 1800,
      }),
      required: true,
    };
  }
  async close(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.resetToolListing();
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
