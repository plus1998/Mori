import type { AssistantTool } from "./mori-assistant-session";
const text = { type: "string" };
const number = { type: "integer", minimum: 1 };
function tool(name: string, description: string, properties: Record<string, unknown>, required: string[]=[]): AssistantTool {
  return { name, description, inputSchema: { type: "object", properties, required, additionalProperties: false } };
}
/** Scope/authority never comes from tool parameters. Only the host can set them. */
export const MORI_TOPIC_TOOLS = [
  tool("mori_topic_catalog", "查询当前授权对话范围内的相关话题、事项目标、最新修订、执行进度和待验收工作。需要继续已有工作时先查询；内部引用不向用户展示。可用 offset / limit 翻页，未找到时换关键词并结合真实目标；不要只凭同名标题匹配。", { query: text,offset:{type:"integer",minimum:0},limit:{type:"integer",minimum:1,maximum:60} }),
  tool("mori_topic_select", "选择已有话题，或仅在明确新话题时创建。返回稳定话题引用。一个话题可以有多个独立事项，不按标题猜合并。", { topicId: text, title: text, summary: text, actionKey: text }, ["actionKey"]),
  tool("mori_topic_update", "更新当前授权话题的标题、摘要或建议归档；必须传最新 revision。", { topicId: text, expectedRevision: number, title: text, summary: text, lifecycle: { type: "string", enum: ["open", "archived", "closed"] }, actionKey:text }, ["topicId", "expectedRevision", "actionKey"]),
  tool("mori_topic_create_item", "在指定话题创建一个独立可追加、可停止、可验收的事项；独立调查各用一个不同的动作键。委派的执行随后绑定此事项。", { topicId: text, title: text, objective: text, actionKey: text }, ["topicId", "title", "objective", "actionKey"]),
  tool("mori_topic_revise_item", "用户向已有事项追加或改变目标时，必须先按最新 specRevision 修订原事项（保留原要求并加入新要求），然后对原事项新版续接，而不是创建重复事项或在旧版本上另派执行。仅澄清已有问题无需修改。同一事项有多个真实执行时，按实际目标协调各分支；需要续接特定执行时，明确提供 executionRef（实际 taskId 或项目 threadId），不得按最新执行猜测。不得绕过原人工审批、重复未确认的外部动作，或把旧目标结果当作新版。", { topicId: text, itemId: text, objective: text, expectedSpecRevision: number, actionKey: text, executionRef: text }, ["topicId", "itemId", "objective", "expectedSpecRevision", "actionKey"]),
  tool("mori_topic_begin_direct","本体决定亲自执行需要跟踪的事项时，登记当前目标版本、原生回合及真实执行。普通对话和只读核查不必建立事项；需要派发项目实际工作的按派发规则处理。新增共同目标才修订，同目标独立核对可续接原事项。后台任务和项目派发无需调用此工具。",{topicId:text,itemId:text,expectedSpecRevision:number,actionKey:text},["topicId","itemId","expectedSpecRevision","actionKey"]),
  tool("mori_topic_complete_direct","先用 mori_topic_begin_direct 绑定事项；登记本体实际亲自完成的部分和真实结果说明，不代替其他执行会话的事实。等原生答复完成后形成直接执行事实，再按全部真实证据验收。普通对话不需创建事项。",{topicId:text,itemId:text,expectedSpecRevision:number,evidence:text,actionKey:text},["topicId","itemId","expectedSpecRevision","evidence","actionKey"]),
  tool("mori_topic_request_owner_review","仅用户明确要求亲自验收，或有真实必须由本人判断的验收内容时，才请求原桌面主人验收；清楚说明具体需要验收什么。普通工作已执行应由助理自己 mori_topic_review，不得默认转给用户。原飞书/微信需要人工意见用原会话 mori_ask_user。",{topicId:text,itemId:text,expectedRevision:number,expectedSpecRevision:number,prompt:text,actionKey:text},["topicId","itemId","expectedRevision","expectedSpecRevision","prompt","actionKey"]),
  tool("mori_topic_review_state","仅内部验收回合可用：重读本轮绑定的原事项最新 revision、specRevision、人工验收保留及真实执行证据。不能读其他事项，不执行工作。",{topicId:text,itemId:text,expectedSpecRevision:number},["topicId","itemId","expectedSpecRevision"]),
  tool("mori_topic_review", "本体根据最新目标版本及真实执行回执验收、返工或取消业务事项；只有确认实际结束才可验收通过。", { topicId: text, itemId: text, expectedRevision: number, expectedSpecRevision: number, decision: { type: "string", enum: ["accepted", "changes_requested", "cancelled"] }, evidence: text, actionKey:text }, ["topicId", "itemId", "expectedSpecRevision", "decision", "evidence","actionKey"]),
  tool("mori_topic_progress","记录当前事项真实进展及实际下一步，不伪造已完成。",{topicId:text,itemId:text,expectedRevision:number,expectedSpecRevision:number,summary:text,nextAction:text,actionKey:text},["topicId","itemId","expectedRevision","expectedSpecRevision","summary","actionKey"]),
  tool("mori_topic_schedule_item","设置现有事项的下一次检查时刻（ISO 8601含时区）；到期只唤醒本体，不能直接发送结果。null取消未来跟进。",{topicId:text,itemId:text,expectedRevision:number,expectedSpecRevision:number,nextFollowUpAt:{type:["string","null"]},actionKey:text},["topicId","itemId","expectedRevision","expectedSpecRevision","nextFollowUpAt","actionKey"]),
  tool("mori_topic_notify_owner","仅在当前有真实授权的桌面周期巡检中，由助理决定是否提交给主人实际提醒文字。没有通知必要就不调用；不得用来发送其他事项、渠道或伪造送达结果。",{topicId:text,itemId:text,expectedSpecRevision:number,text,actionKey:text},["topicId","itemId","expectedSpecRevision","text","actionKey"]),
  tool("mori_collaborate_topic","向明确授权的另一助理委派这个事项的独立部分，结果只能返回原本体，不在群里继续互相唤醒。只发送用户许可的必要资料摘要。",{targetAssistantId:text,topicId:text,itemId:text,objective:text,materialSummary:text,actionKey:text},["targetAssistantId","topicId","itemId","objective","actionKey"]),
] as const satisfies readonly AssistantTool[];
export const MORI_TOPIC_TOOL_NAMES = new Set<string>(MORI_TOPIC_TOOLS.map(tool=>tool.name));
