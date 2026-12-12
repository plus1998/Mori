import { describe, expect, test } from "bun:test";
import { connectCodexImageCloakAccount } from "../src/main/codex-image-cloak-transport";
import type { CloakAccountCdpLease, SimpleCdpClient } from "../src/main/cloakbrowser-runtime";
import type { OpenAIAccountDetails } from "../src/shared/openai-account";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9xkAAAAASUVORK5CYII=",
  "base64",
);

const sampleAccount: OpenAIAccountDetails = {
  id: "oa_test",
  name: "Test",
  proxyMode: "direct",
  createdAt: "2026-12-10",
  updatedAt: "2026-12-10",
  authJson: '{"tokens":{"access_token":"tok","account_id":"acc"}}',
};

const sampleLaunchContext = {
  provider: "codex" as const,
  accountId: "oa_test",
  accountName: "Test",
  proxyMode: "direct",
};

function createFakeLease(options: {
  origin?: string;
  userAgent?: string;
  onEval?: (expression: string) => unknown;
} = {}) {
  const origin = options.origin ?? "https://chatgpt.com";
  const userAgent = options.userAgent ?? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/145.0.0.0 Safari/537.36";
  const listeners = new Map<string, Set<(params: Record<string, unknown>, sessionId?: string) => void>>();
  const closedTargets: string[] = [];
  const evaluatedExpressions: string[] = [];
  let leaseClosed = 0;

  const client = {
    send: async (method: string, params: Record<string, unknown> = {}, sessionId?: string) => {
      if (method === "Target.createTarget") {
        return { targetId: "cloak-target-1" };
      }
      if (method === "Target.attachToTarget") {
        return { sessionId: "cloak-session-1" };
      }
      if (method === "Target.closeTarget") {
        closedTargets.push(String(params.targetId));
        return {};
      }
      if (method === "Page.navigate") {
        queueMicrotask(() => {
          for (const listener of listeners.get("Page.loadEventFired") ?? []) {
            listener({}, sessionId);
          }
        });
        return {};
      }
      if (method === "Runtime.evaluate") {
        const expr = String(params.expression ?? "");
        evaluatedExpressions.push(expr);
        if (expr.includes("navigator.userAgent")) {
          return { result: { value: { origin, userAgent } } };
        }
        if (options.onEval) {
          return { result: { value: await options.onEval(expr) } };
        }
        return { result: { value: { ok: true, status: 200, statusText: "OK", headers: [], encoding: "utf8", body: "{}" } } };
      }
      return {};
    },
    on: (method: string, listener: (params: Record<string, unknown>, sessionId?: string) => void) => {
      let set = listeners.get(method);
      if (!set) {
        set = new Set();
        listeners.set(method, set);
      }
      set.add(listener);
      return () => set?.delete(listener);
    },
    close: () => {},
  } as unknown as SimpleCdpClient;

  const lease: CloakAccountCdpLease = {
    client,
    isHeaded: false,
    close: async () => {
      leaseClosed += 1;
    },
  };

  return {
    lease,
    closedTargets,
    evaluatedExpressions,
    getLeaseClosed: () => leaseClosed,
  };
}

describe("connectCodexImageCloakAccount", () => {
  test("executes same-origin JSON/SSE/PNG requests inside CloakBrowser and delegates cross-origin blob URLs", async () => {
    const externalUrls: string[] = [];
    let externalClosed = 0;
    const fake = createFakeLease({
      onEval: (expr) => {
        if (expr.includes("/backend-api/models")) {
          expect(expr).toContain("authorization");
          expect(expr).not.toContain('"user-agent"');
          expect(expr).not.toContain('"origin"');
          expect(expr).not.toContain('"referer"');
          return {
            ok: true,
            status: 200,
            statusText: "OK",
            headers: [["content-type", "application/json"]],
            encoding: "utf8",
            body: JSON.stringify({ models: [{ slug: "gpt-6" }] }),
          };
        }
        if (expr.includes("/backend-api/files/f1/download")) {
          return {
            ok: true,
            status: 200,
            statusText: "OK",
            headers: [["content-type", "image/png"]],
            encoding: "base64",
            body: png.toString("base64"),
          };
        }
        return {
          ok: true,
          status: 204,
          statusText: "No Content",
          headers: [],
          encoding: "utf8",
          body: "",
        };
      },
    });

    const connection = await connectCodexImageCloakAccount({
      account: sampleAccount,
      launchContext: sampleLaunchContext,
      runtime: { openAccountCdpLease: async () => fake.lease },
      connectExternal: async () => ({
        close: () => {
          externalClosed += 1;
        },
        fetch: async (url) => {
          externalUrls.push(url);
          return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
        },
      }),
    });

    expect(connection.userAgent).toContain("Chrome/145.0.0.0");

    const modelsResp = await connection.fetch("/backend-api/models?iim=false", {
      method: "GET",
      headers: {
        Authorization: "Bearer web-token",
        "User-Agent": "ignored-ua",
        Origin: "https://chatgpt.com",
        Referer: "https://chatgpt.com/",
        "X-OpenAI-Target-Path": "/backend-api/models?iim=false",
      },
    });
    expect(modelsResp.status).toBe(200);
    expect(await modelsResp.json()).toEqual({ models: [{ slug: "gpt-6" }] });

    const pngResp = await connection.fetch("https://chatgpt.com/backend-api/files/f1/download", {
      method: "GET",
      headers: { Accept: "image/*" },
    });
    expect(Buffer.from(await pngResp.arrayBuffer())).toEqual(png);

    const noContent = await connection.fetch("/backend-api/files/f1/uploaded", {
      method: "POST",
      body: "{}",
    });
    expect(noContent.status).toBe(204);

    // Cross-origin download uses external transport without authorization header
    const externalResp = await connection.fetch("https://files.oaiusercontent.com/file-123.png", {
      method: "GET",
      headers: { Accept: "image/*" },
    });
    expect(Buffer.from(await externalResp.arrayBuffer())).toEqual(png);
    expect(externalUrls).toEqual(["https://files.oaiusercontent.com/file-123.png"]);

    // Cross-origin request with Authorization header must be rejected
    await expect(
      connection.fetch("https://files.oaiusercontent.com/file-123.png", {
        method: "GET",
        headers: { Authorization: "Bearer secret" },
      }),
    ).rejects.toThrow("不允许的账号凭证");

    // Non-allowlisted domain must be rejected
    await expect(
      connection.fetch("https://evil.example/file.png", { method: "GET" }),
    ).rejects.toThrow("无效");

    // Idempotent close cleans up target, external connection and lease once
    await connection.close();
    await connection.close();
    expect(fake.closedTargets).toEqual(["cloak-target-1"]);
    expect(externalClosed).toBe(1);
    expect(fake.getLeaseClosed()).toBe(1);
  });

  test("rejects and releases lease immediately when chatgpt.com redirects away to another origin", async () => {
    const fake = createFakeLease({ origin: "https://auth.openai.com" });
    await expect(
      connectCodexImageCloakAccount({
        account: sampleAccount,
        launchContext: sampleLaunchContext,
        runtime: { openAccountCdpLease: async () => fake.lease },
        connectExternal: async () => {
          throw new Error("should not connect external");
        },
      }),
    ).rejects.toMatchObject({ code: "account_expired" });

    expect(fake.closedTargets).toEqual(["cloak-target-1"]);
    expect(fake.getLeaseClosed()).toBe(1);
  });

  test("aborts an in-flight in-page fetch when AbortSignal fires", async () => {
    let abortCalled = false;
    const fake = createFakeLease({
      onEval: (expr) => {
        if (expr.includes("?.abort()")) {
          abortCalled = true;
          return undefined;
        }
        // Hang until aborted
        return new Promise(() => {});
      },
    });
    const connection = await connectCodexImageCloakAccount({
      account: sampleAccount,
      launchContext: sampleLaunchContext,
      runtime: { openAccountCdpLease: async () => fake.lease },
      connectExternal: async () => {
        throw new Error("unused");
      },
    });
    try {
      const controller = new AbortController();
      const pending = connection.fetch("/backend-api/f/conversation", {
        method: "POST",
        body: "{}",
        signal: controller.signal,
      });
      await new Promise((r) => setTimeout(r, 10));
      controller.abort(new Error("user cancelled"));
      await expect(pending).rejects.toThrow("user cancelled");
      await new Promise((r) => setTimeout(r, 10));
      expect(abortCalled).toBe(true);
    } finally {
      await connection.close();
    }
  });
});
