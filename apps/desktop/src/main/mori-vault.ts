import {
  extractMoriVaultKeys,
  hasMalformedMoriVaultPlaceholder,
  isMoriVaultEntryKind,
  isValidMoriVaultKey,
  MORI_VAULT_MAX_BASH_KEYS,
  MORI_VAULT_MAX_NAME_LENGTH,
  MORI_VAULT_MAX_NOTE_LENGTH,
  MORI_VAULT_MAX_SITE_LENGTH,
  MORI_VAULT_MAX_USERNAME_LENGTH,
  MORI_VAULT_MAX_VALUE_LENGTH,
  MORI_VAULT_PLACEHOLDER_GLOBAL_PATTERN,
  moriVaultEnvVarName,
  moriVaultPlaceholder,
  normalizeMoriVaultKey,
  type MoriVaultEntryKind,
  type MoriVaultEntryPublic,
  type MoriVaultSavePromptRequest,
} from "../shared/mori-vault";
import { shellQuoteArg } from "./resolve-command-executable";
import type { AssistantTool } from "./mori-assistant-runtime";
import type { MoriVaultResolvedSecret, MoriVaultStore } from "./mori-vault-store";

const text = { type: "string", minLength: 1 };
const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): AssistantTool => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
});

export const MORI_VAULT_LIST_TOOL = "mori_vault_list";
export const MORI_VAULT_REQUEST_SAVE_TOOL = "mori_vault_request_save";

export const MORI_VAULT_TOOLS: AssistantTool[] = [
  tool(
    MORI_VAULT_LIST_TOOL,
    "列出 Mori 助手密码箱中的条目元数据（引用标识 key、类型 login/secret、名称、账号密码类型的可见账号 username 与网址 site、备注、审批策略、占位符和环境变量名），绝不返回密码或密钥明文。可选 query 按标识、名称、网址、账号或备注过滤。",
    { query: { type: "string", maxLength: 200 } },
  ),
  tool(
    MORI_VAULT_REQUEST_SAVE_TOOL,
    "向 Mori 密码箱保存或更新账号密码、密钥、Token 或 Cookie。账号密码请传 kind=\"login\"（可传 site 与 username，账号可见、value 对应加密密码）；API Key/Token/私钥请传 kind=\"secret\"（value 对应密钥内容）。key 可省略由系统自动生成。如果你已从项目配置、工具输出或当前上下文获取到密码/密钥，可直接通过 value 传入：当密码箱写入策略为「始终允许」时直接加密写入，为「每次询问」时弹出桌面端确认卡片并预填。若你尚未持有密码/密钥，请省略 value 以弹出安全录入表单让用户手动填写，绝不要让用户在聊天框或微信中直接发送密码。",
    {
      kind: { type: "string", enum: ["login", "secret"] },
      name: { ...text, maxLength: MORI_VAULT_MAX_NAME_LENGTH },
      key: { ...text, maxLength: 64 },
      site: { type: "string", maxLength: MORI_VAULT_MAX_SITE_LENGTH },
      username: { type: "string", maxLength: MORI_VAULT_MAX_USERNAME_LENGTH },
      value: { type: "string", minLength: 1, maxLength: MORI_VAULT_MAX_VALUE_LENGTH },
      note: { type: "string", maxLength: MORI_VAULT_MAX_NOTE_LENGTH },
      reason: { type: "string", maxLength: 400 },
      approvalMode: { type: "string", enum: ["always_ask", "always_allow"] },
    },
    ["name"],
  ),
];

export const MORI_VAULT_TOOL_NAMES: readonly string[] = MORI_VAULT_TOOLS.map((item) => item.name);

export const MORI_VAULT_USAGE =
  "当用户提到密码箱、保险箱、保存/写入/查找/使用账号密码、API Key、Token、Cookie、私钥等敏感信息时，默认指 Mori 内置密码箱：优先调用 mori_vault_list 查看已有条目，或调用 mori_vault_request_save 弹出桌面端安全录入表单；不要去打开或检查 macOS「密码」App、系统钥匙串或其他第三方密码管理器，除非用户明确指定系统密码 App。\n" +
  "条目分为两类：账号密码（kind=login，其中 username 与 site 可明文读取，加密值对应密码）与密钥/Token（kind=secret，加密值对应密钥本体）。登录网站或应用时，账号直接使用 mori_vault_list 返回的 username，密码通过 {{vault:<key>}} 或环境变量注入。\n" +
  "绝不索要或复述明文。需要把敏感信息传入浏览器、电脑操作、外部 MCP 或模型配置等结构化工具参数时，直接在参数中填写占位符 {{vault:<key>}}，主进程会在审批通过后自动替换，并对工具输出脱敏。\n" +
  "需要在 mori_run_project_bash（含调用外部 CLI 或 Skill 脚本）中使用敏感信息时，禁止把 {{vault:<key>}} 拼进 command 字符串，必须把对应 key 放入 vaultKeys 数组。普通 Bash 模式通过双引号包裹的环境变量（如 \"$MORI_VAULT_GITHUB_TOKEN\"）引用。\n" +
  "使用 ego-browser nodejs 访问密码箱时，在 mori_run_project_bash 中设置 egoBrowserNodejs=true 和 vaultKeys，command 只写 JavaScript，直接用 moriVault['条目key'] 读取对应值。不要写 Shell、-e、--eval 或读取 process.stdin、process.env。Mori 会将完整脚本通过 stdin 发给一次性运行时。禁止把敏感值写入临时文件、命令行参数或输出。其他外部 CLI 不一定继承环境变量，先核实其输入方式。\n" +
  "当用户要求把账号密码/密钥存入密码箱，或密码箱中没有所需条目时，直接调用 mori_vault_request_save（保存账号密码传 kind=\"login\"，保存密钥/Token 传 kind=\"secret\"，key 可省略）：若你已持有对应的密码或密钥（如来自本地项目配置或当前上下文），通过 value 参数一并传入，主进程会按用户的密码箱写入权限设置直接加密写入或弹窗确认，且绝不回显明文；若尚未持有密码或密钥，省略 value 弹出安全录入卡片让用户填写，禁止让用户在聊天框或微信里直接发送密码或密钥。禁止复述明文，禁止将占位符或敏感值发送到微信、待办、Skill、定时任务、设置或其他工作会话。";

export const MORI_VAULT_INSTRUCTIONS =
  "Mori 内置有专用密码箱（用户也常称为「密码箱」「保险箱」「密钥库」），工具由 mori_tasks MCP 提供。如工具需要按名称发现，搜索完整工具名 mcp__mori_tasks__mori_vault_list 和 mcp__mori_tasks__mori_vault_request_save。\n" +
  MORI_VAULT_USAGE;

/**
 * Tools that persist user-visible text, send messages externally, or cross into other threads.
 * Vault placeholders are strictly forbidden in these tools.
 */
export const MORI_VAULT_BLOCKED_TOOLS = new Set<string>([
  "mori_send_wechat",
  "mori_ask_user",
  "mori_start_task",
  "mori_send_to_task",
  "mori_create_todo",
  "mori_update_todo",
  "mori_save_skill",
  "mori_update_settings",
  "mori_create_schedule",
  "mori_update_schedule",
  "mori_create_assistant_schedule",
  MORI_VAULT_LIST_TOOL,
  MORI_VAULT_REQUEST_SAVE_TOOL,
]);

export interface PreparedVaultResolution {
  entries: MoriVaultEntryPublic[];
  approvalEntries: MoriVaultEntryPublic[];
  resolveArgs(): { args: Record<string, unknown>; secrets: MoriVaultResolvedSecret[] };
}

export interface PreparedVaultBashEnv {
  entries: MoriVaultEntryPublic[];
  approvalEntries: MoriVaultEntryPublic[];
  envVars: Array<{ key: string; envVar: string; name: string }>;
  resolveEnv(): { env: Record<string, string>; secrets: MoriVaultResolvedSecret[] };
}

export function listVaultForAssistant(vault: MoriVaultStore, query: string): {
  entries: Array<{
    key: string;
    kind: MoriVaultEntryKind;
    name: string;
    site?: string;
    username?: string;
    note: string;
    approvalMode: MoriVaultEntryPublic["approvalMode"];
    secretField: "password" | "secret";
    placeholder: string;
    envVar: string;
  }>;
} {
  const lowered = query.trim().toLocaleLowerCase();
  const entries = vault
    .listPublic()
    .filter(
      (entry) =>
        !lowered ||
        `${entry.key} ${entry.name} ${entry.site} ${entry.username} ${entry.note}`
          .toLocaleLowerCase()
          .includes(lowered),
    )
    .map((entry) => ({
      key: entry.key,
      kind: entry.kind,
      name: entry.name,
      ...(entry.kind === "login" && entry.site ? { site: entry.site } : {}),
      ...(entry.kind === "login" && entry.username ? { username: entry.username } : {}),
      note: entry.note,
      approvalMode: entry.approvalMode,
      secretField: (entry.kind === "login" ? "password" : "secret") as "password" | "secret",
      placeholder: moriVaultPlaceholder(entry.key),
      envVar: moriVaultEnvVarName(entry.key),
    }));
  return { entries };
}

export function sanitizeVaultToolInput(
  name: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (name !== MORI_VAULT_REQUEST_SAVE_TOOL || !("value" in args)) return args;
  return { ...args, value: "[redacted]" };
}

export function formatVaultSaveToolResult(entry: MoriVaultEntryPublic): Record<string, unknown> {
  return {
    saved: true,
    key: entry.key,
    kind: entry.kind,
    name: entry.name,
    ...(entry.kind === "login" && entry.site ? { site: entry.site } : {}),
    ...(entry.kind === "login" && entry.username ? { username: entry.username } : {}),
    note: entry.note,
    approvalMode: entry.approvalMode,
    secretField: entry.kind === "login" ? "password" : "secret",
    placeholder: moriVaultPlaceholder(entry.key),
    envVar: moriVaultEnvVarName(entry.key),
  };
}

export function parseVaultSavePromptRequest(args: Record<string, unknown>): MoriVaultSavePromptRequest {
  const rawKey = typeof args.key === "string" ? normalizeMoriVaultKey(args.key) : "";
  if (rawKey && !isValidMoriVaultKey(rawKey)) {
    throw new Error("引用标识必须以字母开头，仅支持字母、数字、点、横线和下划线（1–64 字符）。");
  }
  const kind: MoriVaultEntryKind = args.kind === undefined
    ? "login"
    : isMoriVaultEntryKind(args.kind)
      ? args.kind
      : (() => {
          throw new Error("条目类型必须是 login 或 secret。");
        })();
  const name = String(args.name ?? "").trim();
  if (!name || name.length > MORI_VAULT_MAX_NAME_LENGTH) {
    throw new Error(`名称需要 1–${MORI_VAULT_MAX_NAME_LENGTH} 个字符。`);
  }
  const site = kind === "login" && typeof args.site === "string" ? args.site.trim() : "";
  if (site.length > MORI_VAULT_MAX_SITE_LENGTH) {
    throw new Error(`网站或应用地址不能超过 ${MORI_VAULT_MAX_SITE_LENGTH} 个字符。`);
  }
  const username = kind === "login" && typeof args.username === "string" ? args.username.trim() : "";
  if (username.length > MORI_VAULT_MAX_USERNAME_LENGTH) {
    throw new Error(`账号不能超过 ${MORI_VAULT_MAX_USERNAME_LENGTH} 个字符。`);
  }
  const note = typeof args.note === "string" ? args.note.trim() : "";
  if (note.length > MORI_VAULT_MAX_NOTE_LENGTH) {
    throw new Error(`用途备注不能超过 ${MORI_VAULT_MAX_NOTE_LENGTH} 个字符。`);
  }
  const reason = typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : undefined;
  const approvalMode = args.approvalMode === "always_allow" ? "always_allow" : "always_ask";
  return {
    ...(rawKey ? { key: rawKey } : {}),
    kind,
    name,
    site,
    username,
    note,
    ...(reason ? { reason } : {}),
    approvalMode,
  };
}

export function prepareVaultPlaceholderResolution(
  toolName: string,
  args: Record<string, unknown>,
  vault: MoriVaultStore,
): PreparedVaultResolution | undefined {
  if (hasMalformedMoriVaultPlaceholder(args)) {
    throw new Error("密码箱占位符格式无效，请使用 {{vault:<key>}}（key 以字母开头，仅含字母、数字、点、横线和下划线）。");
  }
  const keys = extractMoriVaultKeys(args);
  if (keys.length === 0) return undefined;

  if (toolName === "mori_run_project_bash") {
    throw new Error(
      "在 mori_run_project_bash 中请勿直接内联 {{vault:...}}，请传入 vaultKeys。普通 Bash 使用环境变量（如 \"$MORI_VAULT_...\"），egoBrowserNodejs 模式使用 moriVault['条目key']。",
    );
  }
  if (MORI_VAULT_BLOCKED_TOOLS.has(toolName)) {
    throw new Error(`工具 ${toolName} 不允许使用密码箱占位符，防止敏感信息泄露到对话、微信或外部存储。`);
  }

  const entries: MoriVaultEntryPublic[] = [];
  for (const key of keys) {
    const entry = vault.getPublicByKey(key);
    if (!entry) {
      throw new Error(`密码箱中未找到条目「${key}」。请先调用 mori_vault_list 核对，或调用 mori_vault_request_save 请用户录入。`);
    }
    entries.push(entry);
  }

  const approvalEntries = entries.filter((entry) => entry.approvalMode === "always_ask");

  return {
    entries,
    approvalEntries,
    resolveArgs() {
      const secretByKey = new Map<string, MoriVaultResolvedSecret>();
      for (const entry of entries) {
        const resolved = vault.getSecretByKey(entry.key);
        if (!resolved) {
          throw new Error(`密码箱条目「${entry.key}」已不存在，操作未执行。`);
        }
        secretByKey.set(entry.key, resolved);
      }
      const replaceNode = (node: unknown): unknown => {
        if (typeof node === "string") {
          return node.replace(MORI_VAULT_PLACEHOLDER_GLOBAL_PATTERN, (_match, key: string) => {
            const secret = secretByKey.get(key);
            if (!secret) throw new Error(`密码箱条目「${key}」不存在。`);
            return secret.value;
          });
        }
        if (Array.isArray(node)) return node.map(replaceNode);
        if (node && typeof node === "object") {
          return Object.fromEntries(
            Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, replaceNode(v)]),
          );
        }
        return node;
      };
      return {
        args: replaceNode(args) as Record<string, unknown>,
        secrets: [...secretByKey.values()],
      };
    },
  };
}

export function prepareVaultBashEnv(
  rawVaultKeys: unknown,
  vault: MoriVaultStore,
): PreparedVaultBashEnv | undefined {
  if (rawVaultKeys === undefined) return undefined;
  if (!Array.isArray(rawVaultKeys)) {
    throw new Error("工具参数 vaultKeys 必须是字符串数组。");
  }
  if (rawVaultKeys.length === 0) return undefined;
  if (rawVaultKeys.length > MORI_VAULT_MAX_BASH_KEYS) {
    throw new Error(`单次命令最多引用 ${MORI_VAULT_MAX_BASH_KEYS} 个密码箱条目。`);
  }

  const normalizedKeys: string[] = [];
  const seen = new Set<string>();
  for (const item of rawVaultKeys) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error("工具参数 vaultKeys 中的每个元素必须是非空字符串。");
    }
    const key = normalizeMoriVaultKey(item);
    if (!isValidMoriVaultKey(key)) {
      throw new Error(`密码箱引用标识「${key}」格式无效。`);
    }
    if (!seen.has(key)) {
      seen.add(key);
      normalizedKeys.push(key);
    }
  }

  const entries: MoriVaultEntryPublic[] = [];
  const envVars: Array<{ key: string; envVar: string; name: string }> = [];
  const seenEnvVars = new Set<string>();
  for (const key of normalizedKeys) {
    const entry = vault.getPublicByKey(key);
    if (!entry) {
      throw new Error(`密码箱中未找到条目「${key}」。请先调用 mori_vault_list 核对，或调用 mori_vault_request_save 请用户录入。`);
    }
    const envVar = moriVaultEnvVarName(entry.key);
    if (seenEnvVars.has(envVar)) {
      throw new Error(`密码箱条目「${entry.key}」对应的环境变量 ${envVar} 存在命名冲突。`);
    }
    seenEnvVars.add(envVar);
    entries.push(entry);
    envVars.push({ key: entry.key, envVar, name: entry.name });
  }

  const approvalEntries = entries.filter((entry) => entry.approvalMode === "always_ask");

  return {
    entries,
    approvalEntries,
    envVars,
    resolveEnv() {
      const env: Record<string, string> = {};
      const secrets: MoriVaultResolvedSecret[] = [];
      for (const entry of entries) {
        const resolved = vault.getSecretByKey(entry.key);
        if (!resolved) {
          throw new Error(`密码箱条目「${entry.key}」已不存在，命令未执行。`);
        }
        env[moriVaultEnvVarName(entry.key)] = resolved.value;
        secrets.push(resolved);
      }
      return { env, secrets };
    },
  };
}

// ego-browser consumes stdin as source only without -e. Keep the payload out of
// argv and remove its export before starting the CLI or any of its children.
export function prepareEgoBrowserScript(script: string, secrets: readonly MoriVaultResolvedSecret[]) {
  const values = Object.fromEntries(secrets.map(({ entry, value }) => [entry.key, value]));
  return {
    command: [
      "set -o pipefail",
      "export -n MORI_EGO_VAULT_JSON",
      `builtin printf 'const moriVault = %s;\\n%s\\n' "\${MORI_EGO_VAULT_JSON:?missing vault data}" ${shellQuoteArg(script)} | ego-browser nodejs`,
    ].join("\n"),
    env: { MORI_EGO_VAULT_JSON: JSON.stringify(values) },
  };
}

function buildRedactionVariants(secrets: readonly MoriVaultResolvedSecret[]): Array<{ needle: string; replacement: string }> {
  const variants: Array<{ needle: string; replacement: string }> = [];
  const seen = new Set<string>();
  const add = (needle: string, key: string) => {
    if (!needle || seen.has(needle)) return;
    seen.add(needle);
    variants.push({ needle, replacement: `[已隐藏:vault:${key}]` });
  };

  for (const { entry, value } of secrets) {
    if (!value) continue;
    add(value, entry.key);
    add(JSON.stringify(value).slice(1, -1), entry.key);
    const trimmed = value.trim();
    if (trimmed && trimmed !== value && trimmed.length >= 4) {
      add(trimmed, entry.key);
    }
    if (value.length >= 4) {
      try {
        const encoded = encodeURIComponent(value);
        if (encoded !== value) add(encoded, entry.key);
      } catch {
        // Ignore encoding failures for malformed surrogate pairs.
      }
    }
    if (value.length >= 6) {
      const b64 = Buffer.from(value, "utf8").toString("base64");
      add(b64, entry.key);
      const b64Url = Buffer.from(value, "utf8").toString("base64url");
      add(b64Url, entry.key);
    }
  }

  // Replace longer secrets first to avoid partial substring collisions.
  variants.sort((a, b) => b.needle.length - a.needle.length);
  return variants;
}

export function redactVaultText(text: string, secrets: readonly MoriVaultResolvedSecret[]): string {
  if (!text || secrets.length === 0) return text;
  const variants = buildRedactionVariants(secrets);
  let output = text;
  for (const { needle, replacement } of variants) {
    if (output.includes(needle)) {
      output = output.split(needle).join(replacement);
    }
  }
  return output;
}

export function redactVaultValue<T>(value: T, secrets: readonly MoriVaultResolvedSecret[]): T {
  if (secrets.length === 0) return value;
  const variants = buildRedactionVariants(secrets);
  if (variants.length === 0) return value;

  const scrub = (node: unknown): unknown => {
    if (typeof node === "string") {
      let output = node;
      for (const { needle, replacement } of variants) {
        if (output.includes(needle)) {
          output = output.split(needle).join(replacement);
        }
      }
      return output;
    }
    if (Array.isArray(node)) return node.map(scrub);
    if (node && typeof node === "object") {
      return Object.fromEntries(
        Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, scrub(v)]),
      );
    }
    return node;
  };
  return scrub(value) as T;
}
