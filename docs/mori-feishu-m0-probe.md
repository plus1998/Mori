# Mori M0 飞书企业应用能力与运行时边界探测报告

> 关联主规划：[mori-im-operator-plan.md](file:///Users/plus/Desktop/workspace/ai/eco-coding/docs/mori-im-operator-plan.md)  
> 探测工具位置（仓库外临时目录）：`/tmp/mori-feishu-m0-probe/`  
> 实测 SDK 版本：`@larksuiteoapi/node-sdk@1.77.0`（2026-12-09 实测安装并核验 `.d.ts` 与运行时导出）

---

## 1. Mori 本地运行环境实测结论

| 检查项 | 实测结果 | 对 M1~M5 实现的直接影响 |
| :--- | :--- | :--- |
| **Node 与 SQLite FTS5** | `Node v26.12.1`，内置 `node:sqlite` (`DatabaseSync`) 原生支持 `fts5` 与 `trigram`，无需任何 C++ 原生扩展 | 记忆与本地知识文档索引零原生依赖，跨 macOS/Windows/Linux 无编译负担 |
| **中文 FTS5 分词陷阱（实测暴露）** | `trigram` 搜 3 字（`支付中`）命中，但搜 2 字（`支付`）返回 `[]`；`unicode61` 对未分词中文长句同样漏检 | **必须采用**：V8 内置 `Intl.Segmenter("zh-CN", { granularity: "word" })` + CJK 二字滑窗（bigram）预处理后写入 `unicode61` FTS5 索引（实测 `Intl.Segmenter` 原生可用） |
| **休眠唤醒事件底座** | Electron 主进程已多处接入 `powerMonitor.on("resume")`（`index.ts`、`desktop-update-service.ts`、`mori-assistant-windows.ts`） | 可直接联动飞书 `WSClient.getConnectionStatus()` 在唤醒后主动检测并触发重连 |
| **主进程打包体积边界** | `@larksuiteoapi/node-sdk@1.77.0` 的 `es/index.js` 为 **6.2 MB**（`types/index.d.ts` 为 **17.6 MB**），依赖 `axios`、`ws`、`protobufjs` | `apps/desktop` 使用 `bun build src/main/index.ts --target=node` 打包；M1 接入时建议将其设为 `--external @larksuiteoapi/node-sdk`（参照 `@earendil-works/pi-coding-agent` 外部化策略），避免主 bundle 暴涨和 CJS/protobufjs 内联兼容问题 |
| **第一关分诊路由底座** | `resolveApprovalModelRoute`（[approval-model-route.ts](file:///Users/plus/Desktop/workspace/ai/eco-coding/apps/desktop/src/main/approval-model-route.ts)）已统一支持 `AnthropicProxyRoute \| SystemOneApprovalRoute` | M2 可直接复用/抽离为共享的决策模型路由，同时放开辅助路由中对 `system_one` 仅限审批的硬编码限制 |

---

## 2. `@larksuiteoapi/node-sdk@1.77.0` 实测核验与避坑清单

### 2.1 核心 API 存在性核验（全部实测为 `function`）

* **IM 消息与卡片**：`im.v1.message.create`、`im.v1.message.reply`、`im.v1.message.patch`、`im.v1.messageReaction.create`、`im.v1.messageResource.get`
* **企业通讯录**：`contact.v3.user.get`、`contact.v3.user.findByDepartment`、`contact.v3.department.children`
* **Wiki 与 Docx**：`wiki.v2.space.getNode`、`wiki.v2.spaceNode.create`、`docx.v1.document.get`、`docx.v1.document.create`、`docx.v1.document.convert`、`docx.v1.documentBlock.list`、`docx.v1.documentBlockChildren.create`、`docx.v1.documentBlockDescendant.create`

### 2.2 高危实战坑与应对方案（已对照源码与社区实证）

1. **`WSClient` 休眠假死与 `pingTimeout` 单位陷阱（极高危）**
   * **实证**：`WSClient` 未传 `wsConfig.pingTimeout` 时默认为 `0`（看门狗禁用），macOS 休眠唤醒或静默断网后会永久假死不重连。
   * **纠偏**：社区部分旧帖误传 `pingTimeout: 30000`；实测 `1.77.0` 类型定义明确 **`pingTimeout` 单位是秒（Seconds）**，而 **`handshakeTimeoutMs` 单位是毫秒（Milliseconds）**！
   * **正确配置**：
     ```ts
     new Lark.WSClient({
       appId,
       appSecret,
       domain: Lark.Domain.Feishu,
       handshakeTimeoutMs: 15_000, // 毫秒
       wsConfig: { pingTimeout: 30 }, // 秒！切勿填 30000
       agent, // 可透传 Mori 系统代理 / socks-proxy-agent
       onReady, onReconnecting, onReconnected, onError,
     });
     ```
   * 叠加 Electron `powerMonitor.on("resume")` 检查 `wsClient.getConnectionStatus()`，确保合盖醒来稳定恢复。

2. **3 秒回调超时与卡片 2.0 原地更新**
   * `im.message.receive_v1` 与 `card.action.trigger` 都要求 **3 秒内完成响应**，超时会触发飞书服务端重推（消息事件）或客户端报错（卡片点击）。
   * **方案**：消息事件先落 SQLite `im_inbox` 去重后立即返回 ACK，异步执行分诊与回复；`card.action.trigger` 3 秒内直接返回 `{ toast: { type, content } }`，状态机推进后异步调用 `im.v1.message.patch`（`schema: "2.0"`）原地更新卡片。
   * **楼中楼限制**：合并转发等聚合消息不支持 `reply_in_thread: true`（错误码 `230072`），遇到该错误码时需记录真实错误并回退为普通回复该消息（不静默吞错）。

3. **成员与外部用户昵称获取实测（M0 真机打破社区误区！）**
   * **实测突破：`im.v1.chatMembers.get` 在外部群（`external=true`）里可以直接拿到所有外部租户成员的真实 `name`、`open_id` 和 `tenant_key`！**（经 3 个真实外部群只读实测确认，`hasName: true` 命中率 100%，且无需通讯录部门权限；同时可通过 `member.tenant_key` 精确区分本主体成员与外部租户成员。）
   * **真实边界（不兜底掩盖）**：
     * 只要外部用户在机器人所在的任意外部群中，即可通过 `im.v1.chat.list` → `im.v1.chatMembers.get` 自动拉取其 `open_id + 真实姓名 + tenant_key`；
     * 若某外部用户**未与机器人在任何共同群里**且直接私聊机器人，则本企业通讯录接口（`contact.v3.user.get`）无法跨租户查询对方资料，且入站事件只给 `open_id` 与 `tenant_key`——此时界面显式标为「未命名外部用户 (`ou_xxxx`)」供主人备注，或在首次接待时礼貌询问称呼；
     * 对于**本主体内部通讯录**，仍需先调 `contact.v3.scope.list` 获取真实授权范围（避免未勾根部门时硬查 `department_id="0"` 报 `40004`），并同时开通接口权限 `contact:contact.base:readonly` 与字段权限 `contact:user.base:readonly`（缺字段权限会静默返回空姓名/空头像）。
   * **发布生效坑**：任何权限或通讯录范围改动，必须在飞书开放平台后台「创建版本并发布」后才真正生效。

4. **Docx / Wiki 读取权限与写回表格坑**
   * **Wiki 链接转换**：`/wiki/<token>` 不能直接传给 Docx API，必须先调 `wiki.v2.space.getNode({ params: { token } })` 拿到 `obj_type` 和 `obj_token`；仅当 `obj_type === "docx"` 时继续读取，其余类型（`sheet`/`bitable`/`doc`）明确告知一版不支持。
   * **企业机器人文档权限边界**：机器人默认无权读取员工个人私有文档或未加入的知识库空间（常见错误码 `131006`）；报错时向用户给出一步授权指引（将机器人添加为文档协作者或知识库成员）。
   * **Markdown 写回表格避坑**：调用 `docx.v1.document.convert` 将 Markdown 转为 Blocks 后，**写入前必须递归剔除表格块中的只读属性 `merge_info`**，否则写入必报错；且该接口需要**单独开通 Scope `docx:document.block:convert`**（经 M0 真机实测确认，仅开 `docx:document` 不包含此接口权限）；大文档按每批 `50~100` 个块切片调用 `documentBlockChildren.create` / `documentBlockDescendant.create`，并针对频控（HTTP `429` / 错误码 `99991400`）按响应头 `x-ogw-ratelimit-reset` 退避重试。

5. **高危安全坑（M0 实测捕获）：SDK 默认 Logger 会在网络失败时打印 `app_secret` 明文**
   * **实证**：`@larksuiteoapi/node-sdk` 的 `defaultLogger` 在 Axios 请求失败（如无网/代理失败）时，会把整个 `AxiosError` 对象（含 `config.data` 里的明文 `app_secret`）直接输出到控制台。
   * **强制要求**：M1 接入时必须给 `Lark.Client` 和 `Lark.WSClient` 传入**自定义脱敏 `logger`**，严禁使用 SDK 默认 logger。

6. **意外发现的 SDK 1.77.0 原生红利（供 M1 评估）**
   * `registerApp(options)`：支持扫码一键创建/增量更新企业应用并直接返回 `client_id`、`client_secret` 与扫码主人 `user_info`（含预填 Scopes/Events/Callbacks），后续可作为「手动填 App ID/Secret」之外的极简配置体验；
   * `normalize` / `normalizeCardAction` / `normalizeReaction`：SDK 已内置飞书消息与 `@机器人`（`mentionedBot` / `mentions` / `rootId` / `threadId`）标准化解析，M1 可直接复用减少手写解析坑。

---

## 3. 飞书企业自建应用最小配置清单

在飞书开放平台（`open.feishu.cn`）创建企业自建应用时，按以下清单配置并**发布版本**：

### 3.1 应用能力与订阅方式
1. **添加应用能力**：开启「机器人」。
2. **事件与回调 → 事件配置**：订阅方式选择 **「使用长连接接收事件」**，添加事件：
   * `im.message.receive_v1`（接收私聊和群聊消息）
3. **事件与回调 → 回调配置**：订阅方式选择 **「使用长连接接收回调」**，添加回调：
   * `card.action.trigger`（交互卡片按钮点击回调）

### 3.2 最小权限（Scopes）清单

| 模块 | 权限标识（Scope） | 用途 | 必填性 |
| :--- | :--- | :--- | :---: |
| **IM 基础** | `im:message:send_as_bot` | 以机器人身份发送消息与交互卡片 | 必填 |
| **IM 基础** | `im:message.p2p_msg:readonly` | 接收主人/同事私聊机器人的消息 | 必填 |
| **IM 基础** | `im:message.group_at_msg:readonly` | 接收群聊中 `@机器人` 的消息 | 必填 |
| **IM 群楼中楼** | `im:message.group_msg` | 读取群聊话题串内后续回复（若仅靠 `@` 可不先开；要支持楼中楼免 `@` 续聊需开） | 建议 |
| **IM 更新与表态** | `im:message` | 支持 `im.message.patch` 原地更新卡片、回复消息与贴 Reaction 表态 | 必填 |
| **IM 附件** | `im:resource` | 下载用户发来的图片/文件附件 | 必填 |
| **通讯录身份** | `contact:user.base:readonly` | 按 `open_id` 查询成员姓名、英文名、头像 | 必填 |
| **通讯录列表** | `contact:contact.base:readonly` | 配合 `find_by_department` 拉取企业成员列表（需同步配置通讯录可见范围） | 必填 |
| **通讯录部门** | `contact:department.base:readonly` | 拉取子部门结构以便展示成员所属部门 | 建议 |
| **文档读取** | `docx:document:readonly` | 读取用户发来的飞书新版文档（Docx） | 必填 |
| **知识库读取** | `wiki:wiki:readonly` | 解析用户发来的 Wiki 节点链接（`getNode`） | 必填 |
| **文档写回** | `docx:document`、`docx:document.block:convert`、`wiki:wiki` | 将整理产出写回飞书新建/更新文档（经真机实测，Markdown 转块需单独开 `docx:document.block:convert`） | 写回必填 |

---

## 4. M0 真机探测脚本与验收清单

独立探测脚本已就绪于 `/tmp/mori-feishu-m0-probe/`（不进入仓库）：

```bash
cd /tmp/mori-feishu-m0-probe
cp .env.example .env
# 编辑 .env，填入 FEISHU_APP_ID、FEISHU_APP_SECRET（可选填 FEISHU_OWNER_OPEN_ID、FEISHU_TEST_DOC_URL）

npm run probe:auth      # 1. 验证鉴权、机器人信息与主人 open_id 查询
npm run probe:members   # 2. 验证通讯录可见范围与部门/成员列表拉取
npm run probe:doc       # 3. 验证飞书 docx/wiki 链接解析、读取 Blocks（含无权报错码）与 Markdown convert 接口
npm run probe:ws        # 4. 启动 WSClient 长连接：收消息 -> 贴 OK 表情 -> 发卡片 2.0 -> 点按钮验证 card.action.trigger 与原地 patch 更新
```

### 真机验收状态（2026-12-09 首次只读真机探测已执行）

- [x] **验收 1（鉴权与机器人信息）**：实测通过（`GET /open-apis/bot/v3/info` 返回 `code=0`，机器人已激活，零消息发送）。
- [x] **验收 2a（通讯录授权范围 `contact.v3.scope.list`）**：实测通过！返回 `department_ids=[]`、`user_ids_count=1`（符合当前主体仅 1 人的真实配置；直查 `department_id=0` 报 `40004` 验证了必须走 `scope.list` 而非硬编码根部门）。
- [x] **验收 2b（外部群成员与真实姓名拉取 `im.v1.chatMembers.get`）**：实测通过！在 3 个真实外部群（`external=true`，跨 2 个 `tenant_key`）中全部成功拿到外部成员与本主体成员的真实 `name`、`open_id` 与 `tenant_key`（100% 有姓名）；同时确认跨租户纯私聊（无共同群）拿不到外部姓名，需靠成员表备注或首次询问补齐。
- [x] **验收 3a（WS 长连接握手连通）**：实测通过（`WSClient` 在本机无公网 IP 环境下触发 `onReady`，`state=connected`，零消息发送并已立即关闭）。
- [ ] **验收 3b & 4（私聊/群聊收消息、贴 Reaction、楼中楼与卡片 2.0 回调）**：待主人同意后进行单人私聊交互实测（不向群里发测试消息）。
- [ ] **验收 5（文档有权读取 & 无权报错）**：`wiki.v2.space.list` 权限已通（返回 0 个已加入空间）；具体 `docx`/`wiki` 链接读取待提供测试文档链接后实测。
- [ ] **验收 6（Markdown Convert 接口）**：实测返回 `99991672`，需单独开通 `docx:document.block:convert` 后复测。
