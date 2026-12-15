import { afterEach, describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { formatCursorCliVersion } from "../src/main/core-version";
import {
  buildGrokIsolatedAccountEnv,
  prepareGrokAccountHome,
  removeGrokAccountHome,
  resolveGrokAccountHome,
} from "../src/main/grok-account-isolation";

describe("grok-account-isolation", () => {
  const temps: string[] = [];
  const makeTemp = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mori-grok-iso-"));
    temps.push(dir);
    return dir;
  };

  afterEach(() => {
    while (temps.length) {
      rmSync(temps.pop()!, { recursive: true, force: true });
    }
  });

  test("rejects traversal and unsafe account IDs while encoding legacy colon IDs safely", () => {
    const root = makeTemp();
    expect(() => resolveGrokAccountHome(root, "")).toThrow();
    expect(() => resolveGrokAccountHome(root, "../escape")).toThrow();
    expect(() => resolveGrokAccountHome(root, "a/b")).toThrow();
    expect(() => resolveGrokAccountHome(root, "a\\b")).toThrow();
    expect(() => resolveGrokAccountHome(root, "..")).toThrow();

    const colonA = resolveGrokAccountHome(root, "cursor:key:af80e10a5fe245bc9583");
    const colonB = resolveGrokAccountHome(root, "cursor_key_af80e10a5fe245bc9583");
    expect(path.dirname(colonA)).toBe(path.resolve(root, "grok-accounts"));
    expect(path.basename(colonA)).not.toContain(":");
    expect(colonA).toBe(resolveGrokAccountHome(root, "cursor:key:af80e10a5fe245bc9583"));
    expect(colonA).not.toBe(colonB);
  });

  test("creates per-account GROK_HOME, symlinks host runtime, and deletes safely without touching host runtime", async () => {
    const root = makeTemp();
    const userData = path.join(root, "userData");
    const hostGrokHome = path.join(root, "host-grok");
    const hostRuntime = path.join(hostGrokHome, "runtime");
    mkdirSync(hostRuntime, { recursive: true });
    const sentinel = path.join(hostRuntime, "sentinel.txt");
    writeFileSync(sentinel, "host-runtime-intact");

    const pathsA = await prepareGrokAccountHome(userData, "cursor-key-a", { hostGrokHome });
    const pathsB = await prepareGrokAccountHome(userData, "cursor-oauth-b", { hostGrokHome });

    expect(pathsA.grokHome).not.toBe(pathsB.grokHome);
    expect(lstatSync(path.join(pathsA.grokHome, "runtime")).isSymbolicLink()).toBe(true);
    expect(lstatSync(path.join(pathsB.grokHome, "runtime")).isSymbolicLink()).toBe(true);

    // Removing account A must unlink the runtime symlink without deleting host runtime files.
    await removeGrokAccountHome(userData, "cursor-key-a");
    expect(() => lstatSync(pathsA.grokHome)).toThrow();
    expect(readFileSync(sentinel, "utf8")).toBe("host-runtime-intact");
    expect(lstatSync(pathsB.grokHome).isDirectory()).toBe(true);
  });

  test("builds mutually exclusive credential env with GROK_SHARED_DAEMON=0 and isolated GROK_AUTH_PATH", () => {
    const paths = {
      grokHome: "/tmp/mori/grok-accounts/acc-1",
      isolatedNoAuthPath: "/tmp/mori/grok-accounts/acc-1/.mori-noauth.json",
    };
    const proxyEnv = {
      HTTPS_PROXY: "http://127.0.0.1:8888",
      HTTP_PROXY: "http://127.0.0.1:8888",
    };

    const xaiEnv = buildGrokIsolatedAccountEnv({
      proxyEnv,
      paths,
      credential: { kind: "apiKey", value: "xai-secret-1" },
    });
    expect(xaiEnv.GROK_HOME).toBe(paths.grokHome);
    expect(xaiEnv.GROK_SHARED_DAEMON).toBe("0");
    expect(xaiEnv.GROK_AUTH_PATH).toBe(paths.isolatedNoAuthPath);
    expect(xaiEnv.AGENT_CLI_CREDENTIAL_STORE).toBe("memory");
    expect(xaiEnv.XAI_API_KEY).toBe("xai-secret-1");
    expect(xaiEnv.CURSOR_API_KEY).toBeUndefined();
    expect(xaiEnv.CURSOR_AUTH_TOKEN).toBeUndefined();
    expect(xaiEnv.GROK_BUILD_API_KEY).toBeUndefined();
    expect(xaiEnv.HTTPS_PROXY).toBe("http://127.0.0.1:8888");

    const cursorKeyEnv = buildGrokIsolatedAccountEnv({
      proxyEnv,
      paths,
      credential: { kind: "apiKey", value: "crsr_secret_2" },
    });
    expect(cursorKeyEnv.XAI_API_KEY).toBeUndefined();
    expect(cursorKeyEnv.CURSOR_API_KEY).toBe("crsr_secret_2");
    expect(cursorKeyEnv.CURSOR_AUTH_TOKEN).toBeUndefined();
    expect(cursorKeyEnv.GROK_SHARED_DAEMON).toBe("0");
    expect(cursorKeyEnv.GROK_AUTH_PATH).toBe(paths.isolatedNoAuthPath);

    const oauthEnv = buildGrokIsolatedAccountEnv({
      proxyEnv,
      paths,
      credential: { kind: "oauth", accessToken: "eyJ.oauth.token" },
    });
    expect(oauthEnv.XAI_API_KEY).toBeUndefined();
    expect(oauthEnv.CURSOR_API_KEY).toBeUndefined();
    expect(oauthEnv.CURSOR_AUTH_TOKEN).toBe("eyJ.oauth.token");
    expect(oauthEnv.GROK_SHARED_DAEMON).toBe("0");
    expect(oauthEnv.GROK_AUTH_PATH).toBe(paths.isolatedNoAuthPath);
  });

  test("formatCursorCliVersion condenses verbose unified Grok version strings", () => {
    expect(formatCursorCliVersion("grok 2.0.21 (87734434fd21, public 1.0.112) [unified]")).toBe("grok 2.0.21");
    expect(formatCursorCliVersion("grok 2.0.21")).toBe("grok 2.0.21");
    expect(formatCursorCliVersion("2026.03.11-6dfa30c")).toBe("2026.03.11-6dfa30c");
    expect(formatCursorCliVersion("   ")).toBeUndefined();
    expect(formatCursorCliVersion(undefined)).toBeUndefined();
  });
});
