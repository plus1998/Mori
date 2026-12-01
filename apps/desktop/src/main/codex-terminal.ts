import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import { CodexAppServerClient } from "@eco/runtime/codex-app-server-client";
import type { AccountProxyRoute } from "./cursor-account-proxy";
import { moriCodexClientInfo } from "./codex-client-info";
import { buildCodexProxyArgs } from "./codex-proxy";
import { terminateCodexProcess } from "./codex-runtime-lifecycle";
import { posixSingleQuote } from "./external-terminal";
import { pathDirectories } from "./resolve-command-executable";

type AccountTokens = {
  accessToken: string;
  chatgptAccountId: string;
  chatgptPlanType?: string;
};

interface CodexTerminalSession {
  executable: string;
  codexHome: string;
  socketPath: string;
  close: () => Promise<void>;
}

interface SessionEntry {
  controller: AbortController;
  pending: Promise<CodexTerminalSession>;
}

export class CodexTerminalSessions {
  private readonly sessions = new Map<string, SessionEntry>();
  private disposed = false;

  constructor(private readonly options: {
    dataDir: () => string;
    executable: () => string | undefined;
    accountTokens: (accountId: string, previousAccessToken?: string) => Promise<AccountTokens>;
    proxyRoute: (accountId: string) => Promise<AccountProxyRoute>;
  }) {}

  async command(accountId: string, workspacePath: string): Promise<string> {
    if (process.platform !== "darwin" && process.platform !== "linux") {
      throw new Error("Codex terminal sessions are supported on macOS and Linux.");
    }
    if (this.disposed) throw new Error("Mori is shutting down.");
    let entry = this.sessions.get(accountId);
    if (!entry) {
      const controller = new AbortController();
      const forget = () => {
        if (this.sessions.get(accountId)?.controller === controller) this.sessions.delete(accountId);
      };
      const pending = this.start(accountId, controller.signal, forget).catch(error => {
        forget();
        throw error;
      });
      entry = { controller, pending };
      this.sessions.set(accountId, entry);
    }
    const session = await entry.pending;
    entry.controller.signal.throwIfAborted();
    const { executable, codexHome, socketPath } = session;
    return [
      `cd ${posixSingleQuote(workspacePath)} &&`,
      `env -u OPENAI_API_KEY -u CODEX_API_KEY -u CODEX_ACCESS_TOKEN CODEX_HOME=${posixSingleQuote(codexHome)}`,
      posixSingleQuote(executable),
      "--remote", posixSingleQuote(`unix://${socketPath}`),
      "--cd", posixSingleQuote(workspacePath),
    ].join(" ");
  }

  async close(accountId: string): Promise<void> {
    const entry = this.sessions.get(accountId);
    if (!entry) return;
    entry.controller.abort(new Error("The Codex terminal account has changed or Mori is shutting down."));
    const session = await entry.pending.catch(() => undefined);
    await session?.close();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.all([...this.sessions.keys()].map(id => this.close(id)));
  }

  private async start(accountId: string, signal: AbortSignal, forget: () => void): Promise<CodexTerminalSession> {
    const candidate = this.options.executable();
    if (!candidate) throw new Error("Codex CLI was not found.");
    const executable = path.resolve(candidate);
    let tokens = await this.options.accountTokens(accountId);
    const route = await this.options.proxyRoute(accountId);
    signal.throwIfAborted();

    // Keep native CLI history outside Mori's conversation database. Only the
    // control socket lives in /tmp, where its path fits the macOS socket limit.
    const accountKey = createHash("sha256").update(accountId).digest("hex");
    const codexHome = path.join(this.options.dataDir(), "codex-terminal", accountKey);
    await fs.mkdir(codexHome, { recursive: true, mode: 0o700 });
    const socketDir = await fs.mkdtemp("/tmp/mori-codex-terminal-");
    const socketPath = path.join(socketDir, "app.sock");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...route.env,
      PATH: pathDirectories(process.env).join(path.delimiter),
      CODEX_HOME: codexHome,
      CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: "1",
    };
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    delete env.CODEX_ACCESS_TOKEN;

    let child: ReturnType<typeof spawn> | undefined;
    let peer: WebSocket | undefined;
    let client: CodexAppServerClient | undefined;
    const startup = new AbortController();
    const startupSignal = AbortSignal.any([signal, startup.signal]);
    let closing: Promise<void> | undefined;
    const close = () => closing ??= (async () => {
      startup.abort();
      client?.close();
      peer?.terminate();
      if (child) await terminateCodexProcess(child);
      await fs.rm(socketDir, { recursive: true, force: true });
      forget();
    })();

    try {
      signal.throwIfAborted();
      child = spawn(executable, [
        "app-server", "--listen", `unix://${socketPath}`,
        "-c", 'cli_auth_credentials_store="ephemeral"',
        ...buildCodexProxyArgs({ mode: "direct" }),
      ], { env, cwd: codexHome, stdio: "ignore" });
      const server = child;
      const exited = new Promise<never>((_resolve, reject) => {
        server.once("error", reject);
        server.once("exit", (code, exitSignal) => {
          reject(new Error(`Codex terminal app-server exited (${code ?? exitSignal}).`));
        });
      });
      const initialize = async () => {
        await waitForSocket(socketPath, startupSignal);
        startupSignal.throwIfAborted();
        peer = new WebSocket(`ws+unix://${socketPath}:/`, { handshakeTimeout: 5_000 });
        client = await connectAccountClient(peer, async params => {
          const previousAccountId = (params as { previousAccountId?: string } | undefined)?.previousAccountId;
          if (previousAccountId && previousAccountId !== tokens.chatgptAccountId) {
            throw new Error("Codex requested a refresh for a different account.");
          }
          const next = await this.options.accountTokens(accountId, tokens.accessToken);
          if (next.chatgptAccountId !== tokens.chatgptAccountId) {
            throw new Error("The Codex account has changed. Open a new terminal session.");
          }
          tokens = next;
          return tokens;
        });
        signal.throwIfAborted();
        await client.request("account/login/start", { type: "chatgptAuthTokens", ...tokens });
        signal.throwIfAborted();
      };
      await Promise.race([initialize(), exited]);
      const cleanup = () => void close().catch(error => {
        console.error("[codex-terminal] Session cleanup failed", error);
      });
      void exited.catch(cleanup);
      if (peer?.readyState !== WebSocket.OPEN) {
        throw new Error("The Codex terminal app-server disconnected during startup.");
      }
      peer.once("close", cleanup);
      return { executable, codexHome, socketPath, close };
    } catch (error) {
      await close();
      throw error;
    }
  }
}

async function waitForSocket(socketPath: string, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const info = await fs.stat(socketPath).catch(error => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (info?.isSocket()) return;
    await delay(50, undefined, { signal });
  }
  throw new Error("Timed out starting the Codex terminal app-server.");
}

async function connectAccountClient(
  peer: WebSocket,
  refresh: (params: unknown) => Promise<AccountTokens>,
): Promise<CodexAppServerClient> {
  const readable = new PassThrough();
  const writable = new Writable({
    write(chunk, _encoding, callback) {
      peer.send(chunk.toString().trimEnd(), callback);
    },
  });
  // This peer owns auth refresh only. Human approvals belong to the terminal.
  peer.on("message", data => {
    const message = data.toString();
    try {
      const payload = JSON.parse(message);
      if ("id" in payload && "method" in payload && payload.method !== "account/chatgptAuthTokens/refresh") return;
      readable.write(`${message}\n`);
    } catch {
      peer.close(1002, "Invalid Codex RPC message");
    }
  });
  peer.on("close", () => readable.end());
  peer.on("error", error => readable.destroy(error));
  writable.on("error", error => readable.destroy(error));
  const client = new CodexAppServerClient(writable, readable, {
    timeoutMs: 10_000,
    onServerRequest: (_method, params) => refresh(params),
  });
  await new Promise<void>((resolve, reject) => {
    peer.once("open", resolve);
    peer.once("error", reject);
  });
  try {
    await client.initialize({
      clientInfo: moriCodexClientInfo(),
      capabilities: { experimentalApi: true },
    });
    return client;
  } catch (error) {
    client.close();
    throw error;
  }
}
