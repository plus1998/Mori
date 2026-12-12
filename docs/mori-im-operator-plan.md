# Mori 多平台 IM 接线员与全局协作系统 — 总体规划方案

> 状态：定稿 v1.4（已锁定全部核心决策，并吸纳全链路顺畅度走查的 7 项工程优化：工作 Agent 保持 `allow_all` + Git Worktree 隔离、主人高置信直派短路、第二关按身份物理拆分轻量化、文档确定性保真转换、审批减点击与微信多卡防误批）  
> 第一版参考实现：**飞书企业自建应用 + 既有微信统一升级为多渠道主人联系方式**（架构上支持后续扩展钉钉、企业微信、Slack、Teams、Notion 等）。

---

## 1. 已确认的核心前提与产品定位

### 1.1 已拍板前提

1. **平台无关的抽象核心**：IM 通讯通道与外部文档平台均做统一抽象 + 显式能力声明，第一版以**飞书**落地，不把业务逻辑写死在飞书上。
2. **目标场景为企业应用**：具备企业成员身份体系、私聊与群聊、云文档读写等完整企业协作能力。
3. **外部文档“用户主动投喂 + 整理落盘本地 + 显式触发更新”**：第一版**不开放飞书/平台在线搜索，不让 Agent 自主搜索远端云文档**；统一由用户主动发送文档链接，Mori 尝试读取（无权限则直接如实告知），读取成功后**整理成结构化本地 Markdown 知识文档**并记录原链接与版本号；日常直接检索和读取本地整理后的文档，不重复请求远端 API，仅当用户明确说明文档有更新时才重新拉取并刷新本地文档。
4. **分层审批思路**：任务经授权后，项目内工作 Agent 本身**完全访问**；他人提出的需求先建**需求卡**经主人同意；跨边界的**敏感操作**仍需主人同意；机器人可与设定的主人直接私聊沟通，每个外部用户都有独立身份。
5. **统一个人助理（多渠道主人身份）**：微信和飞书都不是孤立通道，而是**同一个主人（Owner）的多个联系方式**。主人无论从桌面端、微信还是飞书呼叫 Mori，都直连同一位个人助理——共享同一套全局记忆、项目画像、文档目录、待办与快慢分离调度引擎，并支持跨通道查询与批复（例如在微信里查看/批复飞书收到的需求卡）。

### 1.2 角色定位

* **对外部成员 / 群聊（对外前台）**：快速响应、识别身份、基于授权文档目录与公共知识直接解答；涉及改代码/执行类需求，先澄清关键信息再创建**需求卡**等待主人同意。
* **对主人私聊（内部控制塔）**：直连所有项目、全局记忆与完整文档目录；直接派发执行（免需求卡）；集中接收他人需求卡审批、敏感红线审批、任务异常告警与状态汇报。
* **对项目内 Agent（执行车间）**：拿到授权派发单后全速推进工程，只对显式敏感红线请示主人，并通过结构化协议向接线员回报进度、提问、交付结果、建议沉淀记忆或写回云文档。

### 1.3 核心工程原则

1. **能力协商，绝不假装平台一致**：不同平台能力差异通过 `capabilities` 显式声明，按真实能力分支处理；缺少某能力时明确走对应的合法路径或显式报错，**不用静默兜底掩盖缺口**。
2. **两关极简流水线，第一关必配且模型可切换**：入口固定走**「第一关结构化分诊门禁（必配：可选 Jev/SystemOne 或普通 LLM，输入输出契约完全一致）→ 第二关 Mori 接线员处理」**，耗时的编码与工程任务全部异步派发给项目内 Agent 执行，保持接线员自身轻快。
3. **硬权限隔离，不靠 Prompt 约束**：非主人会话的记忆范围、文档目录可见域、工具集合在主进程代码层做物理隔离，防越权和提示词注入。
4. **无权限如实汇报**：读取外部文档或调用外部平台接口遇到权限不足、链接失效或内容不支持解析时，直接明确告知用户原因与所需授权动作，绝不用猜测或兜底内容掩盖。

---

## 2. 总体架构总览

```mermaid
flowchart TD
  subgraph Providers["外部平台适配层 (可插拔, 显式能力声明)"]
    FS_IM["FeishuIMAdapter (一版实现: 企业应用 WS长连接)"]
    WX_IM["WeChatIMAdapter (主人个人联系方式之一, 接入统一引擎)"]
    OT_IM["Future IM Adapters (钉钉/企微/Slack/Teams)"]
    FS_DOC["FeishuDocumentProvider (一版实现: Docx/Wiki API)"]
    OT_DOC["Future Doc Providers (Notion/Confluence/钉钉文档)"]
  end

  subgraph Core["Mori 平台无关核心协调层"]
    CH_REG["IMChannelRegistry & Capability Router"]
    DOC_REG["ExternalDocumentRegistry (按用户链接拉取/显式更新/写回)"]
    ID["Identity & Policy Store (主人/协作者/同事/访客 + 权限域)"]
    JEV["第一关: 结构化分诊门禁 (必配: Jev/SystemOne 或 普通 LLM)"]
    OP["第二关: Mori 接线员 (按身份与话题隔离, 直答/澄清/建卡/派发)"]
    MEM["Global Memory Store (四层记忆 + 权限硬过滤)"]
    CAT["Local Knowledge Docs & Source Map (本地整理文档 + 原链接/用途/版本)"]
    CARD["Request Card & Approval 状态机 (打通 Project Todo)"]
    DISP["Dispatch Coordinator (派发单持久化 + 双向桥接 + 红线拦截)"]
  end

  subgraph Agents["项目工作空间层 (多项目并发)"]
    A1["项目 A Agent 会话 (Claude/Codex/Pi/ACP)"]
    A2["项目 B Agent 会话 (Claude/Codex/Pi/ACP)"]
    MCP["mori_context MCP (Operator Bridge 工具)"]
  end

  FS_IM & WX_IM & OT_IM <--> CH_REG
  FS_DOC & OT_DOC <--> DOC_REG
  CH_REG --> ID --> JEV --> OP
  JEV -.->|"群闲聊丢弃 / 注入拦截"| CH_REG
  OP <--> MEM
  OP <--> CAT
  OP -->|"用户发链接/要求更新时拉取远端"| DOC_REG
  OP -->|"外部需求"| CARD
  CARD -->|"审批卡 -> 主人私聊"| CH_REG
  CARD -->|"主人同意/直接派发"| DISP
  OP -->|"秒回/快答/进度查询"| CH_REG
  DISP -->|"Dispatch Brief + Full Access"| A1 & A2
  A1 & A2 <--> MCP
  MCP <-->|"进度/请示/交付/记忆候选/文档按需读写"| DISP
  DISP <--> DOC_REG
  DISP -->|"敏感红线确认 -> 主人私聊"| CH_REG
  DISP -->|"交付回复 / 外发复核卡"| CH_REG
```

---

## 3. 平台无关抽象层设计（IM 通道与文档平台解耦）

因为不同企业平台的协议、消息载体、卡片交互和文档接口差异很大，核心层**绝不直接出现 `feishu_*` / `wechat_*` 字段**，而是拆成两套正交的接口抽象。

### 3.1 `IMChannelAdapter`（消息与交互抽象）

核心层只和标准化消息模型对话：

* **标准化地址模型（`ChannelAddress`）**：
  * `channelId`（实例 ID，例如 `feishu:corp-main`、`wechat:personal`）
  * `platform`（`feishu` | `wechat` | `dingtalk` | `wecom` | `slack` | ...）
  * `chatType`（`direct` | `group`）
  * `chatId`（私聊会话或群 ID）
  * `threadKey`（话题串/根消息标识，平台不支持时为空）
  * `replyToMessageId`（回复锚点）
  * `senderPlatformId`（如飞书 `open_id` / `union_id`，用于映射统一 `principalId`）
* **显式能力矩阵（`IMChannelCapabilities`）**：

| 能力字段 | 含义 | 飞书企业应用（一版） | 微信 iLink（兼容） | 能力缺失时的明确策略（不伪造） |
| :--- | :--- | :---: | :---: | :--- |
| `reactions` | 对消息贴表情作为毫秒 ACK | ✅ | ❌ | 微信走 `typingIndicator`，无此能力平台直接跳过 |
| `typingIndicator` | 发送“对方正在输入”状态 | ❌ | ✅ | 飞书用 Reaction 或占位状态卡 |
| `threads` | 原生话题串隔离多任务 | ✅ | ❌ | 线性会话用显式编号（如 `#104`）区分 |
| `interactiveCards` | 交互式审批/进度卡片与按钮回调 | ✅ | ❌ | 无卡片平台渲染结构化文本并解析显式指令（如「同意 #104」） |
| `cardUpdateInPlace` | 原地更新已发出卡片（刷进度/更新审批态） | ✅ | ❌ | 追加一条状态更新消息 |
| `groupChat` & `mentions` | 群聊接入与 `@机器人` 检测 | ✅ | ❌ | 仅单人私聊模式 |
| `directMessageByUser` | 主动私聊指定用户（用于主人控制塔） | ✅ | 仅已绑定本人 | 若无法主动私聊主人则启动时报错阻塞启用，不静默降级 |
| `userDirectory` | 按用户 ID 查询企业姓名/部门/邮箱 | ✅ | ❌ | 需主人手动维护昵称档案 |
| `richAttachments` | 文件/图片/链接卡片收发 | ✅ | 仅图片 | 超出支持类型明确提示用户不支持 |

* **核心方法契约**：
  * 生命周期：`connect()`、`disconnect()`、`health()`
  * 入站事件流：`onMessage(NormalizedInboundMessage)`、`onCardAction(NormalizedCardAction)`（仅 `interactiveCards: true` 时发射）
  * 出站操作：`addReaction?()`、`sendMessage()`、`sendCard?()`、`updateCard?()`、`uploadAttachment?()`、`resolveUserProfile?()`

### 3.2 `ExternalDocumentProvider`（云文档与知识库抽象）

文档读写能力与 IM 解耦（例如未来可能是「飞书 IM + 飞书文档」，也可能是「Slack IM + Notion 文档」）：

* **显式能力矩阵（`DocumentProviderCapabilities`）**：
  * `readByUrl` / `readByToken`：按用户提供的链接/标识读取远端文档内容（输出标准化 Markdown + `revisionId` + 标题，无权限时返回明确权限错误）
  * `createDocument` / `updateDocument`：将本地产出 Markdown 写回云端生成或更新文档
  * `optimisticLock`：写回/更新前按 `revisionId` 做并发冲突检测
  * `remoteSearch`：**第一版显式关闭（不开放给 Agent 自主搜索远端库）**，保留接口字段供未来按需评估
* **一版实现：`FeishuDocumentProvider`**
  * 识别用户发来的飞书文档/Wiki URL（解析 `wiki_token` / `docx_token`）；
  * 仅在用户主动发送链接或明确要求刷新更新时调用飞书 Wiki + Docx API 拉取 Blocks，整理为本地 Markdown 文档保存；无读取权限时直接明确提示用户授权；
  * 写回时将 Markdown 转为飞书 Docx Blocks，新建并挂载到指定 Wiki 节点，或按 `revision_id` 校验后更新已有文档。

---

## 4. 核心难题一：接线员（Mori 助手）与项目内 Agent 的双向交互

### 4.1 现有代码的真实缺口（对照现状）

基于当前 [mori-assistant-service.ts](file:///Users/plus/Desktop/workspace/ai/eco-coding/apps/desktop/src/main/mori-assistant-service.ts) 与 [mori-assistant-wechat.ts](file:///Users/plus/Desktop/workspace/ai/eco-coding/apps/desktop/src/main/mori-assistant-wechat.ts)，存在 6 处必须补齐的硬缺口：

1. `mori_send_to_task` 往**已有工作会话**派发时，不记录 `taskIds` 和回传目标，完成后不会通知 IM。
2. `taskOrigins` 按 `threadId` 存单条，不是按**单次派发（`dispatchId`）**追踪，同一会话被不同来源触发会互相覆盖。
3. `taskChanged` 遇到 `failed` / `blocked` / `awaiting_plan` 直接 `return`，异常和卡住时 IM 侧永久失联。
4. `mori_list_threads` 硬截断最近 50 条、不支持按项目/关键词/状态筛选，且没有会话摘要，无法稳定判断复用还是新建。
5. 接线员与项目 Agent 之间没有结构化双向协议，只能靠结束后截最后 4 条消息丢回主队列总结。
6. `MoriAssistantService` 是全局单一串行队列 + 默认重模型，多消息并行会被阻塞或强行 `steer` 串台。

### 4.2 双向结构化协作协议

将交互拆为 **下行派发、上行桥接、主进程状态监控** 三层：

#### A. 下行通道（接线员 → 项目 Agent）：`DispatchJob` + `Dispatch Brief`

每次派发在 SQLite 创建持久化 `DispatchJob` 记录（绑定 `dispatchId ↔ requestCardId ↔ channelAddress ↔ statusCardId ↔ projectPath ↔ threadId ↔ targetTurnId`），并向目标工作会话注入结构化简报：

* **任务与请求背景**：需求描述、请求方角色摘要（脱敏，不含无关隐私）、关联 `@todo` 引用；
* **相关本地知识文档清单**：接线员从本地已整理知识库中筛选出授权可见的相关文档（`docId` + `title` + `purpose` + `localPath` + 原 `url`），供项目 Agent 按需直接读取本地整理稿；
* **执行授权边界**：工作区内 `Full Access`（复用/扩展 `bashReviewMode: "allow_all"`），显式列出跨边界红线，声明允许使用的 `operator_*` / `doc_*` 工具。

#### B. 上行通道（项目 Agent → 接线员）：复用 `mori_context` MCP 暴露 Operator Bridge 工具

Mori 已经为所有工作会话（Claude / Codex / Pi / ACP）统一注入了按 `threadId` 鉴权的 `mori_context` MCP 网关（参见 [context-reference-mcp-gateway.ts](file:///Users/plus/Desktop/workspace/ai/eco-coding/apps/desktop/src/main/context-reference-mcp-gateway.ts)），在其中新增受 `dispatchId` 绑定的协作工具：

| 工具名 | 用途 | 主进程行为 |
| :--- | :--- | :--- |
| `operator_report_progress` | 汇报阶段进度（如“已复现问题，正在修复并补单测”） | 不阻塞 Agent；主进程按通道能力原地更新进度卡（或记入状态流） |
| `operator_ask_owner` | 遇到业务歧义或方案决策，向主人提问 | 挂起等待回复（或进入持久化 `waiting_owner` 态），向主人控制塔发提问卡；主人回复后原样返回 Agent |
| `operator_deliver` | 完成时的结构化交付 | 收集：技术摘要（给主人）、对外回复建议（给需求方）、产物附件路径、**记忆候选（`memoryProposals`）**、**新文档登记/写回提议（`docWriteProposals`）** |
| `doc_list_catalog` | 按项目/关键词查本派发单授权可见的本地知识文档目录 | 毫秒级返回本地文档目录（`docId`、标题、用途、原 URL、最近同步时间） |
| `doc_read` | 按 `docId` 读取已整理落盘的本地知识文档 | 校验权限 → 直接读本地 Markdown 整理稿（**不触发远端搜索，也不重复拉远端 API**） |
| `doc_write` | 将产出文档新建或更新到云端文档平台 | 校验 `revision_id` 乐观锁与写入审批策略（草稿区直写 / 共享区弹主人确认卡）→ 成功后同步保存/更新本地整理稿与原链接映射 |

#### C. 主进程硬监控（不依赖模型自觉）

* **未调 `operator_deliver` 就结束**：监听 `run.completed`，提取本轮完整最终答复和工具产物，走轻量整理后按外发策略交付。
* **失败 / 阻塞 / 取消 / 超时**：监听 `run.failed` / `run.cancelled` / 心跳超时，抽取 `readThreadErrors` 诊断信息，立即私聊通知主人（附重试/接管选项），并向需求方同步诚实状态。
* **桌面端人工接管同步**：主人在 Mori 桌面端直接介入该会话（追加指令或取消）时，主进程同步更新对应 `DispatchJob` 与 IM 状态卡。

### 4.3 路由决策：复用已有会话 vs 新建会话

1. **话题强绑定**：用户在 IM 某条已有话题串或需求卡下追问 → 命中绑定的 `threadId`，直接追加；若该会话上下文已耗尽或已归档，则开新会话并注入旧会话摘要引用。
2. **项目 + 主题检索**：升级 `mori_list_threads` 支持按 `projectPath`、`status`、`query` 过滤并返回滚动摘要（rolling summary）；命中高度相关活跃会话时复用。
3. **新独立事项**：开新 `threadId`，避免上下文互相污染。
4. **同会话并发排队**：目标会话正忙时正常排队，并明确告知 IM 端当前处于排队状态，不伪装成已开跑。

### 4.4 两关下发判定机制：怎么决定该不该下发给项目 Agent

核心分界线只有一个：**完成这件事需不需要接触项目里的实时源码、文件或运行环境**。整个入口收拢为极简的**两关处理模型**（不再额外拆分独立裸 HTTP 回复 API 层）：

#### 前置硬规则（零模型短路，`< 300ms`）
* 话题强绑定（回复已有任务卡/话题串）、卡片审批按钮回调、显式管理指令（`/status` `/cancel`）、投喂飞书文档链接、以及 `Guest` 陌生人来访，直接由主进程代码短路处理；
* 身份硬门禁：非 `Owner` 永远不能跳过需求卡直接下发写/执行类任务给项目 Agent。

#### 第一关：结构化分诊门禁（必配，支持 Jev/SystemOne 或普通 LLM，契约完全统一）

启用 IM 接线员通道前**必须配置第一关分诊模型**（未配置时阻止启用，绝不静默跳过）。第一关复用 Mori 审批模型路由（`ApprovalModelRoute`）的同源架构：**无论是 SystemOne（Jev）还是普通 LLM，喂入同一份 `TriageState`，输出同一套 `TriageDecision` Schema**：

* **统一输入 `TriageState`**：合批消息正文与附件摘要 + 发言人身份与权限域 + 所有本地项目列表（名称/别名/职责描述）+ 本地 FTS5 召回的 Top-3 知识文档摘要 + 目标候选会话滚动摘要 + 当前规则约束。
* **统一判别项 `TriageDecision`**：
  1. **`work_scope`（枚举）**：`operator_direct`（记忆/本地文档/状态即可直答）/ `project_agent_readonly`（必须读项目实时源码或日志，不改文件）/ `project_agent_mutate`（改代码、跑命令或工程交付）/ `mori_personal_tool`（Mori 助手本机操控/浏览器/账号/定时）/ `ignore`（群无关闲聊）
  2. **`target_project`（枚举）**：各本地项目 ID + `ambiguous` + `none`
  3. **`target_thread`（枚举）**：候选活跃会话 ID + `new_thread` + `none`
  4. **`local_knowledge_sufficient`（布尔/概率）**：本地召回文档与记忆是否足以直接准确回答，无需翻源码？
  5. **`needs_clarification` / `injection_risk`（布尔/概率）**：执行前是否缺少关键信息？是否存在越权套话/注入嫌疑？
* **两类后端的显式差异（不混为一谈）**：
  * **Jev（SystemOne）**：走 `/systemone` 协议，一次并发输出各题校准概率分布 `probabilities` + `confidence`，无自然语言 `rationale`（需放开现有代码对 `apiCompat === "system_one"` 仅限审批的硬编码校验）；
  * **普通 LLM**：走 Mori 本地 Gateway + 严格 JSON Schema Structured Output，返回完全相同的枚举字段、自评 `confidence` 与简短 `rationale`；在日志与排查界面明确标注 `backend: "system_one" | "llm"`，若 LLM 返回非法 JSON 直接报错并落入排查记录，不静默猜结果。
* **第一关硬门控**：
  * `ignore` 直接丢弃；高危 `injection_risk` 直接拦截；
  * `operator_direct` 且 `local_knowledge_sufficient` 达标 → 标记“接线员直答”；把握不足则不硬答，标记升级排查或如实说明本地资料不足；
  * **主人高置信直派短路（Fast Dispatch）**：若发送人是 `Owner`、且 `project_agent_*` 命中具体项目与会话且置信度达标、无需澄清 → **主进程直接创建 `DispatchJob` 并秒回“已派发”状态卡（附一键改派/取消按钮），无需再绕第二关重推理转一圈**；
  * 其他需要生成回复/澄清/建需求卡的分支 → 携带确定性路由提示进入第二关；
  * `target_project` 置信度落在灰区或为 `ambiguous` → 绝不瞎猜乱派，进入第二关弹选项目卡片/追问确认。

#### 第二关：直接交给 Mori 接线员处理
* Mori 接线员拿到第一关的结构化判别结果与召回上下文，直接负责：**直答 / 追问澄清 / 建需求卡推主人 / 处理复杂派发与个人事务**（同时允许试答后由主人一句“去代码里核实下”一键升级派发）。
* **对 Mori 接线员自身的三项必要改造**：
  1. **按身份物理拆分运行时（告别单进程反复重启）**：拆分「主人会话（挂完整助手能力）」与「非主人接待会话（物理不挂电脑操控/密码箱/浏览器/模型管理等高危工具，走轻量会话池或同进程多 thread）」，严禁多话题并发时反复 kill/respawn `codex app-server`；
  2. **自身保持轻量化**：接线员默认用**低/中思考强度**，把高思考深度留给干实活的项目 Agent；
  3. **重活彻底外包给项目 Agent**：不在接线员回合里跑耗时的项目工程任务。

---

## 5. 核心难题二：全局记忆系统设计

### 5.1 四层结构化记忆模型（全部本地 SQLite，不含外部文档正文）

| 层级 | 内容 | 示例 | 默认可见域 |
| :--- | :--- | :--- | :--- |
| **L1. 身份与关系（People）** | 跨平台统一 `principalId`、平台账号映射、姓名、部门/角色、信任等级、沟通偏好、关联项目 | “张三（飞书 `ou_xxx`），前端负责人，Trusted，负责 App 项目” | 本人基础信息对本人可见；关系备注 `owner_only` |
| **L2. 项目画像与路由（Projects）** | 项目路径、业务别名、职责简介、技术栈、常用分支、默认内核/模型、绑定的 IM 群与云文档目录 | “`eco-coding` 别名 Mori，Electron+Bun，默认 Codex，关联文档集『Mori 架构』” | 授权给该项目的成员可见基础画像 |
| **L3. 主人规则与长期事实（Owner Rules & Facts）** | 主人习惯、审批与外发策略、全局业务决策 | “周五封版期拒绝非 P0；李四问支付文档直接答，改代码必须我批” | `owner_only` |
| **L4. 情景与任务摘要（Episodic）** | 历史需求卡结论、排障经验、会话滚动摘要（仅存结论和文档指针，不复制云文档原文） | “12-08 修复了长连接重连重复消费，详见文档指针 `doc_12`” | 继承来源项目/会话可见域 |

### 5.2 分层加载、缓存保护与权限防火墙（借鉴 Hermes 实践）

* **Frozen Snapshot（冻结快照保 Prompt Cache）**：
  * 会话启动时，根据 `callerPrincipal` 组装对应可见域的精炼微索引（控制在 **~1.5K~2K tokens** 内，按层设硬字符配额）注入 System Prompt 前缀并**在当前会话内冻结**；
  * 会话中途通过记忆工具执行 `add / replace / remove` 时**立刻落盘**，但**不中途改写静态 System Prompt**，避免击穿 Anthropic/OpenAI 的前缀 Prompt Cache；
  * 动态召回的记忆片段与按需读取的本地知识文档内容，一律注入到**当轮用户消息侧**，做到动静分离。
* **常驻微索引内容**：
  * 当前所有项目名录（`名称 + 别名 + 一句话职责`）；
  * 当前发言人的身份摘要与当前群绑定关系；
  * 仅在主人会话或主进程内部路由阶段加载主人规则，**对外回复阶段物理剔除所有 `owner_only` 记忆**。
* **按需毫秒级精确检索（FTS5，不先上黑盒向量库）**：
  * **记忆检索**：本地 SQLite FTS5 检索四层记忆，所有查询强制带 `callerPrincipal`，**在 SQL `WHERE` 子句层按 `visibilityScope` 物理过滤**；
  * **历史对话回忆（`session_search`）**：直接给 Mori 既有的本地 SQLite `Conversation V2` 建立 FTS5 全文索引，按 BM25 关键词精确拉回历史会话原始消息片段（解决“上次谁在哪个项目改了什么/报过什么错”的回忆问题，零额外 LLM 搜索开销）。

### 5.3 记忆保鲜闭环（配额精炼 + 后台异步复盘）

* **硬配额倒逼精炼**：核心常驻记忆采用 `add / replace / remove` 工具语义与字数/条数配额，避免无限追加导致信噪比劣化；程序性操作套路继续沉淀到 Mori 既有的 `Skills`（渐进式披露），与事实记忆严格分离。
* **主人显式指令**：在微信、飞书私聊或桌面端说“记住：……”，直接写入并回执确认。
* **后台异步复盘与交付提议（不阻塞前台回复）**：
  * 项目 Agent 通过 `operator_deliver` 提交 `memoryProposals`，或任务结束后由轻量后台复盘进程异步提炼项目踩坑经验/情景摘要；
  * 普通项目经验与情景摘要可自动归档并标明来源；涉及**身份定级、权限放宽、审批规则修改**的提议必须主人确认后才生效。
* **可观测与可编辑**：桌面端提供记忆管理面板，支持按层级/项目检索、编辑、合并和删除，防止记忆漂移与污染。

---

## 6. 核心难题三：外部文档的投喂导入、本地整理与按需更新

落实「**第一版不开放远端搜索、不让 Agent 自主搜云文档；由用户主动发链接 → 尝试读取（无权直接说）→ 整理为本地 Markdown 知识文档 → 日常读本地，仅用户说明有更新时才重拉远端**」策略。

### 6.1 本地知识文档与来源映射模型（`LocalKnowledgeDocStore`）

每份导入的外部文档在本地存为两样东西：**一份整理后的可读 Markdown 文件**（存于 Mori 助手独立工作区 `knowledge/` 目录，支持桌面端查看/编辑与 Git 备份）+ **一条 SQLite 元数据映射记录**：

```text
KnowledgeDocumentEntry:
  - id                // Mori 内部稳定引用 ID (如 doc_01J...)
  - provider          // 来源平台 (如 "feishu", "local", 未来 "notion" / "dingtalk")
  - externalToken     // 远端文档标识 (如 wiki_token / docx_token)
  - sourceUrl         // 用户发来的原始文档链接
  - remoteRevisionId  // 上次拉取时的远端版本号 (用于显式更新时对比是否变化)
  - localPath         // 整理后保存的本地 Markdown 路径 (位于助手独立工作区 knowledge/ 下)
  - title             // 文档标题
  - purpose           // 用途说明（这份文档解决什么问题、什么时候应该查阅）
  - tags              // 关键词标签
  - boundProjectPath  // 关联的本地项目路径（可选）
  - visibilityScope   // 谁有权检索与读取: owner_only | project:<path> | colleague | public
  - writePolicy       // 写回云端策略: read_only | owner_confirm | auto_draft
  - addedBy           // 投喂人 (principalId)
  - syncedAt          // 最近一次拉取并整理的时间
```

### 6.2 完整工作流（收链 → 试读 → 整理落盘 → 日常本地读 → 显式更新）

1. **用户主动发链接（唯一远端导入入口）**：
   * 主人或授权用户在飞书/微信里发来一条飞书文档链接（可附一句用途，如「这是支付接口文档，放到支付项目里」）。
   * **权限与归属前置校验**：若是非主人发来的链接，仅作为当前需求/问答上下文或待主人确认入库，绝不允许非主人直接覆盖主人已有知识库。
2. **尝试拉取远端文档（范围明确、无权如实报错）**：
   * 一版明确只支持 **`docx`** 和**指向 `docx` 的 `wiki` 节点**；遇到电子表格（`sheet`）、多维表格（`bitable`）、老版 `doc` 等类型时**直接明确告知暂不支持**；
   * 主进程通过 `ExternalDocumentProvider.readByUrl(url)` 尝试读取远端正文与 `revision_id`；
   * **没有读取权限 / 文档不存在**（飞书企业机器人默认无权读取员工个人私有文档）：**直接给出一步操作指引**（「无法读取该飞书文档：机器人暂无权限，请在文档右上角分享/协作者中添加应用『Mori』为可阅读，完成后回复我重试」），不伪造、不兜底；
   * 若遇到不支持无损转换的复杂块（如画板、嵌入多维表格），在整理结果中显式标注跳过的块类型，不静默丢弃。
3. **无损转换 + 头部摘要落盘为本地 Markdown 文档**：
   * **正文确定性保真**：由程序确定性将 Docx Blocks 无损转为完整 Markdown（100% 保留字段名、参数表、错误码与代码块，**绝不让 LLM 改写总结正文导致细节丢失**）；
   * **头部轻量摘要**：仅在文件顶部 YAML Frontmatter 由轻量整理写入 `title / purpose / summary / key_topics / tags`；写入 `knowledge/` 目录并在 SQLite 建立 FTS5 全文索引与来源映射。
   * 回复用户确认已收录（附标题、用途、关联项目与可见域，主人可随时微调）。
4. **日常使用：纯本地毫秒级检索与读取**：
   * 接线员与项目 Agent 日常通过本地 FTS5 检索与 `doc_read` 直接读取本地整理后的 Markdown 文档，**不再反复调用飞书 API**（零限流、极速、离线可用），且检索在 SQL 层强制按 `callerPrincipal` 过滤 `visibilityScope`。
5. **显式触发更新（绝不后台乱扫）**：
   * 只有当**用户明确说「这篇文档有更新，帮我刷新一下」**或再次发来同一条链接要求同步最新内容时，Mori 才按保存的 `sourceUrl / externalToken` 重新拉取远端文档：
     * 对比 `remoteRevisionId`：未变化则直接告知“远端文档未变更”；
     * 已变化则重新整理覆盖本地 Markdown、刷新 FTS5 索引，并向用户简要说明更新了哪些部分。

### 6.3 写回云文档（保存与发布）

* 当主人或项目 Agent 需要把调研总结、排障复盘、接口文档**保存回飞书**时，调用 `doc_write`：
  * **Markdown → 平台原生文档转换**：一版实现飞书 Docx Block 转换器（标题、段落样式、列表、代码块、引用、表格、图片）；
  * **并发冲突保护**：更新已有远端文档前先比对最新 `revision_id`，若远端已被他人修改则中止覆写并回报主人；
  * **分级审批**：写入主人指定的“个人/草稿目录”可配自动放行；新建或覆盖团队共享正式目录默认推**主人确认卡**，确认后再落盘，并同步把新文档的链接与整理稿登记到本地知识库。

---

## 7. 身份体系、需求卡流转与分层审批

### 7.1 四档身份矩阵

| 角色 | 识别方式 | 查文档/问答 | 提需求/执行任务 | 审批权 | 信息隔离 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Owner（主人）** | 统一 `principalId = "owner"`，同时绑定桌面端 + 微信 + 飞书主人账号（及未来其他个人通道） | 全部记忆 + 全部本地知识文档 | 直接派发，免需求卡；可跨通道查/批需求卡 | 唯一审批人 | 无限制 |
| **Trusted（核心协作者）** | 主人建档授权 | 公共 + 授权项目知识文档 | 走需求卡，主人同意后执行 | 无 | 物理屏蔽 `owner_only` |
| **Colleague（普通协作者/同事）** | 本企业成员或主人在成员面板中从外部群一键定级的常规协作者 | 仅显式标为 `public` 的公开知识文档 | 走需求卡，主人同意后执行；首张需求卡附快捷定级按钮 | 无 | 仅公共 + 本人历史 |
| **Guest（未建档外部人员）** | 尚未由主人定级的外部群/外部私聊人员（若在共同外部群中可通过 `im.v1.chatMembers.get` 自动拿姓名与 `tenant_key`） | 不可读内部文档 | 仅记录来意转告主人（主人可在首条通知/成员面板一键升为 `Colleague` 或 `Trusted`） | 无 | 零内部信息暴露 |

* **主人多渠道触达规则（Owner Contact Routing）**：
  * **主动提问回源**：主人从哪个通道（微信 / 飞书）发来指令，该任务的进度与结果默认回传到**原发起通道**（除非主人显式指定“完成后发微信/发飞书”）；
  * **被动审批/告警推送（谁来源推谁）**：外部同事在飞书提的需求卡或飞书任务触发的宿主红线审批，推飞书主人私聊；纯后台/跨通道告警走主人配置的首选通道；任意已绑定主人通道均可批复同一张需求卡或审批（状态全局同步、幂等防重复审批）。
  * **微信纯文本批复防误判**：微信端仅 1 张待审批卡时回复「同意/拒绝」直接命中；**同时存在多张待审批卡时绝不瞎猜**，明确回复待审列表并要求带编号回复（如「同意 104」）。
* **群聊澄清连续性**：Mori 在群里追问外部成员时，统一使用飞书原生楼中楼回复（`reply_in_thread: true`）并自然引导“请直接回复本条补充”；同时为 `(chatId, senderId)` 保留 10 分钟活跃澄清态，对方在群里再次 `@Mori` 时自动续接未完成的 `drafting` 需求卡。

### 7.2 双线交互与需求卡闭环（打通 Mori `Project Todo`）

```mermaid
stateDiagram-v2
  [*] --> drafting: 外部成员提需求 (信息不全先澄清)
  drafting --> pending_owner: 信息齐全, 生成需求卡并私聊推主人
  pending_owner --> queued_todo: 主人点「先收进待办」
  pending_owner --> rejected: 主人点「拒绝」 (Mori代为得体回复)
  pending_owner --> executing: 主人点「同意执行」 / 改路由补指令执行
  queued_todo --> executing: 主人后续在桌面端或IM启动
  executing --> waiting_owner: 触发敏感红线或 Agent 请示主人
  waiting_owner --> executing: 主人放行 / 回答
  waiting_owner --> failed: 主人拒绝红线或取消
  executing --> awaiting_reply_review: 任务完成, 命中「外发复核」规则
  executing --> delivered: 任务完成, 允许自动回复
  awaiting_reply_review --> delivered: 主人确认或修改回复草稿
  executing --> failed: 运行报错 / 超时 / 取消
  delivered --> [*]
  rejected --> [*]
```

* **主人审批卡核心操作（减少重复点击）**：① **同意并直发结果**（简单需求一次点完直接交付） ② **同意（完成后先审草稿）** ③ 改路由/补要求后执行 ④ 先收进对应项目 Todo ⑤ 拒绝并由 Mori 润色回复对方。
* **桌面端与 IM 数据统一**：批准或转待办的需求卡直接关联对应项目的 [ProjectTodo](file:///Users/plus/Desktop/workspace/ai/eco-coding/apps/desktop/src/shared/project-todos.ts)，桌面端打开即可看到完整来源与状态。

### 7.3 分层审批与工作区隔离策略

* **项目内工作 Agent：保持 `allow_all`（完全访问、零打扰）**
  * 一旦经主人直接派发或批准需求卡，目标项目的工作会话直接以 `bashReviewMode: "allow_all"` 高速执行，不给项目内 bash/文件操作叠加额外审批打断；
  * **Git Worktree 自动隔离（保护主人手头工作区）**：凡 IM 派发的写代码任务（`mode: execute`），默认检测本地 Git 主工作区是否 dirty 或已有同项目任务占用，优先复用 Mori 既有的 `thread-worktree-service.ts` 自动拉起独立 Worktree 执行，完成后汇报分支与改动摘要，绝不污染主人正在手动编辑的主目录；
  * **诚实边界声明**：既然工作 Agent 处于 `allow_all`，其在项目 shell 里直接调用的命令（如 `git push` 或本机已有 CLI）不受 Mori bash 审批拦截，风险控制收口在**事前需求卡立项 + Worktree 隔离 + 宿主高危能力审批 + 事后外发复核**。
* **Mori 宿主侧受控敏感操作（仍须私聊主人发审批卡）**：
  * 他人需求卡立项审批；
  * 读取 Mori 密码箱（Vault）、Computer Use 桌面操控、配置为 `always_ask` 的外部 MCP 写工具；
  * 覆盖/修改团队共享的正式云文档（`doc_write` 共享目录）。
* **对外发声复核（默认分场景）**：简单问答/进度查询自动直发；凡**需求卡完成交付回复**（除非主人审批时直接点了「同意并直发结果」）与**群聊主动发言**，默认先发草稿卡给主人点「确认发送 / 修改后发送」，同时支持对特定联系人或群一键开启“后续免复核直发”。

---

## 8. 快速响应、高并发处理与本地运行可靠性

### 8.1 接收消息的 4 级异步流水线
1. **Stage 0（协议接管 `< 20ms`，零 LLM）**：`event_id / message_id` 去重 + 落盘 SQLite `im_inbox` → 立刻返回飞书 WS ACK（杜绝飞书 3 秒超时重推风暴）；过滤机器人回声和未 `@` 群闲聊。
2. **Stage 1（极速反馈与短路 `< 300ms`，纯代码）**：按通道能力秒贴 Reaction（或微信 typing）；卡片按钮回调、显式控制指令、待回答提问、`Guest` 来访零模型直接走完。
3. **Stage 2（两关处理：第一关结构化分诊 → 第二关 Mori 接线员）**：第一关（Jev 或普通 LLM）按统一契约过滤闲聊、定路由与置信度；第二关 Mori 接线员拿确定性结果直接答复、建卡或派发，立即释放入口。
4. **Stage 3（后台重执行）**：项目 Agent 在独立执行池异步跑完并原地刷进度卡，绝不阻塞接线员。

### 8.2 大量消息涌入的 4 类治理策略
1. **同人同话题防抖合批（Debounce Coalescing）**：同一人在几秒内连发多条碎消息/文字+截图时，首条立刻贴 `👀`，开 **800ms ~ 1.5s** 短缓冲窗（硬上限 3s）合并成一个 Batch 交给第一关 Jev 与第二关接线员，防止拆出多张重复需求卡。
2. **分片串行 + 跨分片并发 + 主人保留槽位**：
   * 同 `(channelId, chatId, threadKey)` 严格串行保序；不同话题并发执行；
   * **四级优先级队列**：`P0`（审批回调/红线放行/紧急取消）> `P1`（**Owner 专属保留槽位**，外面群聊再刷屏主人呼叫永远不排队）> `P2`（同事问答与需求）> `P3`（Guest/文档整理/后台复盘）。
3. **本机项目 Agent 并发闸门与 Worktree 隔离**：限制本机全局最大并发项目 Agent 数（如默认 3 个，可配置）；IM 写代码任务默认优先启用 Git Worktree 隔离（复用 `thread-worktree-service.ts`），既不阻塞也不污染主人主工作目录；超额任务落 SQLite `DispatchJob(status = queued)` 并在卡片上**如实显示排队位次**。
4. **4 道硬背压与熔断护栏**：
   * **非主人令牌桶限流**：按单人限制每分钟分诊次数和每小时建需求卡数，超限零 LLM 直接回提示，防刷爆额度；
   * **出站 Outbox 退避 + 卡片进度合并**：统一走持久化 Outbox 应对飞书 QPS 限流，同一卡片的进度更新做 1~2s 最新值合并（Latest-Wins）；
   * **上游模型故障熔断**：连续失败/限流时短时熔断并告警主人，不雪崩重试；
   * **休眠/断线积压汇总保护**：电脑合盖恢复重连后，超过阈值（如 30 分钟，可配置）的积压执行指令不自动并发开跑，聚合成一张「离线积压汇总卡」交主人勾选确认。

---

## 9. 桌面端排查与控制台界面设计（Operator Inspector UI）

为避免接线员成为难以调试的黑盒，**在开发早期（M1~M2）同步落地桌面端排查视图**，将消息流、上下文、提示词与全链路决策完整可视化（所有凭据/API Key 始终脱敏，绝不展示明文密钥）。

### 9.1 五大核心可见面板

| 面板 | 展示内容 | 排查与操作能力 |
| :--- | :--- | :--- |
| **1. 判断提示词与模型原始收发** | 展示实际发给第一关分诊模型的**完整输入**（普通 LLM 显示 `system + user prompt + JSON Schema`；Jev/SystemOne 显示 `state + questions` 完整定义）以及**原始返回**（耗时 ms、Token 用量、Jev 各选项完整概率分布条 / LLM JSON 与 rationale、解析报错原文） | 支持在“结构化视图 / 原始 JSON & Prompt 视图”间切换、一键复制复现、查看当前生效的门控阈值 |
| **2. 所有项目与描述（Project Registry）** | 列出当前挂载的全部项目：`项目名`、`绝对路径`、`业务别名`、`职责描述`、`技术栈/常用分支`、`默认内核与模型`、`关联群/本地知识文档数`、`当前活跃会话数` | 支持**直接在线编辑项目描述与别名**，保存后下一轮分诊即生效，方便快速迭代调优路由准确率 |
| **3. 成员列表（IM Members / 飞书成员）** | 展示本主体通讯录成员、**所有共同外部群拉取的跨租户成员**及已绑定主人联系方式：`姓名/头像`、`平台与账号 ID（飞书 open_id / tenant_key 区分本主体与外部 / 微信标识）`、`来源群/部门`、`身份等级（Owner / Trusted / Colleague / Guest）`、`授权项目与知识库 Scope`、`外发是否免复核`、`备注/关系记忆`、`最近互动时间` | 支持按群/租户/角色搜索筛选、一键同步共同群与授权通讯录成员、手动备注无共同群的外部私聊联系人姓名、调整身份等级、配置项目授权与主人主控账号绑定 |
| **4. 最近的消息（Message Stream）** | 实时时间线展示入站与出站消息：来源通道（飞书私聊/群聊、微信）、发送人（带角色徽标）、话题串 `threadKey`、防抖合批分组标记、消息正文与附件预览、处理状态（已忽略/防抖合并/分诊中/待主人批复/已派发/已回复/报错） | 支持按通道、成员、状态过滤；**点击任意消息/合批，右侧联动定位该条消息的「判断提示词」与「完整流程决策」** |
| **5. 整个流程的决策追踪（Decision Trace）** | 针对单条/单批消息展开全链路时间线：`Stage 0 接收与去重/合批` → `Stage 1 身份匹配、可见 Scope 与硬规则短路` → `上下文装配（Frozen Snapshot 版本 + FTS5 召回的记忆与本地文档列表 + 候选项目与会话）` → `第一关分诊决策与门控结果` → `第二关 Mori 接线员动作（隔离会话 ID / 工具调用 / 需求卡 ID / DispatchJob ID）` → `后台项目 Agent 执行、红线审批与最终 Outbox 送达状态` | 任一环节失败或被拦截时直接红标展开真实错误原因，一键跳转到关联的需求卡、Project Todo 或项目工作会话 `threadId` |

### 9.2 决策策略与提示词实时热调整（不重启、不发版）

所有会随业务演进的决策逻辑**彻底从代码里剥离为可热编辑的「策略配置包（`OperatorPolicyBundle`）」**，保存在本地持久化存储中并带递增版本号（`policyRevision`），在界面修改保存后**下一条消息立刻生效**，绝不等 Mori 更新发版：

1. **支持实时热编辑的 5 类决策项**：
   * **第一关分诊提示词 / 判别题标准**：
     * 普通 LLM 模式：直接在线编辑 `systemPromptTemplate`、补充判断规则（`extraRules`）与各维度判别说明；
     * Jev（SystemOne）模式：直接在线编辑每道题（`work_scope`、`target_project`、`target_thread`、`local_knowledge_sufficient`、`needs_clarification`、`injection_risk`）的 `instructions` 和各选项 `criteria`；**仅代码强依赖的枚举 Key 锁定不可乱改，判定文案全部可热调**。
   * **门控阈值与流控参数**：直答置信度下限（默认 `0.85`）、项目路由置信度下限（默认 `0.85`）、澄清触发阈值（默认 `0.60`）、注入拦截阈值（默认 `0.80`）、防抖合批窗口（`debounceWindowMs`）、并发闸门（`maxTriageConcurrency` / `maxRunningAgents`）。
   * **第二关 Mori 接线员指令与话术**：面向主人的汇报偏好、面向外部同事的接待与澄清引导指令（保存后提升 `policyRevision`，新回合自动生效，不破坏正在执行中会话的 Frozen Snapshot）。
   * **路由与红线扩展规则**：群默认绑定项目、是否要求 `@`、外发复核默认策略、自定义敏感红线补充规则（系统安全底线如密码箱保护、非主人不得跳过需求卡在界面标明“系统锁死”不可关闭）。
   * **项目描述/别名 & 成员身份/Scope**：在面板 2、3 改完保存即对下一轮分诊生效。
2. **防改坏保障（严格校验 + 版本回滚）**：
   * 保存前校验必需占位符（如 `{{projects}}`、`{{message}}`）和枚举完整性，有误时**直接标红阻止保存**，绝不让损坏的提示词静默跑上线；
   * 每次保存生成历史快照（`policyRevision`），支持**一键回滚上一版本**与**恢复系统默认**；每条 `Decision Trace` 都绑定记录当时命中的 `policyRevision`，随时可追溯。
3. **「改完即测 → 对比确认 → 发布生效」热调闭环（Dry-Run & 历史重放）**：
   * **模拟试测（Dry-Run）**：选模拟发送人 + 输入一句测试消息，仅跑第一关不发真飞书，立刻看完整提示词与决策结论；
   * **历史消息草稿重放（Replay Diff）**：在消息流里看到某条真实飞书消息分错项目了，在编辑器里改完提示词/项目描述/阈值后，直接点**「用草稿配置重跑这条消息」**，左右对比旧版本（如 `v13`）与新草稿的判别结果与概率变化，确认改准后点**「发布生效」**。

---

## 10. 分阶段实施路线图

| 阶段 | 核心目标 | 关键交付物 | 验收标准 |
| :--- | :--- | :--- | :--- |
| **M0. 决策定稿与飞书 SDK 探测** | 拍板开放问题；实测飞书企业应用 SDK 边界 | 定稿文档；独立探测脚本验证 `@larksuiteoapi/node-sdk` 的 WS 长连接、卡片回调、通讯录查询、Docx 读写与 Wiki 节点枚举 | 明确权限清单与 SDK 真实能力边界（无盲区、无假假设） |
| **M1. 平台抽象层 + 飞书基础接入 + 基础排查面板** | 去微信硬编码；建立 `IMChannelAdapter`、`ExternalDocumentProvider`、`Identity Store` 与首批排查 UI | 统一渠道接口（兼容微信）+ `FeishuIMAdapter`（WS、Reaction、话题串、交互卡片）+ 四档身份管理 + **排查 UI（项目与描述管理、飞书成员列表、最近消息流）** | 飞书企业私聊/群聊能区分主人与同事，秒回 Reaction；桌面端实时可见成员列表、项目描述与入站消息流 |
| **M2. 两关接线员（必配第一关 + Mori）与决策热调/追踪面板** | 落地第一关统一契约（Jev/LLM）、热更新策略包与派发闭环 | 第一关必配分诊路由（支持 SystemOne/Jev 与普通 LLM 统一契约）；可热编辑的 `OperatorPolicyBundle`（带校验与 `policyRevision` 版本回滚）；Mori 接线员按身份/话题隔离 + 防抖合批/优先级队列/执行闸门；`DispatchJob` 持久化；修复 `mori_send_to_task` 追踪与 `failed/blocked/awaiting_plan` 回调；升级 `mori_list_threads`；**排查 UI（判断提示词/原始返回、实时编辑提示词与阈值、全流程决策追踪、Dry-Run 与历史消息草稿重放对比）** | 桌面端可实时改提示词/项目描述/阈值并重放历史消息对比决策，发布后下一条真消息立刻生效；主人连续派发多项目任务快速判别、互不串台、成败均准确回传 |
| **M3. 需求卡、分层审批与 Agent 双向桥接** | 打通「他人提需求 → 主人批 → Agent 全速跑 → 红线请示 → 回传」 | `RequestCard` 状态机（关联 `ProjectTodo`）；主人审批卡；`mori_context` Operator Bridge 工具；跨进程红线拦截转主人 IM 审批；决策追踪联动展示需求卡与红线记录 | 同事提需求 → 澄清建卡 → 主人私聊批复 → 项目 Agent 实时报进度 → 红线拦给主人 → 完成后回传，全流程在追踪面板可查 |
| **M4. 全局记忆系统** | 落地四层记忆与权限硬隔离 | SQLite 四层记忆 + FTS5 检索 + SQL 层 Scope 过滤；项目画像管理；交付提议沉淀 + 桌面端记忆管理 UI | 非主人物理不可见 `owner_only` 记忆；口语提项目别名/历史事项能准确路由到原项目与会话 |
| **M5. 外部文档投喂导入与写回（飞书一版）** | 落地「发链接导入 → 整理落盘本地 → 显式更新 / 写回飞书」闭环 | `LocalKnowledgeDocStore`（Markdown + FTS5 + 来源映射）；`FeishuDocumentProvider`（按链接读取、无权明确报错、Markdown→Docx 写回、`revision_id` 冲突校验）；显式触发刷新更新流程 | 发飞书链接无权时如实提示；有权时整理落盘本地 Markdown 且日常纯本地检索零远端调用；用户要求更新时按原链接刷新；产出可经确认写回飞书 |

---

## 11. 已定稿核心决策清单（13 项全确认）

1. **平台无关抽象**：核心层平台无关，通过显式 `capabilities` 矩阵做能力协商；第一版以**飞书企业自建应用**作为首个企业实现。
2. **统一个人助理**：微信与飞书共同作为**主人（Owner）的多个个人联系方式**，共享同一套全局记忆、知识库与快慢分离调度引擎。
3. **主人被动通知路由**：谁来源推谁（飞书来的需求卡/红线审批推飞书主人私聊），纯后台/跨通道告警走主人配置的首选通道；任意主人通道均可幂等批复。
4. **外部文档策略（一版）**：**不开放平台在线搜索、不让 Agent 自主搜远端文档**；一版仅支持 `docx` 及指向 `docx` 的 `wiki` 节点（其余类型和无权限直接如实报错并附授权指引）；落盘时**程序确定性无损转完整 Markdown 保真** + 顶部 YAML Frontmatter 轻量摘要；日常纯本地 FTS5 检索与读取，仅当用户明确说明文档有更新时再按原链接重新拉取刷新。
5. **项目内 Agent 访问知识库/写回云文档**：通过 `mori_context` 直连 `doc_list_catalog / doc_read / doc_write`（日常 `doc_read` 仅读本地整理稿，不触发远端请求），权限过滤与云端写入审批全部由主进程硬收口。
6. **默认身份分级**：同企业租户经通讯录核验成员默认 `Colleague`（可提需求卡 + 仅可读显式 `public` 知识文档，首张需求卡附快捷定级按钮）；外部/未核验成员默认 `Guest`（仅留言转告主人，0 信息暴露）。
7. **对外回复复核与交互减负**：简单问答/查进度自动直发；凡「需求卡完成交付回复」和「群聊主动发言」默认先推草稿卡确认，但需求卡审批时直接并列提供**「同意并直发结果」**减少二次点击，且支持按联系人/群设为免复核直发；微信多张待审卡时必须带编号批复防误判。
8. **工作 Agent `allow_all` + Worktree 隔离 + 宿主敏感审批**：项目内工作 Agent 保持 `bashReviewMode: "allow_all"` 全速执行（默认优先走 Git Worktree 隔离保护主人主目录）；敏感审批收口在需求卡立项、密码箱（Vault）、Computer Use、外部 MCP 写工具审批、团队共享云文档覆写与对外发声复核。
9. **需求卡与待办打通**：外部需求经楼中楼澄清（10 分钟活跃澄清态）后生成需求卡，批准或转排期直接关联对应项目的 `ProjectTodo`，桌面端与 IM 状态统一。
10. **全局记忆工程实践**：四层结构化记忆 + Hermes 式 Frozen Snapshot 保缓存 + 配额精炼 + `Conversation V2` FTS5 历史检索 + 后台异步复盘 + SQL 层 `visibilityScope` 硬隔离。
11. **两关极简入口与高并发背压**：固定走「前置硬规则短路 → 第一关必配结构化分诊（支持 Jev/SystemOne 或普通 LLM，主人高置信指令直接短路派发）→ 第二关 Mori 接线员（主人与非主人物理拆分运行时、低/中思考轻量化）」；配合同人同话题防抖合批、Owner 保留槽位优先级队列、本机 Agent 执行并发闸门及 4 道背压护栏。
12. **开发期白盒排查界面（M1~M2 同步落地）**：桌面端提供「判断提示词与原始返回、所有项目与描述（可在线编辑）、飞书/IM 成员列表、最近消息流、端到端流程决策追踪」5 大面板及 Dry-Run 试测。
13. **决策策略与提示词实时热更新**：第一关提示词 / Jev 题目 criteria、门控阈值、防抖与并发参数、第二关话术指令、项目描述与成员权限全部剥离为带版本号（`policyRevision`）的本地 `OperatorPolicyBundle`，支持界面实时编辑、严格校验防改坏、历史消息草稿重放对比（Replay Diff）、一键回滚与零重启即时生效。

---

## 12. 下一步推进入口

总计划已定稿，接下来可按两条主线推进：

1. **M0 飞书企业应用探测（建议优先）**：整理飞书企业自建应用最小权限清单，结合 `@larksuiteoapi/node-sdk` 社区实践写一份最小探测验证（WS 长连接收消息、贴 Reaction、话题串回复、交互卡片回调 `card.action.trigger`、通讯录按 `open_id` 查身份、Docx/Wiki 按链接读与写回）。
2. **M1 ~ M3 详细技术设计**：落盘 SQLite 表结构（`principals` / `dispatch_jobs` / `request_cards` / `memory_entries` / `knowledge_docs`）与核心 TypeScript 接口契约（`IMChannelAdapter`、`ExternalDocumentProvider`、`mori_context` Operator Bridge 工具定义）。
