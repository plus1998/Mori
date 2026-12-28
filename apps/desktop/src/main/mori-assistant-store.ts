import {
  cloneRecommendedAccountPolicy,
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
  validateRecommendedAccountPolicy,
} from "../shared/recommended-accounts";
import { migrateGrokConfig } from "./grok-migration";
import { assistantAgents } from "../shared/assistant-subtask";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  MORI_PET_SIZE_MAX,
  MORI_PET_SIZE_MIN,
  type MoriAssistantSettings,
  type MoriAssistantState,
} from "../shared/mori-assistant";
import { normalizeGroupPeerCollaborationSettings } from "../shared/mori-assistants";
import { isBuiltinMascotKey, WORK_AVATAR_PREFIX, WORK_AVATAR_SIZE } from "../shared/mori-avatar";
import { detectSupportedImageMimeType, readImageDimensions } from "./image-view-reader";
import { MORI_PET_ANIMATIONS } from "../shared/mori-pet";
import { DEFAULT_MORI_PET_ACTIONS } from "../shared/mori-pet-actions";

function isGitRemoteAddress(address: string): boolean {
  if (address.length > 2048 || /[\s\\\p{Cc}]/u.test(address)) return false;
  if (/^[a-z\d_.-]+@[a-z\d.-]+:[^:]+$/i.test(address)) return true;
  const url = URL.parse(address);
  return !!url && !!url.hostname && url.pathname.length > 1 && !url.password && !url.search && !url.hash &&
    ((url.protocol === "https:" && !url.username) || url.protocol === "ssh:");
}

export function parseAssistantSettings(
  value: unknown,
  baseDefaults: MoriAssistantSettings = DEFAULT_MORI_ASSISTANT_SETTINGS,
): MoriAssistantSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("助手配置无效。");
  const input = value as Record<string, unknown>;
  const defaults = baseDefaults;
  const result = { ...defaults, ...input } as MoriAssistantSettings;
  for (const key of [
    "subtasksEnabled",
    "enabled",
    "builtInBrowserEnabled",
    "autoSwitchAccounts",
    "floatingEnabled",
    "backgroundEnabled",
    "wechatEnabled",
    "computerUseEnabled",
  ] as const) {
    if (typeof result[key] !== "boolean") throw new Error(`助手配置 ${key} 必须为布尔值。`);
  }
  for (const key of ["grokVersion", "grokAccountId", "grokModel", "agyAccountId", "agyGeneration", "agyModel", "name", "instructions", "model", "providerId", "shortcut", "petKey", "workspaceGitRemote", "roleTitle", "roleDescription"] as const) {
    if (typeof result[key] !== "string") throw new Error(`助手配置 ${key} 必须为文本。`);
    result[key] = result[key].trim();
  }
  if (result.roleTitle.length > 60) throw new Error("助理角色头衔不能超过 60 个字符。");
  if (result.roleDescription.length > 500) throw new Error("助理职责说明不能超过 500 个字符。");
  if (result.routingMode !== "direct" && result.routingMode !== "triage") {
    throw new Error("助理分诊路由模式无效。");
  }
  if (result.projectScopeMode !== "all" && result.projectScopeMode !== "allowlist") {
    throw new Error("助理项目范围模式无效。");
  }
  if (result.accountMode !== "recommended" && result.accountMode !== "manual") {
    throw new Error("助手账号选择模式无效。");
  }
  const recommendedValidation = validateRecommendedAccountPolicy(
    result.recommendedAccounts ?? DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
    "recommendedAccounts",
  );
  if (result.accountMode === "recommended") {
    if (!recommendedValidation.ok) throw new Error(recommendedValidation.error);
    result.recommendedAccounts = recommendedValidation.value;
  } else {
    result.recommendedAccounts = recommendedValidation.ok
      ? recommendedValidation.value
      : cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY);
  }
  if(!Array.isArray(result.subtaskProfiles) || typeof result.defaultSubtaskProfile!=="string") throw new Error("分身配置格式无效。");
  const names=new Set<string>();
  result.subtaskProfiles=result.subtaskProfiles.map(profile=>{
    if(!profile || !assistantAgents.includes(profile.agent) || typeof profile.name!=="string" ||
      !/^[\p{L}\p{N} _-]{1,48}$/u.test(profile.name) || !profile.name.trim() || names.has(profile.name.trim()))
      throw new Error("分身配置需提供唯一名称、Agent 和模型。");
    const isRecommended = profile.accountMode === "recommended" || profile.modelSource === "recommended";
    if (isRecommended) {
      const checked = validateRecommendedAccountPolicy(
        profile.recommendedAccounts ?? DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
        `subtaskProfiles[${profile.name}].recommendedAccounts`,
      );
      if (!checked.ok) throw new Error(checked.error);
      const firstProvider = checked.value.providers[0]!.provider;
      names.add(profile.name.trim());
      return {
        name: profile.name.trim(),
        agent: firstProvider,
        model: typeof profile.model === "string" ? profile.model.trim() : "",
        modelSource: "recommended" as const,
        accountMode: "recommended" as const,
        recommendedAccounts: checked.value,
      };
    }
    if (typeof profile.model!=="string" || !profile.model.trim() || profile.model.length>160)
      throw new Error("分身配置需提供唯一名称、Agent 和模型。");
    const base={name:profile.name.trim(),agent:profile.agent,model:profile.model.trim(),accountMode:"manual" as const};
    names.add(base.name);
    const nonempty=(s:unknown):s is string=>typeof s==="string" && !!s.trim() && s.length<=256;
    if(profile.agent==="grok" || profile.agent==="antigravity"){
      if(profile.modelSource!=="acp" || !nonempty(profile.accountId) || !nonempty(profile.generation))
        throw new Error("请选择分身的 ACP 账号。");
      return {...base,modelSource:"acp" as const,accountId:profile.accountId,generation:profile.generation};
    }
    if(profile.agent==="codex" && profile.modelSource==="chatgpt" && nonempty(profile.accountId))
      return {...base,modelSource:"chatgpt" as const,accountId:profile.accountId};
    if(profile.modelSource!=="custom" || !nonempty(profile.providerId))throw new Error("请选择分身的模型来源。");
    return {...base,modelSource:"custom" as const,providerId:profile.providerId};
  });
  if(result.defaultSubtaskProfile && !names.has(result.defaultSubtaskProfile))throw new Error("默认分身配置已不存在。");
  if (!Number.isInteger(result.subtaskLimit) || result.subtaskLimit < 1 || result.subtaskLimit > 8)
    throw new Error("并行分身数量应为 1 到 8 的整数。");
  if (!assistantAgents.includes(result.agent) || (result.subtaskAgent !== "inherit" && !assistantAgents.includes(result.subtaskAgent)))
    throw new Error("该 Agent 尚未完成助理运行时验证。");
  if (result.accountMode === "manual") {
    if ((result.agent === "antigravity" || result.subtaskAgent === "antigravity") &&
        (!result.agyAccountId || !result.agyGeneration || !result.agyModel))
      throw new Error("请选择 Antigravity 账号与模型。");
    if ((result.agent === "grok" || result.subtaskAgent === "grok") &&
        (!result.grokAccountId || !result.grokVersion || !result.grokModel))
      throw new Error("请选择 Grok 账号与模型。");
  }
  result.groupPeerCollaboration = normalizeGroupPeerCollaborationSettings(result.groupPeerCollaboration);
  if (result.workspaceGitRemote && !isGitRemoteAddress(result.workspaceGitRemote))
    throw new Error("请输入 HTTPS 或 SSH Git 仓库地址，登录凭据请使用本机 Git 配置。");
  if (!result.name || result.name.length > 60) throw new Error("助手名称需要 1–60 个字符。");
  if (result.accountMode === "manual") {
    if (!result.model || result.model.length > 160) throw new Error("请选择助手模型。");
  } else if (result.model.length > 160) {
    throw new Error("助手模型名称过长。");
  }
  if (result.modelSource !== "chatgpt" && result.modelSource !== "custom")
    throw new Error("助手模型来源无效。");
  if (result.accountMode === "manual" && result.enabled && result.modelSource === "custom" && !result.providerId)
    throw new Error("启用助手前请选择自定义模型服务商。");
  if (result.petKey && !/^(codex|codex-home|mori):[^/\\]+$/.test(result.petKey))
    throw new Error("宠物标识无效。");
  if (typeof result.avatar === "string") {
    if (isBuiltinMascotKey(result.avatar)) {
      // Built-in gaze-tracking mascot ("builtin:bud" | "builtin:acorn")
    } else {
      // Only the fixed-size canvas PNG produced by the work avatar picker is allowed over IPC.
      if (result.avatar.length > 100_000 || !result.avatar.startsWith(WORK_AVATAR_PREFIX))
        throw new Error("助手头像设置无效。");
      const encoded = result.avatar.slice(WORK_AVATAR_PREFIX.length);
      const bytes = Buffer.from(encoded, "base64");
      const dimensions = readImageDimensions(bytes, "image/png");
      if (encoded !== bytes.toString("base64") || detectSupportedImageMimeType(bytes) !== "image/png" ||
        dimensions?.width !== WORK_AVATAR_SIZE || dimensions.height !== WORK_AVATAR_SIZE ||
        bytes.toString("ascii", 12, 16) !== "IHDR" || !bytes.includes("IDAT") ||
        !bytes.subarray(-12).equals(Buffer.from("0000000049454e44ae426082", "hex")))
        throw new Error("助手头像设置无效。");
    }
  } else if (result.avatar !== null) {
    const avatar = result.avatar;
    if (!avatar || typeof avatar !== "object" || Array.isArray(avatar) ||
      typeof avatar.petKey !== "string" ||
      (avatar.petKey !== "builtin:mori" && !/^(codex|codex-home|mori):[^/\\]+$/.test(avatar.petKey)) ||
      typeof avatar.animation !== "string" || !Object.hasOwn(MORI_PET_ANIMATIONS, avatar.animation) ||
      !Number.isInteger(avatar.frame) || avatar.frame < 0 ||
      avatar.frame >= MORI_PET_ANIMATIONS[avatar.animation].durations.length ||
      !Number.isFinite(avatar.zoom) || avatar.zoom < 1 || avatar.zoom > 2.5)
      throw new Error("助手头像设置无效。");
    result.avatar = { petKey: avatar.petKey, animation: avatar.animation, frame: avatar.frame, zoom: avatar.zoom };
  }
  if (!result.petSizes || typeof result.petSizes !== "object" || Array.isArray(result.petSizes))
    throw new Error("宠物大小设置无效。");
  for (const [key, size] of Object.entries(result.petSizes)) {
    if (
      (key !== "builtin:mori" && !/^(codex|codex-home|mori):[^/\\]+$/.test(key)) ||
      !Number.isInteger(size) ||
      size < MORI_PET_SIZE_MIN ||
      size > MORI_PET_SIZE_MAX
    )
      throw new Error("宠物大小设置无效。");
  }
  if (!result.petActions || typeof result.petActions !== "object" || Array.isArray(result.petActions))
    throw new Error("宠物动作设置无效。");
  for (const [key, actions] of Object.entries(result.petActions)) {
    if (
      (key !== "builtin:mori" && !/^(codex|codex-home|mori):[^/\\]+$/.test(key)) ||
      !actions ||
      typeof actions !== "object" ||
      Array.isArray(actions)
    )
      throw new Error("宠物动作设置无效。");
    for (const [state, action] of Object.entries(actions)) {
      if (
        !Object.hasOwn(DEFAULT_MORI_PET_ACTIONS, state) ||
        typeof action !== "string" ||
        !(Object.hasOwn(MORI_PET_ANIMATIONS, action) || (state === "looking" && action === "look"))
      )
        throw new Error("宠物动作设置无效。");
    }
  }
  if (result.instructions.length > 20_000) throw new Error("助手指令不能超过 20000 个字符。");
  if (!["off", "low", "medium", "high", "xhigh", "max"].includes(result.reasoningEffort)) throw new Error("助手思考强度无效。");
  if (
    !Array.isArray(result.accountIds) ||
    result.accountIds.some((id) => typeof id !== "string" || !id.trim())
  )
    throw new Error("助手账号列表无效。");
  result.accountIds = [...new Set(result.accountIds)];
  if (!Array.isArray(result.mcpServerIds) || result.mcpServerIds.some(id => typeof id !== "string" || !id.trim()))
    throw new Error("助手 MCP 列表无效。");
  result.mcpServerIds = [...new Set(result.mcpServerIds.map(id => id.trim()))];
  if (!result.mcpApprovalModes || typeof result.mcpApprovalModes !== "object" || Array.isArray(result.mcpApprovalModes))
    throw new Error("助手 MCP 调用权限无效。");
  for (const [id, mode] of Object.entries(result.mcpApprovalModes)) {
    if (!id.trim() || (mode !== "always_ask" && mode !== "always_allow"))
      throw new Error("助手 MCP 调用权限无效。");
  }
  result.mcpApprovalModes = Object.fromEntries(
    Object.entries(result.mcpApprovalModes).filter(([id]) => result.mcpServerIds.includes(id)),
  );
  if (result.vaultWriteApprovalMode !== "always_ask" && result.vaultWriteApprovalMode !== "always_allow")
    throw new Error("助手密码箱写入权限无效。");
  if (!Array.isArray(result.skillKeys) || result.skillKeys.some(key => typeof key !== "string" || !key.trim()))
    throw new Error("助手 Skills 列表无效。");
  result.skillKeys = [...new Set(result.skillKeys.map(key => key.trim()))];
  // Return only known fields. Secrets and runtime state never enter exported settings.
  return Object.fromEntries(
    Object.keys(defaults).map((key) => [key, result[key as keyof MoriAssistantSettings]]),
  ) as unknown as MoriAssistantSettings;
}

/** Small local state only. All conversation content stays in Conversation V2. */
export class MoriAssistantStore {
  state: MoriAssistantState = {
    version: 1,
    settings: { ...DEFAULT_MORI_ASSISTANT_SETTINGS, accountIds: [], mcpServerIds: [], mcpApprovalModes: {}, skillKeys: [] },
    sessions: [],
    draft: "",
    taskIds: [],
    sourceByMessage: {},
  };
  private writes: Promise<void> = Promise.resolve();
  private readonly defaultSettings: MoriAssistantSettings;
  constructor(
    readonly filePath: string,
    defaultSettings?: MoriAssistantSettings,
  ) {
    this.defaultSettings = defaultSettings
      ? parseAssistantSettings(defaultSettings)
      : {
          ...DEFAULT_MORI_ASSISTANT_SETTINGS,
          accountIds: [],
          mcpServerIds: [],
          mcpApprovalModes: {},
          skillKeys: [],
        };
    this.state = {
      version: 1,
      settings: {
        ...this.defaultSettings,
        accountIds: [...this.defaultSettings.accountIds],
        mcpServerIds: [...this.defaultSettings.mcpServerIds],
        mcpApprovalModes: { ...this.defaultSettings.mcpApprovalModes },
        skillKeys: [...this.defaultSettings.skillKeys],
        petSizes: { ...this.defaultSettings.petSizes },
        petActions: { ...this.defaultSettings.petActions },
        groupPeerCollaboration: { ...this.defaultSettings.groupPeerCollaboration },
      },
      sessions: [],
      draft: "",
      taskIds: [],
      sourceByMessage: {},
    };
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const value = JSON.parse(raw) as MoriAssistantState;
    const migrated = migrateGrokConfig(value);
    if (
      value.version !== 1 ||
      !Array.isArray(value.sessions) ||
      !Array.isArray(value.taskIds) ||
      typeof value.draft !== "string" ||
      !value.sourceByMessage
    )
      throw new Error("助手状态文件无效，原文件已保留。");
    if (value.wechatCompletionReceipts !== undefined &&
      (!value.wechatCompletionReceipts || typeof value.wechatCompletionReceipts !== "object" ||
        Array.isArray(value.wechatCompletionReceipts) || Object.values(value.wechatCompletionReceipts).some(id => typeof id !== "string")))
      throw new Error("微信完工通知回执无效，原文件已保留。");
    if (value.imSessionByKey !== undefined &&
      (!value.imSessionByKey || typeof value.imSessionByKey !== "object" ||
        Array.isArray(value.imSessionByKey) || Object.values(value.imSessionByKey).some(id => typeof id !== "string")))
      throw new Error("IM 独立会话映射无效，原文件已保留。");
    const legacySettings =
      value.settings && typeof value.settings === "object" && !Array.isArray(value.settings) &&
      !Object.hasOwn(value.settings, "accountMode")
        ? { ...this.defaultSettings, accountMode: "manual" as const }
        : this.defaultSettings;
    this.state = { ...value, settings: parseAssistantSettings(value.settings, legacySettings) };
    // Older versions exposed a task project preference. Mori's own workspace is managed locally.
    if (migrated || !Object.hasOwn(value.settings, "agent") || Object.hasOwn(value.settings, "defaultProject")) await this.save();
  }

  save(): Promise<void> {
    const content = JSON.stringify(this.state, null, 2);
    const write = this.writes.then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const temp = `${this.filePath}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, content, { mode: 0o600 });
        await fs.rename(temp, this.filePath);
      } finally {
        await fs.rm(temp, { force: true });
      }
    });
    this.writes = write.catch(() => {});
    return write;
  }
}
