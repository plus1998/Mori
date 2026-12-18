# Mori 其他 Harness 的 SubAgents · 设计草案

2026-12-17 · **历史设计草案**。保留当时的备选方案，不作为上线准入或当前规则。现行 π、Claude、Agy、Codex 规范与角色库同步统一从 [架构索引](architecture/INDEX.md) 进入。

| Harness | 当前实现与限制 | 下一步 |
| --- | --- | --- |
| π | Mori 自己的工具启动独立子会话和临时 agent 目录，沿用父项目工作路径，不等于每个角色在独占 Git 工作树。项目版要求本轮点名、单角色一次、无嵌套；独立模型限主子同服务商、同端点、同 API 协议；新版登录/OAuth 主路线没有已验支持。 | 先验取消、子任务恢复／放弃、同名和权限边界。推荐再让用户选定是否采用“启用即允许”，跨服务商另验。 |
| Claude Code | SDK 的 `agents` 动态注册项目角色，通过实际 `Agent/Task` 校验当轮角色；受管轮次不允许借 `SendMessage/Workflow` 绕过。仍点名一次、无嵌套，项目版独立模型目前同服务商、同端点、同协议。 | 后于 π。先锁定 SDK 工具、真实可用模型及续派身份，再决定是否开放多次调用或主动派活，不套用 Codex 的 TOML。 |
| ACP / Cursor | 标准 ACP 只能观察 Agent 自建的子会话；代理明确声明支持时才可取消，当前实验入口默认关闭。Cursor 专有事件可显示在 Cards，不因此支持 Mori 注册角色、子模型选择或直接派发。 | 先从真实可用 Agent 验展示/取消。只有上游具备协议扩展时再单列可配置能力。 |
| Antigravity | 能查看账号与项目定义；项目输出和独占工作树内的临时配置属于文件管理，原生子任务事件属于运行展示。发现、写入、事件展示均不能单独证明所选角色或模型实际被执行。 | 用隔离工作树和批准的环境验原生调用，再决定是否接 Mori 按会话的托管配置。 |

## 待决策

1. **谁可以派活。** 推荐先做 π，再做 Claude Code：对每个 Harness 验证过精确角色、取消和权限后，再决定是否允许主模型自动派活；`@` 保留为明确指派。未完成前沿用各自已验证的点名门槛。
2. **同项目里的旧会话是否冻结角色定义。** π/Claude 当前只冻结所选角色及选模，角色提示词执行时仍可能取全局定义；推荐和 Codex 一样冻结文字与权限。已有会话遇到一个坏角色，普通续聊跳过它，明确点名坏角色才拦；当前这条过滤只有 Codex 已核实。
3. **跨服务商什么时候开。** 推荐先保持现有限制，把凭据、目录、工具/取消、历史保真和账单验证清楚后再逐 Harness 放开。新添加的 Mori 角色默认只读，暂不为满足跨路由而扩大能力。

代码线索：`apps/desktop/src/main/{project-subagent-runtime,project-subagent-settings-store,pi-subagent-host,acp-runtime-run,antigravity-agent-management-main}.ts`；`packages/runtime/src/{claude-agent-sdk,eco-sdk-hooks}.ts`。

## 账号角色库与旧设置同步

已实现的账号角色库契约不属于本历史草案，见 [SubAgents 角色库同步](architecture/subagent-role-catalog-sync.md)。
