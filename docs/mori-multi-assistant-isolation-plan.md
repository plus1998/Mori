# Mori 统一助理引擎与多实例隔离（个人助理 + 多工作助理）改造计划

> 状态：规划草案 v1.0（待确认后分阶段落地）  
> 关联既有文档：[mori-im-operator-plan.md](file:///Users/plus/Desktop/workspace/ai/eco-coding/docs/mori-im-operator-plan.md)、[mori-im-operator-m1-m2-design.md](file:///Users/plus/Desktop/workspace/ai/eco-coding/docs/mori-im-operator-m1-m2-design.md)  
> 工程原则：**不靠 Prompt 假装隔离，不在单实例上打补丁，不用静默兜底掩盖缺口**。

---

## 1. 背景与现状问题诊断

当前代码把**个人助理（`MoriAssistantService`）**与**工作伙伴/接线员（`OperatorHost`）**做了不彻底的耦合：仅在“非 Owner 外部接待”一层做了无状态隔离（`operator-external-reception.ts`），其余核心资源与运行时全部混用。

### 1.1 现存 7 处核心耦合缺口（对照实际代码）

| # | 耦合维度 | 当前代码落点 | 真实问题与风险 |
| :--- | :--- | :--- | :--- |
| 1 | **进程与会话合体** | `apps/desktop/src/main/index.ts:9730-9812` (`runOwnerOperator`)<br>`apps/desktop/src/main/mori-assistant-service.ts:1576-1579` | 飞书主人消息经 `OperatorHost` 分诊后直接注入个人助理唯一的 `MoriAssistantService`、唯一的 `codex app-server` 进程与 `currentThreadId`。个人对话与工作指令互相抢队列、串台，且工作伙伴强依赖「个人助手已启用」。 |
| 2 | **MCP / Skills / 能力配置单份混用** | `apps/desktop/src/shared/mori-assistant.ts:14-43`<br>`apps/desktop/src/main/mori-assistant-mcp.ts`<br>`apps/desktop/src/main/mori-assistant-skills.ts` | 只有一份 `MoriAssistantSettings`、一个 `McpHubGateway`、一个工作区 `~/Mori Workspace`、一个 `MoriVaultStore`。飞书工作消息进入 Owner 运行时后可直接摸到个人密码箱、个人 MCP、个人 Skills 与个人电脑操控。 |
| 3 | **浏览器 Session 全局单份** | `apps/desktop/src/shared/browser.ts:25,415`<br>`apps/desktop/src/main/browser-host.ts:231,1854-1872` | `BrowserHost` 底层原生支持按 `scopeId` 隔离 `partition`，但 `callMoriBrowserTool` 写死了单个 `MORI_BROWSER_SCOPE_ID`（`persist:eco-mori-browser`）和单字段 `moriBrowserRun`，无法为个人与不同工作助理隔离登录态和标签页。 |
| 4 | **长期记忆单库混存 + 项目过滤误伤** | `apps/desktop/src/main/operator-host.ts:372-396`<br>`apps/desktop/src/main/index.ts:9831-9840` | 个人助理无独立记忆库，直接读写 `mori-operator.sqlite` 的 `operator_memories`。更严重的是，Frozen Snapshot 项目微索引和 `mori_session_search` 均被强行按工作伙伴的 `enabledForOperator === true` 过滤，导致未接入工作伙伴的本地项目连个人助理都搜不到。 |
| 5 | **知识库割裂且无个人入口** | `apps/desktop/src/main/operator-knowledge-service.ts:69`<br>`apps/desktop/src/main/mori-assistant-service.ts:117-125` | 只有 `<userData>/operator-knowledge/` 一套目录，强耦合飞书外链且关在工作伙伴 UI 内。个人助理既没有 `mori_knowledge_*` 工具，桌面/微信对话也无个人知识库召回与管理面板。 |
| 6 | **微信跨界兜底 + 飞书硬编码单实例** | `apps/desktop/src/main/operator-host.ts:126,617-636,4851-4892`<br>`apps/desktop/src/renderer/MoriOperatorFeishuSettings.tsx:31` | 微信入站直连个人助理，但 `OperatorHost` 又注册了 `WeChatIMAdapter` 用于工作伙伴审批/告警兜底发微信；飞书全链路写死 `feishu:default`，不支持多个飞书应用，无法同时接个人飞书与多个工作助理。 |
| 7 | **UI 与引导强耦合** | `apps/desktop/src/renderer/MoriAssistant.tsx:471,2552-2718`<br>`apps/desktop/src/renderer/MoriOperatorSetupWizard.tsx:138-460`<br>`apps/desktop/src/shared/operator-setup-readiness.ts` | 工作伙伴藏在个人助手右上角切换按钮下，飞书设置塞在个人助手设置 Tab 中；快速引导 Step 1 直接修改个人助手设置并强制启用个人助手。 |

---

## 2. 已锁定的核心产品与架构目标

1. **能力合并、身份实例化（Unified Engine, Isolated Instances）**：
   - 个人助理与工作助理不再是两套割裂的系统，而是**同一套 Mori 助理内核能力**，只是身份、角色定位与默认安全边界不同：
     - **个人助理**也可以开启第一关分诊（或保持消息直进 Agent），拥有自己的记忆库、知识库、MCP、Skills、密码箱、浏览器 Session、日程与可选个人飞书通道；
     - **工作助理**同样拥有完整的一套能力（含独立工作密码箱、独立浏览器 Session、独立 MCP、独立 Skills、独立记忆库、独立知识库、独立工作区、独立进程与分诊/直进配置）。
2. **多助理实例模型（1 个个人助理 + N 个工作助理）**：
   - 内置 1 个不可删除的**个人助理**（`id = "personal"`，`kind = "personal"`）；
   - 支持自由创建、配置、启停、删除**任意多个工作助理**（`id = "work_<shortId>"`，`kind = "work"`），每个工作助理可设定独立的角色名称、角色职责/人设、知识库、记忆、技能、MCP 与项目白名单。
3. **微信彻底专属于个人**：
   - 微信固定且仅绑定到 `personal`，**彻底移除**工作伙伴往微信推送审批卡、请示或兜底告警的任何路径。
4. **飞书多实例 + 多工作助理同群独立协作**：
   - 每个助理实例（个人助理及每个工作助理）均可独立绑定各自的飞书应用（全局 `appId` 互斥，禁止同一应用绑给两个助理）；
   - 多个不同角色的工作助理绑定各自飞书 Bot 后，可同时拉入同一个飞书群：群内 `@某助理` 仅唤醒对应助理独立响应，并支持受控的同群同伴机器人协作与硬防死循环熔断。

---

## 3. 总体架构设计

### 3.1 架构分层图

```mermaid
flowchart TD
  subgraph UI["桌面端统一多助理工作台 (Renderer)"]
    NAV["左侧助理栏: 个人助理 + N 个工作助理 + 新建工作助理"]
    WB["右侧统一工作台: 对话 / 消息与审批 / 记忆 / 知识库 / 设置"]
    NAV --> WB
  end

  subgraph Manager["主进程多实例协调层 (MoriAssistantManager)"]
    REG["AssistantRegistry (mori-assistants.json)"]
    APP_GUARD["Global AppId Uniqueness Guard"]
    PEER["PeerBotDirectory (botOpenId -> assistantId/role)"]
    SCHED_R["Scheduling Router (threadId -> assistantId)"]
    BRIDGE_R["Work Agent Bridge Router (dispatchId/threadId -> assistantId)"]
  end

  subgraph Personal["个人助理实例 (id='personal', kind='personal')"]
    P_SVC["UnifiedAssistantInstance"]
    P_PROC["独立 codex app-server + workspace"]
    P_MCP["独立 McpHubGateway + Skills"]
    P_VAULT["个人密码箱 (mori-vault.json)"]
    P_BRW["独立浏览器 Session (persist:eco-mori-browser)"]
    P_DATA["独立个人库 (personal.sqlite + personal-knowledge/)"]
    P_CH["专属通道: 微信(仅个人) + 可选个人飞书(仅Owner) + 桌宠"]
    P_SVC --> P_PROC & P_MCP & P_VAULT & P_BRW & P_DATA & P_CH
  end

  subgraph Work1["工作助理 #1 (如: 研发助理, id='work_xxx')"]
    W1_SVC["UnifiedAssistantInstance"]
    W1_PROC["独立 codex app-server + workspace + ExternalReceptionPool"]
    W1_MCP["独立 McpHubGateway + Skills"]
    W1_VAULT["独立工作密码箱 (vault.json)"]
    W1_BRW["独立浏览器 Session (persist:eco-mori-browser-work_xxx)"]
    W1_DATA["独立工作库 (store.sqlite + knowledge/)"]
    W1_CH["独立飞书应用 #1 (WSClient + botOpenId_1)"]
    W1_SVC --> W1_PROC & W1_MCP & W1_VAULT & W1_BRW & W1_DATA & W1_CH
  end

  subgraph Work2["工作助理 #2 (如: 产品文档助理, id='work_yyy')"]
    W2_SVC["UnifiedAssistantInstance"]
    W2_RES["独立进程/工作区/MCP/Skills/密码箱/浏览器/记忆/知识库"]
    W2_CH["独立飞书应用 #2 (WSClient + botOpenId_2)"]
    W2_SVC --> W2_RES & W2_CH
  end

  UI <-->|"IPC (携带 assistantId)"| Manager
  Manager --> Personal & Work1 & Work2
  W1_CH & W2_CH <-->|"可拉入同一飞书群独立协作"| FEISHU["飞书开放平台"]
  P_CH <--> WX["微信 iLink (仅个人)"]
  P_CH -.->|"可选独立个人飞书 App"| FEISHU
```

### 3.2 核心对象职责

1. **`AssistantRegistry`**：管理助理列表元数据（`id`、`kind`、`name`、`roleTitle`、`description`、`icon/avatar`、`createdAt`、`archived`），落盘于 `<userData>/mori-assistants.json`。
2. **`MoriAssistantManager`**：替代现有的单实例 `moriAssistantHost + operatorHost` 顶层耦合，负责：
   - 按 `AssistantRegistry` 装载与管理所有 `UnifiedAssistantInstance`；
   - 统一注册带 `assistantId` 路由的 IPC 通道；
   - 维护全局 `appId` 互斥校验与 `PeerBotDirectory`（同机飞书 Bot 身份表）；
   - 将项目工作 Agent 的 `mori_context` Operator Bridge 调用、定时任务（`assistant_action`）、以及 `BrowserHost` 的多 `scopeId` 精准路由到所属助理实例；
   - 生命周期控制：支持**按需冷启动（Lazy Spawn）**与空闲进程回收（详见第 8 节）。
3. **`UnifiedAssistantInstance`**：每个助理实例的自包含宿主，内部统一组合：
   - `MoriAssistantService`（已参数化：独立配置、独立 `codex app-server`、独立会话、独立 MCP/Skills/Vault/Browser/Tools）
   - `AssistantOperatorEngine`（原 `OperatorHost` 的单实例核心化：独立 SQLite、独立记忆服务、独立知识库服务、独立入站协调器、独立分诊引擎、独立派发服务、独立对外零特权接待池、独立飞书通道适配器）
   - 仅当 `kind === "personal"` 时，额外挂载 `MoriAssistantWechat` 与 `MoriAssistantWindows`（桌宠/悬浮球/全局快捷键）。

---

## 4. 物理目录结构、数据模型与平滑迁移策略

### 4.1 磁盘物理隔离布局

新创建的工作助理（`work_<id>`）所有状态严格收敛在各自目录下，**删除助理即原子停机并清理该目录**：

```text
<userData>/
├── mori-assistants.json                       # 全局助理注册表 (AssistantRegistry)
├── mori-assistant.json                        # [个人助理向后兼容] personal 的 settings/sessions 状态
├── mori-vault.json                            # [个人助理向后兼容] personal 的个人密码箱
├── mori-wechat.json                           # [个人助理专属] 微信 iLink 凭据与状态
├── mori-assistant/codex/                      # [个人助理向后兼容] personal 的 codex home
├── mori-personal.sqlite                       # [新增] personal 独立记忆 + 知识库 + 个人分诊/飞书通道库
├── personal-knowledge/<docId>.md              # [新增] personal 独立本地知识文档目录
└── assistants/
    └── <assistantId>/                         # 每个工作助理 (work_default, work_xxx, ...)
        ├── assistant.json                     # 该工作助理的 settings / sessions / draft / taskIds
        ├── vault.json                         # 该工作助理独立密码箱 (safeStorage 加密)
        ├── codex/                             # 该工作助理独立 codex app-server home
        ├── workspace/                         # 该工作助理独立工作区 (.agents/skills/, Git 备份)
        ├── store.sqlite                       # 该工作助理独立记忆 / 知识库 / 成员 / 通道 / 分诊 / 审批 / 派发
        └── knowledge/<docId>.md               # 该工作助理独立本地 Markdown 知识文档目录
```

> 个人助理的工作区继续沿用现有 `~/Mori Workspace`（`index.ts:7985`），避免已有个人 Skills 和 Git 备份路径变化。

### 4.2 全局注册表契约（`apps/desktop/src/shared/mori-assistants.ts`）

```ts
export type AssistantKind = "personal" | "work";
export const PERSONAL_ASSISTANT_ID = "personal" as const;

export interface AssistantProfileSummary {
  id: string;                 // "personal" | "work_<shortId>"
  kind: AssistantKind;
  name: string;               // 显示名，如 "Mori"、"研发助理"、"产品文档助理"
  roleTitle: string;          // 角色标签，如 "个人助理"、"后端研发"、"产品/需求分析师"
  description: string;        // 一句话职责简介（也供同群 Peer Bot 识别使用）
  enabled: boolean;
  hasFeishuChannel: boolean;
  feishuStatus?: ChannelConnectionState;
  hasWechatChannel?: boolean; // 仅 personal
  createdAt: string;
  updatedAt: string;
}
```

### 4.3 老数据无损迁移规则（首次升级自动执行，绝不丢配置、不盲拆数据）

1. **个人助理（`personal`）**：
   - 自动注册为 `mori-assistants.json` 第一条记录；
   - 原地读取既有 `mori-assistant.json`、`mori-vault.json`、`mori-wechat.json`、`~/Mori Workspace` 与浏览器 `persist:eco-mori-browser`；
   - 初始化空的 `mori-personal.sqlite` 与 `personal-knowledge/`，彻底切断其对原 `mori-operator.sqlite` 的挂钩。
2. **既有工作伙伴迁移为 `work_default`**：
   - 检测是否存在旧的 `<userData>/mori-operator.sqlite`：
     - 若存在且已配置（或曾激活过工作伙伴），在 `mori-assistants.json` 自动登记一个默认工作助理 `id = "work_default"`（名称 `"工作伙伴"`），其 `store.sqlite` 与 `knowledge/` 迁移/映射到 `<userData>/assistants/work_default/`（迁移采用原子 rename 或仅在目标不存在时移动，原文件校验失败则报错中断，绝不静默清空）；
     - 迁移时自动从 `work_default` 的 `im_channels` 中清理遗留的 `wechat:default` 行（因为微信彻底归属个人）；
     - 若原 `mori-assistant.json` 有模型配置，`work_default/assistant.json` 初始仅复制一份模型/思考强度快照作为起点，之后完全独立演进；**不复制**个人 `mcpServerIds`、`skillKeys`、`vault.json`、微信设置，防止个人凭据与能力意外带入工作助理。
   - 既有 `operator_memories` 与 `operator_knowledge_docs` 全部完整保留在 `work_default`，不做模型瞎猜式自动拆分；在 UI 记忆/知识库中提供手动「导出 / 复制到其他助理」能力。

---

## 5. 关键子系统详细设计

### 5.1 统一能力模型与配置合并

将现有的 `MoriAssistantSettings` 演进为统一的 **`UnifiedAssistantSettings`**，个人助理与工作助理共享同一份配置结构，只通过 `kind` 决定默认值与个人专属壳能力：

```ts
export type AssistantRoutingMode = "direct" | "triage";
export type AssistantProjectScopeMode = "all" | "allowlist";

export interface UnifiedAssistantSettings extends MoriAssistantSettings {
  /** 角色定位标题与简介（工作助理核心区分项，个人助理可选） */
  roleTitle: string;
  roleDescription: string;
  /** 消息入口路由模式：direct=消息直进 Agent；triage=先过第一关分诊门禁（对非 Owner 外部成员强制走分诊+安全门禁） */
  routingMode: AssistantRoutingMode;
  /** 项目可见范围：personal 默认 "all"；work 默认 "allowlist"（按该助理的 project_profiles.enabledForOperator 控制） */
  projectScopeMode: AssistantProjectScopeMode;
  /** 是否允许本助理使用本机 Computer Use（personal 默认可开，work 默认 false） */
  computerUseEnabled: boolean;
  /** 同群多 Bot 协作配置（仅绑定飞书群时生效） */
  groupPeerCollaboration: {
    enabled: boolean;          // 是否允许同一台 Mori 上其他工作助理在群里 @ 自己触发协作，默认 true
    maxHops: number;           // 单话题内连续 Bot 协作跳数硬上限，默认 3（范围 1~5）
    cooldownSeconds: number;   // 同一话题被同伴 Bot 连续触发的最小冷却秒数，默认 5
  };
}
```

**两类身份的清晰边界（不写死割裂，只在安全红线上做硬门禁）**：
- `kind === "personal"`：
  - 独享：桌宠/悬浮球（`floatingEnabled`、`petKey`、`shortcut`）、微信通道（`wechatEnabled`）；
  - 默认：`routingMode = "direct"`（用户可随时切换为 `"triage"` 并配置分诊模型）、`projectScopeMode = "all"`、`builtInBrowserEnabled = true`、`computerUseEnabled = true`；
  - 若绑定了个人飞书 Bot：入口硬限制仅响应已绑定的 Owner 本人，拒绝非 Owner 消息进入个人助理。
- `kind === "work"`：
  - 不渲染也不启用桌宠、全局快捷键、微信通道；
  - 默认：`routingMode = "triage"`、`projectScopeMode = "allowlist"`、`builtInBrowserEnabled = false`（随时可开启，开启即用该工作助理独立浏览器 Session）、`computerUseEnabled = false`；
  - 拥有独立的工作密码箱（`vault.json`），`mori_vault_*` 工具只读写自己的 `vault.json`；
  - 对非 Owner 外部成员（`trusted` / `colleague` / `guest`）：无论 `routingMode` 怎么配，**代码层硬强制**走分诊 + 零特权 `ExternalReceptionPool` + 需求卡审批，绝不把外部成员放进挂载了工作密码箱/工作浏览器/工作 MCP 的 Owner 运行时！

### 5.2 分诊与直进统一管线（个人与工作通用）

统一第一关分诊（`OperatorTriageEngine`）与第二关执行：
1. **Owner 消息（桌面端 / 微信 / 绑定飞书）**：
   - 当 `settings.routingMode === "direct"`：消息直接进入该助理自己的 `MoriAssistantService` 进程处理（保持目前个人助理的零延迟直连体验；工作助理在 Owner 自己测试或希望直聊时也可选此模式）。
   - 当 `settings.routingMode === "triage"`：
     - 启用前校验该助理已配置分诊模型（未配置则明确报错阻塞，绝不静默跳过）；
     - 跑第一关分诊（SystemOne/Jev 或 LLM）→ 命中高置信项目工程指令时可直接触发 `fast_dispatch_owner` 短路派发项目 Agent，无需绕第二关重推理；
     - 其余分诊结果（直答、澄清、使用本助理工具等）携带召回的本助理记忆与知识文档，进入该助理自己的 `MoriAssistantService` 进程处理。
2. **清理分诊工作域枚举（`TriageWorkScope`）**：
   - 将原 `im-operator.ts:108` 的 `mori_personal_tool` 重构为语义中性的 `assistant_builtin_tool`（兼容反序列化旧记录中的 `mori_personal_tool`），含义为「调用当前助理自身挂载的工具（浏览器 / MCP / Skills / 密码箱 / 定时 / 电脑操作）」。
3. **非 Owner 外部成员（仅 `kind === "work"`）**：
   - 强制经过 Stage 0 白名单/群 `@` 门禁 → RPM 限流 + 防抖合批 → 第一关分诊 → `ExternalReceptionPool`（只看本工作助理按 `visibilityScope` SQL 过滤后的记忆、知识库与授权项目摘要）+ 需求卡推给本工作助理绑定的 Owner。

### 5.3 独立进程、工作区、MCP、Skills、密码箱与会话检索

每个 `UnifiedAssistantInstance` 独立持有以下资源，**无任何跨实例全局单例共享**：

1. **独立 Codex 进程与按需冷启动**：
   - `codexHome = <assistantRoot>/codex`，`cwd = <assistantWorkspace>`；
   - 进程采用 **Lazy Spawn**：创建助理或应用启动时**不预启动** `codex app-server`，仅在收到该助理的第一条消息时按需拉起；支持空闲超时（如 15 分钟无活动且无运行任务）自动回收子进程，释放内存；下次收到消息自动按 `externalSessionId` 恢复上下文。
2. **独立 MCP 网关与审批**：
   - 每个实例独立创建 `new MoriAssistantMcp(mcpStore, new McpHubGateway())`；
   - 上游 MCP 服务器定义（名称、命令/URL、全局凭据）继续在 Mori 全局 MCP 设置中统一维护，但**每个助理独立勾选 `mcpServerIds`、独立配置 `mcpApprovalModes`、独立运行自己的 `McpHubGateway` 子进程与上游 Session**（例如个人助理和两个工作助理分别连各自的 Notion/GitHub/飞书 MCP，会话态完全隔离）。
3. **独立 Skills**：
   - 每个实例 `new MoriAssistantSkills(deps.skills, instanceWorkspacePath, () => instance.settings.skillKeys)`；
   - 该助理通过 `mori_save_skill` 沉淀的 Skill 写入**自己独立工作区**的 `.agents/skills/<name>/SKILL.md`，不会污染其他助理；
   - 全局 Skills 由每个助理在自己设置里独立勾选。
4. **独立密码箱（Vault）**：
   - 每个实例独立创建 `new MoriVaultStore(instanceVaultPath, secretCodec)`；
   - 个人密码箱（`mori-vault.json`）与每个工作助理的工作密码箱（`assistants/<id>/vault.json`）物理分文件存储，UI 密码箱面板按当前选中的 `assistantId` 读写，工具调用与占位符解析（`$MORI_VAULT_...`）严格限定在当前实例自己的 `MoriVaultStore` 内。
5. **会话与 `mori_session_search` 严格按助理隔离**：
   - `ConversationStore` 的助理会话线程归属由各实例的 `assistant.json#sessions` 明确登记；
   - 修复现存 bug：
     - 当 `projectScopeMode === "all"`（个人助理默认）：`mori_session_search` 可检索**本助理自己的对话线程 + 所有本地项目的工作会话**，但**物理排除其他助理（所有 `work_*`）的对话线程**；
     - 当 `projectScopeMode === "allowlist"`（工作助理默认）：`mori_session_search` 仅检索**本工作助理自己的对话线程 + 本工作助理已启用（`enabledForOperator === true`）的项目工作会话**，物理排除个人助理会话、其他工作助理会话及未授权项目。

### 5.4 内置浏览器 Session 多实例隔离

充分利用现有 `BrowserHost` 的 `scopeId -> partition` 机制，改动极小、隔离彻底：

1. **Scope ID 与 Partition 规则（`apps/desktop/src/shared/browser.ts`）**：
   ```ts
   export const MORI_BROWSER_SCOPE_ID = "__mori_browser__";

   export function moriBrowserScopeId(assistantId: string): string {
     return assistantId === PERSONAL_ASSISTANT_ID
       ? MORI_BROWSER_SCOPE_ID
       : `${MORI_BROWSER_SCOPE_ID}:${assistantId}`;
   }

   export function resolveBrowserScopePartition(scopeId: string, ...): string {
     if (scopeId === MORI_BROWSER_SCOPE_ID) return "persist:eco-mori-browser";
     if (scopeId.startsWith(`${MORI_BROWSER_SCOPE_ID}:`)) {
       const assistantId = scopeId.slice(`${MORI_BROWSER_SCOPE_ID}:`.length);
       return `persist:eco-mori-browser-${assistantId}`;
     }
     // ... 保留既有项目/工作会话逻辑
   }
   ```
2. **`BrowserHost` 多并发支持（`apps/desktop/src/main/browser-host.ts`）**：
   - 将单字段 `private moriBrowserRun: AbortSignal | undefined` 改为 `private readonly moriBrowserRuns = new Map<string, AbortSignal>()`（按 `scopeId` 独立跟踪）；
   - `callMoriBrowserTool` 新增 `scopeId: string` 参数，调用 `this.gateway().callScopeTool(scopeId, name, args, signal)`；
   - `BrowserSnapshot` 暴露 `activeMoriBrowserScopeIds?: string[]`（同时兼容 `moriBrowserActive`）。
3. **桌面端联动（`apps/desktop/src/renderer/App.tsx:4259`）**：
   - 将 `const browserThreadId = moriOpen ? MORI_BROWSER_SCOPE_ID : activeThread?.id;` 升级为：
     `const browserThreadId = moriOpen ? moriBrowserScopeId(activeAssistantId) : activeThread?.id;`
   - 效果：在桌面端切换到“个人助理”打开浏览器看到的是个人登录态标签页；切换到“研发助理”或“运营助理”打开浏览器，自动切换成该助理独立隔离的浏览器标签页与登录态（Cookie / localStorage / IndexedDB / 下载记录完全隔离）。

### 5.5 记忆库与知识库：个人补齐 + 多实例物理隔离

1. **独立实例、统一服务**：
   - 每个助理实例各自实例化一份 `OperatorStore`（只打开自己的 SQLite 文件）、一份 `OperatorMemoryService` 与一份 `OperatorKnowledgeService`（指向自己的 `knowledge/` 目录）。
   - 彻底消除同一张表漏加 `WHERE assistant_id = ?` 导致记忆/文档串域的工程风险。
2. **为个人助理和工作助理统一补齐 `mori_knowledge_*` 工具**：
   - 在 `MORI_ASSISTANT_TOOLS` 中新增一等知识库工具集（`apps/desktop/src/main/mori-assistant-knowledge-tools.ts`）：
     - `mori_knowledge_search`：在**当前助理自己的知识库**中按 FTS5 毫秒检索；
     - `mori_knowledge_read`：按 `docId` 读取当前助理知识库的完整本地 Markdown 正文；
     - `mori_knowledge_save_local`：在当前助理知识库中直接创建/更新本地 Markdown 知识文档（让个人助理和无飞书的工作助理都能沉淀本地知识文档，不再只依赖飞书外链）；
     - `mori_knowledge_ingest_url` / `mori_knowledge_refresh`：当当前助理绑定了飞书通道时，按用户提供的飞书链接拉取/刷新文档（未绑定飞书时明确报错，绝不借用其他助理的飞书凭据）。
   - 每轮 `MoriAssistantService.run()` 动态召回（动静分离）同时支持按当前助理的 `recallDynamicMemories` + `recallDynamicKnowledge` 注入当轮用户消息侧，**桌面端、微信与飞书全通道一致生效**。
3. **项目工作 Agent 桥接精确路由（`context-reference-mcp-gateway.ts`）**：
   - 项目工作会话被某个助理派发时，在 `MoriAssistantManager` 中登记 `threadId -> assistantId`（或查各实例的活跃 `DispatchJob`）；
   - 当工作 Agent 调用 `operator_report_progress` / `operator_ask_owner` / `operator_deliver` / `doc_list_catalog` / `doc_read` / `doc_write` 时，**只路由到派发该任务的那个 `assistantId` 实例**，绝不允许 A 助理派发的项目 Agent 读写 B 助理的知识库或向 B 助理的飞书群回报！

### 5.6 微信彻底解耦与飞书多 Bot 同群协作机制

#### A. 微信彻底专属于个人助理
- 保留 `MoriAssistantWechat` 仅挂载在 `personal` 实例；
- **删除** `wechat-im-adapter.ts` 在工作伙伴中的注册与出站调用，**删除** `notifyOwnerAlert` 对 `wechat:default` 的回退分支；
- 若某工作助理没有可达的飞书 Owner 通道，审批与告警在桌面端工作助理面板明确提示并标注原因，绝不静默转发到微信。

#### B. 飞书多实例与个人飞书安全门禁
- 取消全仓库对 `DEFAULT_FEISHU_CHANNEL_ID = "feishu:default"` 的单实例假设；每个助理实例在其独立 `store.sqlite` 中最多维护自己绑定的飞书通道（如 `channelId = "feishu:<assistantId>"`，兼容 `work_default` 的历史 `feishu:default`）；
- **保存/启用通道前的全局互斥校验**：`MoriAssistantManager` 校验目标 `appId` 未被任何其他助理实例占用，冲突则直接拒绝保存并明确指出被哪个助理占用；
- **个人助理绑定飞书的硬门禁**：
  - `kind === "personal"` 的飞书通道在代码层强制锁定：`directMessageMode = "owner_only"`、`groupScopeMode = "disabled"`（默认禁止拉入多人外部群）；
  - 入站时校验 `senderPlatformId` 必须命中已绑定的 Owner 身份；未绑定 Owner 时仅允许按一次性验证码/桌面确认完成 Owner 绑定，其余所有非 Owner 消息一律忽略并记录在个人助理入站日志中。
- **`mori_im_*` 工具隔离**：每个助理的 `mori_im_*` 只能查询、发消息、发卡片、更新卡片、撤回**绑定给本助理自己的通道**。

#### C. 多工作助理拉入同一个飞书群的独立协作设计
当用户创建了多个工作助理（如「研发助理」「产品助理」「测试助理」），各自绑定独立飞书应用并拉入同一个飞书群时：

1. **独立连接与精准 `@` 唤醒**：
   - 每个工作助理的 `FeishuIMAdapter` 各自维护独立 `WSClient` 与 `botOpenId`；
   - 群内 `@研发助理` 时，只有研发助理的 `mentionedBot === true`，其余助理 Stage 0 直接记为 `ignored_no_mention` 并丢弃，绝不抢答。
2. **同伴机器人识别（`PeerBotDirectory`）**：
   - `FeishuIMAdapter` 解析入站消息时补充透出 `senderType`（飞书 `event.sender.sender_type`，区分 `"user"` 与 `"app"`）；
   - `MoriAssistantManager` 维护内存表 `PeerBotDirectory: Map<botOpenId, { assistantId, name, roleTitle, description }>`（每个已连接飞书适配器启动拿到 `botOpenId` 时自动注册）；
   - 当某工作助理 B 收到群消息且 `senderType === "app"`：
     - **若是自己（`senderOpenId === this.botOpenId`）**：直接丢弃防回声；
     - **若命中 `PeerBotDirectory`（同机同伴工作助理 A）**：
       - 若 B 关闭了 `groupPeerCollaboration.enabled` → 直接忽略并记录 `ignored_peer_bot`；
       - 若 B 开启了 `groupPeerCollaboration.enabled` 且 A 明确 `@` 了 B → 识别为受信任的同伴协作消息（标注发送者为同伴助理名称与角色，而非陌生 `Guest`），不走陌生人拒收逻辑，但**仍受限于 B 自己的知识库、记忆、授权项目与审批规则**（同伴助理也不能绕过 B 对敏感操作/写代码的主人审批红线！）；
     - **若是未知第三方机器人（未命中 `PeerBotDirectory`）**：一律按 `ignored_external_bot` 忽略，防止被外部群机器人刷屏或注入攻击。
3. **防多 Bot 无限乒乓死循环（三道硬护栏）**：
   - **协作跳数计数器（`botCollaborationHops`）**：在 `MoriAssistantManager` 按 `(chatId, rootThreadKey)` 跟踪连续由 `senderType === "app"` 触发的协作链深度；每当人类发言（`senderType === "user"`）时归零；每当同伴机器人互相触发时 `+1`；达到 `maxHops`（默认 `3`）时**代码层硬熔断**，记录 trace `blocked_peer_hop_limit` 并停止唤醒下一个机器人；
   - **最小冷却窗（`cooldownSeconds`）**：同一话题内两个同伴 Bot 触发间隔小于阈值时拒绝再次唤醒；
   - **提示词约束协同**：同伴协作消息注入明确提示——“这是同群同伴助理的协作消息，仅在确需补充或交接时回复，完成后不要再 `@` 对方，避免循环对话”。
4. **多工作助理操作同一本地代码仓库的并发安全**：
   - 两个工作助理若同时授权了同一个 Git 项目路径，派发写代码任务时均走 Mori 既有 `thread-worktree-service.ts` 自动拉起独立 Git Worktree，并通过全局并发闸门统一计数，互不污染主工作区，也防止本机并发 Agent 过载。

> **需实测确认的飞书平台细节（诚实声明）**：飞书开放平台中，机器人 A 在群里发送消息并 `<at user_id="botB_open_id">` 时，平台是否会向同群机器人 B 推送 `im.message.receive_v1` 事件以及 `sender.sender_id.open_id` 的实际取值形态（部分企业应用版本下 app 发消息的 `sender_id` 可能为空或仅给 `app_id`），在 **Phase 3 实施前需先做一次 5 分钟的真实双 Bot 飞书群实测验证**，依据真实 payload 精确匹配 `PeerBotDirectory`，不做猜测。

---

## 6. IPC 与 Preload 契约升级

为保持向后兼容并最小化前端改造成本，采用 **“新增注册表管理通道 + 现有通道增加可选 `assistantId`”** 的平滑演进方案：

### 6.1 新增助理管理通道（`MORI_ASSISTANTS_CHANNELS`）
- `mori-assistants:list` → `AssistantProfileSummary[]`
- `mori-assistants:create` → 输入 `{ name, roleTitle, description, templateFromAssistantId? }`，返回新建的 `AssistantProfileSummary`
- `mori-assistants:update-meta` → 输入 `{ assistantId, name?, roleTitle?, description?, enabled? }`
- `mori-assistants:delete` → 输入 `{ assistantId, deleteData?: boolean }`（硬禁止删除 `personal`；删除前自动停进程、断开飞书长连接、释放浏览器 scope）
- `mori-assistants:active-get` / `mori-assistants:active-set` → 持久化记住用户上次选中的 `assistantId`
- `mori-assistants:changed` → 主进程广播事件（携带 `{ assistantId?: string; reason: "registry" | "assistant" | "operator" }`）

### 6.2 现有通道按 `assistantId` 参数化
- `mori-assistant:*`（`snapshot`、`saveSettings`、`send`、`cancel`、`newSession`、`selectSession`、`vault*` 等）：支持显式传 `assistantId`（缺省默认 `"personal"`，兼容桌宠/悬浮窗/快捷入口调用）。
- `mori-operator:*`（通道、成员、项目、策略、分诊 Dry-Run/Replay、审批、记忆、知识库）：全部支持显式传 `assistantId`（缺省报错或明确要求传入，避免前端漏传时误改到别的助理）。
- `mori-assistant:wechat-*` 与 `pet*` / `floating`：硬锁定仅作用于 `personal`。

---

## 7. 前端 UI 信息架构与组件改造

### 7.1 统一多助理工作台布局

在桌面端 Mori 视图中，告别「个人助手右上角切工作伙伴 + 飞书塞在个人设置」的割裂结构：

1. **左侧助理切换栏（Assistant Rail）**：
   - 顶部固定：**个人助理**（显示在线态、微信/飞书连接徽标、运行中呼吸点）；
   - 分隔线下方：**工作助理列表**（每个条目显示名称、角色标签、飞书在线态、待审批红点计数）；
   - 底部按钮：**「+ 新建工作助理」**（弹窗填写名称、角色定位、一句话职责，可选内置角色模板：研发伙伴 / 产品文档伙伴 / 运维排查伙伴 / 空白模板）。
2. **右侧统一工作台（按当前选中的 `activeAssistantId` 渲染）**：
   - 顶栏展示当前助理名称、角色标签、启停状态与快捷打开「本助理独立浏览器」按钮；
   - 统一 5 大主视图 Tab（个人助理与工作助理结构一致）：
     1. **对话**：当前助理的独立对话流（桌面端 + 绑定 IM 来源角标）与会话切换；
     2. **消息与审批**：当前助理的入站事件流、分诊白盒追踪、需求卡与待审草稿（个人助理开启分诊或绑定飞书后也可在此查看）；
     3. **记忆库**：复用改造后的 `MoriOperatorMemoryTab`（传入 `assistantId`）；
     4. **知识库**：复用改造后的 `MoriOperatorKnowledgeTab`（传入 `assistantId`，新增「新建/导入本地 Markdown 文档」能力，不再只支持飞书链接）；
     5. **设置与能力**：分组呈现当前助理的独立配置：
        - 基础与角色（名称、角色定位、人设指令、工作区路径/Git 备份）
        - 模型与分诊（主模型/思考强度、入口模式「直进 / 分诊」、第一关分诊模型与策略热调、流控）
        - 扩展能力（独立 MCP 勾选与审批、独立 Skills 勾选、独立密码箱、独立浏览器 Session 开关、Computer Use 开关）
        - 项目范围与派发（全部项目 vs 白名单项目接入、默认派发模型/Worktree）
        - 连接通道与成员：
          - 个人助理：微信绑定、可选个人飞书 Bot（标注仅 Owner 私聊）、桌宠与快捷键；
          - 工作助理：工作飞书 Bot 配置、成员同步与身份定级、同群多 Bot 协作开关与跳数上限、快速引导向导。

### 7.2 设置弹窗与悬浮窗边界
- **桌面悬浮球 / 桌宠 / 全局快捷键**：始终固定打开与交互 `personal`（个人助理），不被工作助理干扰。
- **全局设置页的「Mori」菜单**：拆分为简洁总览或直接引导进入对应助理的「设置与能力」Tab，不再把工作伙伴的飞书配置硬塞进个人助理的保存栏里。

---

## 8. 分阶段实施路线与验收标准

为保证每个阶段都能独立编译、通过类型检查与自动化测试，不留半成品悬空状态，拆分为 4 个里程碑：

### Phase 1：多实例底座、物理存储、浏览器隔离与微信解耦
- **核心改动**：
  - 新增 `shared/mori-assistants.ts`、`main/assistant-registry.ts`（注册表 + 目录路径解析 + 老数据无损迁移逻辑）；
  - 改造 `shared/browser.ts` 与 `main/browser-host.ts`，支持 `moriBrowserScopeId(assistantId)` 与 `Map<string, AbortSignal>` 并发跟踪；
  - 改造 `main/operator-store.ts`、`main/operator-memory-service.ts`、`main/operator-knowledge-service.ts` 支持传入任意 `dbPath` / `knowledgeDir`，解耦对单一 `<userData>/mori-operator.sqlite` 的假设；
  - 从 `main/operator-host.ts` 彻底移除 `WeChatIMAdapter` 注册与 `notifyOwnerAlert` 微信兜底逻辑，删除/归档无用的 `main/wechat-im-adapter.ts`。
- **验收标准**：
  - 单测覆盖：注册表 CRUD、禁止删除 `personal`、老数据升级迁移幂等性、两个 `assistantId` 对应不同浏览器 `partition`、工作助理告警零触达微信。
  - 现有主进程测试全部通过，`bun run typecheck` 通过。

### Phase 2：统一助理引擎（`UnifiedAssistantInstance`）与多进程能力隔离
- **核心改动**：
  - 将 `MoriAssistantService` 参数化（接收 `assistantId`、`kind`、`stateFilePath`、`vaultFilePath`、`codexHome`、`workspacePath`、`browserScopeId`、`capabilities`），补齐 `mori_knowledge_*` 本地+飞书知识库工具（`main/mori-assistant-knowledge-tools.ts`）与每轮知识库动态召回；
  - 将 `OperatorHost` 重构为可按 `assistantId` 多实例化的 `AssistantOperatorEngine`，补齐 `routingMode: "direct" | "triage"` 统一入口，清理 `TriageWorkScope` 中 `mori_personal_tool` → `assistant_builtin_tool`；
  - 修复 `mori_session_search` 与 Frozen Snapshot 的项目过滤范围（按各助理 `projectScopeMode` 精确隔离，排除其他助理会话）；
  - 新增 `main/mori-assistant-manager.ts`，落地进程 Lazy Spawn + 空闲回收、定时任务 `assistant_action` 按 `threadId` 路由、以及 `context-reference-mcp-gateway.ts` 按 `DispatchJob` 归属路由；
  - 重构 `main/index.ts` 与 `preload/index.ts`，全面切换为经 `MoriAssistantManager` 分发。
- **验收标准**：
  - 集成测试覆盖：个人助理 + 2 个工作助理并行运行，验证彼此的进程目录、MCP 网关、Skills、密码箱、记忆库、知识库、会话检索 100% 物理隔离；验证个人助理支持开启分诊与读写个人知识库；验证工作助理支持独立工作密码箱与独立浏览器工具且不依赖个人助理开关。

### Phase 3：多飞书通道绑定、个人飞书门禁与同群多 Bot 协作
- **核心改动**：
  - 先进行一次真实双飞书 Bot 同群事件实测，确认 `sender_type === "app"` 与 `sender_id` 真实字段格式并记录结论；
  - 取消 `feishu:default` 单实例硬编码，在 `MoriAssistantManager` 落地全局 `appId` 互斥校验与 `PeerBotDirectory`；
  - 落地个人助理飞书通道的 `owner_only` 单主人硬门禁（复用 `FeishuIMAdapter`，拒绝非 Owner 与外部群）；
  - 落地同群多 Bot 协作机制（同伴身份识别 + `groupPeerCollaboration.enabled` + `maxHops` 熔断 + 冷却窗 + 未知外部机器人丢弃）；
  - 更新 `shared/operator-setup-readiness.ts`，使其按指定 `assistantId` 独立评估就绪度，不再检查个人助理状态。
- **验收标准**：
  - 自动化测试覆盖：同 `appId` 绑定两个助理被硬拒绝；个人飞书收到非 Owner 消息被硬拦截且不触发个人进程；同群双 Bot 收到 `@A` 仅 A 响应、A `@B` 触发同伴协作、达到 `maxHops` 自动熔断不死循环。

### Phase 4：前端统一多助理工作台、快速引导升级与端到端冒烟
- **核心改动**：
  - 改造 `MoriAssistant.tsx` 与 `App.tsx`，落地「左侧助理切换栏（1 个人 + N 工作 + 新建）+ 右侧统一工作台」与按 `activeAssistantId` 切换右侧内置浏览器 Scope；
  - 参数化改造 `MoriOperatorInspector.tsx`、`MoriOperatorMemoryTab.tsx`、`MoriOperatorKnowledgeTab.tsx`（新增本地 Markdown 创建/编辑/导入）、`MoriOperatorPolicyTab.tsx`、`MoriOperatorFeishuSettings.tsx`、`MoriOperatorSetupWizard.tsx`、`MoriVaultSettings.tsx`、`MoriSkillsSettings.tsx`；
  - 彻底清理旧的「飞书塞在个人设置 Tab」「引导 Step 1 改写个人助手设置」「工作伙伴/接线员文案不统一」问题；
  - 在 dev 环境下通过 CDP 冒烟验证完整交互流程（新建工作助理 → 独立配置 MCP/Skills/密码箱/知识库/记忆/浏览器/飞书 → 切换个人助理确认完全隔离）。
- **验收标准**：
  - `bun run typecheck`、全量单元测试、桌面端构建与 CDP 冒烟全部通过；零 console 错误，零数据串域。

---

## 9. 工程风险与边界声明

1. **内存与进程资源控制**：多工作助理场景下，若同时常驻多个 `codex app-server` 与 `McpHubGateway` 子进程，本机内存占用会线性上升。因此 Phase 2 **必须同步实现 Lazy Spawn 与空闲回收**（仅保持轻量的飞书 `WSClient` 长连接在线，有消息才按需拉起对应助理的 `codex` 与 MCP 进程）。
2. **多助理共享同一台电脑的 OS 桌面**：Computer Use 操作的是宿主操作系统唯一桌面，无法像浏览器 Partition 一样物理隔离，因此工作助理默认关闭 `computerUseEnabled`，并在开启 UI 上明确提示共享桌面风险。
3. **飞书多 Bot 同群事件限制**：若实测发现飞书平台在群聊中不向其他机器人推送某类机器人卡片/消息，需在 UI 和文档中诚实标注平台边界（如要求 Bot 间交接使用普通文本 `@` 而非卡片），绝不伪造不支持的协作能力。
4. **不修改 README**：遵循仓库约定，本计划及后续代码落地期间不擅自修改任何 README 文件。
