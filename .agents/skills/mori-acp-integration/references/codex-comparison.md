# Mori Codex 与 AGY 能力对照

基线是 Mori 仓库里的 Codex app-server 入口。AGY 一栏描述 Mori 的接线状态，CLI 是否具备等价原生能力需要另外探测。以实际命令、运行时和 UI 门控为准，`ACP_CORE_CAPABILITIES` 仍有早期 Grok 适配的字段，无法反映已经接入的 AGY 审批、MCP 和子代理。 [能力表](../../../../packages/runtime/src/core-runtime.ts) [AGY 已接入清单](antigravity.md)

## AGY 1.5.29 可行性核对（自 1.5.21 演进）

macOS arm64 用隔离账号目录和真实登录账号实测了 `1.5.29` 的 `agy acp --process-per-session`：
- 握手声明 `loadSession`、`promptCapabilities`（`image`、`audio`、`embeddedContext`，`1.5.27+` 新增音频/视频/PDF）、`sessionCapabilities`（`list`、`resume`、`close`、`fork`、`additionalDirectories`），并声明 `_meta.antigravity.autoReview`（`1.5.25+`）、`systemPrompt.append` 与 `eagerMcpServers` / 工具 `antigravity/alwaysLoad`（`1.5.26+`）。
- `agy --log-file <log> usage --json`（`1.5.22+`）与 `agy login --status`（`1.5.28+`，需在 symlinked `HOME` 下运行）实测正常。
- `session/fork` 在 `1.5.28+` 实测支持按轮次截断分叉：流式 `agent_message_chunk` 携带 `messageId`（`step-N`），`session/fork` 传入嵌套 `_meta: { jetbrains: { air: { fork: { messageId } } } }` 可准确截断并保留目标轮次前文（非法 ID 返回 `-32602`）。`session/rewind` 仍返回 `-32601 Method not found`。

- **已在 Mori 侧接入。** AGY `1.5.28+` 按轮次原生 `session/fork`（含 `< 1.5.28` 显式版本门控，不静默退化为尾部分叉）、整会话尾部 `session/fork`、ACP 原生 `/compact`（已在 `1.6.4` 实测完成信号、`usage_update` 与后续轮次恢复）、`acp-prompt.ts` 音视频/PDF 能力探测与块构建、`mori_mcp` 主动 eager 加载（`eagerMcpServers` + `antigravity/alwaysLoad`）、`usage --json` 额度查询与 `autoReview` 审批原因透传均已接入并通过实测。
- **可在 Mori 侧补齐。** Mori 对 Skills 的发现、配置和命令列表可以接线，其中逐会话启用状态要用 AGY 验证隔离和应用行为。跨设备账号授权与共享也是宿主层功能，需要实现 AGY 凭据与账号生命周期的对应语义。
- **尚未验证的恢复路径。** 超限自动恢复还需验证失败回合能否安全重试；指定会话清理已通过官方 `agy conversations clean` 接入。 [AGY 发布记录](https://antigravity.google/docs/changelog?ide=vscode&tab=extensions) [会话管理](https://antigravity.google/docs/cli/conversations/)
- **当前 ACP RPC 无法按 Codex 的语义直接接。** 真实账号实测 `1.6.4` 上 `session/rewind`、`session/options`、`session/set_title` 仍返回 `-32601`，且用户消息边界无原生 step ID。Mori 不做交互式 PTY 绕道，保留历史改写与用户消息分叉关闭，记录在 [AGY 会话历史操作](antigravity.md#会话历史操作与-160--164-适配基线)。已有会话换账号、Ask、异步问答、后台终端管理、中断后续跑、原生 MCP 重载及额度重置/生图额度也继续保持显式受限。

## 会话和执行

| 功能 | Mori Codex | Mori AGY | 代码入口 |
| --- | --- | --- | --- |
| 手动压缩与上下文超限恢复 | 支持 `/compact`，存在 `thread/compact/start` 和上下文溢出后的压缩再试路径。 | **手动 `/compact` 已接入，超限自动恢复未接入。** 已有上下文占用条。AGY 放行手动 `/compact` 并同步 `context.compaction.*` 状态（已在 `1.6.4` 实测）；Grok 等其他 ACP 仍显式拒绝。 | [Codex driver](../../../../packages/runtime/src/codex-app-server-driver.ts)、[ACP 回合编排](../../../../apps/desktop/src/main/acp-runtime-run.ts)、[桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `isCompactCommand` 和 `context.usage.updated` |
| 从消息原生分叉、改写旧消息 | 支持创建原生子会话，以及按消息边界 fork、裁剪后重发。 | **按轮次分叉已接入，改写未接入。** AGY `1.5.28+` 通过 `_meta.jetbrains.air.fork.messageId` 支持从任意已完成主回复按轮次分叉；`1.5.23–1.5.27` 仅支持最后一条已完成回复尾部分叉。用户消息分叉与 `session/rewind`（`-32601`，见上游 #1834）仍不支持，Mori 保持关闭对应入口并显式拒绝。 | [分叉命令](../../../../apps/desktop/src/main/conversation-fork-command.ts)、[原生分叉](../../../../apps/desktop/src/main/conversation-native-fork.ts)、[历史改写与重试门控](../../../../apps/desktop/src/shared/thread-request-retry.ts) |
| 原生会话清理 | Codex 的分叉清理有原生 `thread/archive` 路径。归档和删除有不同语义。 | **已接入 CLI 清理。** AGY 不支持 ACP RPC `session/delete`。Mori 释放 ACP 运行时后，以原账号目录、登录代次及完整 ID 运行 `agy conversations clean`，明确识别原生会话已不存在。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `cleanupThreadExternalState`、[AGY 账号服务](../../../../apps/desktop/src/main/antigravity-accounts.ts) |
| Ask 与异步提问 | 有 Ask 会话模式和 `request_user_input_async` 澄清桥，允许模型发出问题后继续执行。 | **两项均未接入。** 支持 Agent、Plan 和活动回合中的表单型 `elicitation/create`，后者等待用户答复当前 RPC。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 Ask 校验、[Codex 异步提问](../../../../apps/desktop/src/main/codex-async-question-bridge.ts)、[AGY 表单桥](../../../../apps/desktop/src/main/acp-elicitation-bridge.ts) |
| 中断后从原执行继续 | 有针对原执行标识的「继续」入口，使用 Codex 空输入继续。 | **未接入同等语义。** 支持续聊、回合中追加和重发失败的 prompt。ACP 不开放 `continueInterrupted` 的空输入路径。 | [中断恢复和重试命令](../../../../apps/desktop/src/main/conversation-nonrewind-retry-command.ts) |
| Codex 原生后台终端管理 | Mori 可列出并终止 Codex 会话的原生后台终端，工作树占用检查也使用该列表。 | **未接入原生终端管理。** 已有 ACP 进程面板、命令工具输出和外部 AGY CLI 启动；ACP 握手未声明 host terminal。 | [Codex 后台终端](../../../../apps/desktop/src/main/codex-background-terminals.ts)、[ACP 握手](../../../../packages/runtime/src/acp-client.ts)、[AGY 外部终端](../../../../apps/desktop/src/main/antigravity-terminal.ts) |

## Skills、工具和模型

| 功能 | Mori Codex | Mori AGY | 代码入口 |
| --- | --- | --- | --- |
| Mori 的会话级 Skills 配置 | 发现用户与项目 Skills，向 Codex 同步当前会话的启用状态，并处理配置重载时机。 | **未接入这一层。** AGY 路径明确关闭通用 Skills 注入。已开启浏览器集成时可附带内置 browser skill 路径。AGY 安装环境内自行发现的 Skills 需另行验证。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `resolveCodexThreadSkills` 和 `resolveAcpMcpResources`、[Codex Skills 重载](../../../../apps/desktop/src/main/codex-skills-config-reload.ts) |
| MCP 动态应用 | Codex 配置同步支持按配置变更请求 `config/mcpServer/reload`。 | **部分接入。** 已按会话传入 Mori HTTP MCP Hub，用户配置的服务器也可经 Hub 暴露。ACP 连接按 MCP 配置变化决定复用或重建，未接同等原生 MCP reload RPC。 | [Codex 运行配置](../../../../apps/desktop/src/main/codex-runtime-run.ts)、[AGY MCP 资源](../../../../apps/desktop/src/main/index.ts)、[ACP driver](../../../../packages/runtime/src/acp-agent-driver.ts) |
| Mori 图片查看工具接线 | Codex 运行资源允许接入图片查看工具。 | **按产品选择使用 AGY 自己的图片查看方案。** AGY 路径显式关闭 Mori 的 `includeImageView`。图片附件、Mori 绘图与媒体显示各有独立路径。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `resolveAcpMcpResources`、`resolvePiSessionResourcesForThread` 和 `imageViewGateway`、[ACP 图片输入](../../../../packages/runtime/src/acp-prompt.ts) |
| Mori 集成网络搜索接线 | 关闭原生联网搜索时，Codex 运行资源按设置注入 `mori_web_search`。 | **不向 ACP 开放。** Grok 与 AGY 均不注入 `mori_web_search`，共享会话配置也屏蔽同名用户 MCP 穿透。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `resolveAcpMcpResources`、`resolvePiSessionResourcesForThread`、[PI/ACP MCP 配置](../../../../apps/desktop/src/main/pi-mcp-session.ts) |
| 自定义模型路由、角色编排与服务档位 | 可按适用的 provider 配置主模型、辅助模型和子代理路由，内置 OpenAI 路由可传服务档位。 | **部分接入。** 已有账号模型目录、模型和推理档位选择，以及原生子代理发现与事件展示。ACP 走空的 Mori 角色路由列表，未接对应的自定义 provider 路由、角色模型编排或服务档位。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `roleRoutesForThreadConfig` 与 `coreKind === "acp" ? []`、[Codex driver](../../../../packages/runtime/src/codex-app-server-driver.ts)、[AGY agent 扫描](../../../../apps/desktop/src/main/antigravity-agents-discovery.ts) |
| Mori 多代理编排的 AGY 账号成员 | Codex 会话可进入 Mori 的成员运行路径，仍受原有账号和工作流限制。 | **显式受限。** 独立工作流成员和 `multiAgentsBaseline` 拒绝 AGY Google 登录。AGY 原生子代理仍可显示，普通定时任务可绑定 AGY 账号。 | [桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `Antigravity Google sign-in requires an interactive conversation`、[调度配置](../../../../apps/desktop/src/main/scheduling-profile.ts) |

## 多账号与额度

| 功能 | Mori Codex | Mori AGY | 代码入口 |
| --- | --- | --- | --- |
| 已有会话换账号 | 符合条件的 Codex 登录会话可通过额度池切换账号。 | **明确禁止。** 已有会话固定绑定创建时的账号和登录代次。额度池可展示 AGY 账号额度并为新会话选账号，默认账号从工作流设置指定。 | [额度池策略](../../../../apps/desktop/src/renderer/quota-pool.ts)、[工作流设置](../../../../apps/desktop/src/main/workflow-settings-store.ts)、[桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `startAcpThreadContinuation`、[登录代次校验](../../../../apps/desktop/src/main/antigravity-accounts.ts) |
| 跨设备账号共享 | Codex 登录账号有设备授权和共享管理。 | **未接入。** 移动端可读取宿主账号摘要和发起会话，AGY 凭据仍留在宿主账号目录。 | [Codex 账号共享](../../../../apps/desktop/src/main/codex-account-sharing.ts)、[AGY 账号目录](../../../../apps/desktop/src/main/antigravity-accounts.ts)、[桌面主进程](../../../../apps/desktop/src/main/index.ts) 中的 `antigravityAccountsList` |
| 额度运营动作与专用生图额度 | 支持额度唤醒、批量唤醒、适用账号的额度重置，以及独立 Codex 图像额度查询。 | **未接入这些动作。** 已有 AGY `/usage` 查询、缓存、重置时刻和账号用量历史。Codex 的重置和图像额度属于账号侧能力，复用前要确认目标厂商有等价接口。 | [Codex 唤醒](../../../../apps/desktop/src/main/codex-account-wake.ts)、[Codex 额度重置](../../../../apps/desktop/src/main/codex-quota-reset.ts)、[Codex 图像服务](../../../../apps/desktop/src/main/codex-image-service.ts)、[AGY 额度解析](../../../../apps/desktop/src/main/antigravity-quota.ts) |

用于评估其他 ACP 时，先确认产品能否从主入口完成对应操作，再核对 CLI 版本的声明、wire 行为和可恢复状态。会话分叉、压缩、原生清理与换账号都涉及外部状态，先验证能力和身份语义，再决定是否开放入口。
