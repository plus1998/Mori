import type { AssistantTool } from "./mori-assistant-runtime";
import {
  MEMORY_VISIBILITY_SCOPES,
  WORK_ITEM_FOLLOW_UP_POLICIES,
  WORK_ITEM_KINDS,
  WORK_ITEM_LOG_ACTORS,
  WORK_ITEM_LOG_EVENT_TYPES,
  WORK_ITEM_NOTIFY_CHANNELS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_STATUSES,
  WORK_ITEM_WAITING_ON_TYPES,
} from "../shared/im-operator";

function workTool(
  name: string,
  description: string,
  properties: Record<string, Record<string, unknown>>,
  required: string[] = [],
): AssistantTool {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}

export const MORI_WORK_TOOLS: AssistantTool[] = [
  workTool(
    "mori_work_list",
    "查询当前助理专属的「跟进清单」（含大目标与具体跟进事项），支持按类型（goal/item）、状态（active/waiting_owner/waiting_others/waiting_agent/snoozed/done/cancelled/open/closed）、所属大目标、等待对象、是否到期（dueOnly）和中英文关键词检索。与项目待办（mori_*_todo）和长期记忆（mori_memory_*）相互独立。",
    {
      kind: { type: "string", enum: [...WORK_ITEM_KINDS], description: "可选：goal（大目标）| item（具体跟进事项）。" },
      status: {
        type: "string",
        enum: [...WORK_ITEM_STATUSES, "open", "closed"],
        description: "可选，按状态过滤；open 表示未结束的全部事项（默认建议查 open），closed 表示已完成或取消。",
      },
      parentId: { type: "string", description: "可选，按所属大目标 ID 或短编号（如 W-001）筛选子事项。" },
      waitingOnPrincipalId: { type: "string", description: "可选，按等待对象的成员 principalId 筛选。" },
      dueOnly: { type: "boolean", description: "设为 true 仅返回已到下次跟进时间（nextFollowUpAt <= now）的未结束事项。" },
      query: { type: "string", maxLength: 500, description: "可选，按标题、目标、等待对象、下一步或最近跟进记录全文检索。" },
      limit: { type: "integer", minimum: 1, maximum: 100, description: "返回条数上限，默认 30。" },
    },
  ),
  workTool(
    "mori_work_get",
    "按 workItemId（支持 wi_xxx 或短编号如 W-001）读取指定跟进事项的完整信息、最新 revision、所属大目标、子事项（若为大目标）以及最近跟进日志。修改、追加记录或删除前先读取最新 revision。",
    {
      workItemId: { type: "string", minLength: 1, description: "事项 ID（wi_xxx）或短编号（如 W-001）。" },
      logLimit: { type: "integer", minimum: 1, maximum: 100, description: "返回最近跟进记录条数，默认 30。" },
    },
    ["workItemId"],
  ),
  workTool(
    "mori_work_upsert",
    "在当前助理的跟进清单中新建或更新一条大目标（goal）或跟进事项（item）。长期任务、周期检查、条件提醒优先用此工具。把周期、时区、核查动作和提醒条件写入 objective，设置 nextFollowUpAt。更新已有条目时必须传入 id（支持短编号 W-xxx）和最新 expectedRevision，防止覆盖主人手动修改；新建时省略 id，title 必填。",
    {
      id: { type: "string", minLength: 1, description: "更新时传已有事项 ID 或短编号（如 W-001）；留空表示新建。" },
      expectedRevision: { type: "integer", minimum: 1, description: "更新时必填最新 revision（从 mori_work_get 或 mori_work_list 获取）。" },
      kind: { type: "string", enum: [...WORK_ITEM_KINDS], description: "goal（大目标）| item（具体跟进事项，默认）。" },
      parentId: {
        type: "string",
        description: "可选，具体事项所属大目标的 ID 或短编号（如 W-001）；传空字符串 \"\" 清除归属。仅 kind=item 可设置。",
      },
      title: { type: "string", minLength: 1, maxLength: 200, description: "简短标题（一句话说清在做什么或目标是什么）。" },
      objective: { type: "string", maxLength: 2000, description: "目标背景或完成标准（做到什么程度算结束）。" },
      status: {
        type: "string",
        enum: [...WORK_ITEM_STATUSES],
        description: "状态：active(推进中) | waiting_owner(等主人处理) | waiting_others(等别人回复/交付) | waiting_agent(等Agent出结果) | snoozed(暂缓) | done(已完成) | cancelled(已取消)。",
      },
      priority: { type: "string", enum: [...WORK_ITEM_PRIORITIES], description: "优先级：low | normal | high | urgent。" },
      waitingOnType: {
        type: "string",
        enum: [...WORK_ITEM_WAITING_ON_TYPES],
        description: "等待对象类型：none | owner | person | agent | external。",
      },
      waitingOnPrincipalId: {
        type: "string",
        description: "可选，等待的成员 principalId（可从 mori_im_list_members 获取）；传空字符串 \"\" 清除。",
      },
      waitingOnLabel: { type: "string", maxLength: 120, description: "等待对象显示名或外部方说明（如“张三”“苹果审核”“Agent XXX”）。" },
      nextAction: { type: "string", maxLength: 1000, description: "明确的一句话下一步动作。" },
      nextFollowUpAt: {
        type: "string",
        description: "下次主动跟进时间（含时区的 ISO 时间，如 2026-12-12T10:00:00+08:00）；传空字符串 \"\" 清空不再自动跟进。",
      },
      deadlineAt: {
        type: "string",
        description: "可选最终截止时间（含时区 ISO 时间）；传空字符串 \"\" 清空。",
      },
      followUpPolicy: {
        type: "string",
        enum: [...WORK_ITEM_FOLLOW_UP_POLICIES],
        description: "主动跟进权限：remind_owner(默认，到期仅提醒主人) | check_only(到期只读核查并按条件汇报主人，不对外催办) | auto_nudge(仅主人明确授权后才允许到期礼貌催办)。",
      },
      maxNudges: { type: "integer", minimum: 0, maximum: 20, description: "自动催办次数上限（默认 3，达上限后需升级回报主人）。" },
      notifyChannel: {
        type: "string",
        enum: [...WORK_ITEM_NOTIFY_CHANNELS],
        description: "到期提醒回传渠道：默认自动沿用当前请求来源（飞书→feishu，微信→wechat，桌面→desktop），通常无需手填。",
      },
      visibilityScope: {
        type: "string",
        enum: [...MEMORY_VISIBILITY_SCOPES],
        description: "可见范围，默认 owner_only。",
      },
      initialNote: { type: "string", maxLength: 2000, description: "可选，新建时同时写入的首条跟进备注。" },
    },
  ),
  workTool(
    "mori_work_log",
    "向指定跟进事项追加一条不可覆写的跟进记录，并可在同一次调用中原子更新状态、等谁处理、下一步、下次跟进时间与催办计数。每次核查进展、收到回复或完成跟进后都应调用此工具留痕并推进 nextFollowUpAt。",
    {
      workItemId: { type: "string", minLength: 1, description: "事项 ID（wi_xxx）或短编号（如 W-001）。" },
      expectedRevision: { type: "integer", minimum: 1, description: "可选最新 revision，传入时执行乐观锁校验。" },
      actor: { type: "string", enum: [...WORK_ITEM_LOG_ACTORS], description: "记录主体：assistant(默认) | owner | agent | external。" },
      eventType: {
        type: "string",
        enum: [...WORK_ITEM_LOG_EVENT_TYPES],
        description: "事件类型：progress(进展，默认) | note(备注) | status_change(状态变更) | check_result(核查结果) | nudge_sent(已发跟进催办) | reply_received(收到回复)。",
      },
      summary: { type: "string", minLength: 1, maxLength: 2000, description: "简洁准确的跟进事实记录（严禁编造）。" },
      sourceRef: { type: "object", description: "可选证据溯源对象（如 channelId / chatId / messageId / threadId）。" },
      status: { type: "string", enum: [...WORK_ITEM_STATUSES], description: "可选，顺手更新事项状态。" },
      waitingOnType: { type: "string", enum: [...WORK_ITEM_WAITING_ON_TYPES], description: "可选，顺手更新等待对象类型。" },
      waitingOnPrincipalId: { type: "string", description: "可选，顺手更新等待成员 principalId；传空字符串 \"\" 清除。" },
      waitingOnLabel: { type: "string", maxLength: 120, description: "可选，顺手更新等待对象名称。" },
      nextAction: { type: "string", maxLength: 1000, description: "可选，顺手更新下一步动作。" },
      nextFollowUpAt: { type: "string", description: "可选，顺手推进下次跟进时间（含时区 ISO 时间）或传空字符串 \"\" 停止自动巡检。" },
      deadlineAt: { type: "string", description: "可选，顺手更新截止时间；传空字符串 \"\" 清空。" },
      followUpPolicy: { type: "string", enum: [...WORK_ITEM_FOLLOW_UP_POLICIES], description: "可选，顺手更新主动跟进策略。" },
      incrementNudgeCount: { type: "boolean", description: "设为 true 将催办计数 +1（eventType=nudge_sent 时也会自动 +1）。" },
      resetNudgeCount: { type: "boolean", description: "设为 true 将催办计数清零（例如收到对方新回复进入下一阶段时）。" },
    },
    ["workItemId", "summary"],
  ),
  workTool(
    "mori_work_delete",
    "仅按主人明确要求永久删除指定跟进事项及其全部跟进日志（必须提供最新 expectedRevision）。正常结束或放弃事项请用 mori_work_upsert / mori_work_log 改为 done 或 cancelled，不要删除。",
    {
      workItemId: { type: "string", minLength: 1, description: "要删除的事项 ID 或短编号（如 W-001）。" },
      expectedRevision: { type: "integer", minimum: 1, description: "最新 revision，冲突时拒绝删除。" },
    },
    ["workItemId", "expectedRevision"],
  ),
];

export const MORI_WORK_TOOL_NAMES: readonly string[] = MORI_WORK_TOOLS.map((t) => t.name);
export const MORI_WORK_TOOL_NAME_SET: ReadonlySet<string> = new Set(MORI_WORK_TOOL_NAMES);

export const MORI_WORK_TRACKER_INSTRUCTIONS =
  "助理专属跟进清单（mori_tasks MCP 中的 mori_work_* 工具）：\n" +
  "1. 长期任务、周期检查和持续监控优先使用跟进清单，即使用户给了固定时间或说了“提醒我”。例如“每天下午5点查余额，不够50元就提醒我”，直接查重并用 mori_work_upsert 维护一条 active 事项，followUpPolicy=check_only。objective 保留周期、时区、核查对象、阈值及单位、通知条件和停止条件，nextAction 写明核查动作，nextFollowUpAt 设为最近一次未来执行时间。未指定时区时用本机时区。不要另建定时任务、逐次续约或让用户选择调度方式。\n" +
  "单纯的一次性闹钟用 mori_create_assistant_schedule。长期事实、偏好和规则存长期记忆（mori_memory_*），代码项目开发待办用 mori_*_todo。\n" +
  "2. 来源即提醒渠道：新建跟进事项时系统会自动绑定当前请求来源（飞书群/私聊、微信或桌面）作为到期提醒回传渠道（notifyChannel）；仅在需要通知时回原渠道。设置成功后简要说明频率、提醒条件、下次跟进时间和渠道。巡检依赖助理启用、Mori 运行和电脑唤醒，不保证准点。\n" +
  "3. 当主人交办需要持续跟进的事情、提到在等某人/某方回复，或询问「现在在推进哪些事 / 谁还没回 / 下一步做什么」时，主动调用 mori_work_list / mori_work_get / mori_work_upsert / mori_work_log 查询和维护，回执给出短编号（如 W-001），按需说明状态和等待对象。\n" +
  "4. 修改已有条目或删除前，先读取最新 revision；每次核查进展或沟通跟进后，用 mori_work_log 追加真实记录。飞书有待核对清单时优先随最终文字回复提交 workUpdates，不重复写日志。免回复时仍用 mori_work_log 更新。只有需要主人决策、授权或亲测才转为 waiting_owner 并写明具体 nextAction。执行结束、消息送达或允许推送均不能单独证明验收通过。周期事项即使未达到提醒条件也要按原周期推进 nextFollowUpAt，直到满足停止条件或用户取消。\n" +
  "5. 严守主动跟进权限边界（followUpPolicy）：remind_owner 仅提醒主人；check_only 仅做只读核查并按条件汇报主人，严禁擅自对外发催办消息；只有明确设为 auto_nudge 且 nudgeCount < maxNudges 时才可对外礼貌跟进，达到 maxNudges 后停止自动催办并将状态转为 waiting_owner 升级汇报给主人。严禁编造进展或不存在的回复。";
