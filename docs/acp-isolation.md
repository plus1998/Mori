# Antigravity（`agy acp`）多账号隔离与 ACP 接入设计

[English](acp-isolation.en.md) · [返回 README](../README.md)

Mori 把 **Antigravity（`agy acp`）**、**Grok ACP** 和 **Codex（`codex app-server`）** 当成各自独立的官方运行时来调用，而不是把订阅额度改造成无状态 LLM API 反代。本文记录 Mori 在 `agy acp` 上的多账号隔离、存储校验、进程隔离与协议边界设计。

> 本文所述实现均对应当前仓库源码，不包含未经验证的假设。使用多账号时，请自行遵守对应服务商的使用条款。

## 为什么不走「模型 Provider / 反代」路线

有些工具尝试把 `agy acp` 塞进无状态的 `stream(messages) -> chunks` 模型补全接口里，这会带来两类问题：

1. **协议与语义错位**：`agy acp` 自带完整的 Agent Loop、内置工具和有状态会话。硬塞进无状态补全层，会出现双重 loop 冲突、上下文/历史无法无损同步、副作用 turn 无法安全重试、辅助调用（如生成标题/摘要）误打进会话等问题。
2. **合规与风控风险**：将订阅额度包装成供其他 Agent Loop 消费的 API 反代，容易触及服务商反滥用规则。

Mori 的做法是做**正规 ACP Client**：保留 `agy acp` 自己的认证、Agent Loop、工具执行和沙箱，宿主只负责转发用户输入、接管流式展示、转发权限审批与表单交互，以及管理隔离的账号目录与进程生命周期。

## 隔离的五层设计

### 1. 账号目录与启动参数隔离

实现位置：`apps/desktop/src/main/antigravity-accounts.ts`

每个 Antigravity 账号对应独立的本地目录（`agy_<uuid>`），启动 `agy acp` 时显式传入隔离参数和环境：

- `--gemini-dir <accountDir>`：隔离配置、会话与状态目录，不污染用户全局 `~/.gemini`。
- `--app-data-dir antigravity-cli`：指定应用数据子目录。
- `--sandbox`：启用终端沙箱限制。
- `--disable-telemetry`：关闭遥测上报。
- `--log-file <logFile>`：为每次启动写入独立日志文件（自动清理超出上限的旧日志）。
- 覆盖环境变量 `HOME`、`TMPDIR`（Windows 同步覆盖 `USERPROFILE`、`HOMEDRIVE`、`HOMEPATH`、`TEMP`、`TMP`）。

在账号目录的 `antigravity-cli/settings.json` 中，Mori 初始化写入：

- `toolPermission: "request-review"`：工具执行走审批流程；
- `permissions.deny`：禁止对账号根目录执行 `read_file` / `write_file`，防止会话内误读/误改其他账号凭据。

### 2. 强制文件 Token 存储 + 强校验（失败即停）

默认情况下，CLI 可能尝试使用系统共享钥匙串（macOS Keychain / Linux Secret Service），多账号切换或并发查额度时容易发生争抢或串号。

Mori 在启动环境里设置：

```text
AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1
```

但这还不够——**设置环境变量不等于隔离已经生效**（比如用户装了不兼容的 `agy` 版本）。因此 `verifyStorage()` 会在首次认证 RPC（发送只读 `session/list`）之后主动检查日志：

- 普通模式检查 `<logFile>`；
- 启用 `--process-per-session` 时检查路由进程派生出来的 `<logFile>.<workerPid>`；
- 必须出现明确标记：
  `Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set`
- **未命中就直接抛错终止启动**，不会静默回退到全局钥匙串。

### 3. 进程级会话隔离与连接复用指纹

实现位置：`packages/runtime/src/acp-agent-driver.ts`

- 支持传入 `--process-per-session`，让每个会话由独立的 worker 进程承载，避免多个会话共享同一工作进程的状态。
- 宿主按 `threadId` 维护 `AcpConnection`，仅当以下维度全部一致时才复用连接，否则立即回收重建：
  - `workspacePath`
  - `processKey`（agent 类型 + 可执行文件路径）
  - `envFingerprint`
  - `mcpFingerprint`（含 `eagerMcpServers`）
  - `elicitationEnabled`
  - `loginGeneration`（登录代际，防止旧登录态残留）

### 4. CLI 版本门控与显式 `cannot_resume`

实现位置：`packages/runtime/src/acp-client.ts`、`apps/desktop/src/main/acp-runtime-run.ts`

- **按版本精确门控**：
  - 按轮次 `session/fork`（通过 `_meta.jetbrains.air.fork.messageId`）仅在 `agy >= 1.5.28` 时启用；更早版本会静默忽略 `_meta` 并分叉整个会话尾部，因此不会盲调。
  - `/usage` 额度查询仅在 `agy >= 1.5.31` 时启用。
- **不伪装续聊**：`decideAcpResume()` 显式区分三种结果：
  - `fresh`：新会话，或此前没有任何代理输出的首轮重试；
  - `resume`：存在 `externalSessionId`，执行 `session/load`；
  - `cannot_resume`：线程已有历史代理输出但丢失了 `externalSessionId`，**直接拒绝并提示用户**，绝不静默调用 `session/new` 假装续上了上下文。

### 5. 宿主交互与 MCP 预算控制

- **权限审批**：接管 `session/request_permission`，并透传 Antigravity 的 `_meta.antigravity.autoReview` 元数据。
- **表单交互**：支持 `elicitation/create`（form 模式），请求信号与 turn 取消 / `$/cancel_request` 绑定。
- **运行中插话**：支持在 `session/prompt` 执行期间接收 mid-turn steering。
- **MCP 注入策略**：通过 `_meta.antigravity.eagerMcpServers` 控制急加载范围，避免大规模 MCP 工具定义超出 Antigravity 的 eager token 预算而被静默丢弃（Mori MCP Hub 本身仅暴露 `search_tools` / `call_tool` 两个入口）。

## 与其他官方运行时的对齐

- **Codex**：`packages/runtime/src/codex-app-server-driver.ts` 走官方 OAuth 登录与 `codex app-server`，同样不做 API 反代；切换自定义供应商时可自动交接上下文并隔离原生会话。
- **Grok ACP**：`packages/runtime/src/acp-cursor-agent.ts` 直接拉起官方 Grok Build（`grok`），支持账号隔离、终端启动与额度查询。

## 相关源码入口

- `apps/desktop/src/main/antigravity-accounts.ts`：目录隔离、环境变量、`settings.json`、`verifyStorage()` 校验
- `apps/desktop/src/main/acp-runtime-run.ts`：`decideAcpResume()` 续聊策略、重试与错误边界
- `packages/runtime/src/acp-client.ts`：ACP 协议方法与 `agy` 版本门控
- `packages/runtime/src/acp-agent-driver.ts`：连接复用指纹、`--process-per-session`、MCP 与交互桥接
- `packages/runtime/src/codex-app-server-driver.ts`：Codex `app-server` 驱动
- `packages/runtime/src/acp-cursor-agent.ts`：Grok ACP 可执行文件解析与启动
