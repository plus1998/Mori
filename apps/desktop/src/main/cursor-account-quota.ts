import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { net, Session } from "electron";
import { spawnManagedProcess } from "@eco/runtime";
import {
  killChildProcessTree,
  resolveCursorAgentExecutable,
  wrapForWindowsShellScript,
} from "@eco/runtime/acp-cursor-agent";
import { z } from "zod";
import type { CursorAccountQuotaResult } from "../shared/ipc";
import { cursorTokenExpiry, type CursorOAuthTokens } from "./cursor-oauth-credentials";

const percent = z.number().finite().nonnegative().optional();
const usageSummary = z.object({
  membershipType: z.string().min(1),
  billingCycleEnd: z.iso.datetime({ offset: true }).nullish(),
  individualUsage: z.object({
    plan: z.object({
      totalPercentUsed: percent,
      autoPercentUsed: percent,
      apiPercentUsed: percent,
      limit: z.number().nullish(),
    }).nullish(),
  }).nullish(),
});

const grokCliUsageSchema = z.object({
  status: z.string().min(1),
  plan: z.string().nullish(),
  period: z.string().nullish(),
  usedPercent: z.number().finite().nonnegative().nullish(),
  resetsAt: z.iso.datetime({ offset: true }).nullish(),
  payAsYouGo: z.object({
    mode: z.string().optional(),
    usedCents: z.number().finite().nonnegative().nullish(),
    limitCents: z.number().finite().nonnegative().nullish(),
  }).nullish(),
  partialFailure: z.unknown().optional(),
});

const GROK_CLI_UNAVAILABLE_STATUSES = new Set([
  "apiKey",
  "modelEndpoint",
  "managedByTeam",
  "selfMetered",
  "noBillingData",
]);

const GROK_CLI_QUOTA_TIMEOUT_MS = 30_000;
const GROK_CLI_MAX_OUTPUT_BYTES = 256 * 1024;

export function parseGrokCliUsageJson(raw: string, fetchedAt = Date.now()): CursorAccountQuotaResult {
  try {
    const parsed = grokCliUsageSchema.parse(JSON.parse(raw.trim()));
    if (GROK_CLI_UNAVAILABLE_STATUSES.has(parsed.status)) {
      return { ok: false, code: "quotaUnavailable" };
    }
    if (parsed.status !== "ok") {
      return { ok: false, code: "quotaInvalidResponse" };
    }
    if (parsed.usedPercent === undefined || parsed.usedPercent === null) {
      return { ok: false, code: "quotaUnavailable" };
    }
    const resetAt = parsed.resetsAt ? Date.parse(parsed.resetsAt) : Number.NaN;
    return {
      ok: true,
      quota: {
        planType: parsed.plan?.trim() || "Grok",
        fetchedAt,
        ...(Number.isFinite(resetAt) ? { resetAt } : {}),
        buckets: [{ kind: "total", usedPercent: parsed.usedPercent }],
      },
    };
  } catch {
    return { ok: false, code: "quotaInvalidResponse" };
  }
}

function extractJwtSubject(token: string): string {
  const payload = token.split(".")[1];
  if (!payload) return "";
  try {
    const decoded: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (decoded && typeof decoded === "object" && "sub" in decoded && typeof decoded.sub === "string") {
      return decoded.sub;
    }
  } catch {
    // Ignore malformed JWT payloads so token material never leaks into logs.
  }
  return "";
}

/**
 * Build the `auth.json` payload expected by `grok 2.0.21` (`grok usage --json`)
 * inside an ephemeral, isolated `GROK_HOME`.
 */
export function buildEphemeralGrokAuthJson(
  tokens: CursorOAuthTokens,
  expiresAt?: number,
  now = Date.now(),
): Record<string, unknown> {
  let resolvedExpiresAt =
    typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > 0
      ? expiresAt
      : undefined;
  if (resolvedExpiresAt === undefined) {
    try {
      resolvedExpiresAt = cursorTokenExpiry(tokens.accessToken);
    } catch {
      resolvedExpiresAt = now + 60 * 60_000;
    }
  }
  return {
    "cursor::session": {
      key: tokens.accessToken,
      auth_mode: "oidc",
      create_time: new Date(now).toISOString(),
      user_id: extractJwtSubject(tokens.accessToken),
      email: null,
      coding_data_retention_opt_out: true,
      refresh_token: tokens.refreshToken ?? tokens.accessToken,
      expires_at: new Date(resolvedExpiresAt).toISOString(),
      oidc_issuer: "https://cursor.com",
      api_origin: "https://api2.cursor.sh",
    },
  };
}

export interface QueryGrokCliAccountQuotaOptions {
  tokens: CursorOAuthTokens;
  expiresAt?: number;
  proxyEnv?: NodeJS.ProcessEnv;
  executable?: string;
  hostGrokHome?: string;
  timeoutMs?: number;
}

/**
 * Query Grok/Cursor account quota via `grok usage --json` in a fully isolated
 * ephemeral `GROK_HOME` that is removed immediately after the command completes.
 */
export async function queryGrokCliAccountQuota(
  options: QueryGrokCliAccountQuotaOptions,
): Promise<CursorAccountQuotaResult> {
  const executable = options.executable ?? resolveCursorAgentExecutable();
  const target = wrapForWindowsShellScript(executable, ["usage", "--json"]);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-usage-"));
  const grokHome = path.join(tempDir, ".grok");
  try {
    await fs.mkdir(grokHome, { recursive: true, mode: 0o700 });
    const hostGrokHome = options.hostGrokHome
      ? path.resolve(options.hostGrokHome)
      : process.env.GROK_HOME?.trim()
        ? path.resolve(process.env.GROK_HOME.trim())
        : path.join(process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || os.homedir(), ".grok");
    const hostRuntime = path.join(hostGrokHome, "runtime");
    const hostHasRuntime = await fs.lstat(hostRuntime)
      .then((stat) => stat.isDirectory() && !stat.isSymbolicLink())
      .catch(() => false);
    if (hostHasRuntime) {
      await fs.symlink(hostRuntime, path.join(grokHome, "runtime"), process.platform === "win32" ? "junction" : "dir")
        .catch(() => {});
    }

    await fs.writeFile(
      path.join(grokHome, "auth.json"),
      JSON.stringify(buildEphemeralGrokAuthJson(options.tokens, options.expiresAt)),
      { encoding: "utf8", mode: 0o600 },
    );
    await fs.writeFile(
      path.join(grokHome, "sign-in-page.json"),
      JSON.stringify({ page: "cursor" }),
      { encoding: "utf8", mode: 0o600 },
    );

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...options.proxyEnv,
      HOME: tempDir,
      USERPROFILE: tempDir,
      APPDATA: tempDir,
      XDG_CONFIG_HOME: tempDir,
      GROK_HOME: grokHome,
      GROK_SHARED_DAEMON: "0",
      AGENT_CLI_CREDENTIAL_STORE: "file",
    };
    delete env.XAI_API_KEY;
    delete env.CURSOR_API_KEY;
    delete env.CURSOR_AUTH_TOKEN;
    delete env.GROK_BUILD_API_KEY;
    delete env.GROK_AUTH;
    delete env.GROK_AUTH_PATH;

    const timeoutMs = options.timeoutMs ?? GROK_CLI_QUOTA_TIMEOUT_MS;
    const runResult = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
      timedOut: boolean;
      spawnError: boolean;
    }>((resolve) => {
      let stdout = "";
      let stderr = "";
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let timedOut = false;
      let settled = false;
      const finish = (value: { code: number | null; stdout: string; stderr: string; timedOut: boolean; spawnError: boolean }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };

      const { child } = spawnManagedProcess({
        command: target.command,
        args: target.args,
        env,
        cwd: tempDir,
        stdio: ["ignore", "pipe", "pipe"],
        ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });

      const timer = setTimeout(() => {
        timedOut = true;
        killChildProcessTree(child);
      }, timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        if (stdoutBytes >= GROK_CLI_MAX_OUTPUT_BYTES) return;
        stdoutBytes += chunk.length;
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderrBytes >= GROK_CLI_MAX_OUTPUT_BYTES) return;
        stderrBytes += chunk.length;
        stderr += chunk.toString("utf8");
      });
      child.once("error", () => {
        finish({ code: null, stdout, stderr, timedOut, spawnError: true });
      });
      child.once("close", (code) => {
        finish({ code, stdout, stderr, timedOut, spawnError: false });
      });
    });

    if (runResult.timedOut) {
      return { ok: false, code: "quotaTimeout" };
    }
    if (runResult.spawnError) {
      return { ok: false, code: "quotaRequestFailed" };
    }
    if (runResult.code === 0) {
      return parseGrokCliUsageJson(runResult.stdout);
    }
    const combinedOutput = `${runResult.stderr}\n${runResult.stdout}`;
    if (/not signed in|unauthenticated|session expired|unauthorized|\b401\b/i.test(combinedOutput)) {
      return { ok: false, code: "quotaLoginRequired" };
    }
    return { ok: false, code: "quotaRequestFailed" };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function parseCursorUsageSummary(raw: string): CursorAccountQuotaResult {
  try {
    const { membershipType, billingCycleEnd, individualUsage } = usageSummary.parse(JSON.parse(raw));
    const plan = individualUsage?.plan;
    const buckets = ([
      ["total", plan?.totalPercentUsed],
      ["auto", plan?.autoPercentUsed],
      ["api", membershipType === "free" && plan?.limit === 0 ? undefined : plan?.apiPercentUsed],
    ] as const).flatMap(([kind, usedPercent]) => usedPercent === undefined ? [] : [{ kind, usedPercent }]);
    if (!buckets.length) return { ok: false, code: "quotaUnavailable" };
    return {
      ok: true,
      quota: {
        planType: membershipType,
        fetchedAt: Date.now(),
        ...(billingCycleEnd ? { resetAt: Date.parse(billingCycleEnd) } : {}),
        buckets,
      },
    };
  } catch {
    return { ok: false, code: "quotaInvalidResponse" };
  }
}

export function queryCursorAccountQuota(
  createRequest: typeof net.request,
  session: Session,
  proxyCredentials: (info: Electron.AuthInfo) => [string, string] | undefined,
): Promise<CursorAccountQuotaResult> {
  return new Promise((resolve) => {
    const request = createRequest({
      url: "https://cursor.com/api/usage-summary",
      session,
      useSessionCookies: true,
      redirect: "manual",
    });
    const finish = (result: CursorAccountQuotaResult) => {
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => {
      finish({ ok: false, code: "quotaTimeout" });
      request.abort();
    }, 20_000);
    request.setHeader("Accept", "application/json");
    request.setHeader("Cache-Control", "no-cache");
    request.once("login", (info, callback) => {
      const credentials = proxyCredentials(info);
      if (credentials) callback(...credentials);
      else callback();
    });
    request.on("redirect", () => {
      finish({ ok: false, code: "quotaInvalidResponse" });
      request.abort();
    });
    request.on("error", () => finish({ ok: false, code: "quotaRequestFailed" }));
    request.on("response", (response) => {
      response.on("error", () => finish({ ok: false, code: "quotaRequestFailed" }));
      if (response.statusCode !== 200) {
        finish(response.statusCode === 401
          ? { ok: false, code: "quotaLoginRequired" }
          : { ok: false, code: "quotaHttpError", status: response.statusCode });
        request.abort();
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 64 * 1024) {
          finish({ ok: false, code: "quotaInvalidResponse" });
          request.abort();
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => finish(parseCursorUsageSummary(Buffer.concat(chunks).toString("utf8"))));
    });
    request.end();
  });
}
