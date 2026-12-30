import type { AssistantWorkItemDetail } from "../shared/im-operator";
import type { TopicAuthority, TopicExecutionState, TopicLeaseRecoveryState, TopicWorkItem } from "../shared/mori-topic";
import type {
  BoundProjectGoal,
  TopicActivityCommand,
  TopicActivityRuntimeFacts,
  TopicActivityItem,
  TopicActivityStage,
  TopicActivityView,
  TopicSidebarAttention,
} from "../shared/assistant-topic-activity";
import { validateTopicActivityCommand } from "../shared/assistant-topic-activity";
import type { OperatorStore } from "./operator-store";

/** Only the authenticated desktop host resolves authority. No IPC or model may supply one. */
interface ActivityRuntime {
  getDesktopTopicAuthority(threadId: string,allowSidebar?:boolean,readHistory?:boolean): TopicAuthority | undefined;
  getDesktopWorkItemControls(threadId: string, topicId: string, itemId: string,allowSidebar?:boolean): TopicActivityRuntimeFacts;
  controlWorkItem(command: TopicActivityCommand,allowSidebar?:boolean): Promise<unknown>;
  recheckTopicLease?(topicId:string,auth:TopicAuthority):TopicLeaseRecoveryState|undefined;
  createScopedDesktopDecisionSession?(auth:TopicAuthority,title:string,topicId?:string):Promise<string>;
}

/** Positive evidence only: ordinary native success requires the assistant's
 * business review, not a user's approval. Blocked/unknown/changes are progress
 * until the assistant actually requests an authorized human decision. */
export function workActivityOwnerAttention(stage:TopicActivityStage,runtime:TopicActivityRuntimeFacts):TopicSidebarAttention|undefined{
  const decisions=runtime.branches?.filter(b=>b.decision?.token&&b.decision.prompt.trim()&&
    b.actions.some(a=>["answer","approve","reject"].includes(a)))??[];
  if(stage==="decision"&&decisions.length)
    return {kind:"decision",prompt:decisions.length===1?decisions[0]!.decision!.prompt:"多个工作需要你确认，请逐项处理。"};
  if(stage==="decision"&&runtime.decision?.token&&runtime.decision.prompt.trim()&&
    runtime.actions.some(a=>["answer","approve","reject"].includes(a)))
    return {kind:"decision",prompt:runtime.decision.prompt};
  if(stage==="user_review"&&runtime.ownerReview?.token&&runtime.ownerReview.prompt.trim()&&runtime.actions.includes("review"))
    return {kind:"review",prompt:runtime.ownerReview.prompt};
}
export function workActivityStage(
  item: TopicWorkItem,
  facts: readonly TopicExecutionState[],
  runtime: TopicActivityRuntimeFacts,
): TopicActivityStage {
  if (item.businessState === "legacy_closed") return "historical";
  if (workActivityOwnerAttention("decision",runtime)) return "decision";
  if (runtime.stopPending || runtime.branches?.some(b=>b.stage==="stopping")) return "stopping";
  // A missing/unknown receipt cannot be painted as done even if old business
  // metadata says accepted; explicit settled facts remain factual history.
  if (facts.includes("unknown") || runtime.inputStatus === "unknown" || runtime.branches?.some(b=>b.stage==="reconcile")) return "reconcile";
  if (facts.includes("running") || runtime.branches?.some(b=>b.stage==="running")) return "running";
  if (facts.includes("queued") || runtime.branches?.some(b=>b.stage==="queued")) return "queued";
  if (item.businessState === "accepted") return "done";
  if (item.businessState === "cancelled") return "stopped";
  if (facts.some((e) => e === "blocked" || e === "interrupted") || runtime.branches?.some(b=>b.stage==="blocked"&&b.previousVersion&&item.businessState!=="awaiting_review")) return "blocked";
  if (item.businessState === "changes_requested") return "changes";
  if (item.businessState === "awaiting_review" && workActivityOwnerAttention("user_review",runtime)) return "user_review";
  if (item.businessState === "awaiting_review" && runtime.reviewRecovery) return "review_pending";
  if (item.businessState === "awaiting_review") return "review";
  if (facts.includes("failed")) return "blocked";
  if (facts.includes("succeeded")) return "review";
  if (facts.length && facts.every((e) => e === "cancelled")) return "stopped";
  // An old waiting-owner status alone may be a stale worker receipt with no
  // current native question or owner handoff. Do not invent a question.
  if (["waiting_owner","waiting_others","snoozed"].includes(item.status)) return "blocked";
  return "received";
}

function activityItem(
  item: TopicWorkItem,
  facts: readonly TopicExecutionState[],
  runtime: TopicActivityRuntimeFacts,
  detail?: AssistantWorkItemDetail,
): TopicActivityItem {
  const stage = workActivityStage(item, facts, runtime);
  const ids = [
    item.id,
    item.topicId,
    detail?.item.code,
    ...(detail?.item.executions ?? []).flatMap((e) => [
      e.key,
      e.subtaskId,
      e.threadId,
      e.dispatchJobId,
      e.requestCardId,
      e.sourceThreadId,
    ]),
  ].filter((s): s is string => !!s);
  const natural = (s: string) =>
    ids
      .reduce((text, id) => text.replaceAll(id, ""), s)
      .replace(
        /\b(?:S-[a-f\d]{12}|W-\d{3,}|(?:wi|topic|scope|action|reply|share|lease|smsg)_[a-f\d-]{12,})\b/gi,
        "",
      )
      .replace(/等待本体验收/g, "等待验收")
      .replace(/本体验收中/g, "正在验收")
      .replace(/请本体验收/g, "请助理验收")
      .replace(/后台分身|分身/g, "工作")
      .trim();
  const summary =
    runtime.progress ||
    detail?.item.latestLogSummary ||
    detail?.item.waitingOnLabel ||
    detail?.item.nextAction;
  return {
    id: item.id,
    title: item.title,
    objective: item.objective,
    revision: item.revision,
    specRevision: item.specRevision,
    stage,
    actions: [...new Set(runtime.actions)].filter(a=>a!=="review"||stage==="user_review"),
    ...(summary ? { progress: natural(summary) } : {}),
    ...(runtime.result ? { result: natural(runtime.result) } : {}),
    ...(runtime.files?.length ? { files: runtime.files } : {}),
    ...(runtime.decision
      ? {
          decision: {
            ...runtime.decision,
            prompt: natural(runtime.decision.prompt),
            ...(runtime.decision.detail ? { detail: natural(runtime.decision.detail) } : {}),
          },
        }
      : {}),
    ...(stage==="user_review"&&runtime.ownerReview ? { ownerReview:{...runtime.ownerReview,prompt:natural(runtime.ownerReview.prompt)} } : {}),
    ...(runtime.ownerReviewHold ? { ownerReviewHold:{...runtime.ownerReviewHold,prompt:natural(runtime.ownerReviewHold.prompt)} } : {}),
    ...(stage==="review_pending"&&runtime.reviewRecovery?{reviewRecovery:runtime.reviewRecovery}:{}),
    ...(runtime.inputStatus ? { inputStatus: runtime.inputStatus } : {}),
    ...(runtime.branches?{branches:runtime.branches.map(b=>({...b,title:natural(b.title)||"工作",
      ...(b.progress?{progress:natural(b.progress)}:{}),...(b.result?{result:natural(b.result)}:{}),
      ...(b.decision?{decision:{...b.decision,prompt:natural(b.decision.prompt),...(b.decision.detail?{detail:natural(b.decision.detail)}:{})}}:{})}))}:{}),
    ...(runtime.stopAllToken?{stopAllToken:runtime.stopAllToken}:{}),
    ...(detail?.item.nextFollowUpAt ? { nextFollowUpAt: detail.item.nextFollowUpAt } : {}),
    timeline: (detail?.logs ?? [])
      .map((e) => ({ at: e.createdAt, summary: natural(e.summary) }))
      .filter((e) => e.summary),
  };
}

export function listTopicActivity(
  store: OperatorStore,
  service: ActivityRuntime,
  threadId: string,
  exactSidebarItem?:{topicId:string;itemId:string},
): TopicActivityView {
  const allowSidebar=!!exactSidebarItem;
  const auth = service.getDesktopTopicAuthority(threadId,allowSidebar,allowSidebar);
  if (!auth) {
    if(allowSidebar)throw Error("原事项授权已改变，请重新打开。");
    return {topics:[]};
  }
  const all=store.topics.catalog(auth.scopeId, auth);
  const catalog=exactSidebarItem?all.filter(e=>e.topic.id===exactSidebarItem.topicId).map(e=>({
    topic:e.topic,items:e.items.filter(item=>item.id===exactSidebarItem.itemId&&store.topics.canReadWorkItemEvidence(item.id,e.topic.id,auth))
  })).filter(e=>e.items.length):all;
  if(allowSidebar&&!catalog.length)throw Error("原事项授权已改变，请重新打开。");
  const editableSidebar=allowSidebar&&!!service.getDesktopTopicAuthority(threadId,true);
  const moveNames=new Map<string,string>();
  const result:TopicActivityView={
    topics: catalog.map(({ topic, items }) => {
      let leaseRecovery=store.topics.turnReconciliation(topic.id,auth);
      if(leaseRecovery&&service.recheckTopicLease)try{leaseRecovery=service.recheckTopicLease(topic.id,auth);}catch{/* Keep the safe read-only status for revoked/old context. */}
      return {
      id: topic.id,
      title: topic.title,
      summary: topic.summary,
      open: topic.lifecycle === "open",
      ...(leaseRecovery?{leaseRecovery}:{}),
      items: items.map((item) => {
        const visible = store.topics.canReadWorkItemEvidence(item.id, topic.id, auth);
        // A grant to a shared topic is not a grant to each original private artifact or decision.
        if (!visible) return activityItem(item, [], { actions: [] });
        if (item.businessState === "legacy_closed")
          return activityItem(item, [], { actions: [] }, store.getWorkItemDetail(item.id));
        const detail = store.getWorkItemDetail(item.id);
        const facts = store.topics
          .readExecutionFacts(item.id, topic.id, auth)
          .filter((f) => f.specRevision === item.specRevision && !f.superseded)
          .map((f) => f.state);
        const runtime = service.getDesktopWorkItemControls(threadId, topic.id, item.id,allowSidebar);
        const reviewed = store.topics.readReviewResult(item.id, topic.id, auth);
        const row = activityItem(item, facts, reviewed ? { ...runtime, result: reviewed } : runtime, detail);
        const candidates =
          topic.lifecycle === "open" && (!allowSidebar||(!detail?.item.parentId&&!detail?.children.length))
            ? all
                .filter(
                  ({ topic: t }) =>
                    t.id !== topic.id &&
                    t.lifecycle === "open" &&
                    t.creatorPrincipalId === auth.principalId &&
                    !t.needsClassification,
                )
                .map((e) => e.topic.id)
            : [];
        if (candidates.length) {
          row.actions.push("move");
          row.moveTargets = candidates;
        }
        if (detail?.item.nextFollowUpAt) row.actions.push("cancel_future");
        if(allowSidebar){
          if(!editableSidebar||topic.lifecycle!=="open"||row.stage==="historical")row.actions=[];
          else if(row.stage==="done"||item.businessState==="cancelled")row.actions=row.actions.filter(a=>a==="cancel_future"||
            !!row.branches?.some(b=>["stop","reject"].includes(a)&&b.actions.includes(a)));
          else if(row.stage==="reconcile")row.actions=row.actions.filter(a=>a==="recover"||a==="cancel_future"||a==="waive_review"||
            row.branches?.some(b=>b.actions.includes(a)));
          if(row.actions.includes("move")){
            for(const destination of all.filter(e=>candidates.includes(e.topic.id)&&store.topics.canReadTopicContent(e.topic.id,auth)))
              moveNames.set(destination.topic.id,destination.topic.title);
            row.moveTargets=candidates.filter(id=>moveNames.has(id));
            if(!row.moveTargets.length)row.actions=row.actions.filter(a=>a!=="move");
          }
          if(!row.actions.includes("move"))delete row.moveTargets;
          if(row.branches)for(const b of row.branches){
            b.actions=b.actions.filter(a=>row.actions.includes(a));
            if(!b.actions.some(a=>["approve","reject","answer"].includes(a)))delete b.decision;
          }
          if(!row.actions.includes("stop"))delete row.stopAllToken;
          if(!row.actions.length){delete row.decision;delete row.ownerReview;delete row.ownerReviewHold;}
          if(row.reviewRecovery&&!row.actions.includes("retry_review"))delete row.reviewRecovery.token;
        }
        return row;
      }),
      };
    }),
  };
  // Only names of authorized destinations; never their summaries or items.
  if(allowSidebar)for(const [id,title] of moveNames)result.topics.push({id,title,summary:"",open:true,items:[]});
  return result;
}

export async function actOnTopicItem(
  store: OperatorStore,
  service: ActivityRuntime,
  value: unknown,
  allowSidebar=false,
): Promise<void> {
  const command = validateTopicActivityCommand(value);
  const auth = service.getDesktopTopicAuthority(command.threadId,allowSidebar);
  if (!auth) throw new Error("当前对话已改变，请重新打开事项。");
  const base = {
    itemId: command.itemId,
    topicId: command.topicId,
    expectedRevision: command.expectedRevision,
    expectedSpecRevision: command.expectedSpecRevision,
    sourceKey: "desktop:" + command.commandId,
    actionKey: command.action,
    auth,
  };
  const prior=command.action==="revise"?store.topics.findActionForSource(auth.scopeId,base.sourceKey,"revise",auth):undefined;
  if(allowSidebar){
    const target=listTopicActivity(store,service,command.threadId,{topicId:command.topicId,itemId:command.itemId})
      .topics.find(t=>t.id===command.topicId)?.items[0];
    if(!target||(!prior&&!target.actions.includes(command.action))||
      (command.action==="move"&&!target.moveTargets?.includes(command.targetTopicId!)))
      throw Error("事项状态已改变，请查看最新进度。");
  }
  // Both methods are scoped, atomic and idempotent, including a receipt after the original move.
  if (command.action === "move") {
    if (
      !(
        store.topics.canReadWorkItemEvidence(command.itemId, command.topicId, auth) ||
        store.topics.canReadWorkItemEvidence(command.itemId, command.targetTopicId!, auth)
      )
    )
      throw new Error("无权更正此事项的归属。");
    const destination = store.topics.getTopic(command.targetTopicId!, auth);
    if (destination.creatorPrincipalId !== auth.principalId) throw new Error("不能移入其他人的话题。");
    const moved=store.topics.moveWorkItem({ ...base, toTopicId: command.targetTopicId! });
    // Regrouping is not a waiver. If a same-scope destination has no native
    // current context, establish a genuinely authorized empty local context
    // for the still-needed owner's action. Never change the visible anchor or
    // replay work. Failure leaves the durable obligation intact and read-only.
    if(store.topics.hasPendingOwnerReview(moved.id,moved.topicId,auth)&&
      !store.topics.currentSession(moved.topicId,auth)&&service.createScopedDesktopDecisionSession){
      try{await service.createScopedDesktopDecisionSession(auth,destination.title,moved.topicId);}catch{/* original obligation remains durable */}
    }
    return;
  }
  if (!store.topics.canReadWorkItemEvidence(command.itemId, command.topicId, auth))
    throw new Error("当前对话无权处理此事项。");
  if (command.action === "cancel_future") {
    store.topics.cancelFutureFollowUp(base);
    return;
  }
  const runtime = service.getDesktopWorkItemControls(command.threadId, command.topicId, command.itemId,allowSidebar);
  if (!prior&&!runtime.actions.includes(command.action)) {
    const item=command.action==="revise"?store.topics.getCurrentWorkItem(command.itemId,auth):undefined;
    if(item&&item.specRevision!==command.expectedSpecRevision)throw Error("事项目标已更新，请刷新。");
    throw new Error("事项状态已改变，请查看最新进度。");
  }
  if(command.action==="review"&&(!runtime.ownerReview||runtime.ownerReview.token!==command.decisionToken))
    throw new Error("没有原用户验收请求或验收内容已改变。");
  if(command.action==="waive_review"&&(!runtime.ownerReviewHold||runtime.ownerReviewHold.token!==command.decisionToken))
    throw new Error("原人工验收要求已改变。");
  if(command.action==="retry_review"&&(!runtime.reviewRecovery?.token||runtime.reviewRecovery.token!==command.decisionToken))
    throw Error("原验收或事项目标已变化。");
  if (
    ["approve", "reject", "answer"].includes(command.action) &&
    !(runtime.branches?.some(b=>b.actions.includes(command.action)&&b.decision?.token===command.decisionToken&&
      (!command.branchToken||b.token===command.branchToken))||
      !runtime.branches?.length&&runtime.decision?.token===command.decisionToken)
  )
    throw new Error("原问题或审批已失效。");
  await service.controlWorkItem(command,allowSidebar);
}

/** Re-resolve the exact native binding for each write, then use the same original desktop CAS and bus.
 * No renderer-provided assistant, topic, item, recipient, or principal can select the target. */
export async function reviseBoundProjectGoal(
  store: OperatorStore,
  service: ActivityRuntime & {
    getDesktopProjectTopicBinding(projectThreadId: string,replayCommandId?:string):
      | {
          threadId: string;
          topicId: string;
          itemId: string;
          branchToken?: string;
          view: BoundProjectGoal;
        }
      | undefined;
  },
  projectThreadId: string,
  input: unknown,
) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("请核对事项内容。");
  const request = input as Record<string, unknown>;
  const current = service.getDesktopProjectTopicBinding(projectThreadId,typeof request.commandId==="string"?request.commandId:undefined);
  if (!current || current.view.bindingKey !== request.bindingKey) throw Error("事项关联已改变，请重新打开。");
  const { threadId, topicId, itemId } = current;
  await actOnTopicItem(store, service, {
    threadId,
    topicId,
    itemId,
    action: "revise",
    ...(current.branchToken?{branchToken:current.branchToken}:{}),
    text: request.text,
    expectedRevision: request.expectedRevision,
    expectedSpecRevision: request.expectedSpecRevision,
    commandId: request.commandId,
  });
}
