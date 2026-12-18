# Codex 自定义提供商：API 主会话与 SubAgents 路由

日期：2026-12-17 · 状态：本机已接新版选择器，锁定 Codex 0.177.4 用隔离假上游验收；真实服务商、账单和正式发布未验。

关联：[Codex SubAgents：项目默认与会话级运行配置](./codex-subagents-session-configuration.md)

## 决策

**原生子代理继承父会话 provider，但请求可发到不同服务商。** 父会话仍在原有 Codex `model_provider` 上。Mori 用精确的角色模型绑定，在共同的本机 Bridge 内转发各自的请求，保留原生派活、工具审核、等待与结果回流，不重开会话、不改主模型，也不切成 MultiAgents。

| 主模型线路 | 新版 SubAgents 可选线路 |
| --- | --- |
| 自定义 API | 独立 API 的对话候选（Responses、Chat Completions、Anthropic Messages）；可以跨服务商或用同一服务商的另一个端点，不混 Login 或 OAuth 账号。 |
| Mori ChatGPT OAuth | 已连接的 ChatGPT OAuth 账号模型（可用另一个账号），或独立 API 对话候选；不接 Codex Login。 |
| Codex Login | 本篇不涉及；仍走 Codex 内置 `openai` 直连，角色仅可选同一账号已经核验的原生模型。 |

账号行是授权和计费身份，不能由模型名推断。ChatGPT OAuth 与 Codex Login 完成授权都可能用 OAuth，两者并不是同一运行线路。

## 分流机制

Mori 为已启用的自定义提供商注册不同的 Codex provider ID（`eco_<providerId>`），都指向同一个本机回环 Bridge，Codex 一侧使用 Responses 协议。私有名称或显示名不参与路由。主会话仍以它所选的 provider 启动，故不必把现有 provider ID 改名成一个全局值。根据 [Codex 0.177.4 源码](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/agent/child_config.rs#L175-L177)和[官方角色配置说明](https://learn.chatgpt.com/docs/agent-configuration/subagents#custom-agent-file-schema)，原生子代理沿用父会话的 provider，在角色文件里写另一个 `model_provider` 不会切线路。

```text
Codex 会话：model_provider = eco_A（主模型所选的 provider）
    主代理 model = cand-A ──┐
                             ├── Mori 本机 Bridge（Responses HTTP/SSE）
    Reviewer model = cand-B┘       ├── A 端点 / A 目标模型 / A 凭据 → 结果回主代理
                                    └── B 端点 / B 目标模型 / B 凭据 → 结果回 Reviewer
Codex 的原生委派负责等待、取消和结果汇入主对话。
```

- `cand-A` 与 `cand-B` 是不同的候选身份，即便两个端点都把模型叫同一个名字也不会合并。同一服务商的不同端点也必须区分。旧编排会生成逐角色模型别名；旧 `eco_route_v1…` 可携带 provider / 模型 / 协议信息，但不能代替精确端点身份。只在旧记录能唯一解析并通过验证时兼容。
- Bridge 已按候选 ID 解析真实模型、端点、协议和存储的凭据，再交给嵌入网关。候选查找会拒绝不存在、已停用、不支持对话或没有端点凭据授权的配置。旧编排保持兼容，新版先核对本机会话/轮次、保存版本、精确角色和模型再复用网关。两者都不保证每个真实服务商能处理原生 V1/V2 内容。
- 新版的候选、保存和出站使用相同的边界：API 候选需绑定有效且获准发送凭据的对话端点；Mori 用候选定义的协议选择既有适配；OAuth 只能选对应已授权账号官方目录已返回的模型，不能用另一账号目录或手填条目冒充。账号目录未缓存时，由用户点「载入已授权账号的模型」。模型名称不用于判断模型家族。

## 我最担心的三个问题

| 问题 | 最小防护与失败行为 |
| --- | --- |
| **别名、凭据或计费串线** | 从已有会话和当轮授权得到精确角色身份，将父线程、子线程、角色、配置版本和候选 ID 绑定。模型别名和传入头只作核对线索，不是身份或授权。网关只用已批准目标的凭据构造请求；不沿用父会话的 Authorization、组织/项目、会话或缓存标识。别名、角色、端点任一不符就停，不猜模型名、不转主线路。 |
| **已确认线路，但有实际输入转不了** | 普通短问答成功不等于工具调用、推理档位、长上下文、远程压缩或原生 V2 加密任务可用。不按协议整条拦截；只在实际适配无法保留内容或完成操作时，报具体条目与目标线路；不漏掉任务输入、不静默降级、改模型或移交 MultiAgents。 |
| **旧会话被新设置改绑，或者重试重复计费** | 会话冻结获准的子角色和目标身份；每轮取得原主线路及对应子线路的有效快照。更新界面状态不能把正在运行的请求挪到新端点。限制重试为同一线路的明确暂时错误，记录每次尝试，不以主账号救场，实际账单不明就标未核对。 |

### 路由、权限和出站边界

- 新绑定保存配置版本、会话/角色身份、服务商 ID、候选 ID、端点身份及指纹和协议，不保存 API Key 或 OAuth token。用户看到「模型 · 服务商」，仅有同名歧义时补端点标签；发给谁、按谁计费由绑定决定，不由角色提示词、模型自报或上游响应名决定。
- 现有 `assertEndpointCredentialOrigin` 核对源和目的 origin，跨 origin 要有明确端点授权。新增跨服务商时保持 Bridge 仅监听本机，回环不等于调用者可信；需将接受的请求与已核验运行实例和角色关联。限制出站为用户已选端点和协议，避免任意目标或跨域重定向带上凭据；本地自定义服务应由用户明确配置，不做自动发现或隐式放行。端点地址、协议、重定向目标或凭据来源发生实质变化时重新核验。
- 继承父会话权限，角色最多减权，不允许通过换模型获得新的工具、文件范围或审批豁免。不要把角色文件里未被上游生效的字段宣传成隔离；例如禁 Shell 不等于禁写入。使用跨服务商角色时，首版只传该轮明确委派所需内容，不把主对话完整历史、主流中间状态或内部元数据交给 B。
- 启用角色不是派活。沿用[会话级运行配置的原生角色与当轮授权](./codex-subagents-session-configuration.md#原生角色与当轮授权)，以实际运行事件为准。不能明确识别真实原生子线程及其角色的请求，保持禁用，不按一个 alias 或模型名猜角色。

### 传输、上下文、重试和账单

- **首版先覆盖现有 HTTP/SSE。** 当前 Bridge 的 HTTP 路径不能当作本机 WebSocket 已接入。如果以后提供 WS，连接和输入状态须按账号/凭据、端点、模型、会话和角色隔离。不同线路不得共用 `previous_response_id`、缓存标识、推理状态或压缩摘要。独立子线路禁用跨请求的远端续接 ID，由原生线程送出自己的输入；重连仅使用能证明属于当前线路的历史。原线路状态得不到确认时停止，不拿父线路的历史或凭据补救。[Responses WebSocket 续接](https://developers.openai.com/api/docs/guides/websocket-mode)
- 不再要求主子在开始前声明相同的远程压缩能力。原生仍继承主会话的压缩模式；实际碰到 `compaction_trigger` 或原生压缩端点时，由目标线路决定是否支持。Chat Completions 和 Anthropic Messages 接到 Responses 原生压缩请求会报不支持，不伪造压缩成功，也不借另一条线路。
- [Codex 0.177.4 V2 实现](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/tools/handlers/multi_agents_v2.rs#L51-L64)可在原生委派时传递不透明任务内容，即使没有 fork 主历史。跨服务商必须验目标端点真实能接收并处理，而非只验证 HTTP 200 或模拟上游收到了一个占位密文。V2 不静默降到 V1。原生 Responses 可保留 V2 数据交给上游，是否理解仍需实测。Chat Completions / Anthropic Messages 的已知纯文本委派可转换；有不透明内容、需要原生压缩或无法保留的数据，就返回具体兼容错误，不把加密数据当文本转发，不丢字段假装成功。 已经进入对话历史、又无法无损转换的原生操作（如 `web_search_call`）也指出具体类型并停止，不发送删过条目的历史；原生 Responses 的对应记录原样保留。
- **Anthropic 的受保护推理只送回原线路。** 它不是 V2 委派加密。Mori 将实际收到的 `redacted_thinking` 封装为 Codex 所用的 `reasoning.encrypted_content`，绑定经过核验的原生线程、候选、实际端点、模型与凭据。只有原线路能核验并原样还原；发送时不换地址、不重试降级，也不送往 token 计数接口。记录不存在核验标记、设备/密钥更换，或送往其他线程、端点或协议时，都对实际条目报错，不用 URL 或模型自报来猜。设备本地只新增校验密钥，不新增历史或密文数据库；旧记录不冒认，诊断不记录内容或供应商可能回显的原文。
- **不做失败换线。** 无授权、凭据失效、确定的订阅额度错误、端点变更、能力不兼容均停止；本次 scoped 线路的原生请求重试、流重连与网关生成重试均关闭；已失败的一次物理请求不会在后台重发，显式新一轮仍按当时的授权核验。此前实测原生默认会对 B 的 403 重发六次；关闭后只向 B 发一次。取消会中止实际出站，并收回该轮授权。关闭独立子代理后，旧登记只用于拒绝迟到子请求；同一原生线程的普通主请求恢复既有路由和重试策略，不继承旧子授权。 如果再开启「跟随主模型」，新的有效轮次可以由 Codex 自动调用，不要求 @；只有本轮实际创建、逐个核实的子线程可用各自绑定线路。同一角色由 Codex 按实际原生调用启动多次，每次身份和凭据独立核对，不按角色名或模型猜线路；主轮完成仍等待已接收的子任务分别收尾。迟到的旧原生调用或子线程不能借新轮次的线路。
- **先等本机身份，再转发。** 首次请求可先于 Codex 通知到达。网关由本机身份事件唤醒，最多等 5 秒，不轮询、不先向上游试发。子请求必须同时对应已消费的当轮授权、原生 spawn 记录，以及同一运行进程确认的精确子线程和轮次。只认请求中的模型 ID 或父线程头不够。
- **正常结束父轮不等于取消子任务。** 父轮一结束就封闭新的派活和父请求，已获准的子线程仍可用原线路完成；本对话保持可停止，直到子线程结束、未在等待窗口得到原生证明，或达到子代理运行时限。不同对话不互相等待。用户停止或切线，会撤销出站，并向原进程停止已核实的那个子轮次；未确认停止时明确提示。进程退出或销毁会话也会撤销绑定。普通结束不重派，也不把尚未完成的子结果冒充主回复结果。
- 本地用量以收到的上游用量与精确绑定为准；审计区分「用户选的线路」「请求实际发往哪」「服务商实际回报的模型」「用量与结算已核对」。记录父/子角色、配置版本、逻辑请求、尝试、服务商请求 ID 和状态，不记录凭据或正文。关联不明不归主代理，不编造费用；能记录实际服务商请求仍不等于已核对服务商账单。

### 配置版本、迁移和失效

未首发时沿用项目 × Harness 默认；首发冻结子角色配置。在用户修改已有对话的角色前，仍用原子线路，不因新默认、同名模型或目录顺序自动改绑。同端点的正常密钥更换跟随既有服务商凭据管理，不缓存旧密钥；历史受保护推理若无法用当前凭据证明确切原线路，则只在实际回传该条目时明确报错。已打开的历史消息始终可读；旧绑定只要身份仍精确、线路仍有效可继续走原配置。仅单个子角色失效时，既有对话的普通续聊可继续且不派发该角色；使用 @ 选择已经失效的角色时明确拦住并保留草稿。新对话的启用项失效应在发送前提示。主模型本身失效则不能发送，不能靠换子模型绕过。

API 候选删除检查含**项目默认和会话快照**；端点停用、远端模型不可用或授权撤回均不会静默改绑。已删除、停用或授权撤回的角色不能靠历史快照取回已失效凭据。允许原会话改绑与否沿用会话配置的闲置、版本和恢复门槛；如果不能保证原线程、历史及配置一致，则不确认改绑。

### 独立子模型的推理档位

- 自定义 API：在「服务商 → 候选模型」里，只登记该 Responses 端点文档明确支持的档位。Chat Completions 和 Anthropic Messages 仍可作为选模线路，本次不为它们声明独立推理档位。同名模型和另一个端点不会继承。登记保存在本机，修改模型或端点后要重新确认；不为试档调用真实模型。
- ChatGPT OAuth：只接受所选账号自己返回的档位字段，不拿 Login 目录或另一账号同名模型猜。[OpenAI 公开模型列表](https://developers.openai.com/api/reference/resources/models/methods/list)并不保证给出推理档位；缺少证据会显示未知并使用模型默认。
- SubAgents 行内设置是角色独立值，写入会话配置和该角色的原生 TOML，并在 Responses 出站核对。主模型档位不变。「模型默认」不传从父模型继承的推理档位。已保存的档位后来不再由该端点或账号确认时提示重选，不静默换档；旧快照里没有已核档位时仍可使用模型默认。

### 实际任务格式提醒与本机诊断

Codex 的 SubAgents 列表提醒：改模型时需确认任务格式兼容，V2 可能携带加密任务上下文。Mori 不根据名称、别名或供应商推断模型家族或保证兼容，提醒不是能力判定，也不能覆盖已保存的线路校验。账号归属与权限校验保持不变，由用户选择模型。

本机网关只有在子线程的 Responses 请求实际带有 V2 `agent_message` 时才记录观察，区分加密、普通文本或格式未知。终态区分明确的任务格式拒绝、授权、额度、协议等错误；普通 4xx 或只有加密推理/压缩片段不算加密任务错误。诊断只在本机：记录协议、请求阶段、已核验的候选 ID 与结果分类，不记录正文、密文、响应原文、账号或凭据，也不会尝试解密。返回成功仅证明这次观察到的请求结束，不能认定服务商已理解加密任务，更不能用一次结果推广整家供应商。Codex Login 直连不经过本机网关；没有日志不能断定没有加密。

### OAuth 为什么另验

ChatGPT OAuth 即便与 OpenAI API Key 使用相同的 URL，也不是相同的权限或账单。OAuth token 代表一个已授权账号，按 ChatGPT 套餐与预览能力使用；独立 API 则按相应服务商或平台项目计费。官方预览要求 HTTP 请求自己发送必要上下文，不能用 `previous_response_id`，也限制若干托管工具；不能套用独立 API 的全部能力与续接方式。[OAuth 预览限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) · [Codex 鉴权与计费](https://learn.chatgpt.com/docs/auth)。本机仅开放已明确选择的 OAuth 账号；不做账号或额度轮换。OAuth 线路目前不声明可移植的远程压缩模式；实际收到官方 OAuth 预览不支持的原生压缩操作则明确报错，不影响普通请求或其他能够完成的组合。

## 验收与放行

1. **已完成的本机验收**：真实 Codex 0.177.4、生产 Node Bridge/嵌入网关、全隔离假上游，包括 API→API、OAuth→OAuth、OAuth→API 的原生 V1/V2、OAuth 403、V2 不兼容报错及主线路手动压缩。新增真原生 Responses 主→Chat Completions 子的 V1 工具回传、V2 加密任务与实际远程压缩的明确失败、反向混搭以及关闭子代理后同原生 ID 的主请求。覆盖 A/B 同名、各自模拟凭据和用量、子角色任务后的继续请求与结果回流、API 远程压缩到正确服务商，以及失败不回退。网关回归另核验错误绑定、端点变化、账号不可用、取消、拒绝跨响应续接和 503 单次发送。 真实 V1/V2 也覆盖不带 @ 的普通任务、同一个角色多次调用及未启用角色不出站；既有回归包含「关闭后重新启用跟随主模型」和 Anthropic「普通对话 → 启用独立角色 → 同端点复用保护推理与工具结果」，以及搜索历史在 Responses 保留、在不能保真时明确报错。
2. **官方接口及第三方服务商仍须独立实测**：用明确授权和预算的账号，在指定端点验证工具、长对话、V2 实际解读及服务商账单；仅凭本机 V2 密文字段向假上游传递，不能保证正式服务商能解读。未进行真实测试、未安装、未提交发布。
3. **范围外**：WebSocket/跨连接续接、非对话 API 模型、无法核验账号目录的 OAuth 模型、打开未授权角色、API 主混用登录账号、Codex Login 跨出站线路。不把临时 WS 实验当成产品支持。

本地复跑：

```sh
bun test apps/desktop/test/codex-project-gateway-routes.test.ts
ECO_CODEX_REAL_APP_SERVER_TEST=1 bun test apps/desktop/test/codex-project-gateway-native.test.ts \
  apps/desktop/test/codex-project-gateway-reactivation-native.test.ts apps/desktop/test/codex-protected-reasoning-native.test.ts
bun test apps/gateway/test/codex-protected-reasoning.test.ts apps/gateway/test/codex-native-history-compatibility.test.ts
```

## 代码与资料

- 注册与运行：[Codex 配置写入](../../packages/runtime/src/codex-config-sync.ts) · [角色别名与原生配置](../../packages/runtime/src/codex-role-sync.ts) · [应用运行时与进程选线](../../apps/desktop/src/main/codex-runtime-run.ts)。上游：[自定义提供商配置](https://learn.chatgpt.com/docs/config-file/config-advanced#custom-model-providers)。
- 转发与授权：[本机 Bridge](../../apps/desktop/src/main/eco-sdk-bridge.ts) · [会话和角色出站核验](../../apps/desktop/src/main/codex-project-gateway-routes.ts) · [候选端点解析](../../apps/desktop/src/main/candidate-model-request-route.ts) · [跨域凭据授权](../../apps/desktop/src/shared/provider-endpoints.ts) · [Responses 转发头](../../apps/gateway/src/upstream/responses-passthrough.ts)。
- 准入与归属：[项目角色校验](../../apps/desktop/src/main/project-subagent-runtime.ts) · [会话配置存储](../../apps/desktop/src/main/project-subagent-settings-store.ts) · [角色账单归属](../../apps/desktop/src/main/codex-gateway-usage-billing.ts) · [OAuth 账号绑定](../../apps/desktop/src/main/chatgpt-gateway-account.ts)。
