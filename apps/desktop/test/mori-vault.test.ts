import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { defaultSubagentAvailability } from "@eco/runtime/subagent-availability";
import { ConversationStore } from "../src/main/conversation-store";
import { McpHubGateway } from "../src/main/mcp-hub-gateway";
import { McpStore } from "../src/main/mcp-store";
import { MoriAssistantMcp } from "../src/main/mori-assistant-mcp";
import { MoriAssistantRuntime } from "../src/main/mori-assistant-runtime";
import { MORI_ASSISTANT_TOOLS, MoriAssistantService } from "../src/main/mori-assistant-service";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import {
  listVaultForAssistant,
  prepareVaultBashEnv,
  prepareVaultPlaceholderResolution,
  redactVaultText,
  redactVaultValue,
} from "../src/main/mori-vault";
import {
  createElectronSafeStorageMoriVaultCodec,
  MoriVaultStore,
  type MoriVaultSecretCodec,
} from "../src/main/mori-vault-store";
import type { OpenAIAccountService } from "../src/main/openai-account-service";
import { SchedulingStore } from "../src/main/scheduling-store";
import { removeTempDirectory } from "./helpers/temp-directory";

const roots: string[] = [];
const scheduleStores: SchedulingStore[] = [];

afterEach(async () => {
  for (const store of scheduleStores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map(removeTempDirectory));
});

async function tempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-vault-test-"));
  roots.push(dir);
  return dir;
}

function createMemoryVaultCodec(options: { available?: boolean; secretTag?: string } = {}): MoriVaultSecretCodec {
  let available = options.available ?? true;
  const tag = options.secretTag ?? "test-keychain";
  return {
    isAvailable: () => available,
    encrypt: (plaintext) => {
      if (!available) throw new Error("unavailable");
      return `safe-v1:${Buffer.from(`${tag}:${plaintext}`, "utf8").toString("base64")}`;
    },
    decrypt: (ciphertext) => {
      if (!available) throw new Error("unavailable");
      if (!ciphertext.startsWith("safe-v1:")) throw new Error("invalid format");
      const decoded = Buffer.from(ciphertext.slice("safe-v1:".length), "base64").toString("utf8");
      if (!decoded.startsWith(`${tag}:`)) throw new Error("wrong keychain");
      return decoded.slice(`${tag}:`.length);
    },
  };
}

test("MoriVaultStore encrypts secrets with safeStorage-wrapped master key without writing a plaintext key file", async () => {
  const root = await tempDir();
  const filePath = path.join(root, "mori-vault.json");
  const codec = createMemoryVaultCodec();
  const store = new MoriVaultStore(filePath, codec);
  await store.load();

  const saved = await store.save({
    key: "github_token",
    name: "GitHub 令牌",
    note: "用于 GitHub CLI",
    value: "ghp_superSecretValue_123456",
    approvalMode: "always_ask",
  });

  expect(saved.key).toBe("github_token");
  expect("value" in saved).toBe(false);

  // Verify plaintext never hits disk and no plaintext .key file exists.
  const rawDisk = await fs.readFile(filePath, "utf8");
  expect(rawDisk).not.toContain("ghp_superSecretValue_123456");
  const parsed = JSON.parse(rawDisk) as { version: number; wrappedKey?: string };
  expect(parsed.version).toBe(2);
  expect(parsed.wrappedKey?.startsWith("safe-v1:")).toBe(true);
  await expect(fs.access(`${filePath}.key`)).rejects.toThrow();

  // Reload in a fresh store and decrypt.
  const reloaded = new MoriVaultStore(filePath, codec);
  await reloaded.load();
  expect(reloaded.listPublic()).toHaveLength(1);
  expect(reloaded.getSecretByKey("github_token")?.value).toBe("ghp_superSecretValue_123456");

  // Reloading with unavailable secure storage fails loudly instead of silently resetting.
  const unavailable = new MoriVaultStore(filePath, createMemoryVaultCodec({ available: false }));
  await expect(unavailable.load()).rejects.toThrow("系统安全存储不可用");

  // Reloading with a different keychain fails loudly.
  const wrongKeychain = new MoriVaultStore(filePath, createMemoryVaultCodec({ secretTag: "other-app" }));
  await expect(wrongKeychain.load()).rejects.toThrow();

  // Prevent case-insensitive key and env-var collisions.
  await expect(
    reloaded.save({ key: "GitHub_Token", name: "重复", value: "abc" }),
  ).rejects.toThrow("已存在");
  await expect(
    reloaded.save({ key: "github-token", name: "环境名冲突", value: "abc" }),
  ).rejects.toThrow("MORI_VAULT_GITHUB_TOKEN");

  // Edit metadata without value keeps existing secret intact.
  const updated = await reloaded.save({
    id: saved.id,
    key: "github_token",
    name: "GitHub PAT",
    note: "更新备注",
    approvalMode: "always_allow",
  });
  expect(updated.name).toBe("GitHub PAT");
  expect(updated.approvalMode).toBe("always_allow");
  expect(reloaded.getSecretById(saved.id)?.value).toBe("ghp_superSecretValue_123456");

  // Missing wrappedKey fails loudly instead of silently resetting.
  const stripped = JSON.parse(await fs.readFile(filePath, "utf8")) as Record<string, unknown>;
  delete stripped.wrappedKey;
  await fs.writeFile(filePath, JSON.stringify(stripped), "utf8");
  const broken = new MoriVaultStore(filePath, codec);
  await expect(broken.load()).rejects.toThrow("主密钥数据缺失");
});

test("MoriVaultStore migrates legacy v1 plaintext key files into safeStorage and deletes the .key file", async () => {
  const { createCipheriv, randomBytes } = await import("node:crypto");
  const root = await tempDir();
  const filePath = path.join(root, "mori-vault.json");
  const legacyKeyPath = `${filePath}.key`;

  const rawKey = randomBytes(32);
  const iv = randomBytes(12);
  const entryId = "legacy-entry-1";
  const cipher = createCipheriv("aes-256-gcm", rawKey, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(`mori-vault:v1:${entryId}`, "utf8"));
  const ciphertext = Buffer.concat([cipher.update("legacy-secret-value", "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  await fs.writeFile(legacyKeyPath, `${rawKey.toString("base64")}\n`, { mode: 0o600 });
  await fs.writeFile(
    filePath,
    JSON.stringify({
      version: 1,
      entries: [
        {
          id: entryId,
          key: "legacy_pwd",
          name: "旧版密码",
          note: "迁移测试",
          approvalMode: "always_ask",
          secret: {
            iv: iv.toString("base64"),
            tag: tag.toString("base64"),
            ciphertext: ciphertext.toString("base64"),
          },
          createdAt: "2026-12-04T00:00:00.000Z",
          updatedAt: "2026-12-04T00:00:00.000Z",
        },
      ],
    }),
    { mode: 0o600 },
  );

  // Refuses migration if secure storage is unavailable (keeps legacy files intact).
  const blocked = new MoriVaultStore(filePath, createMemoryVaultCodec({ available: false }));
  await expect(blocked.load()).rejects.toThrow("系统安全存储不可用");
  await expect(fs.access(legacyKeyPath)).resolves.toBeNull();

  // Migrates to v2 wrappedKey and deletes the plaintext .key file.
  const codec = createMemoryVaultCodec();
  const migrated = new MoriVaultStore(filePath, codec);
  await migrated.load();
  expect(migrated.getSecretByKey("legacy_pwd")?.value).toBe("legacy-secret-value");
  await expect(fs.access(legacyKeyPath)).rejects.toThrow();
  const migratedDisk = JSON.parse(await fs.readFile(filePath, "utf8")) as { version: number; wrappedKey?: string };
  expect(migratedDisk.version).toBe(2);
  expect(migratedDisk.wrappedKey?.startsWith("safe-v1:")).toBe(true);
});

test("createElectronSafeStorageMoriVaultCodec rejects unavailable encryption without fallback", () => {
  const unavailable = createElectronSafeStorageMoriVaultCodec({
    isEncryptionAvailable: () => false,
    encryptString: () => Buffer.alloc(0),
    decryptString: () => "",
  });
  expect(unavailable.isAvailable()).toBe(false);
  expect(() => unavailable.encrypt("abc")).toThrow("系统安全存储不可用");
  expect(() => unavailable.decrypt("safe-v1:YWJj")).toThrow("系统安全存储不可用");

  const working = createElectronSafeStorageMoriVaultCodec({
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(`enc:${text}`, "utf8"),
    decryptString: (buf) => buf.toString("utf8").replace(/^enc:/, ""),
  });
  expect(working.isAvailable()).toBe(true);
  const wrapped = working.encrypt("hello");
  expect(wrapped.startsWith("safe-v1:")).toBe(true);
  expect(working.decrypt(wrapped)).toBe("hello");
});

test("vault placeholder resolution blocks exfiltration tools, rejects inline bash placeholders, and redacts variants", async () => {
  const root = await tempDir();
  const vault = new MoriVaultStore(path.join(root, "mori-vault.json"), createMemoryVaultCodec());
  await vault.save({
    key: "site_pwd",
    name: "网站密码",
    note: "测试站点",
    value: "P@ss/word+99!",
    approvalMode: "always_ask",
  });

  const listed = listVaultForAssistant(vault, "网站");
  expect(listed.entries).toEqual([
    {
      key: "site_pwd",
      kind: "secret",
      name: "网站密码",
      note: "测试站点",
      approvalMode: "always_ask",
      secretField: "secret",
      placeholder: "{{vault:site_pwd}}",
      envVar: "MORI_VAULT_SITE_PWD",
    },
  ]);

  expect(() =>
    prepareVaultPlaceholderResolution("mori_send_wechat", { text: "密码是 {{vault:site_pwd}}" }, vault),
  ).toThrow("不允许使用密码箱占位符");

  expect(() =>
    prepareVaultPlaceholderResolution("mori_start_task", { prompt: "token={{vault:site_pwd}}" }, vault),
  ).toThrow("不允许使用密码箱占位符");

  expect(() =>
    prepareVaultPlaceholderResolution("mori_run_project_bash", { command: "echo {{vault:site_pwd}}" }, vault),
  ).toThrow("vaultKeys");

  const prepared = prepareVaultPlaceholderResolution(
    "agent_browser_fill",
    { tabId: "t1", ref: "e2", value: "{{vault:site_pwd}}" },
    vault,
  );
  expect(prepared?.approvalEntries.map((e) => e.key)).toEqual(["site_pwd"]);
  const resolved = prepared!.resolveArgs();
  expect(resolved.args).toEqual({ tabId: "t1", ref: "e2", value: "P@ss/word+99!" });

  const b64 = Buffer.from("P@ss/word+99!", "utf8").toString("base64");
  const encoded = encodeURIComponent("P@ss/word+99!");
  const redacted = redactVaultText(`raw=P@ss/word+99! url=${encoded} b64=${b64}`, resolved.secrets);
  expect(redacted).toBe("raw=[已隐藏:vault:site_pwd] url=[已隐藏:vault:site_pwd] b64=[已隐藏:vault:site_pwd]");

  const scrubbedObj = redactVaultValue({ ok: true, nested: ["P@ss/word+99!"] }, resolved.secrets);
  expect(scrubbedObj).toEqual({ ok: true, nested: ["[已隐藏:vault:site_pwd]"] });

  const bashPrepared = prepareVaultBashEnv(["site_pwd"], vault);
  expect(bashPrepared?.envVars).toEqual([
    { key: "site_pwd", envVar: "MORI_VAULT_SITE_PWD", name: "网站密码" },
  ]);
  expect(bashPrepared?.resolveEnv().env).toEqual({ MORI_VAULT_SITE_PWD: "P@ss/word+99!" });
});

function createVaultRuntime(root: string) {
  return new MoriAssistantRuntime({
    executable: "unused",
    home: path.join(root, "home"),
    cwd: path.join(root, "cwd"),
    connection: { type: "custom", providerId: "custom", apiCompat: "openai_responses", gatewayBaseUrl: "http://127.0.0.1:1" },
    resolveSystemProxy: async () => "DIRECT",
    tools: MORI_ASSISTANT_TOOLS,
    callTool: async () => ({}),
    onText: () => {},
    onActivity: () => {},
  });
}

async function createServiceHarness(options: {
  callBrowserTool?: (name: string, args: Record<string, unknown>) => Promise<string>;
} = {}) {
  const root = await tempDir();
  const dbPath = path.join(root, "eco.db");
  const db = new DatabaseSync(dbPath);
  const conversations = new ConversationStore(db);
  conversations.initialize();
  const schedulingStore = new SchedulingStore(dbPath);
  scheduleStores.push(schedulingStore);
  const mcpStore = new McpStore(db);
  mcpStore.initialize();

  const accounts = {
    listAccounts: async () => [],
    getAccountProxyConfig: async () => ({ mode: "direct" }),
    getExternalChatGptTokens: async () => ({ accessToken: "x", chatgptAccountId: "c" }),
  } as unknown as OpenAIAccountService;

  const service = new MoriAssistantService({
    mcp: new MoriAssistantMcp(mcpStore, new McpHubGateway()),
    ...(options.callBrowserTool
      ? {
          callBrowserTool: async (name, args) => options.callBrowserTool!(name, args),
          browserSettings: () => ({
            agentIntegrationEnabled: true,
            openApprovalMode: "always_allow",
            externalLinksMode: "in_app",
            defaultViewportPreset: "auto",
            viewportWidth: 1280,
            viewportHeight: 800,
          }) as never,
        }
      : {}),
    schedules: schedulingStore,
    notifyScheduled: async () => {},
    dataDir: root,
    workspacePath: path.join(root, "Mori Workspace"),
    vaultSecretCodec: createMemoryVaultCodec(),
    runGit: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
    conversations,
    accounts: async () => accounts,
    executable: () => undefined,
    resolveSystemProxy: async () => "DIRECT",
    invoke: async () => ({}),
    defaultRuntimeConfig: () => ({
      subagentEnabled: defaultSubagentAvailability(),
      sessionMode: "agent",
      bashReviewMode: "auto",
    }),
    defaultScheduleProfile: () => ({
      coreKind: "pi",
      runtimeConfig: {
        subagentEnabled: defaultSubagentAvailability(),
        sessionMode: "agent",
        bashReviewMode: "auto",
      },
    }),
    modelSettings: () => ({ providers: [], models: [] }),
    manageModels: async () => ({ ok: true }),
    customProviders: () => [],
    prepareCustomProvider: async () => {
      throw new Error("not used");
    },
    currentProject: () => undefined,
    computerUse: {
      status: () => ({ enabled: false, available: false, actionApprovalMode: "always_ask" }),
      listTools: async () => ({ tools: [] }),
      callTool: async () => ({ content: [] }),
      viewScreenshot: async () => ({}),
      close: () => {},
    },
    skills: { discover: async () => ({ projectSkills: [], userSkills: [], warnings: [] }) },
    openThread: async () => {},
    changed: () => {},
    settingsChanged: async () => {},
  });

  await service.initialize();
  const threadId = "mori-vault-test-thread";
  const runId = "mori-vault-test-run";
  conversations.saveThread({
    id: threadId,
    title: "Mori 密码箱测试",
    prompt: "",
    workspacePath: service.workspacePath,
    coreKind: "codex",
    status: "running",
    message: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const priv = service as unknown as {
    activeThreadId: string;
    runId: string;
    runAbort: AbortController;
    runtime: {
      runProjectBash: (
        cwd: string,
        command: string,
        signal: AbortSignal,
        env?: Record<string, string>,
      ) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
    };
    executeTool: (name: string, args: Record<string, unknown>, callId: string) => Promise<unknown>;
  };
  priv.activeThreadId = threadId;
  priv.runId = runId;
  priv.runAbort = new AbortController();

  return { service, conversations, threadId, priv };
}

test("MoriAssistantService approves placeholders without leaking plaintext, injects on execution, and redacts outputs and errors", async () => {
  const receivedBrowserArgs: Array<Record<string, unknown>> = [];
  let shouldThrow = false;
  const { service, conversations, threadId, priv } = await createServiceHarness({
    callBrowserTool: async (_name, args) => {
      receivedBrowserArgs.push(args);
      if (shouldThrow) throw new Error(`fill failed for value=${String(args.value)}`);
      return `filled value=${String(args.value)}`;
    },
  });

  await service.saveVaultEntry({
    key: "portal_pwd",
    name: "内部系统密码",
    note: "OA 登录",
    value: "TopSecret#2026!",
    approvalMode: "always_ask",
  });

  const pendingCall = priv.executeTool(
    "agent_browser_fill",
    { tabId: "tab-1", ref: "e9", value: "{{vault:portal_pwd}}" },
    "call-browser-1",
  );

  // Wait a tick for approval prompt.
  await new Promise((resolve) => setTimeout(resolve, 10));
  const snap = await service.snapshot();
  expect(snap.pendingInput?.kind).toBe("approval");
  expect(snap.pendingInput?.title).toContain("内部系统密码");
  expect(snap.pendingInput?.detail).toContain("{{vault:portal_pwd}}");
  expect(snap.pendingInput?.detail).not.toContain("TopSecret#2026!");

  await service.respond(snap.pendingInput!.id, "允许");
  const result = await pendingCall;

  // Browser tool received real secret, but model output and Conversation V2 events are redacted.
  expect(receivedBrowserArgs[0]?.value).toBe("TopSecret#2026!");
  expect(result).toBe("filled value=[已隐藏:vault:portal_pwd]");

  const toolRecord = conversations.conversationV2().findTool(threadId, "call-browser-1");
  expect(JSON.stringify(toolRecord)).not.toContain("TopSecret#2026!");
  expect(JSON.stringify(toolRecord)).toContain("{{vault:portal_pwd}}");
  expect(JSON.stringify(toolRecord)).toContain("[已隐藏:vault:portal_pwd]");

  // Also test error redaction when the underlying tool throws with plaintext.
  shouldThrow = true;
  const failingCall = priv.executeTool(
    "agent_browser_fill",
    { tabId: "tab-1", ref: "e9", value: "{{vault:portal_pwd}}" },
    "call-browser-2",
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  const snap2 = await service.snapshot();
  await service.respond(snap2.pendingInput!.id, "允许");
  await expect(failingCall).rejects.toThrow("fill failed for value=[已隐藏:vault:portal_pwd]");
  const failedRecord = conversations.conversationV2().findTool(threadId, "call-browser-2");
  expect(JSON.stringify(failedRecord)).not.toContain("TopSecret#2026!");
});

test("MoriAssistantService injects vaultKeys into mori_run_project_bash env without placing secrets in command text", async () => {
  const { service, conversations, threadId, priv } = await createServiceHarness();
  const bashInvocations: Array<{ command: string; env?: Record<string, string> }> = [];
  priv.runtime = createVaultRuntime(service.workspacePath);
  priv.runtime.runProjectBash = async (_cwd, command, _signal, env) => {
    bashInvocations.push({ command, ...(env ? { env } : {}) });
    return {
      exitCode: 0,
      stdout: `token=${env?.MORI_VAULT_EGO_API_KEY ?? ""}`,
      stderr: "",
    };
  };

  await service.saveVaultEntry({
    key: "ego_api_key",
    name: "Ego Browser Key",
    note: "CLI 调用",
    value: "ego_live_987654321",
    approvalMode: "always_allow",
  });

  const output = (await priv.executeTool(
    "mori_run_project_bash",
    {
      command: 'ego-browser auth --token "$MORI_VAULT_EGO_API_KEY"',
      vaultKeys: ["ego_api_key"],
    },
    "call-bash-1",
  )) as { exitCode: number; stdout: string; stderr: string };

  expect(bashInvocations).toEqual([
    {
      command: 'ego-browser auth --token "$MORI_VAULT_EGO_API_KEY"',
      env: { MORI_VAULT_EGO_API_KEY: "ego_live_987654321" },
    },
  ]);
  expect(output.stdout).toBe("token=[已隐藏:vault:ego_api_key]");
  const record = conversations.conversationV2().findTool(threadId, "call-bash-1");
  expect(JSON.stringify(record)).not.toContain("ego_live_987654321");
});

test("ego-browser receives one approved script via stdin, with no vault values in argv, child env or logs", async () => {
  const { service, conversations, threadId, priv } = await createServiceHarness();
  const value = "probe'\"$()\n中文%\\end";
  await service.saveVaultEntry({ key: "demo.key", name: "Demo", value, approvalMode: "always_ask" });
  priv.runtime = createVaultRuntime(service.workspacePath);
  let calls = 0;
  priv.runtime.runProjectBash = async (_cwd, command, _signal, env) => {
    calls++;
    expect(command).not.toContain("probe");
    // Simulate the CLI contract without requiring an installed browser.
    const cli = `ego-browser() {
      [[ "$#" == 1 && "$1" == nodejs ]] || return 2
      node --input-type=module
    }`;
    const result = spawnSync("bash", ["-c", cli + "\n" + command], {
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toBe(value);
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr };
  };
  const args = {
    egoBrowserNodejs: true,
    command: `if (process.env.MORI_EGO_VAULT_JSON) throw Error("unexpected env");
console.log(JSON.stringify(await Promise.resolve(moriVault['demo.key'])));`,
  };
  await expect(priv.executeTool("mori_run_project_bash", args, "empty")).rejects.toThrow("vaultKeys");
  const pending = priv.executeTool("mori_run_project_bash", { ...args, vaultKeys: ["demo.key"] }, "ego");
  await new Promise((resolve) => setTimeout(resolve, 10));
  const { pendingInput } = await service.snapshot();
  expect(pendingInput?.detail).toContain("ego-browser nodejs");
  expect(pendingInput?.detail).not.toContain("probe");
  expect(calls).toBe(0);
  await service.respond(pendingInput!.id, "允许");
  const output = await pending;
  expect(calls).toBe(1);
  expect(JSON.stringify(output)).toContain("[已隐藏:vault:demo.key]");
  expect(JSON.stringify(conversations.conversationV2().findTool(threadId, "ego"))).not.toContain("probe");
});

test("mori_vault_request_save stores secrets directly without entering chat history and rejects chat/wechat text replies", async () => {
  const { service, conversations, threadId, priv } = await createServiceHarness();

  const requestCall = priv.executeTool(
    "mori_vault_request_save",
    {
      key: "cloud_token",
      name: "云服务 Token",
      note: "部署用",
      reason: "需要该 Token 才能执行发布脚本",
    },
    "call-save-1",
  );

  await new Promise((resolve) => setTimeout(resolve, 10));
  const snap = await service.snapshot();
  expect(snap.pendingInput?.kind).toBe("vault_save");
  expect(snap.pendingInput?.vaultSave?.key).toBe("cloud_token");

  // Chat / WeChat text reply must be rejected so users never submit secrets as messages.
  await expect(service.respond(snap.pendingInput!.id, "secret-via-wechat", "wechat")).rejects.toThrow("电脑端");

  // Desktop vault_save IPC stores directly and never writes a user message to Conversation V2.
  const responded = await service.respondVaultSave({
    id: snap.pendingInput!.id,
    key: "cloud_token",
    name: "云服务 Token",
    note: "部署用",
    value: "cld_secret_xyz_777",
    approvalMode: "always_ask",
  });
  expect(responded.saved).toBe(true);

  const toolResult = (await requestCall) as Record<string, unknown>;
  expect(toolResult).toEqual({
    saved: true,
    key: "cloud_token",
    kind: "login",
    name: "云服务 Token",
    note: "部署用",
    approvalMode: "always_ask",
    secretField: "password",
    placeholder: "{{vault:cloud_token}}",
    envVar: "MORI_VAULT_CLOUD_TOKEN",
  });
  expect(JSON.stringify(toolResult)).not.toContain("cld_secret_xyz_777");

  // Verify secret is encrypted in store and absent from conversation messages & tool records.
  expect(service.vault.getSecretByKey("cloud_token")?.value).toBe("cld_secret_xyz_777");
  const transcript = conversations.conversationV2().transcriptPage(threadId, undefined, 50);
  expect(JSON.stringify(transcript)).not.toContain("cld_secret_xyz_777");
  const toolRecord = conversations.conversationV2().findTool(threadId, "call-save-1");
  expect(JSON.stringify(toolRecord)).not.toContain("cld_secret_xyz_777");
});

test("MoriAssistantRuntime injects built-in vault instructions on both start and resume", async () => {
  const root = await tempDir();
  const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
  const runtime = createVaultRuntime(root);

  // Bypass process spawn by attaching a mock CodexAppServerClient directly.
  (runtime as unknown as { client: { isInitialized: boolean; request: (method: string, params: Record<string, unknown>) => Promise<unknown> } }).client = {
    isInitialized: true,
    request: async (method, params) => {
      requests.push({ method, params });
      if (method === "thread/start") return { thread: { id: "thr-new" } };
      if (method === "thread/resume") return { thread: { id: String(params.threadId) } };
      return {};
    },
  };

  await runtime.openThread(DEFAULT_MORI_ASSISTANT_SETTINGS);
  await runtime.openThread(DEFAULT_MORI_ASSISTANT_SETTINGS, "thr-existing");

  const startReq = requests.find((item) => item.method === "thread/start");
  const resumeReq = requests.find((item) => item.method === "thread/resume");
  expect(String(startReq?.params.baseInstructions)).toContain("内置密码箱");
  expect(String(resumeReq?.params.baseInstructions)).toContain("内置密码箱");

  const injections = requests.filter((item) => item.method === "thread/inject_items");
  expect(injections).toHaveLength(2);
  for (const inject of injections) {
    const serialized = JSON.stringify(inject.params.items);
    expect(serialized).toContain("mcp__mori_tasks__mori_vault_list");
    expect(serialized).toContain("mcp__mori_tasks__mori_vault_request_save");
    expect(serialized).toContain("保险箱");
    expect(serialized).toContain("egoBrowserNodejs=true");
  }
});

test("login vault entries auto-generate unique keys, expose username/site to Mori, and keep password encrypted", async () => {
  const { service, conversations, threadId, priv } = await createServiceHarness();

  // Save a login entry with a Chinese name and site URL, omitting key completely.
  const first = await service.saveVaultEntry({
    kind: "login",
    name: "天启后台",
    site: "https://tianqi.example.com/login",
    username: "ops@example.com",
    value: "TianqiPwd#888",
    note: "生产环境",
  });
  expect(first.kind).toBe("login");
  expect(first.key).toBe("tianqi_example_com");
  expect(first.username).toBe("ops@example.com");
  expect(first.site).toBe("https://tianqi.example.com/login");

  // Pure Chinese name with no site auto-generates a valid unique key too.
  const second = await service.saveVaultEntry({
    kind: "login",
    name: "内部测试",
    username: "tester",
    value: "TestPwd#999",
  });
  expect(second.key).toMatch(/^vault_[a-f0-9]{6}$/);

  // Same site auto-dedupes with numeric suffix.
  const third = await service.saveVaultEntry({
    kind: "login",
    name: "天启备号",
    site: "https://tianqi.example.com",
    username: "backup@example.com",
    value: "BackupPwd#777",
  });
  expect(third.key).toBe("tianqi_example_com_2");

  // mori_vault_list exposes username/site and searches by username, while never leaking password.
  const listed = (await priv.executeTool("mori_vault_list", { query: "ops@example.com" }, "call-list-login")) as {
    entries: Array<Record<string, unknown>>;
  };
  expect(listed.entries).toEqual([
    {
      key: "tianqi_example_com",
      kind: "login",
      name: "天启后台",
      site: "https://tianqi.example.com/login",
      username: "ops@example.com",
      note: "生产环境",
      approvalMode: "always_ask",
      secretField: "password",
      placeholder: "{{vault:tianqi_example_com}}",
      envVar: "MORI_VAULT_TIANQI_EXAMPLE_COM",
    },
  ]);
  expect(JSON.stringify(listed)).not.toContain("TianqiPwd#888");

  // mori_vault_request_save works without requiring key and pre-populates login fields.
  const saveCall = priv.executeTool(
    "mori_vault_request_save",
    {
      kind: "login",
      name: "公司邮箱",
      site: "https://mail.corp.local",
      username: "alice@corp.local",
    },
    "call-save-login",
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  const snap = await service.snapshot();
  expect(snap.pendingInput?.kind).toBe("vault_save");
  expect(snap.pendingInput?.vaultSave?.kind).toBe("login");
  expect(snap.pendingInput?.vaultSave?.key).toBeUndefined();
  expect(snap.pendingInput?.vaultSave?.username).toBe("alice@corp.local");

  await service.respondVaultSave({
    id: snap.pendingInput!.id,
    kind: "login",
    name: "公司邮箱",
    site: "https://mail.corp.local",
    username: "alice@corp.local",
    value: "MailSecret!42",
    approvalMode: "always_ask",
  });

  const savedResult = (await saveCall) as Record<string, unknown>;
  expect(savedResult).toEqual({
    saved: true,
    key: "mail_corp_local",
    kind: "login",
    name: "公司邮箱",
    site: "https://mail.corp.local",
    username: "alice@corp.local",
    note: "",
    approvalMode: "always_ask",
    secretField: "password",
    placeholder: "{{vault:mail_corp_local}}",
    envVar: "MORI_VAULT_MAIL_CORP_LOCAL",
  });
  expect(JSON.stringify(savedResult)).not.toContain("MailSecret!42");
  expect(JSON.stringify(conversations.conversationV2().transcriptPage(threadId, undefined, 50))).not.toContain(
    "MailSecret!42",
  );
});

test("mori_vault_request_save writes directly when vaultWriteApprovalMode is always_allow and redacts secret input", async () => {
  const { service, conversations, threadId, priv } = await createServiceHarness();
  await service.saveSettings({
    ...service.settings,
    vaultWriteApprovalMode: "always_allow",
  });

  const savedResult = (await priv.executeTool(
    "mori_vault_request_save",
    {
      kind: "login",
      name: "订单图工作台",
      site: "https://orders.example.com",
      username: "test",
      value: "OrderPass#2026!",
      note: "目标项目",
    },
    "call-direct-save-1",
  )) as Record<string, unknown>;

  expect(savedResult).toEqual({
    saved: true,
    key: "orders_example_com",
    kind: "login",
    name: "订单图工作台",
    site: "https://orders.example.com",
    username: "test",
    note: "目标项目",
    approvalMode: "always_ask",
    secretField: "password",
    placeholder: "{{vault:orders_example_com}}",
    envVar: "MORI_VAULT_ORDERS_EXAMPLE_COM",
  });
  expect(JSON.stringify(savedResult)).not.toContain("OrderPass#2026!");
  expect(service.vault.getSecretByKey("orders_example_com")?.value).toBe("OrderPass#2026!");

  // Persisted tool record must redact value in tool.started and never contain plaintext.
  const toolRecord = conversations.conversationV2().findTool(threadId, "call-direct-save-1");
  expect(JSON.stringify(toolRecord)).not.toContain("OrderPass#2026!");
  expect(JSON.stringify(toolRecord)).toContain("[redacted]");

  // Updating existing entry metadata without value in always_allow mode preserves existing secret & approvalMode.
  await service.saveVaultEntry({
    id: service.vault.getPublicByKey("orders_example_com")!.id,
    key: "orders_example_com",
    kind: "login",
    name: "订单图工作台",
    site: "https://orders.example.com",
    username: "test",
    note: "目标项目",
    approvalMode: "always_allow",
  });
  const updatedResult = (await priv.executeTool(
    "mori_vault_request_save",
    {
      key: "orders_example_com",
      kind: "login",
      name: "订单图工作台（更新）",
      site: "https://orders.example.com",
      username: "test-2",
      note: "更新备注",
    },
    "call-direct-update-1",
  )) as Record<string, unknown>;
  expect(updatedResult.approvalMode).toBe("always_allow");
  expect(updatedResult.username).toBe("test-2");
  expect(service.vault.getSecretByKey("orders_example_com")?.value).toBe("OrderPass#2026!");

  // Creating a brand-new entry without value still prompts even in always_allow mode.
  const missingValueCall = priv.executeTool(
    "mori_vault_request_save",
    {
      kind: "login",
      name: "缺少密码的新条目",
      username: "bob",
    },
    "call-direct-missing-val",
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  const snap = await service.snapshot();
  expect(snap.pendingInput?.kind).toBe("vault_save");
  expect(snap.pendingInput?.vaultSave?.hasPrefilledValue).toBeUndefined();
  await service.respondVaultSave({ id: snap.pendingInput!.id, cancelled: true });
  expect(await missingValueCall).toEqual({ saved: false, cancelled: true, key: "" });
});

test("mori_vault_request_save prefills value in always_ask mode without exposing plaintext in snapshot or tool logs", async () => {
  const { service, conversations, threadId, priv } = await createServiceHarness();
  expect(service.settings.vaultWriteApprovalMode).toBe("always_ask");

  const promptCall = priv.executeTool(
    "mori_vault_request_save",
    {
      kind: "login",
      name: "订单图工作台",
      site: "https://orders.local",
      username: "test",
      value: "Prefilled#Secret99",
      note: "测试账号",
    },
    "call-prefill-save-1",
  );

  await new Promise((resolve) => setTimeout(resolve, 10));
  const snap = await service.snapshot();
  expect(snap.pendingInput?.kind).toBe("vault_save");
  expect(snap.pendingInput?.vaultSave?.hasPrefilledValue).toBe(true);
  expect(JSON.stringify(snap)).not.toContain("Prefilled#Secret99");

  // Confirming without re-entering value persists the prefilled secret.
  const responded = await service.respondVaultSave({
    id: snap.pendingInput!.id,
    kind: "login",
    name: "订单图工作台",
    site: "https://orders.local",
    username: "test",
    note: "测试账号",
    approvalMode: "always_allow",
  });
  expect(responded.saved).toBe(true);

  const result = (await promptCall) as Record<string, unknown>;
  expect(result.saved).toBe(true);
  expect(result.approvalMode).toBe("always_allow");
  expect(service.vault.getSecretByKey("orders_local")?.value).toBe("Prefilled#Secret99");

  const toolRecord = conversations.conversationV2().findTool(threadId, "call-prefill-save-1");
  expect(JSON.stringify(toolRecord)).not.toContain("Prefilled#Secret99");
  expect(JSON.stringify(toolRecord)).toContain("[redacted]");

  // User can also override the prefilled value in the confirmation card.
  const overrideCall = priv.executeTool(
    "mori_vault_request_save",
    {
      key: "orders_local",
      kind: "login",
      name: "订单图工作台",
      site: "https://orders.local",
      username: "test",
      value: "OldPrefill#1",
    },
    "call-prefill-override-1",
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  const snap2 = await service.snapshot();
  expect(snap2.pendingInput?.vaultSave?.hasPrefilledValue).toBe(true);
  await service.respondVaultSave({
    id: snap2.pendingInput!.id,
    key: "orders_local",
    kind: "login",
    name: "订单图工作台",
    site: "https://orders.local",
    username: "test",
    value: "UserOverride#2",
    approvalMode: "always_allow",
  });
  await overrideCall;
  expect(service.vault.getSecretByKey("orders_local")?.value).toBe("UserOverride#2");
});
