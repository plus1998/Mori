# 飞书工作伙伴与多助理隔离架构

[English](feishu-assistants.en.md) · [返回 README](../README.md)

Mori 的助理能力从单个「个人助手」演进为**统一内核、多实例隔离**架构：**1 个内置个人助理 + N 个可独立创建和启停的工作助理**。核心原则是「**不靠 Prompt 假装隔离，而在身份、授权、存储、会话、凭据与通道边界隔离**」。

## 1. 多实例模型

实现入口：`apps/desktop/src/main/mori-assistant-manager.ts`、`apps/desktop/src/main/assistant-registry.ts`、`apps/desktop/src/main/operator-host.ts`

- **个人助理（`id = "personal"`）**：内置且不可删除，拥有独立的记忆库、知识库、密码箱、浏览器 Session、MCP、Skills 与工作区；微信通道仅专属绑定到个人助理，工作伙伴的审批/告警不向个人微信兜底投递。
- **工作助理（`id = "work_<shortId>"`）**：支持创建多个不同角色的工作助理，每个实例各自独立：
  - 独立的助理服务实例、运行会话与工作区目录（不要求每个助理占一个独立 OS 进程）；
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

## 3. 收件、话题与执行闭环

- **持久收件与身份控制**：程序先校验应用、目标、来源身份和权限并幂等登记消息；JEV 仅提示相关性、紧急或纠正意图，不独立决定业务派发。同一可写会话只能有一轮，不能中途消费时自动保留并排队。
- **话题与事项**：助理依据用户实际目标维护当前授权范围内的 Topic 和事项，而不是按工具调用次数强制建档。目录预览支持在全授权范围内查询和分页，匹配及是否新建由 Agent 判断；同一目标的独立追加可在原版本并行，共同目标真实改变才修订，原执行或副作用未知时不盲重做。后台工作复用会话消息总线；用户只看任务进度、阻塞、待确认、待验收及结果。执行事实与 Agent 的业务验收分别记录；真正遗漏验收且原结果已核实消费时，才允许一次持久化核对兜底，不重新执行或自动判成功。后续定时提醒保留原请求回报地址，未知发送不能直接重发。
- **业务判断与回报边界**：由助理 Agent 决定是否接话、怎样处理、如何验收以及用什么内容回报。程序提供工具、持久化客观运行事实与可恢复的孤儿状态兜底，不根据普通命令退出码直接判定整个事项成败，也不代 Agent 编写业务总结。真实已送达的回复是事实，不是禁止同一原消息以后收到进度、最终结果或新增需求回复的闸门。仅在没有新增业务意图的纯 @ 补接中，已证实的原业务回复可满足原接话义务；去重以明确的发送动作或结果事件为单位，不按原消息一刀切。身份、权限、明确人工审批、撤回、未知外部副作用与送达状态仍由程序严格校验；未知效果不得冒充成功或盲目重放。
- **知识库管理**：每个助理拥有独立的本地知识库与 Markdown 目录，日常查询优先读取本地副本，显式刷新并校验远端版本后再做写回审批。

## 4. 相关源码入口

- `apps/desktop/src/main/mori-assistant-manager.ts`：多助理实例生命周期、注册表协调与 IPC 路由
- `apps/desktop/src/main/assistant-registry.ts`：助理目录与隔离路径分配
- `apps/desktop/src/main/operator-host.ts`：工作伙伴宿主、通道与策略编排
- `apps/desktop/src/main/operator-store.ts`：`node:sqlite` 持久化（通道、身份、项目、策略、派发任务、追踪）
- `apps/desktop/src/main/operator-knowledge-service.ts`：独立知识库检索与维护
- `apps/desktop/src/main/feishu-im-adapter.ts` / `feishu-rooms.ts`：飞书长连接、脱敏日志与群会话
- `apps/desktop/src/main/operator-colleague-agent.ts` / `inbound-image.ts`：同事分身与入站图片处理

- 新版迁移与回退：[话题数据迁移操作手册](assistant-topic-migration.md)；旧分诊设计只供历史排查。
