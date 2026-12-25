# Mori MCP Hub 设计

[English](mcp-hub.en.md) · [返回 README](../README.md)

当一个会话同时挂载多个 MCP 服务（浏览器、上下文引用、日程、媒体、外部工具等）时，如果把所有工具的完整 JSON Schema 直接塞进提示词，上下文会被迅速吃爆，也会干扰模型选择。

Mori 通过 **Mori MCP Hub** 把全部 MCP 工具收敛成**两个固定入口**——`search_tools` 和 `call_tool`——实现按需发现、会话隔离与调用审计。

## 核心机制

实现位置：`apps/desktop/src/main/mcp-hub.ts`、`packages/runtime/src/mori-mcp-hub-tool.ts`

### 1. 固定双入口包装

不论背后挂了多少 MCP 服务，对模型始终只暴露两个工具：

- **`search_tools`**：按关键词和可选的 server 名称筛选当前会话已授权的工具，返回描述与完整 `inputSchema`。
- **`call_tool`**：传入 `search_tools` 返回的精确 `server:tool` ID 与参数 `arguments` 执行调用。

活动流（Feed）渲染时，`packages/runtime/src/mori-mcp-hub-tool.ts` 会把 `call_tool` 反向解包回真实的 `mcp__<server>__<tool>` 语义名与内层参数，因此界面上仍显示实际操作，而不是笼统的包装工具名。

对于 **Antigravity（`agy acp`）**，Mori 还会配合 `_meta.antigravity.eagerMcpServers` 只急加载 `mori_mcp` 双入口，避免大量工具定义超过 Antigravity 的 eager token 预算而被静默丢弃。

### 2. 初始目录不含 Schema

`listServiceDirectory()` 在构造会话提示时，仅向模型提供已授权服务的简短目录元数据（服务名、工具数与少量摘要），**不预先展开 `inputSchema`**；只有模型调用 `search_tools` 命中目标工具后，才会按需拿到完整的参数定义。

### 3. 搜索与作用域收窄规则

`searchTools()` 的匹配逻辑：

- 空格分隔多个关键词，先识别已注册的 server 名称作为 **作用域过滤（scope）**；
  - 即使某个 server 已注册但**当前会话未授权**，也会被识别为 scope 过滤项，不会退化成 OR 词去扩大命中其他无关服务。
- 剩余关键词对工具名和描述做 **OR 匹配**，按「命中关键词数 → 工具名命中数」排序。
- 只传 server 名时，列出该服务在当前会话下全部已授权工具；传空查询时列出所有已授权工具（受 `limit` 控制并返回 `hasMore`）。

### 4. 会话凭证绑定与最小权限继承

- `bindSession()` 将每个会话与唯一 `token`、`allowedServers`、`allowedTools`、`deniedTools` 绑定；**永不接受模型传入的自定义会话 ID**。
- 子会话（通过 `parentSessionId` 绑定）只能继承父会话已授权的服务与工具子集；父 `token` 被 `revokeToken()` 吊销时，关联子会话也会一并失效。
- `listServiceDirectory()` 在异步拉取工具元数据返回后，会再次调用 `resolveSession()` 重查权限，防止异步期间权限变更产生越权泄漏。
- `callTool()` 执行前再次校验 server 与工具授权，触发 `authorizeCall` 钩子并记录 `search` / `call` / `deny` 审计事件；未授权或非法 `toolId` 直接拒绝报错。

### 5. 超时与失败透传

- 每个注册服务可单独配置 `requestTimeoutMs`（默认 `10s`），与上游 `AbortSignal` 组合取消。
- 某个服务元数据拉取失败时，在对应条目中显式返回 `{ server, tools: [], error }`，不会伪装成「该服务没有工具」或影响其他服务。

## 相关源码入口

- `apps/desktop/src/main/mcp-hub.ts`：`McpHub` 目录、搜索、权限校验、子会话继承与审计
- `apps/desktop/src/main/mcp-hub-gateway.ts`：HTTP/会话网关对接
- `packages/runtime/src/mori-mcp-hub-tool.ts`：运行时 wrapper 解包与活动展示映射
