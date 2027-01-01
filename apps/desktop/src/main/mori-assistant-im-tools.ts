import { workUpdatesSchema } from "./mori-feishu-work";
import type { AssistantTool } from "./mori-assistant-runtime";

const str = { type: "string" } as const;

function imTool(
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

const mentionItemSchema = {
  type: "object",
  properties: {
    all: { type: "boolean", description: "设为 true 表示 @所有人（需要群内权限）。" },
    platformUserId: { type: "string", description: "平台用户 ID（飞书为 open_id，如 ou_xxx）。" },
    principalId: { type: "string", description: "Mori 成员 principalId，会自动解析为该通道对应的平台用户 ID。" },
    displayName: { type: "string", description: "可选显示名（飞书文本 @提及时展示）。" },
  },
  additionalProperties: false,
};

const urgentRecipientSchema = {
  type: "object",
  properties: {
    platformUserId: { type: "string", description: "平台用户 ID（飞书为 open_id，如 ou_xxx）。" },
    principalId: { type: "string", description: "Mori 成员 principalId，会自动解析为该通道对应的平台用户 ID。" },
  },
  additionalProperties: false,
};

const cardButtonSchema = {
  type: "object",
  properties: {
    label: { type: "string", description: "按钮文字。" },
    style: { type: "string", enum: ["primary", "default", "danger"] },
    actionName: { type: "string", description: "回调动作名。" },
    value: { type: "object", description: "附带在按钮上的 JSON 参数。" },
  },
  required: ["label", "actionName"],
  additionalProperties: false,
};

export const MORI_IM_TOOLS: AssistantTool[] = [
  imTool(
    "mori_im_acknowledge_messages",
    "主人在飞书群 @ 你时，一次选定本轮实际要接手的历史请求。未 @ 助理的原消息只有通过 Jev 判定才会点 Get。selected_without_get 表示已选中但未点 Get，无需重试。仅可选本轮候选消息，不能代替飞书回复。无相关请求时不要调用。",
    { messageIds: { type: "array", items: str, minItems: 1, uniqueItems: true, description: "选中的原消息 msg 编号，可多选。" } },
    ["messageIds"],
  ),
  imTool(
    "mori_im_list_channels",
    "列出已配置的 IM 机器人通道（如飞书、微信）、连接状态、当前模式（仅观察 / 自动处理）及通道支持的能力（mentions / interactiveCards / cardUpdateInPlace / recallMessage / urgentMessage）。",
    {},
  ),
  imTool(
    "mori_im_list_chats",
    "列出指定 IM 机器人所在的群聊列表（含 chatId、群名称、是否外部群、是否在白名单内）。需要向某群发消息/发卡片前先查询真实 chatId。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
    },
  ),
  imTool(
    "mori_im_list_members",
    "查询或搜索已同步的 IM 成员列表，返回 principalId、姓名、角色与平台用户 ID（飞书 open_id），用于在回复或卡片中准确 @提及他人或发私聊。",
    {
      channelId: { type: "string", description: "可选，按通道过滤（如 feishu:default）。" },
      chatId: { type: "string", description: "可选，按所在群 chatId 过滤。" },
      query: { type: "string", description: "可选，按姓名、备注或 open_id 模糊过滤。" },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
  ),
  imTool(
    "mori_im_list_recent_messages",
    "查询最近收到的 IM 消息和机器人发出的消息/卡片记录（含 platformMessageId、chatId、msgType、是否已撤回及入站消息的 attachments 附件元数据），用于决定回复哪条消息、按需下载历史附件、原地更新哪张卡片或撤回哪条消息。",
    {
      channelId: { type: "string", description: "可选，默认全部通道。" },
      chatId: { type: "string", description: "可选，按指定群或私聊 chatId 过滤。" },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
  ),
  imTool(
    "mori_im_download_file",
    "按需下载 IM 入站消息中的文件、语音、视频或非视觉图片到本地工作区（支持当前消息、引用消息、合并转发及 mori_im_list_recent_messages 返回的历史消息附件）。飞书接口单文件上限 100 MB，普通文件/语音/视频统一使用 resourceType='file'（默认），图片使用 resourceType='image'。不支持下载表情包；如遇合并转发子消息/卡片限制（234043）、超限（234037）或权限不足，必须如实说明原因。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      messageId: { type: "string", description: "附件所属消息的 platformMessageId（合并转发附件需传最外层容器消息 ID）。" },
      fileKey: { type: "string", description: "附件的 platformFileKey。" },
      fileName: { type: "string", description: "可选，建议保存的文件名（含扩展名，会经过安全清理）。" },
      resourceType: { type: "string", enum: ["file", "image"], description: "资源类型，默认 file（飞书普通文件/语音/视频均传 file）；图片传 image。" },
    },
    ["messageId", "fileKey"],
  ),
  imTool(
    "mori_im_send_message",
    "主动通过 IM 机器人发送或回复消息，飞书自动识别纯文本和富文本，支持回复指定消息/话题（replyToMessageId + replyInThread）以及结构化 @提及（mentions）。发送图片请使用 mori_im_send_image，发送文件附件（如 .xlsx / .pdf / .docx / .csv / .zip 等）请使用 mori_im_send_file。只在工具返回成功后再确认已发送。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      chatId: { type: "string", description: "目标会话 chatId（群聊或私聊）。" },
      chatType: { type: "string", enum: ["group", "direct"], description: "会话类型，默认 group。" },
      platformUserId: { type: "string", description: "主动私聊指定用户时可传其平台用户 ID（如飞书 open_id），无需 chatId。" },
      replyToMessageId: { type: "string", description: "可选，要回复的原消息 platformMessageId。" },
      replyInThread: {
        type: "boolean",
        description:
          "可选，是否以话题形式回复。不要主动为普通群消息创建新话题：普通群聊消息请留空或传 false 直接在群里回复；仅当原消息本身已在话题内（inThread=true）时传 true 回复到原话题。",
      },
      workUpdates: workUpdatesSchema,
      progressOnly: { type: "boolean", description: "仅用于飞书主人请求的中途进度通知，仍需另发最终答复。直接回答进度问题时省略。" },
      text: { type: "string", maxLength: 30_000, description: "直接写消息正文。日常回复优先简短纯文本。需要排版时可用标题、加粗、列表、表格和代码块，飞书按富文本发送。不要用代码围栏包裹整条回复，不要传 HTML 或飞书 JSON。@成员请用 mentions。" },
      mentions: {
        type: "array",
        items: mentionItemSchema,
        description: "可选，要 @提及的成员列表或 @所有人。",
      },
    },
    ["text"],
  ),
  imTool(
    "mori_im_send_card",
    "主动通过 IM 机器人创建并发送飞书 Card JSON 2.0 交互卡片（支持标题、色调、Markdown 正文、@提及与可选按钮），返回 cardMessageId 供后续原地更新或撤回。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      chatId: { type: "string", description: "目标会话 chatId。" },
      chatType: { type: "string", enum: ["group", "direct"], description: "会话类型，默认 group。" },
      platformUserId: { type: "string", description: "主动私聊发卡片给指定用户时传其平台用户 ID（open_id）。" },
      replyToMessageId: { type: "string", description: "可选，回复指定消息 platformMessageId。" },
      replyInThread: { type: "boolean", description: "可选，回复时是否进入话题回复，默认 true。" },
      title: { type: "string", maxLength: 200, description: "卡片标题。" },
      markdownBody: { type: "string", maxLength: 30_000, description: "卡片正文（支持飞书 Card 2.0 Markdown）。" },
      tone: { type: "string", enum: ["blue", "green", "orange", "red", "grey"], description: "卡片标题栏颜色，默认 blue。" },
      mentions: {
        type: "array",
        items: mentionItemSchema,
        description: "可选，在卡片顶部 @提及指定成员或 @所有人。",
      },
      buttons: {
        type: "array",
        items: cardButtonSchema,
        description: "可选，交互按钮列表。",
      },
    },
    ["title", "markdownBody"],
  ),
  imTool(
    "mori_im_send_image",
    "主动通过 IM 机器人上传并发送图片到飞书群聊、私聊或回复指定消息/话题（支持本地绝对路径 imagePath 或 HTTP(S) 图片链接 imageUrl，二选一；飞书单图限制 10 MB，支持 JPG/JPEG/PNG/WEBP/GIF/BMP/ICO/TIFF/HEIC）。只在工具返回成功后再确认已发送。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      chatId: { type: "string", description: "目标会话 chatId（群聊或私聊）。" },
      chatType: { type: "string", enum: ["group", "direct"], description: "会话类型，默认 group。" },
      platformUserId: { type: "string", description: "主动私聊发图片给指定用户时可传其平台用户 ID（如飞书 open_id），无需 chatId。" },
      replyToMessageId: { type: "string", description: "可选，要回复的原消息 platformMessageId。" },
      replyInThread: {
        type: "boolean",
        description:
          "可选，是否以话题形式回复。不要主动为普通群消息创建新话题：普通群聊消息请留空或传 false 直接在群里回复；仅当原消息本身已在话题内（inThread=true）时传 true 回复到原话题。",
      },
      imagePath: { type: "string", description: "本地图片绝对路径（与 imageUrl 二选一）。" },
      imageUrl: { type: "string", description: "可访问的 HTTP(S) 图片 URL（与 imagePath 二选一）。" },
    },
  ),
  imTool(
    "mori_im_send_file",
    "主动通过 IM 机器人上传并发送本地文件附件到飞书群聊、私聊或回复指定消息/话题（支持 .xlsx、.xls、.csv、.pdf、.doc、.docx、.ppt、.pptx、.zip、.txt、.md、.json 等任意非密钥/非凭据文件；飞书单文件限制 30 MB，禁止空文件；系统会自动拦截私钥、证书私钥、.env、凭据文件等敏感内容）。只在工具返回成功后再确认已发送。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      chatId: { type: "string", description: "目标会话 chatId（群聊或私聊）。" },
      chatType: { type: "string", enum: ["group", "direct"], description: "会话类型，默认 group。" },
      platformUserId: { type: "string", description: "主动私聊发文件给指定用户时可传其平台用户 ID（如飞书 open_id），无需 chatId。" },
      replyToMessageId: { type: "string", description: "可选，要回复的原消息 platformMessageId。" },
      replyInThread: {
        type: "boolean",
        description:
          "可选，是否以话题形式回复。不要主动为普通群消息创建新话题：普通群聊消息请留空或传 false 直接在群里回复；仅当原消息本身已在话题内（inThread=true）时传 true 回复到原话题。",
      },
      filePath: { type: "string", description: "本地文件绝对路径。" },
      fileName: { type: "string", description: "可选，展示给接收方的文件名（含扩展名，默认取本地文件名）。" },
    },
    ["filePath"],
  ),
  imTool(
    "mori_im_update_card",
    "原地更新机器人之前发出的交互卡片内容（飞书 patch 卡片），需传入发送时返回的 cardMessageId。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      cardMessageId: str,
      title: { type: "string", maxLength: 200 },
      markdownBody: { type: "string", maxLength: 30_000 },
      tone: { type: "string", enum: ["blue", "green", "orange", "red", "grey"] },
      buttons: { type: "array", items: cardButtonSchema },
    },
    ["cardMessageId", "title", "markdownBody"],
  ),
  imTool(
    "mori_im_recall_message",
    "撤回机器人发出的指定 IM 消息或卡片（飞书调用 im.v1.message.delete）。如遇权限不足或超过企业撤回时限，必须如实向用户反馈失败原因。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      messageId: { type: "string", description: "要撤回的消息 platformMessageId（可从发送返回值或 mori_im_list_recent_messages 获取）。" },
    },
    ["messageId"],
  ),
  imTool(
    "mori_im_urgent_message",
    "对机器人自己已发出的飞书消息发起加急提醒（调用 im.v1.message.urgentApp / urgentSms / urgentPhone）。默认使用应用内加急（urgentType='app'，免费，需 im:message.urgent 权限）；短信加急（'sms'，需 im:message.urgent:sms）和电话加急（'phone'，需 im:message.urgent:phone）会消耗企业加急额度且强打扰，仅在用户明确要求时使用。平台限制：只能加急机器人自己发出的消息（不能直接加急他人消息；若需加急提醒他人内容，请先发送或回复一条新消息，再对返回的 messageId 发起加急），单次最多 200 人，目标用户未读加急总数不能超过 200 条。如遇权限不足、额度不足或部分用户无效，必须如实向用户反馈。",
    {
      channelId: { type: "string", description: "通道 ID，默认 feishu:default。" },
      messageId: {
        type: "string",
        description: "要加急的消息 platformMessageId（必须是机器人自己发出的消息，可从发送返回值或 mori_im_list_recent_messages 获取）。",
      },
      recipients: {
        type: "array",
        minItems: 1,
        maxItems: 200,
        items: urgentRecipientSchema,
        description: "要加急通知的目标用户列表（1-200 人，每项提供 platformUserId 或 principalId；不支持直接指定全员，需先查明具体成员）。",
      },
      urgentType: {
        type: "string",
        enum: ["app", "sms", "phone"],
        description: "加急方式：app（应用内加急，默认）、sms（短信加急，消耗企业额度，仅用户明确要求时使用）、phone（电话加急，消耗企业额度，仅用户明确要求时使用）。",
      },
    },
    ["messageId", "recipients"],
  ),
  imTool(
    "mori_im_list_pending_approvals",
    "列出当前助理下所有待主人审批的需求卡（RequestCard）和待主人回复的工作 Agent 请示（pendingOwnerQuestions），返回完整编号、来源群、发起人、摘要与创建时间，用于全局调度和按主人指令处理审批。",
    {
      limit: { type: "integer", minimum: 1, maximum: 50, description: "最多返回条数，默认 20。" },
    },
  ),
  imTool(
    "mori_im_resolve_request_card",
    "按主人明确指示审批指定编号（如 RC-001）的需求卡。若同时存在多张待审批卡片且主人未指明编号，请先调用 mori_im_list_pending_approvals 核对并向主人确认，切勿盲目猜测。",
    {
      requestCardId: { type: "string", description: "需求卡编号（如 RC-001）。" },
      action: {
        type: "string",
        enum: ["approve_review", "approve_direct", "reject"],
        description: "审批动作：approve_review（批准，完成后审草稿）、approve_direct（批准并自动直发结果）、reject（拒绝）。",
      },
      note: { type: "string", description: "可选，主人附带的补充指示或拒绝原因。" },
    },
    ["requestCardId", "action"],
  ),
  imTool(
    "mori_im_reply_owner_question",
    "将主人的答复或决策转交给指定待回复的工作 Agent 请示（questionId，如 q_xxx），让对应项目会话继续执行。",
    {
      questionId: { type: "string", description: "待回复请示 ID（可从 mori_im_list_pending_approvals 获取）。" },
      answer: { type: "string", minLength: 1, maxLength: 10_000, description: "要转交给工作会话的主人答复内容。" },
    },
    ["questionId", "answer"],
  ),
];

export const MORI_IM_TOOL_NAMES: readonly string[] = MORI_IM_TOOLS.map((t) => t.name);
export const MORI_IM_TOOL_NAME_SET: ReadonlySet<string> = new Set(MORI_IM_TOOL_NAMES);

// The model receives these rules on the first direct Feishu turn of each conversation.
export const MORI_IM_INSTRUCTIONS =
  "本会话后续飞书消息同样适用。桌面文字不会自动转发，收到表情不算回复。除非主人明确免回复，用 mori_im_send_message、mori_im_send_image、mori_im_send_file 或 mori_im_send_card 回复原飞书会话，成功才确认。" +
  "使用本条 channelId、chatId、chatType、replyToMessageId=platformMessageId、replyInThread=inThread，勿新建话题。未知 ID 先查询。" +
  "追问优先看当前群聊或私聊的最近消息，其他人的话不代表主人授权。进度未知就说尚未确认。耗时操作先报进度（progressOnly=true），最终答复勿带此参数。" +
  "跟进清单巡检未触发的事项只记日志。若明确由程序回传，只输出答复，勿重复发送。";
