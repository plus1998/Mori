# AGY ACP 能力与代码索引

AGY 指 Antigravity CLI，Mori 以 `coreKind: "acp"`、`acpAgentId: "antigravity"` 标识。以下是仓库实现盘点，具体 CLI 版本和平台的运行表现以实测为准。

## 会话与交互

| 能力 | 当前实现 | 代码入口 |
| --- | --- | --- |
| CLI 发现与进程管理 | 检测 macOS、Linux、Windows 的可执行文件并读取版本。聊天启动 `agy acp` 并带 `--process-per-session`。按会话持有连接，按 cwd、环境、MCP 等条件复用，支持空闲回收、进程查看和停止。 | [账号与启动](../../../../apps/desktop/src/main/antigravity-accounts.ts)、[版本](../../../../apps/desktop/src/main/core-version.ts)、[driver](../../../../packages/runtime/src/acp-agent-driver.ts)、[进程面板](../../../../apps/desktop/src/renderer/AcpProcessesSection.tsx) |
| 会话与取消 | `initialize`、`session/new`、按能力 `session/load`。持久化外部会话 ID，使用 workspace/worktree cwd，抑制恢复重放。以 `session/prompt` 的结果终结回合，以 `session/cancel` 通知取消。已开始的对话恢复失败时保留失败状态。 | [ACP client](../../../../packages/runtime/src/acp-client.ts)、[桌面回合编排](../../../../apps/desktop/src/main/acp-runtime-run.ts) |
| 模式、模型、推理档位 | 通过 `configOptions` 发现选择项，以 `session/set_config_option` 顺序设置模式、模型、推理档位，核对返回值并消费 `config_option_update`。Mori 的 Agent 对应 AGY `default`，Plan 对应 `plan`，Ask 显式拒绝。 | [配置解析](../../../../packages/runtime/src/acp-session-config.ts)、[driver](../../../../packages/runtime/src/acp-agent-driver.ts) |
| 输入与回合中追加 | 文本和经 `promptCapabilities.image` 验证的图片；原生斜杠命令保留在输入开头。回合中追加使用同一 AGY session 的并发 `session/prompt` 实现有序接力，区分被拒绝和投递未知，并保留各段用量。 | [prompt blocks](../../../../packages/runtime/src/acp-prompt.ts)、[桌面回合编排](../../../../apps/desktop/src/main/acp-runtime-run.ts)、[driver](../../../../packages/runtime/src/acp-agent-driver.ts) |
| Mori MCP Hub | new/load 均接收 `mcpServers`；AGY 路径注入 Mori MCP Hub 的 HTTP 配置和工具名称提示，并在 `session/new` / `session/load` 传 `_meta.antigravity.eagerMcpServers: ["mori_mcp"]`，配合 Hub `tools/list` 上的 `_meta["antigravity/alwaysLoad"]: true`（AGY `1.5.26+`）以及 `search_tools` 的 `annotations: { readOnlyHint: true, destructiveHint: false }`（AGY `1.6.0+` Consumer Auto Mode 自动放行只读发现），避免 `mori_mcp` 被懒加载隐藏或反复弹窗；CLI 未声明 HTTP MCP 时明确失败。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `resolveAcpMcpResources`、[MCP Hub](../../../../apps/desktop/src/main/mcp-hub.ts)、[driver](../../../../packages/runtime/src/acp-agent-driver.ts) |
| 审批与提问 | `session/request_permission` 接宿主审批，AGY 当前回合缺 handler 时取消；兼容 AGY `1.5.25+` 的 `autoReview` 元数据并在审批卡片中透传升级原因。表单型 `elicitation/create` 接澄清 UI，按活动 session、工具和 JSON-RPC ID 关联；取消请求或结束回合会清理等待。 | [审批桥](../../../../apps/desktop/src/main/acp-permission-bridge.ts)、[权限解析](../../../../packages/runtime/src/acp-permission.ts)、[表单桥](../../../../apps/desktop/src/main/acp-elicitation-bridge.ts)、[driver](../../../../packages/runtime/src/acp-agent-driver.ts) |
| Feed、计划与子代理 | 映射标题、文本、思考、工具、diff、计划进度及子代理卡片。兼容 AGY 一次发出终态的 `tool_call`、转发的子代理工具 ID、`TodoWrite` 和请求反馈的 AGY 计划产物。计划正文可从工具内容、diff 或文件读取后进入 `plan.ready`。审批后保存计划与 Agent 模式，续跑原 ACP 会话。另有账号和工作区的原生 agent 定义扫描及内置子代理列表。 | [事件映射](../../../../packages/runtime/src/acp-event-map.ts)、[计划进度](../../../../apps/desktop/src/main/acp-plan-progress.ts)、[agent 定义扫描](../../../../apps/desktop/src/main/antigravity-agents-discovery.ts) |
| 用量、账单与失败 | `usage_update` 提供上下文用量；prompt 结果的 `usage` 提供实际用量，按会话账号归属到用量历史，按已知模型价格估算并记录可测的 TTFT 等指标。AGY 返回 `NOT_FOUND (code 404): Requested entity was not found.` 时，等待 15 秒后在原生会话中继续一次。停止可取消等待，下一轮独立计数。通用 ACP 耗尽重试仍限于未启动的非持久化派发。 | [usage 解析](../../../../packages/runtime/src/antigravity-usage.ts)、[上下文调度](../../../../apps/desktop/src/main/context-snapshot-scheduler.ts)、[计价](../../../../apps/desktop/src/main/antigravity-api-pricing.ts)、[重试编排](../../../../apps/desktop/src/main/acp-runtime-run.ts) |

当前范围包括 `session/list` 存储验证探针和模型探测 session 按能力 `session/close`。删除 Mori 会话会释放 ACP 进程，并在会话绑定的账号目录内用 `agy conversations clean --yes <完整 ID>` 删除原生历史。旧登录代次无法定位其归档历史时会明确报错。AGY 原生斜杠命令能透传，`available_commands_update` 未投影为 UI 命令列表。共享 client 有 workspace 范围的文件读写 handler，当前握手未声明 FS 或 terminal 能力。设置里的外部终端入口是独立 CLI 启动能力。Grok 的 `grok/*` 扩展、计划审批 RPC 和本地会话目录删除只适用于 Grok。

## 会话历史操作与 1.6.0 / 1.6.4 适配基线

AGY `1.5.23+` 开放整会话尾部 `session/fork`；AGY `1.5.28+`（已在 `1.5.29` / `1.6.0` / `1.6.4` 验证）新增**按轮次原生分叉**，`1.5.30`–`1.6.4` 补齐了 ACP 权限规则生效、热连接 `/usage`、`readOnlyHint` 自动放行、`read_file` 去行号省 token 与 ACP 原生 `/compact`：
- **已接入**：
  1. `agent_message_chunk` / `agent_thought_chunk` 携带 step-keyed `messageId`（如 `step-1`、`step-3`），Mori 通过 `metadata.sdkMessageId` 持久化并在 `snapshotForkHistory` 映射为 `acpMessageIds`。
  2. 从任意已完成主 Agent 回复分叉：最后一条主回复可走整会话尾部 `session/fork`（兼容 `1.5.23+`）；早期已完成主回复通过 `_meta.jetbrains.air.fork.messageId` 精确截断分叉（已实测保留目标轮次前文并丢弃后续轮次，非法 ID 返回 `-32602`）。若本地 CLI 低于 `1.5.28` 或历史消息缺少 `acpMessageIds`，显式报错拒绝，不静默退化为全量尾部分叉。
  3. 多模态能力层（`acp-prompt.ts`）已同步支持 `1.5.27+` 的 `promptCapabilities.audio` 与 `embeddedContext`（`audio/*`、`video/*`、`application/pdf`）校验与块构建。
  4. 额度解析层（`antigravity-quota.ts`）兼容 `1.5.28+` JSON 省略 `remaining_fraction` 与 `1.5.29+`/`1.5.31+` `/usage` Markdown 的 `"Quota info unavailable"` / `"<N> remaining"`，跳过无百分比指标的桶而不伪造 `0%`；当全部桶都无百分比指标时仍显式报错。
  5. `1.6.1` `read_file` 默认移除 `<line>:` 行号前缀，Mori 的 ACP 事件映射与权限解析不依赖行号前缀，保持兼容。
  6. **原生 `/compact` 已接入并实测（`1.6.4`）**：`available_commands_update` 声明 `compact`，Mori 仅对 `acpAgentId === "antigravity"` 放行手动 `/compact`（保持裸 `/compact` 不拼接 `promptAppend`），并在 `acp-runtime-run.ts` 发出 `context.compaction.started` / `completed` / `failed` 状态，实测压缩后 `usage_update` 正常回传且后续轮次可继续正常回复。
- **未支持（上游缺口）**：
  1. 用户消息边界不具备 AGY step-keyed `messageId`，UI 仅在已完成主回复展示分叉按钮，后端显式拒绝用户消息边界分叉。
  2. `session/rewind`、`session/options`、`session/set_title` 在 `1.6.4` 实测仍返回 `-32601 Method not found`（[ACP rewind #1834](https://github.com/google-antigravity/antigravity-cli/issues/1834)），因此 AGY 的历史消息编辑/改写入口继续保持关闭，不做 PTY 屏幕模拟绕道。

## 多账号

| 环节 | AGY 当前实现 |
| --- | --- |
| 账号 CRUD 与凭据隔离 | 桌面主进程使用 `userData/antigravity-accounts/agy_<uuid>`，原子创建或更新 `profile.json`，兼容旧的 `name` 文件。每个目录独立保存配置、原生会话及 CLI 凭据。启动时设置 `--gemini-dir`、`--app-data-dir antigravity-cli` 和 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`，使用平台环境变量白名单与独立 home。用 `session/list` 触发并检查 CLI 日志的存储标记，聊天 router 检查对应 worker 日志。就绪检查要求普通文件凭据，POSIX 下拒绝宽松权限。 |
| 登录与 Web 会话 | 支持在 Mori 账号浏览器登录、授权码或回调链接、导入 refresh token。POSIX 浏览器路径调用 CLI 声明的 `oauth-personal`，Windows 浏览器路径使用 CLI 的 `--login` 授权流程。校验回调 URL，支持取消、超时和清理未完成的凭据。凭据落到账号目录并能建立已认证 ACP session 后，写入 `verified` 作为登录代次。Gemini Web 用独立的账号浏览器分区，UI 分别呈现 CLI 与 Web 登录状态，支持打开 Web 和清除 Web 会话。 |
| 出网与外部终端 | 账号可选系统、直连、手动代理。主进程从同一账号 profile 解析 CLI 路由，网络路径覆盖登录、聊天、查询额度和探测模型，账号浏览器按其 profile 单独配置。CLI 可以经 Mori 桥接 SOCKS，进程视图保留实际代理端点。支持 macOS 外部终端和生成平台适用的 CLI 命令，复用账号目录。外部授权浏览器的网络由浏览器自身配置。 |
| 固定身份与默认值 | 线程配置保存 `antigravityAccountId`、`antigravityLoginGeneration`、`antigravityModelId`、`antigravityThinkingLevel`。设置中可选新建会话默认账号。创建时读取当前代次，续聊和会话模型查询校验绑定。切换默认账号不改旧会话，重新登录后旧会话需新建。模型选择优先采用输入值、已有值，再读取账号目录的默认模型。 |
| 账号模型目录 | 使用短生命周期的隔离 ACP 连接建探测 session，从 `configOptions` 读取模型，切换目标模型后读取其推理档位。缓存按账号、代次和模型作用域分开，合并重复查询。手动刷新等早期请求完成后清理旧模型缓存。桌面及远端会话入口可读取模型和档位。 |
| 账号额度 | CLI `>= 1.5.22` 使用 `agy usage --json`（带 `--log-file` 校验隔离存储标记），旧版本 `< 1.5.22` 回退 `-p /usage` print 模式。为探测建立临时 home，使用账号代理和隔离凭据，解析 JSON 输出并在结束时清理临时目录。额度缓存和在途请求按账号与代次隔离，IPC 与远端事件通知刷新。额度可用于桌面和移动端的用量条及详情。 |
| 退出、删除与配置变更 | 编辑 profile 后刷新 Web 代理。空闲连接立即释放，忙碌连接完成当前回合后退出。退出 CLI 会终止同账号运行和待决审批，调用能力声明支持的 `logout`，确认凭据消失，移除就绪标记并移走旧 CLI 状态目录，保留账号配置和 Web 会话。删除账号先停运行和清理 Web，再将账号目录原子移出列表并清除，其他账号继续独立运行。 |

源码入口为 [账号 service](../../../../apps/desktop/src/main/antigravity-accounts.ts)、[桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `antigravityProxyRoute`、`stopAntigravityAccountRuns` 和 `antigravityAccountsList`、[持久化配置](../../../../apps/desktop/src/main/antigravity-runtime-config.ts)、[外部终端](../../../../apps/desktop/src/main/antigravity-terminal.ts)、[额度解析](../../../../apps/desktop/src/main/antigravity-quota.ts)、[账号设置面板](../../../../apps/desktop/src/renderer/AntigravityAccountsPanel.tsx) 和 [移动端额度](../../../../apps/mobile/lib/features/threads/antigravity_quota_provider.dart)。账号管理、登录凭据和代理配置由桌面宿主管理。远端账号列表仅暴露 ID、名称、连接状态、登录代次和额度。定时任务可绑定 AGY 账号并固定 Agent 模式。工作流成员的无人值守执行有独立限制，当前会拒绝 AGY Google 登录账号。参见 [IPC 定义](../../../../apps/desktop/src/shared/ipc.ts) 和 [调度配置](../../../../apps/desktop/src/main/scheduling-profile.ts)。

## 已有验证入口

- [ACP driver](../../../../packages/runtime/test/acp-agent-driver.test.ts) 和 [事件映射](../../../../packages/runtime/test/acp-event-map.test.ts) 覆盖恢复重放、MCP、取消、AGY 模式、计划文件、表单、追加、子代理与用量。
- [桌面回合](../../../../apps/desktop/test/acp-runtime-run-autoretry.test.ts) 覆盖账号、MCP、图片、原生斜杠命令和重试。 [账号平台](../../../../apps/desktop/test/antigravity-accounts-platform.test.ts)、[模型及额度缓存](../../../../apps/desktop/test/antigravity-quota.test.ts) 和 [配置持久化](../../../../apps/desktop/test/antigravity-runtime-config.test.ts) 覆盖 CLI 发现、进程环境、授权回调和存储约束。
- 两个真实账号的 OAuth、代理、恢复、重登与删除，需要用目标平台的实际 CLI 独立验证。单元测试可复现协议和状态分支。
