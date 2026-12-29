# Topic v0.3 重构验收矩阵（隔离本地开发）

依据《Mori-助理本体与分身架构设计-v0.3.md》《Mori-助理重构实施与数据迁移方案.md》版本 3 的 T01–T24 / F01–F20。基线 f83286cb。**此表是工程测试追踪，不是生产切换批准。** 本轮只使用隔离工作树、SQLite/原生协议测试数据、mock 渠道和本地 mock Harness；不会读取或改写生产聊天、账号、数据库、Mori.app 或工作区。

说明：DEV 为隔离真实应用/接口或真实本地状态机已验证，PARTIAL 为具体子断言已验证但剩余项尚需补足，LIVE 指需要另有权限的真实外部测试群/服务/上线维护窗口。此次不实施生产切换，真实平台权限、供应商额度和生产旧数据均不作通过结论。不能把只有模型提示、只有 UI 种子数据或 provider 接收成功当执行通过。

| T / F | 真实生产路径（修改点）与证据 | 门禁与限制 |
| --- | --- | --- |
| T01 / F01 | mori-assistant-service：scope/catalog→Topic/WorkItem→原 SessionMessageBus→mori-assistant-subtasks native。mori-assistant.test 的 v3 natural request three investigations；无 seed Electron composer 两轮、三独立 executable、同 Codex native steer、版本 2/1/1、两条 Inbox 消费、真实待验收。 | DEV；最终 HEAD 重跑实际桌面。 |
| T02 / F03 | session-message-bus/store、pi-tracked-input、ACP JSON-RPC、runtime/native receipt。session-endpoint-durability 的 capability/approval gates、本体同事项增量、pi-tracked-input.test。 | DEV 的实际本地协议/受控执行器；真实每个外部厂商不承诺全支持。 |
| T03 / F02 | mori_topic_catalog/select/revise、scoped action receipts 和 source 引用；TopicStore multi-action / 同名隔离、Bus conflicting reuse。 | DEV：实际 mock Codex 多意图同原消息停止 Pi、补 Codex、另启 Topic；两同名目标实际澄清且无误改，无额外派发。 |
| T04 / F04 | Service per-lane + Topic lease；session-execution-resources 实际资源 fence。mori-assistant.test 的 different topic busy 与 project resource conflict；session-endpoint-durability.test 的 old writer。 | DEV 并行/互斥；授权外部群实际接入另验。 |
| T05 / F05 | Scope 按 app/tenant/chat/thread/principal 保存；不可跨域写入或订阅；getScope/live grant；TopicStore scope revocation + original reply address；manager isolation。 | DEV：mori-topic-share-host.test 两个真实本地 Host 范围与合成真人原消息、双方明确同意、精确摘要、owner 主窗口二次确认、同一 Outbox 原目标回执、防重放/错目标/召回；LIVE 实际群投递未测。 |
| T06 / F06 | operator-host、Inbox/Feishu adapter；mori-ingress-v3 的 100 receipt、non-target 不抢 key、transport 重投。 | DEV 合成事件协议；LIVE 实际飞书事件由 F12。 |
| T07 / F07 | mori-collaboration、原 Bus restricted collaboration、持久 grant/root budget、原人 union/tenant/group grant、结果 Main 实际消费。mori-ingress-v3 structured grants、real host collaboration；Bus cross-assistant negative。 | DEV 两真实 OperatorStore/host + 合成 app/client；LIVE 含 bot@ 与真实全群权限。 |
| T08 / F09 | feishu-send-limit，Outbox 同 intent UUID/未知回执，严格原回复。mori-ingress-v3 rate budget + ambiguous reply；operator-outbox-worker、feishu-im-adapter 三类回复。 | DEV mock adapter；LIVE 平台真实窗口/权限和群共享限额。 |
| T09 / F10 | Service actual worker model/harness + compatible account pool；session-execution-resources 已知动作账/未知 fence。mori-assistant.test compatible body quota、worker quota、legacy selected accounts，Bus safe account handover。 | DEV 合成 quota/原生调用：实际 scoped worker A→B、Main 确定动作已提交后 A→B 同一事项，普通原生本体的无合法账号/未选择账号安全失败和 Bus 不兼容/未知写锁负向；独立 scoped worker 单一授权池耗尽未另做真实桌面 E2E。LIVE 实际账户兼容及真实上游额度。 |
| T10 / F08/F11 | Topic leases/Inbox/version/CAS、SessionMessageStore、原生 stop 证据、持久 execution receipt；multi-agents-result-recovery，TopicStore supersession/lease。 | DEV：真实 SQLite 冷重启，旧worker迟到/取消/恢复、实际 V2 Main 完成与 Topic action/receipt 崩溃窗口用持久原生run/answer IDs恢复且不重跑；旧副作用/未知审批保留待核对。任意外部进程及生产切换仍不可宣称已确认。 |
| T11 | mori-topic-store/migration、operator-store additive schema、startup marker、copy-only dry-run；metadata quarantine/legacy backup/future version/duplicate placeholder tests。 | DEV：用真实 f83286cb 旧源码生成匿名旧库（4事项/3日志/4执行含 tombstone，1历史完成、外群/孤儿/混渠道），copy-only CLI 旧字段/计数/源 DB+state SHA 一致；1 Topic、2可信事项关联、4不明映射隔离。LIVE 真实生产旧数据未读亦未迁。 |
| T12 | Backup/版本门禁、事务、SQLite 原 lease 单写、offline copy-only migration、回退 runbook。 | DEV 回退演练：对真实 f83286cb 合成库 copy-only staged migration 后复制 pre-topic SQLite 快照，实际旧源码重新打开 restored 副本，4事项状态、1删除tombstone、旧备份无新schema、FK检查为0，原源SHA不变。LIVE 真实生产旧新写方切换及升级后真实外部动作对账需授权维护窗口。 |
| T13 / F13 | 同一 SessionMessageBus/Store/Controls，restricted endpoints（assistant/subtask/project）。原 MultiAgents tests + v3 real worker + v3 project thread:start + recovery；没有独立助理 transport。 | DEV；复核最终组合并发与结果回投。 |
| T14 / F13 | Main/Topic separate factual execution vs review；reviewWorkItem current revision；MultiAgents startup 不标 succeeded；TopicStore attempt lineage/legacy unknown。multi-agents-result-recovery+DB/native fixtures；Electron 实际 review 两项。 | DEV 核心；完整旧孤儿审批/原生会话恢复经权限核对。 |
| T15 / F14 | Inbox durable 100 receipt/ACK、per-lane；Bus capability rejection→queue、unknown hold；ACP 原生协议 fixture、Mori 队列版本。 | DEV：实际 AcpAgentDriver + JSON-RPC 在 probe 后 native end_turn 竞态精确拒绝、中途 -32603 busy、断链 unknown；原 Bus ID跨 SQLite重启仅下一 native prompt 消费一次，未响应保持 unknown，100条双 drainer 冷启动只消费一次。真实本地并发入站/恢复通过；P95/真实云 Antigravity 容量仍需 LIVE，不能把测试阈值当生产 SLA。 |
| T16 / F14 | mori-jev-classifier、Inbox/flow control；明确 @、ambient、安全否决、优先级、JEV fallback；mori-ingress-v3 JEV test/manager isolation。 | DEV：exact quoted hold fixture 先于实际 transport，保留已未知效果且其它安全 scope 继续；模糊控制仅优先处理，不擅自停其他目标。真实 WeChat 适配器普通请求排队不 steer，确认仅匹配原配对/批次/真实活跃授权 lane 和随机短确认码；重启原回执恢复，不要求重发，未知和原图引用保留。 |
| T17 / F14 | Worker actual resolved provider/model/Harness/effort，retired settings read-only，UI topic activity；natural request 旧禁用/limit1 不阻三个；MoriAccount/retired-settings tests + 实际 mock Codex 并发和 UI。 | DEV 新绑定继承；真实供应商额度与旧未确认工作不冒充可续。 |
| T18 | 静态退休清单另见下；全 TS/build/实际 Electron；旧历史保留，日常模型/分身配置和直接分身IPC已删除。 | DEV 源码退役及真实旧库迁移/旧读回退；本地发行门禁要求同一源码 HEAD 的全量相关回归、三种真实 Electron 开发模式和构建通过（见执行记录）。LIVE 生产旧在途清点与退役观察期尚未进行，旧记录只读保留，不得直接抹除。 |
| T19 / F15 | Shared Bus wait_result/consumed/acceptance；session-endpoint-durability mute/circuit/log-only/three failures+restart；multi-agents-result-recovery。 | DEV 真实 SQLite/两级结果：项目/助理共同消息底座，mute/circuit/log-only/three failures+restart、旧结果不结新版、已消费未验收。100消息冷重启双drainer独立实测。 |
| T20 / F16 | TopicStore create/revise/action CAS、stable key × target × payload × authority；Bus fanout/conflicting reuse/fence；v3 two-round、Electron move/schedule、project exact turn。 | DEV：隔离真实 Electron 空库由实际输入创建原项目，原项目页面修订所属事项只改父目标到 rev2，精确两份 native.dispatch.input→不同已完成 run→对应答案，均为同一原生项目会话；实际仅一个目标/一份追加；故障注入关闭重开 SQLite，目标 CAS 后/Bus 前同键补发，旧命令/越权/换目标/更高修订拒绝。不混淆项目内部 plan 与父目标。 |
| T21 / F17 | session-execution-resources real stop/fence、ACPRPC迟到真实 evidence、project claim preflight；topic lease renewal、worker actual cancel、其它 lane 并行。 | DEV：实际原生 ACP closing/unknown、exact quoted hold before upload/effect、共享项目与本地受管shell真实资源冲突，已执行回执不重复；显式后台/不明组或外部效果保持待核对。未知不谎称停止；不能保证任意逃逸进程及远程副作用。 |
| T22 / F18 | Scope ownership/version/contextFingerprint、artifact/review evidence gates、live grant recheck；TopicStore principal mismatch/revocation、manager isolation/collaboration restricted runtime。 | DEV：同群真实原消息 quote 关联同一 Topic，B 只能记录其本人的原文事项、不读 A 私有摘要/日志/附件；授权变更禁止旧 native/lease，用真实新代次；双群分享只含明确批准摘要及原地址，审批撤回含 grant 前 tombstone，已送回执不抹。真实 Feishu SDK synthetic fixture 在批准后修改附件，实际 Buffer digest 不符零上传，恢复精确 bytes 才成功；live auth/hold 在 upload 和 send 前再验。 |
| T23 / F19 | Scheduled source key occurrence、WorkItem+ReplySubscription 原地址、Outbox UUID、failure fact routing；TopicStore schedule/progress/replay、manager periodic tests。 | DEV：实际 Manager/SQLite synthetic 两个原生 thread 同群及多原订阅，1 item×occurrence仅跑一次 Main、原地址逐订阅Outbox、B未知跨重启同UUID恢复实际回执、3平台效果、未经授权同事自治巡检阻止；桌面无当前物理目标时真实新 scope lane，不掉到选中私聊；外部授权范围不能列/改全局定时私有指令，只能设置原渠道一次性提醒/预览，持续事项通过原 Topic 计划。LIVE 飞书灰度前原生权限/触发/离线仍须验证。 |
| T24 / F20 | Inbox edit/recall/tombstone, UI originally observed CAS, moveWorkItem 同范围不搬原回报；mori-queue-controls、mori-ingress-v3 edit recall、TopicActivity 与实际 Electron 操作/relaunch。 | DEV 本地控制与同 scope 更正、合成 Feishu recall；实际作者/管理员权限需 LIVE。 |
| F12 | Feishu adapter/真实 sender 识别、权限 gate、mock group测试和 shared rate。 | **LIVE 尚未执行**。需另一个授权测试 app/群，分别实际人类@、含bot@、全群 scope、原生 thread 收件、回复、重投；不能以 mock 或订阅成功声称真实权限。 |

## 静态退役检查（最终 HEAD 更新）

- directFeishuSubtask、moriAssistantSubtask：整个 desktop src 零命中；旧 UI panel/CSS 已删除，Topic activity/控制替代。
- routingMode/defaultSubtaskProfile/subtaskProfiles/subtaskAgent/subtaskLimit/subtasksEnabled：历史 state v1、迁移解析及只读旧设置 guard 保留；整个 renderer 零命中，常态新工作按实际主体绑定；历史禁用/限额设置不阻已授权新任务。
- automaticSubtask、tryConsumePeerHop/resetPeerHops、mori-assistant-review、operator-triage-engine：当前 src grep 已零命中；dead modules 删除，旧 triage engine 仅挪到 test/fixtures 历史纯合成测试。
- fast_dispatch_owner/autoDeliverReply：旧 enum/历史 request/approval 审计保留，新派发仅待验收；旧直接 reporter 方法、代码、独立 report JSON prompt/parser、失败 formatter 整个 src 零引用；pick_project 只剩无写入的历史按钮拒绝分支；旧关闭项目仅历史展示，旧缓存及模型不能复活；旧台账的新建大目标/事项 DOM 和无 ID 保存 IPC 已退役（仅保留真实已有历史项编辑/审计），新事项必须经授权 Topic。原项目独立 WeChat 手动关注通知、原生底层和历史明确审批不变。
- 未自动重发/重新发送：助手明确未消费普通请求不得要求重发；通用项目历史缺原图/无法恢复等有真实前提提示不误删。未知发送保留事实。
- 原生 project MultiAgents、审批、账号池、MCP、Skills、旧 V2/history/task JSON 和真实埋点不是废弃数据。

最终以测试日志、git grep、git diff --check、独立工作树 TypeScript 和实际 desktop build/启动、源码 HEAD 为准；任何未核销 P0 不得报告已上线可用。
