# Mori IM 接线员 M1 ~ M2 详细技术设计

> 关联总体规划：[mori-im-operator-plan.md](file:///Users/plus/Desktop/workspace/ai/eco-coding/docs/mori-im-operator-plan.md)（v1.4）  
> 关联 M0 实测报告：[mori-feishu-m0-probe.md](file:///Users/plus/Desktop/workspace/ai/eco-coding/docs/mori-feishu-m0-probe.md)  
> 覆盖范围：**M1（平台抽象层 + 飞书/微信接入 + 基础排查 UI）** 与 **M2（必配第一关分诊 + 策略热更新/Replay Diff + 第二关隔离改造 + 派发闭环修复 + 全链路追踪 UI）**

---

## 1. 模块边界与代码落点

### 1.1 新增与修改文件清单

```text
apps/desktop/
├── package.json                                    # 新增 @larksuiteoapi/node-sdk，build:main 加 --external @larksuiteoapi/node-sdk
├── scripts/verify-main-bundle.mjs                  # 校验 @larksuiteoapi/node-sdk 保持 external 不被内联进主 bundle
└── src/
    ├── shared/
    │   ├── im-channel.ts                           # IMChannelCapabilities, ChannelAddress, NormalizedInboundMessage, NormalizedCardAction
    │   ├── im-operator.ts                          # Principal, ProjectProfile, OperatorPolicyBundle, TriageState/Decision, DispatchJob, DecisionTrace, IPC channels
    │   └── im-operator-policy-validator.ts         # 纯函数：校验提示词模板必需占位符、枚举完整性、阈值范围（前后端共用）
    ├── main/
    │   ├── operator-store.ts                       # node:sqlite (DatabaseSync) 持久化：channels/principals/projects/policies/inbox/outbox/triage_runs/dispatch_jobs/traces
    │   ├── operator-fts-tokenizer.ts               # Intl.Segmenter("zh-CN") + CJK bigram 零依赖中文分词工具
    │   ├── im-channel-registry.ts                  # 管理所有 IMChannelAdapter（Feishu / WeChat / 未来扩展），统一事件入口与出站能力路由
    │   ├── feishu-im-adapter.ts                    # @larksuiteoapi/node-sdk@1.77.0 实现：自定义脱敏 logger、WSClient(pingTimeout:30s)、powerMonitor resume、外部群成员拉取
    │   ├── wechat-im-adapter.ts                    # 包装既有 MoriAssistantWechat，统一接入 IMChannelAdapter 作为 Owner 个人联系方式
    │   ├── operator-inbound-coordinator.ts         # Stage 0 去重落盘 -> Stage 1 短路 -> 防抖合批 -> P0~P3 优先级队列(Owner保留槽位) -> 非主人令牌桶 -> 休眠积压汇总
    │   ├── operator-triage-engine.ts               # 第一关必配分诊引擎：复用 resolveApprovalModelRoute，支持 SystemOne(Jev) + 普通 LLM 统一契约 + Dry-Run / Replay Diff
    │   ├── system-one-request.ts                   # 扩展支持 noul 题型 (SystemOneNoulAnswer + parseSystemOneNoulAnswer)
    │   ├── operator-dispatch-service.ts            # DispatchJob 生命周期、Owner 高置信直派短路、Git Worktree 自动隔离、bashReviewMode:allow_all、全终态回调
    │   ├── operator-host.ts                        # 组合上述模块，向 Electron 注册 mori-operator:* IPC 与主进程生命周期管理
    │   ├── mori-assistant-service.ts               # 改造：拆分主人/非主人隔离运行时池；mori_send_to_task 接入 DispatchJob；taskChanged 支持全终态；mori_list_threads 支持过滤与摘要
    │   └── index.ts                                # 初始化 OperatorHost，接入 powerMonitor.on("resume") 与既有 MoriAssistantHost
    ├── preload/
    │   └── index.ts                                # 暴露 window.eco.operator.* 类型安全桥接方法
    └── renderer/
        ├── MoriOperatorInspector.tsx               # 桌面端 5 大开发排查与热调控制台（提示词/热编辑/Replay Diff、项目描述、成员列表、消息流、决策追踪）
        ├── MoriOperatorFeishuSettings.tsx          # 飞书企业应用配置（App ID / write-only App Secret / 测试连接 / 成员同步状态 / 第一关必配模型选择）
        └── MoriAssistant.tsx                       # 在 Mori 助手主视图与设置页挂载接线员控制台入口与通道配置
```

### 1.2 打包与安全边界（M0 实测约束）

1. **`@larksuiteoapi/node-sdk` 外部化**：因其 `es/index.js` 为 6.2 MB 且包含 `protobufjs`/`axios`/`ws`，在 `apps/desktop/package.json` 的 `build:main` 中增加 `--external @larksuiteoapi/node-sdk`，并在 `verify-main-bundle.mjs` 断言其未被内联。
2. **凭据加密与脱敏**：
   * 飞书 `appSecret` 使用 Mori 既有的 `secretCodec`（Electron `safeStorage`）加密存入 `im_channels.secret_ciphertext`，IPC 始终 **write-only**，绝不向渲染进程返回明文；
   * `FeishuIMAdapter` **强制注入自定义脱敏 `logger`**（绝不使用 SDK `defaultLogger`），防止 Axios 异常把 `app_secret` 打进日志。

---

## 2. SQLite 数据模型设计（`mori-operator.sqlite`）

遵循 Mori 既有 `SchedulingStore` / `AsrSettingsStore` 约定：使用 Node 内置 `node:sqlite`（`DatabaseSync`），开启 `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;`。

### 2.1 表结构 DDL（M1 ~ M2 全量）

```sql
-- 1. IM 通道配置表（平台无关，飞书/微信/未来平台统一管理）
CREATE TABLE IF NOT EXISTS im_channels (
  id TEXT PRIMARY KEY,                       -- 如 'feishu:default' | 'wechat:default'
  platform TEXT NOT NULL,                    -- 'feishu' | 'wechat' | ...
  display_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL,                 -- 非敏感配置（如 feishu.appId, domain, groupRequireMention 等）
  secret_ciphertext TEXT,                    -- 经 safeStorage/secretCodec 加密的敏感凭据 JSON（如 appSecret）
  capabilities_json TEXT NOT NULL,           -- IMChannelCapabilities 快照
  status TEXT NOT NULL DEFAULT 'disconnected',
  last_error TEXT,
  last_connected_at TEXT,
  updated_at TEXT NOT NULL
);

-- 2. 统一身份主体表（Owner 固定 id = 'owner'）
CREATE TABLE IF NOT EXISTS principals (
  id TEXT PRIMARY KEY,                       -- 'owner' 或 'prn_<uuid>'
  role TEXT NOT NULL,                        -- 'owner' | 'trusted' | 'colleague' | 'guest'
  display_name TEXT NOT NULL,                -- 主人备注优先，其次平台真实姓名，缺失时为 ''
  note TEXT NOT NULL DEFAULT '',             -- 主人对这个人的关系备注（owner_only）
  allowed_projects_json TEXT NOT NULL DEFAULT '[]',   -- 授权可访问/查询的项目绝对路径数组
  allowed_doc_scopes_json TEXT NOT NULL DEFAULT '[]', -- 额外授权文档域
  auto_deliver_reply INTEGER NOT NULL DEFAULT 0,      -- 1 = 对此人交付免外发草稿复核
  rate_limit_rpm INTEGER,                    -- 可选单人每分钟分诊上限覆盖
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 3. 平台账号映射表（同一个 Principal 可绑定多个平台账号，如 Owner 同时绑定微信+飞书）
CREATE TABLE IF NOT EXISTS principal_identities (
  channel_id TEXT NOT NULL,                  -- 关联 im_channels.id
  platform TEXT NOT NULL,
  platform_user_id TEXT NOT NULL,            -- 飞书 open_id / 微信 userId
  union_id TEXT,                             -- 飞书 union_id（跨应用识别）
  tenant_key TEXT,                           -- 飞书 tenant_key（精确区分本主体 vs 外部租户）
  is_external_tenant INTEGER NOT NULL DEFAULT 0,
  raw_name TEXT NOT NULL DEFAULT '',         -- 从共同外部群或通讯录拉取的原始姓名
  avatar_url TEXT,
  department_label TEXT,                     -- 部门名或来源群名称摘要
  source_chats_json TEXT NOT NULL DEFAULT '[]', -- 发现该成员的共同群 chat_id 列表
  name_missing_reason TEXT,                  -- 如 'missing_user_base_scope' | 'external_dm_no_shared_chat'
  principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (channel_id, platform_user_id)
);
CREATE INDEX IF NOT EXISTS idx_principal_identities_principal ON principal_identities(principal_id);

-- 4. 项目画像与路由元数据表（与桌面端已导入项目列表按 project_path 对齐）
CREATE TABLE IF NOT EXISTS project_profiles (
  project_path TEXT PRIMARY KEY,             -- 规范化绝对路径
  display_name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',   -- 业务别名数组，如 ["Mori", "桌面端", "客户端"]
  description TEXT NOT NULL DEFAULT '',      -- 职责描述（喂给第一关分诊的核心字段）
  tech_stack TEXT NOT NULL DEFAULT '',       -- 如 "Electron + Bun + React + SQLite"
  default_branch TEXT NOT NULL DEFAULT '',
  default_core_kind TEXT,                    -- 'claude' | 'codex' | 'pi' | 'acp'
  default_provider_id TEXT,
  default_model_id TEXT,
  bound_chat_ids_json TEXT NOT NULL DEFAULT '[]', -- 默认绑定到本项目的群 chat_id
  use_worktree_for_im INTEGER NOT NULL DEFAULT 1, -- IM 写代码任务默认是否自动用 Git Worktree 隔离
  enabled_for_operator INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- 5. 热更新决策策略版本表（支持草稿、发布与一键回滚）
CREATE TABLE IF NOT EXISTS operator_policy_revisions (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL,                      -- 'draft' | 'published' | 'archived'
  bundle_json TEXT NOT NULL,                 -- OperatorPolicyBundle JSON
  change_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_policy_status ON operator_policy_revisions(status, revision DESC);

-- 6. 入站原始事件幂等去重表（Stage 0 同步落盘）
CREATE TABLE IF NOT EXISTS im_inbound_events (
  id TEXT PRIMARY KEY,                       -- 内部事件 ID 'iev_<uuid>'
  channel_id TEXT NOT NULL,
  platform_event_id TEXT NOT NULL,           -- 飞书 event_id 或 message_id
  platform_message_id TEXT NOT NULL,
  chat_type TEXT NOT NULL,                   -- 'direct' | 'group'
  chat_id TEXT NOT NULL,
  thread_key TEXT NOT NULL,                  -- 飞书 root_id || message_id；微信为 'dm'
  reply_to_message_id TEXT,
  sender_platform_id TEXT NOT NULL,
  principal_id TEXT,
  mentioned_bot INTEGER NOT NULL DEFAULT 0,
  text_content TEXT NOT NULL DEFAULT '',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  raw_meta_json TEXT NOT NULL DEFAULT '{}',  -- 脱敏元信息（tenant_key, message_type, create_time）
  ingest_status TEXT NOT NULL,               -- 'accepted' | 'ignored_no_mention' | 'ignored_self' | 'rate_limited' | 'backlog_held'
  batch_id TEXT,                             -- 防抖合批后归属的 batch_id
  received_at TEXT NOT NULL,
  UNIQUE(channel_id, platform_event_id)
);
CREATE INDEX IF NOT EXISTS idx_inbound_recent ON im_inbound_events(received_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbound_batch ON im_inbound_events(batch_id);

-- 7. 防抖合批后的消息批次表（一条/多条连发消息合并为一个处理单元）
CREATE TABLE IF NOT EXISTS im_message_batches (
  id TEXT PRIMARY KEY,                       -- 'bat_<uuid>'
  channel_id TEXT NOT NULL,
  chat_type TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  thread_key TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  priority INTEGER NOT NULL,                 -- 0=P0, 1=P1(Owner), 2=P2, 3=P3
  combined_text TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  event_ids_json TEXT NOT NULL,              -- 包含的 im_inbound_events.id 列表
  status TEXT NOT NULL,                      -- 'debouncing' | 'queued' | 'triaging' | 'operating' | 'dispatched' | 'replied' | 'awaiting_owner' | 'ignored' | 'failed'
  policy_revision INTEGER,
  triage_run_id TEXT,
  dispatch_job_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_batches_recent ON im_message_batches(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_batches_lane ON im_message_batches(channel_id, chat_id, thread_key, status);

-- 8. 第一关分诊完整白盒记录表（同时承载线上分诊与 Dry-Run / Replay 试测）
CREATE TABLE IF NOT EXISTS triage_runs (
  id TEXT PRIMARY KEY,                       -- 'trg_<uuid>'
  batch_id TEXT,                             -- 线上分诊关联 batch；纯手动 Dry-Run 可为空
  is_dry_run INTEGER NOT NULL DEFAULT 0,
  replay_of_triage_id TEXT,                  -- 若是草稿重放，指向原线上 triage_run_id
  policy_revision INTEGER NOT NULL,
  backend TEXT NOT NULL,                     -- 'system_one' | 'llm'
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  state_json TEXT NOT NULL,                  -- 喂给第一关的结构化 TriageState（排查面板 1 结构化视图）
  rendered_prompt_json TEXT NOT NULL,        -- 实际发出的原始请求体（LLM: system/user/schema；SystemOne: state/questions；无凭据）
  raw_response_text TEXT,                    -- 模型原始返回正文
  decision_json TEXT,                        -- 解析后的标准 TriageDecision（含概率/confidence/rationale）
  gate_outcome TEXT NOT NULL,                -- 'direct_answer' | 'fast_dispatch_owner' | 'to_operator' | 'ask_project_picker' | 'clarify' | 'drop_ignore' | 'block_injection' | 'error'
  gate_reason TEXT NOT NULL DEFAULT '',
  token_usage_json TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_triage_batch ON triage_runs(batch_id, created_at DESC);

-- 9. 端到端决策流程追踪明细表（排查面板 5 的时间线数据源）
CREATE TABLE IF NOT EXISTS decision_trace_steps (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  seq INTEGER NOT NULL,                      -- 同一 batch 内递增序号
  stage TEXT NOT NULL,                       -- 'stage0_ingest' | 'stage1_identity_rule' | 'context_assemble' | 'gate1_triage' | 'gate2_operator' | 'dispatch' | 'agent_exec' | 'outbox'
  status TEXT NOT NULL,                      -- 'ok' | 'skipped' | 'blocked' | 'waiting' | 'error'
  summary TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  duration_ms INTEGER,
  error TEXT,
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trace_batch ON decision_trace_steps(batch_id, seq ASC);

-- 10. 派发单持久化表（替代旧 taskOrigins，按单次派发粒度追踪，M2 修复核心缺口）
CREATE TABLE IF NOT EXISTS dispatch_jobs (
  id TEXT PRIMARY KEY,                       -- 'dsp_<uuid>'
  batch_id TEXT,
  request_card_id TEXT,                      -- M3 关联需求卡，M2 允许为 NULL
  todo_id TEXT,                              -- 关联 ProjectTodo ID（可选）
  principal_id TEXT NOT NULL,                -- 原始需求提出人
  approved_by_principal_id TEXT NOT NULL,    -- 放行人（Owner 直派即 'owner'）
  origin_channel_id TEXT NOT NULL,
  origin_address_json TEXT NOT NULL,         -- ChannelAddress（决定结果回传到哪条消息/话题）
  status_card_message_id TEXT,               -- 飞书进度卡片 message_id（用于原地 patch）
  project_path TEXT NOT NULL,
  thread_id TEXT,                            -- 绑定的工作会话 ID（排队未启动前可为空）
  target_turn_id TEXT,                       -- 精确绑定本次派发对应的 runId/userMessageId
  worktree_path TEXT,                        -- 若启用 Git Worktree 隔离，记录实际工作目录
  mode TEXT NOT NULL,                        -- 'readonly' | 'execute'
  auto_deliver_reply INTEGER NOT NULL DEFAULT 1,
  prompt_brief TEXT NOT NULL,
  status TEXT NOT NULL,                      -- 'queued' | 'starting' | 'running' | 'waiting_owner' | 'awaiting_reply_review' | 'completed' | 'failed' | 'cancelled'
  progress_text TEXT,
  result_summary TEXT,
  error_diagnostics_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_dispatch_thread ON dispatch_jobs(thread_id, status);
CREATE INDEX IF NOT EXISTS idx_dispatch_status ON dispatch_jobs(status, created_at ASC);

-- 11. 持久化出站队列（抗飞书 QPS 限流 + 卡片更新 1~2s Latest-Wins 合并）
CREATE TABLE IF NOT EXISTS im_outbox (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  coalesce_key TEXT,                         -- 如 'card_patch:<message_id>'，相同 key 未发送项直接覆盖为最新内容
  op_type TEXT NOT NULL,                     -- 'reaction' | 'send_message' | 'send_card' | 'patch_card'
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,                      -- 'pending' | 'sending' | 'sent' | 'failed'
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_due ON im_outbox(status, next_attempt_at ASC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_outbox_coalesce ON im_outbox(channel_id, coalesce_key) WHERE status = 'pending' AND coalesce_key IS NOT NULL;
```

---

## 3. 核心 TypeScript 接口契约

### 3.1 平台无关 IM 通道契约（`apps/desktop/src/shared/im-channel.ts`）

```ts
export type IMPlatform = "feishu" | "wechat"; // 后续扩展 "dingtalk" | "wecom" | "slack"

export interface IMChannelCapabilities {
  reactions: boolean;
  typingIndicator: boolean;
  threads: boolean;
  interactiveCards: boolean;
  cardUpdateInPlace: boolean;
  groupChat: boolean;
  mentions: boolean;
  directMessageByUser: boolean;
  userDirectory: boolean;
  sharedChatMembers: boolean;   // M0 实测核心能力：从共同外部群拉取成员姓名与 tenant_key
  richAttachments: boolean;
}

export interface ChannelAddress {
  channelId: string;
  platform: IMPlatform;
  chatType: "direct" | "group";
  chatId: string;
  /** 飞书为 root_id || message_id；微信固定 "dm" */
  threadKey: string;
  replyToMessageId?: string;
}

export interface NormalizedInboundAttachment {
  kind: "image" | "file" | "audio" | "unsupported";
  platformFileKey?: string;
  fileName?: string;
  mimeType?: string;
  localPath?: string;           // 下载落盘后的本机临时路径
  unsupportedReason?: string;
}

export interface NormalizedInboundMessage {
  channelId: string;
  platform: IMPlatform;
  platformEventId: string;
  platformMessageId: string;
  address: ChannelAddress;
  senderPlatformId: string;
  senderTenantKey?: string;
  mentionedBot: boolean;
  text: string;
  attachments: NormalizedInboundAttachment[];
  occurredAt: string;
  rawMeta: Record<string, unknown>;
}

export interface NormalizedCardAction {
  channelId: string;
  platform: IMPlatform;
  operatorPlatformId: string;
  cardMessageId: string;
  chatId: string;
  actionName: string;           // 如 'approve_direct' | 'approve_review' | 'reject' | 'pick_project' | 'cancel_dispatch'
  value: Record<string, unknown>;
  occurredAt: string;
}

export interface OutboundCardSpec {
  title: string;
  tone: "blue" | "green" | "orange" | "red" | "grey";
  markdownBody: string;
  buttons?: Array<{
    label: string;
    style: "primary" | "default" | "danger";
    actionName: string;
    value: Record<string, unknown>;
  }>;
}

export interface SyncedChannelMember {
  platformUserId: string;
  unionId?: string;
  tenantKey?: string;
  isExternalTenant: boolean;
  rawName: string;
  avatarUrl?: string;
  departmentLabel?: string;
  sourceChatIds: string[];
  nameMissingReason?: "missing_user_base_scope" | "external_dm_no_shared_chat";
}

export interface IMChannelAdapter {
  readonly id: string;
  readonly platform: IMPlatform;
  readonly capabilities: IMChannelCapabilities;

  start(handlers: {
    onMessage(msg: NormalizedInboundMessage): Promise<void>;
    onCardAction?(action: NormalizedCardAction): Promise<{ toast?: { type: "info" | "success" | "warning" | "error"; content: string } }>;
    onStatusChanged(status: ChannelRuntimeStatus): void;
  }): Promise<void>;

  stop(): Promise<void>;
  onSystemResume?(): Promise<void>; // 联动 Electron powerMonitor.on("resume")
  getStatus(): ChannelRuntimeStatus;

  /** 能力受限操作在 capabilities 对应项为 false 时必须显式抛不支持错误，不静默吞掉 */
  addReaction?(messageId: string, emoji: "eyes" | "ok" | "done"): Promise<void>;
  sendText(address: ChannelAddress, text: string, opts?: { replyInThread?: boolean }): Promise<{ messageId: string }>;
  sendCard?(address: ChannelAddress, card: OutboundCardSpec, opts?: { replyInThread?: boolean }): Promise<{ messageId: string }>;
  patchCard?(cardMessageId: string, card: OutboundCardSpec): Promise<void>;
  sendDirectToUser?(platformUserId: string, payload: { text?: string; card?: OutboundCardSpec }): Promise<{ messageId: string }>;
  syncMembers?(): Promise<{
    members: SyncedChannelMember[];
    warnings: string[]; // 如明确暴露缺少 contact:user.base:readonly
  }>;
}
```

### 3.2 `FeishuIMAdapter` 关键实现细节（直接兑现 M0 全部实测发现）

1. **防密钥泄漏 Logger**：构造 `Lark.Client` 与 `Lark.WSClient` 时传入脱敏 logger，只打印错误码/HTTP 状态与事件名，严禁序列化 `AxiosError.config.data`。
2. **休眠不假死**：
   * `WSClient` 固定传 `wsConfig: { pingTimeout: 30 }`（秒）、`handshakeTimeoutMs: 15_000`（毫秒）、`agent`（解析自 Mori 系统代理）；
   * `onSystemResume()` 在 Electron 唤醒后检查 `wsClient.getConnectionStatus().state`，若非 `"connected"` 立即重建长连接，并标记一次 `resumedAt` 供 `InboundCoordinator` 触发离线积压汇总保护。
3. **3 秒超时防线**：
   * `im.message.receive_v1` 回调里只做 **Stage 0 同步写 `im_inbound_events` 去重**，立即 `return`（耗时 `< 20ms`），异步唤醒防抖合批器；
   * `card.action.trigger` 回调里做幂等状态校验后立刻返回 `{ toast }`，耗时动作与 `im.v1.message.patch` 全部走异步 `im_outbox`。
4. **双源成员拉取（适配外部群 + 小主体现实）**：
   * 第一主力：`im.v1.chat.list` → 逐群调 `im.v1.chatMembers.get({ member_id_type: "open_id" })`，直接提取外部群成员真实姓名、`open_id`、`tenant_key` 与来源群名；
   * 第二补充：先调 `contact.v3.scope.list`，再仅对返回的授权 `department_ids` / `user_ids` 拉取详情（绝不硬编码查 `department_id="0"` 撞 `40004`）；若返回的 `user` 有 `open_id` 但 `name` 为空，写入 `nameMissingReason = "missing_user_base_scope"` 并在 `warnings` 明确提示。

### 3.3 第一关分诊与热更新策略契约（`apps/desktop/src/shared/im-operator.ts`）

```ts
export type TriageWorkScope =
  | "operator_direct"          // 记忆/本地知识/状态即可直答
  | "project_agent_readonly"   // 需读项目实时代码/Git/日志，不改文件
  | "project_agent_mutate"     // 需改代码、跑命令或工程交付
  | "mori_personal_tool"       // Mori 助手本机能力（浏览器/电脑操控/密码箱/账号/定时）
  | "doc_ingest"               // 用户主动发来外部文档链接要求收录或更新
  | "ignore";                  // 群无关闲聊/噪音

export interface TriageState {
  policyRevision: number;
  channel: { platform: IMPlatform; chatType: "direct" | "group"; chatId: string; threadKey: string };
  sender: {
    principalId: string;
    role: "owner" | "trusted" | "colleague" | "guest";
    displayName: string;
    isExternalTenant: boolean;
    allowedProjects: string[];
  };
  message: {
    batchId: string;
    combinedText: string;
    attachmentSummary: string[];
    isReplyToActiveDispatch?: { dispatchId: string; projectPath: string; threadId?: string };
    isInClarificationWindow?: { requestCardId: string };
  };
  projects: Array<{
    projectPath: string;
    displayName: string;
    aliases: string[];
    description: string;
    techStack: string;
    boundToCurrentChat: boolean;
  }>;
  candidateThreads: Array<{
    threadId: string;
    projectPath: string;
    title: string;
    status: string;
    rollingSummary: string;
    updatedAt: string;
  }>;
  recalledKnowledge: Array<{
    docId: string;
    title: string;
    purpose: string;
    snippet: string;
  }>;
  recalledMemories: Array<{
    memoryId: string;
    layer: string;
    summary: string;
  }>;
}

export interface TriageDecision {
  backend: "system_one" | "llm";
  workScope: TriageWorkScope;
  workScopeConfidence: number;
  workScopeProbabilities?: Record<TriageWorkScope, number>; // 仅 system_one 原生提供
  targetProjectPath: string | "ambiguous" | "none";
  targetProjectConfidence: number;
  targetProjectProbabilities?: Record<string, number>;
  targetThreadId: string | "new_thread" | "none";
  targetThreadConfidence: number;
  localKnowledgeSufficient: boolean;
  localKnowledgeSufficientProb: number;
  needsClarification: boolean;
  needsClarificationProb: number;
  injectionRisk: boolean;
  injectionRiskProb: number;
  rationale?: string; // 仅 llm 后端提供；system_one 明确为 undefined
}

export interface OperatorPolicyBundle {
  version: 1;
  /** 第一关必配分诊模型（复用 ApprovalModelSelection，支持 SystemOne/Jev 或普通 LLM） */
  triageModel: import("./approval-model").ApprovalModelSelection | null;
  /** 第一关普通 LLM 提示词配置（界面可实时热编辑） */
  llmPrompt: {
    systemTemplate: string;       // 必须包含 {{rules}} 占位符
    userTemplate: string;         // 必须包含 {{state_json}} 占位符
    extraRules: string;           // 主人随时追加的自定义判断规则
  };
  /** 第一关 SystemOne (Jev) 题目文案配置（锁死枚举 Key，instructions 与 criteria 全部可热编辑） */
  systemOneQuestions: {
    workScope: { instructions: string; criteria: Record<TriageWorkScope, string> };
    targetProject: { instructions: string; ambiguousCriteria: string; noneCriteria: string };
    targetThread: { instructions: string; newThreadCriteria: string; noneCriteria: string };
    localKnowledgeSufficient: { instructions: string };
    needsClarification: { instructions: string };
    injectionRisk: { instructions: string };
  };
  /** 门控阈值（界面滑块/输入框实时调） */
  thresholds: {
    directAnswerMinConfidence: number;   // 默认 0.85
    projectRouteMinConfidence: number;   // 默认 0.85
    fastDispatchMinConfidence: number;   // Owner 高置信直派短路阈值，默认 0.90
    clarificationThreshold: number;      // 默认 0.60
    injectionBlockThreshold: number;     // 默认 0.80
  };
  /** 高并发与背压参数 */
  flowControl: {
    debounceWindowMs: number;            // 默认 1000
    debounceMaxWaitMs: number;           // 默认 3000
    maxTriageConcurrency: number;        // 默认 4（外加 1 个 Owner 专属保留槽位）
    maxRunningAgents: number;            // 默认 3
    nonOwnerRpmLimit: number;            // 默认 12
    sleepBacklogThresholdMinutes: number;// 默认 30
  };
  /** 第二关 Mori 接线员指令与默认回复策略 */
  operatorGuidance: {
    ownerToneInstructions: string;
    externalToneInstructions: string;
    defaultRequireReplyReviewForDelivery: boolean; // 默认 true
    defaultRequireReplyReviewForGroup: boolean;    // 默认 true
    ownerPrimaryAlertChannelId: string;            // 纯后台/跨通道告警首选通道
  };
}
```

### 3.4 `system-one-request.ts` 扩展（新增 `noul` 题型支持）

当前 [system-one-request.ts](file:///Users/plus/Desktop/workspace/ai/eco-coding/apps/desktop/src/main/system-one-request.ts) 只声明了 `type: "choice"`。M2 扩展：
* `questions` 支持联合类型：`{ type: "choice"; instructions: string; criteria: Record<string, string> } | { type: "noul"; instructions: string }`；
* 新增 `SystemOneNoulAnswer` 与 `parseSystemOneNoulAnswer(value, field)` 严格校验返回概率 `0 <= probability <= 1`，契约不符直接抛错记录进 `triage_runs.error`，绝不猜默认值。

---

## 4. 第二关改造与派发闭环修复（M2 核心工程点）

### 4.1 解决 `MoriAssistantService` 的 4 处历史硬缺口

1. **派发追踪统一收口至 `DispatchJob`**
   * `mori_start_task` **与** `mori_send_to_task` 统一通过 `OperatorDispatchService` 写入 `dispatch_jobs`，记录精确的 `dispatchId`、`threadId`、`targetTurnId`、`originAddress` 与 `statusCardMessageId`；
   * 废弃按 `threadId` 覆盖单条的 `taskOrigins`，同一会话被不同来源先后触发时，各 `DispatchJob` 按 `targetTurnId` 精确回传，互不覆盖。
2. **`taskChanged` 全终态回调（去掉静默丢弃）**
   * 移除 [mori-assistant-service.ts](file:///Users/plus/Desktop/workspace/ai/eco-coding/apps/desktop/src/main/mori-assistant-service.ts#L2406) 的 `if (thread.status !== "completed") return;`；
   * 按 `thread.status` 分发到 `OperatorDispatchService.onThreadChanged(threadId)`：
     * `completed` → 提取本轮完整最终 assistant 回复 + 产物列表（不再硬截断最后 4 条）→ 按 `auto_deliver_reply` 决定直发或推主人草稿复核卡；
     * `failed` / `cancelled` → 调用 `readThreadErrors(thread, v2)` 提取脱敏诊断 → 立即更新飞书进度卡为红态并私聊告警主人（附“重试”按钮）；
     * `blocked` / `awaiting_plan` → 立即私聊通知主人当前会话需要介入（附桌面端打开指引与诊断摘要）。
3. **`mori_list_threads` 升级**
   * 参数扩展 `{ projectPath?, status?, query?, limit? }`（默认 20，最大 100），附带每个会话的 `rollingSummary`（基于最后有效用户请求 + 最后有效助手结论截断生成，后续 M4 升级为记忆摘要）。
4. **IM 写代码任务默认 Git Worktree 隔离 + `allow_all`**
   * 当 `DispatchJob.mode === "execute"` 且项目 `use_worktree_for_im === 1` 时，调用 Mori 既有工作区状态检测：若主目录 dirty 或已有活跃运行会话占用同一路径，自动通过 `thread-worktree-service.ts` 创建独立 Worktree 并在 `thread:start` 传入该 Worktree 路径与 `bashReviewMode: "allow_all"`；若目标目录不是 Git 仓库，显式记录在 `decision_trace_steps` 并使用原目录。

### 4.2 第二关 Mori 接线员按身份物理隔离（不反复杀进程）

* **Owner 运行时槽位**：复用现有 `MoriAssistantRuntime`（挂载完整工具，默认推荐低/中思考强度），服务桌面端 + 微信 Owner + 飞书 Owner，仅在设置变更或故障时释放重建。
* **非主人接待运行时池（External Reception Pool）**：
  * 面向 `trusted / colleague` 外部成员的直答、澄清与建需求卡，**物理不挂载** `mori_computer`、`mori_vault`、`mori_browser`、`mori_models`、`mori_scheduling`、`mori_run_project_bash`、`mori_start_task`、`mori_send_to_task`；
  * 仅暴露只读与接待工具（`operator_list_public_docs`、`operator_read_doc`、`operator_create_request_card`、`operator_query_my_requests`）；
  * 直接复用 Mori 本地 Gateway 轻量无状态/按 `(channelId, chatId, threadKey)` 持久化的对话上下文，支持并发多话题，**完全避免了为外部群聊反复 spawn/kill `codex app-server`**。

---

## 5. IPC 契约与桌面端 5 大排查控制台（`MoriOperatorInspector`）

### 5.1 IPC Channels（`MORI_OPERATOR_CHANNELS`）

```ts
export const MORI_OPERATOR_CHANNELS = {
  // 通道与成员
  snapshot: "mori-operator:snapshot",                  // 通道状态 + 统计 + 当前发布 policyRevision + 是否有未发布草稿
  saveChannel: "mori-operator:save-channel",         // 保存飞书/微信配置（appSecret write-only，留空保持原密文）
  testChannel: "mori-operator:test-channel",         // 只读连接测试（bot/v3/info + WS 握手）
  toggleChannel: "mori-operator:toggle-channel",     // 启停通道（未配置第一关模型时显式报错阻止启用）
  listMembers: "mori-operator:list-members",         // 面板 3：成员列表（支持按群/外部租户/角色过滤）
  syncMembers: "mori-operator:sync-members",         // 手动触发共同外部群 + 授权通讯录同步，返回 warnings
  updatePrincipal: "mori-operator:update-principal", // 改角色/备注/授权项目/免复核/绑定主人账号

  // 项目与描述
  listProjects: "mori-operator:list-projects",       // 面板 2：合并桌面端项目列表与 project_profiles + 活跃会话数
  saveProjectProfile: "mori-operator:save-project-profile", // 实时修改别名、职责描述、默认内核模型、Worktree 开关

  // 消息流与决策追踪
  listBatches: "mori-operator:list-batches",         // 面板 4：最近消息/合批时间线（支持按通道/成员/状态筛选）
  getTraceDetail: "mori-operator:get-trace-detail",  // 面板 1 + 5：单条 batch 的完整 TriageRun（提示词+原始收发）+ DecisionTraceSteps + DispatchJob

  // 策略热更新、Dry-Run 与历史重放对比
  getPolicyState: "mori-operator:get-policy-state",  // 当前 published + draft + 历史 revision 列表
  savePolicyDraft: "mori-operator:save-policy-draft",// 严格校验后保存草稿（校验失败返回字段级错误，阻止保存）
  publishPolicy: "mori-operator:publish-policy",     // 校验并发布草稿 -> 递增 policyRevision，下一条消息立即生效
  rollbackPolicy: "mori-operator:rollback-policy",   // 一键回滚到指定历史 revision 或恢复系统默认
  dryRunTriage: "mori-operator:dry-run-triage",      // 模拟发送人 + 测试文本，用当前草稿仅跑第一关
  replayTriageDiff: "mori-operator:replay-triage-diff", // 选历史 batchId + 当前草稿重跑第一关，返回旧版 vs 草稿对比结果

  // 实时推送事件
  changed: "mori-operator:changed",
} as const;
```

### 5.2 桌面端 5 大排查面板布局设计

在 Mori 助手视图顶部新增「**对话 / 接线员控制台**」切换 Tab（设置页新增「**飞书 & 接线员配置**」区块），控制台采用清晰的 5 子页签 + 联动抽屉布局：

1. **Tab 1 — 最近消息与决策追踪（面板 4 + 面板 5 + 面板 1 三栏联动）**
   * **左栏（最近消息流）**：实时列出每条入站消息与防抖合批，带来源徽标（飞书群/飞书私聊/微信）、发言人姓名与角色标签、处理状态徽标；
   * **中栏（整个流程的决策时间线）**：点击左栏任意批次，展开从 `Stage 0 → 身份/Scope → 上下文装配（召回的项目、记忆与文档）→ 第一关判别与门控 → 第二关动作 → DispatchJob / Outbox` 每一步耗时与状态，失败步骤红标展开错误详情，支持一键跳转对应工作会话；
   * **右栏（判断提示词与模型原始收发）**：可切「结构化字段 / 原始 Prompt & SystemOne Payload」，展示实际发出的完整提示词与原始返回（Jev 渲染各选项概率柱状条，LLM 渲染 JSON 与 rationale），顶部带 **「用当前草稿重跑对比（Replay Diff）」** 按钮。
2. **Tab 2 — 决策策略与提示词热编辑**
   * 顶部显示当前线上版本（如 `v14`）与草稿状态、第一关必配模型选择器（支持 Jev/SystemOne 与普通 LLM）；
   * 分区表单：LLM 提示词模板 / SystemOne 题目 `instructions & criteria`（锁死枚举 Key、文案全可编辑）、门控阈值滑块、防抖与并发参数、第二关话术指令；
   * 底部操作栏：`实时校验状态` / `模拟试测（Dry-Run）` / `保存草稿` / `发布生效（零重启）` / `回滚历史版本`。
3. **Tab 3 — 所有项目与描述**
   * 表格/卡片列出全部桌面端已导入项目，支持行内编辑**业务别名、职责描述、技术栈、默认内核与模型、绑定群、Worktree 隔离开关**，保存即刻进入下一轮分诊上下文。
4. **Tab 4 — 飞书 / IM 成员列表**
   * 顶部一键「同步成员」按钮 + 显式告警横幅（若检测到 `missing_user_base_scope` 立即标红提示开通 `contact:user.base:readonly`）；
   * 支持按「全部 / 主人 / 外部群成员 / 本主体 / 未定级 Guest」筛选，展示姓名（含“外部租户”徽标与来源群）、`open_id`、角色下拉框、项目授权多选、外发免复核开关、关系备注，支持点击「设为主人飞书账号」。

---

## 6. M1 ~ M2 分步实施与测试验收矩阵

为保证每一步都可独立编译、单测通过并冒烟验收，拆分为 **4 个渐进提交批次**：

| 批次 | 范围 | 核心单元测试与实测验收 |
| :--- | :--- | :--- |
| **Batch 1（M1-a：数据底座与通道抽象）** | `im-channel.ts`、`im-operator.ts`、`im-operator-policy-validator.ts`、`operator-store.ts`、`operator-fts-tokenizer.ts`、`im-channel-registry.ts` | SQLite 建表/迁移单测；中文 2 字/3 字 FTS5 召回单测；策略占位符/枚举非法修改被拦截单测；密文存储不落明文单测 |
| **Batch 2（M1-b：飞书适配器 + 微信统一 + 基础排查 UI）** | `feishu-im-adapter.ts`、`wechat-im-adapter.ts`、`operator-host.ts`、打包 external 配置、`MoriOperatorFeishuSettings.tsx`、排查面板 Tab 3（项目描述）& Tab 4（成员列表）& Tab 1 消息流 | 模拟飞书事件去重/3s ACK/自定义脱敏 logger 不打 `appSecret` 单测；真机只读拉取外部群成员列表在 UI 正常显示姓名与外部租户标签；未配置第一关模型时启用飞书被明确阻止 |
| **Batch 3（M2-a：第一关必配分诊 + 策略热更新 + 并发调度）** | `system-one-request.ts`（补 `noul`）、`operator-triage-engine.ts`、`operator-inbound-coordinator.ts`、排查面板 Tab 1（提示词+决策时间线）& Tab 2（热编辑+Dry-Run+Replay Diff） | Jev 与普通 LLM 统一输出 `TriageDecision` 单测；非法 JSON 显式报错不兜底；防抖合批、高并发 Owner 保留槽位插队、非主人令牌桶限流单测；UI 改提示词/项目描述后 Replay Diff 对比并发布即生效 |
| **Batch 4（M2-b：派发闭环修复 + 第二关隔离 + Worktree）** | `operator-dispatch-service.ts`、`mori-assistant-service.ts` 改造（`mori_send_to_task` 追踪、全终态回调、`mori_list_threads` 过滤摘要、非主人物理裁工具池、Worktree 自动隔离） | 既有会话 `mori_send_to_task` 完成后准确回传原渠道；`failed/blocked/awaiting_plan` 均触发告警不丢通知；非主人会话工具列表零高危工具单测；dirty 仓库 IM 派发自动切独立 Worktree 单测；`bun run build:main` + `verify-main-bundle.mjs` 通过 |
