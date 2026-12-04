---
name: mori-acp-integration
description: 在 Mori 中接入、扩展或评审 Agent Client Protocol（ACP）CLI。适用于协议探测、会话与事件接线、工具交互、多账号登录与隔离、模型和额度等厂商能力。以仓库内的 AGY Antigravity ACP 实现为参考。
---

# Mori ACP 接入

在现有 `coreKind: "acp"` 下为新 CLI 接入明确的 `acpAgentId`，同步核对 [运行时类型](../../../packages/runtime/src/core-runtime.ts) 和 [线程解析](../../../apps/desktop/src/main/resolve-acp-thread-agent-id.ts)。按任务范围选择能力。用 AGY 作对照时，读取 [AGY 能力与代码索引](references/antigravity.md)。评估产品能力是否齐全时，读取 [Mori Codex 与 AGY 能力对照](references/codex-comparison.md)。

## 先确认 CLI 的实际能力

1. 记录 CLI 版本、平台、启动参数和可控的 profile 目录。对照当前协议版本，按需查目标 CLI 官方文档、上游 issue 和 SDK 社区案例。先用隔离环境观察脱敏的 stdio JSON-RPC，记录每项能力的声明、实际请求/通知与返回形状，以及要接入的产品入口。把未验证和不支持的能力明确记下来。 [ACP v1 初始化](https://agentclientprotocol.com/protocol/v1/initialization)
2. 验证 `initialize` 的协议版本、`authMethods`、会话恢复、MCP 传输和 prompt 内容类型。用 `session/new` → `session/prompt` → `session/cancel` 验证一个正常和一个取消回合。进程重启后用同一 cwd、账号和会话 ID 验证 `session/load`，观察是否重放历史。需要支持删除、关闭、并发发消息或计划审批时，再验证对应的 wire 行为。 [ACP v1 会话](https://agentclientprotocol.com/protocol/v1/session-setup) [ACP v1 回合](https://agentclientprotocol.com/protocol/v1/prompt-turn)
3. 有模型、推理档位或模式时，从会话结果读原始配置 ID 和可选值。按依赖顺序设置，例如切换模型后重新读取可用推理档位，并核对响应或更新事件中的实际选择。缺少必需配置、能力或目标 ID 时，返回带阶段的错误。探测产物写到 `/tmp`，移除令牌、授权码、Cookie 和代理凭据。

## 接入运行时与产品入口

- 从 [ACP transport/client](../../../packages/runtime/src/acp-client.ts)、[driver](../../../packages/runtime/src/acp-agent-driver.ts) 和 [桌面回合编排](../../../apps/desktop/src/main/acp-runtime-run.ts) 接线。复用 stdio、超时、取消、MCP 和生命周期。把 CLI 启动、认证、特殊 wire 形状和事件解释放在对应厂商路径。只声明已有 handler 的 host 能力。需要审批或提问时，走宿主交互网关并回原 RPC，验证拒绝、取消、断连和迟到的答复。
- 从创建会话、工作流默认值及已持久化会话解析身份，沿 [桌面 IPC](../../../apps/desktop/src/shared/ipc.ts)、preload、桌面 composer 和已实现的远端入口传递。保存外部会话 ID，用实际 worktree 加载，过滤加载时的重放。原会话无法恢复时显式中断。对有工具、输出或发送结果未知的回合，保留状态供用户处理，避免重复发送。
- 在 [事件映射](../../../packages/runtime/src/acp-event-map.ts) 归一化流式文本、思考、工具、计划、子代理和回合结束。逐项核对 Feed 的开始与终态。把上下文占用、实际用量和账号额度作为独立来源接线。对未知价格或无法归属的用量保留未知状态。用已有 UI 能力配置按厂商控制显示。
- 复核进程复用条件是否包含实际的会话身份、cwd、环境和 MCP 配置。确保停止或退出时清理子进程与待决 RPC。只有确认未开始、可重试且无重复执行风险时，才沿现有编排重试。

## 接入多账号

1. 先确认 CLI 能隔离哪些状态。为每个账号生成稳定 ID，分别管理凭据、配置、原生会话、浏览器分区和出网代理。根据 CLI 支持方式配置 profile 目录、凭据存储及进程环境。用两个账号验证隔离，并用该 CLI 可观测的信号确认隔离确实启用。单次登录成功不足以证明隔离。
2. 把账号配置、凭据和登录就绪状态独立管理。登录成功的判据应包括凭据落在预期位置，以及能创建已认证会话。支持可取消的登录状态，清理失败或取消产生的部分状态。按所选账号解析所有网络路径，包括登录、回合、额度和模型查询。凭据只保留在主进程及其托管环境。
3. 账号选择通常在创建会话时固定。已有会话从持久化绑定读取账号和登录代次，恢复和回合启动前校验，禁止借用默认账号或者重新登录后的身份恢复旧原生会话。只有目标 CLI 已证明支持安全迁移时才实现迁移。模型、额度及在途查询按账号和登录代次隔离，模型相关缓存也要区分模型。查询结束和发布结果时校验代次，避免退出后的响应更新 UI。
4. 编排并发操作和清理。修改账号代理后让该账号的既有连接退出或重建。CLI 退出登录前取消该账号的运行和待决审批。删除账号还需要按产品语义清理目录和 Web 会话。有 Web 登录时明确其状态和生命周期。远端账号列表使用最少字段，例如账号 ID、名称和连接状态，避免传输代理地址、Cookie 或凭据。

## 验收

用假 ACP 进程或现有 fixtures 验证调用顺序、请求与通知方向、事件、取消及失败路径。按本次实际接入的能力补做真实 CLI 验证。多账号至少覆盖 A/B 并行或交替运行、默认账号切换后续跑 A、代理编辑、退出后重登、旧会话和旧查询结果被拦截、删除 A 后 B 仍可用。涉及多端时，从会话创建和恢复入口检查同一份持久化配置以及账号信息披露范围。交付时列明 CLI/平台、已验证路径和仍缺实测的能力。
