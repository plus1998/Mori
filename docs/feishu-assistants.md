# 飞书工作伙伴与多助理隔离架构

[English](feishu-assistants.en.md) · [返回 README](../README.md)

Mori 的助理能力从单个「个人助手」演进为**统一内核、多实例隔离**架构：**1 个内置个人助理 + N 个可独立创建和启停的工作助理**。核心原则是「**不靠 Prompt 假装隔离，而在存储、进程、凭据与通道层硬隔离**」。

## 1. 多实例模型

实现入口：`apps/desktop/src/main/mori-assistant-manager.ts`、`apps/desktop/src/main/assistant-registry.ts`、`apps/desktop/src/main/operator-host.ts`

- **个人助理（`id = "personal"`）**：内置且不可删除，拥有独立的记忆库、知识库、密码箱、浏览器 Session、MCP、Skills 与工作区；微信通道仅专属绑定到个人助理，工作伙伴的审批/告警不向个人微信兜底投递。
- **工作助理（`id = "work_<shortId>"`）**：支持创建多个不同角色的工作助理，每个实例各自独立：
  - 独立的助理进程与工作区目录；
  - 独立的 `McpHubGateway` 与 Skills 配置；
  - 独立的加密密码箱（`safeStorage` / `secretCodec`）；
  - 独立的浏览器 Session（按 `scopeId` 隔离 `partition`）；
  - 独立的 SQLite 数据文件、长期记忆库（支持语义检索）与知识库（全文 + 向量检索）；
  - 独立的飞书应用（全局 `appId` 互斥，禁止同一应用绑定多个助理）。

## 2. 飞书接入与安全边界

- **多应用独立连接**：每个助理实例可绑定各自飞书 Bot 应用（通过 `@larksuiteoapi/node-sdk` 长连接接入），支持多个不同角色的工作助理进入同一飞书群，按 `@` 精确唤醒对应助理。
- **群聊与富消息支持**：按群维护独立会话、展开合并转发消息、追问历史图片与卡片消息，并支持将任务结果与进度通知分开回传到原话题。
- **凭据加密与日志脱敏**：
  - 飞书 `appSecret` 加密存储，IPC 始终 `write-only`，绝不向渲染进程回传明文；
  - 自定义脱敏 logger，防止 SDK / Axios 异常把敏感凭据打进日志；
  - `@larksuiteoapi/node-sdk` 在主进程构建中保持 external，不内联进主 bundle。

## 3. 入站分诊、身份边界与派发闭环

- **第一关分诊与策略控制**：支持为助理配置分诊引擎（含 Dry-Run / Replay Diff），按身份主体（Owner / Trusted / Colleague / Guest）区分权限边界。
- **任务派发与协作**：支持工作助理内部后台分身协作与验收，任务执行完成后汇总结果并回调；跟进清单支持到期巡检并沿用来源渠道提醒。
- **知识库管理**：每个助理拥有独立的本地知识库与 Markdown 目录，日常查询优先读取本地副本，显式刷新并校验远端版本后再做写回审批。

## 4. 相关源码入口

- `apps/desktop/src/main/mori-assistant-manager.ts`：多助理实例生命周期、注册表协调与 IPC 路由
- `apps/desktop/src/main/assistant-registry.ts`：助理目录与隔离路径分配
- `apps/desktop/src/main/operator-host.ts`：工作伙伴宿主、通道与策略编排
- `apps/desktop/src/main/operator-store.ts`：`node:sqlite` 持久化（通道、身份、项目、策略、派发任务、追踪）
- `apps/desktop/src/main/operator-knowledge-service.ts`：独立知识库检索与维护
- `apps/desktop/src/main/feishu-im-adapter.ts` / `feishu-rooms.ts`：飞书长连接、脱敏日志与群会话
- `apps/desktop/src/main/operator-colleague-agent.ts` / `inbound-image.ts`：同事分身与入站图片处理
