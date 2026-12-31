import { UserFacingErrorText } from "./UserFacingErrorText";
import {i18n} from "./i18n";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Clock3,
  FileText,
  ListChecks,
  LoaderCircle,
  MessageCircle,
  PauseCircle,
  TriangleAlert,
} from "lucide-react";
import type {
  TopicActivityCommand,
  TopicActivityControl,
  TopicActivityGroup,
  TopicActivityItem,
  TopicActivityStage,
  TopicActivityView,
} from "../shared/assistant-topic-activity";
import { SettingsButton, SettingsSelect, SettingsTextarea } from "./components/SettingsControls";
import { moriOperatorUiText as ui } from "./mori-ui-copy";
import { ActivityExecutionBranches,activityChoices,sameActivityChoice,activityChoiceLabel,activityChoiceKey,multiActivityBranches,type ActivityChoice } from "./ActivityExecutionBranches";
import "./assistant-topic-activity.css";

export const stageText: Record<TopicActivityStage, string> = {
  received: "已收到",
  queued: "已排队",
  running: "执行中",
  decision: "待确认",
  review: "助理验收中",
  review_pending: "验收待核对",
  user_review: "待你验收",
  done: "已完成",
  historical: "历史已关闭",
  stopping: "正在确认停止",
  stopped: "已停止",
  blocked: "遇到阻碍",
  reconcile: "待核对",
  changes: "需要修订",
};
const actionText: Record<TopicActivityControl, string> = {
  append: "补充要求",
  revise: "编辑目标",
  stop: "停止本次工作",
  resume: "继续工作",
  answer: "回答",
  approve: "仅允许此次操作",
  reject: "拒绝此次操作",
  recover: "核对后恢复",
  review: "确认验收通过",
  waive_review:"交由助理验收",
  retry_review: "重新核对",
  move: "更正所属话题",
  cancel_future: "取消后续跟进",
};
const deliveryText = {
  submitted: "补充正在送达",
  accepted: "已接收补充，尚未确认读取",
  consumed: "补充已实际读取",
  unknown: "补充送达待核对",
  rejected: "补充未送达",
};
function commandError(error: unknown): string {
  // Electron may decorate a failure with its IPC channel or native adapter errors. Only show known actionable messages.
  const message = error instanceof Error ? error.message : "";
  const safe = [
    "事项已发生变化，请刷新后再试。",
    "事项状态已改变，请查看最新进度。",
    "请核对事项内容。",
    "请填写要提交的内容。",
    "请选择另一个可见的话题。",
    "原问题或审批已失效。",
    "当前对话已改变，请重新打开事项。",
    "当前对话无权处理此事项。",
    "事项目标已更新，请刷新。",
  ];
  return ui(safe.find((s) => message.endsWith(s)) ?? "未能确认操作结果，请查看最新进度。");
}
type Inputs = Pick<TopicActivityCommand, "text" | "targetTopicId" | "decisionToken">;
type Submit = (c: Omit<TopicActivityCommand, "threadId">) => Promise<void>;

function ActivityItem({
  item,
  topic,
  destinations,
  submit,
}: {
  item: TopicActivityItem;
  topic: TopicActivityGroup;
  destinations: TopicActivityGroup[];
  submit: Submit;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<ActivityChoice>();
  const edit=selection?.action;
  const setEdit=(action:TopicActivityControl|undefined)=>{if(!action)setSelection(undefined);};
  const [draft, setDraft] = useState("");
  const [dest, setDest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inflight = useRef(false);
  const observed = useRef<
    Pick<TopicActivityCommand, "expectedRevision" | "expectedSpecRevision" | "decisionToken" | "branchToken" | "stopAllToken"> | undefined
  >(undefined);
  const attempt = useRef<{ shape: string; id: string } | null>(null);
  const sectionId = useId();
  const needsText = edit === "append" || edit === "revise" || edit === "answer" || edit === "recover";
  const tokenFor=(a:TopicActivityControl)=>a==="review"?item.ownerReview?.token:a==="waive_review"?item.ownerReviewHold?.token:a==="retry_review"?item.reviewRecovery?.token:["approve","reject","answer"].includes(a)?item.decision?.token:undefined;
  const multi=multiActivityBranches(item);
  const actions=activityChoices(item,tokenFor).filter(c=>c.action!=="move"||destinations.length>0);
  const globalActions=actions.filter(c=>!multi||!c.branchToken);
  // Do not mutate item.stage on click. Even an accepted stop is not a stopped executor.
  const send = async (action: TopicActivityControl, inputs: Inputs) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError("");
    const parameters = {
      itemId: item.id,
      topicId: topic.id,
      ...observed.current!,
      action,
      ...inputs,
    };
    const shape = JSON.stringify(parameters);
    if (!attempt.current || attempt.current.shape !== shape)
      attempt.current = { shape, id: crypto.randomUUID() };
    try {
      await submit({ ...parameters, commandId: attempt.current.id });
      attempt.current = null;
      setEdit(undefined);
      setDraft("");
      setDest("");
    } catch (err) {
      // Reuse the command id if the same operation's receipt was lost.
      setError(commandError(err));
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };
  const begin = (choice: ActivityChoice) => {
    const {action,...guards}=choice;
    setError("");
    observed.current = {
      expectedRevision: item.revision,
      expectedSpecRevision: item.specRevision,
      ...guards,
    };
    setSelection(choice);
    setDraft(action === "revise" ? item.objective : "");
    setDest("");
  };
  const current =
    !!edit &&
    !!selection && actions.some(c=>sameActivityChoice(c,selection)) &&
    observed.current?.expectedRevision === item.revision &&
    observed.current.expectedSpecRevision === item.specRevision;
  const save = () => {
    if (!edit || !current) return;
    void send(edit, {
      ...(needsText && draft.trim() ? { text: draft.trim() } : {}),
      ...(edit === "move" && dest ? { targetTopicId: dest } : {}),
    });
  };
  const Icon =
    item.stage === "done"
      ? CircleCheck
      : item.stage === "decision"
        ? MessageCircle
        : item.stage === "review"||item.stage==="user_review"
          ? ListChecks
          : ["reconcile", "blocked", "changes", "review_pending"].includes(item.stage)
            ? TriangleAlert
            : item.stage === "stopped" || item.stage === "stopping"
              ? PauseCircle
              : item.stage === "running"
                ? Activity
                : Clock3;
  const needsDecision = Boolean(item.decision||item.ownerReview||item.ownerReviewHold||item.reviewRecovery||item.branches?.some(b=>b.decision&&b.actions.some(a=>["approve","reject","answer"].includes(a))));
  const isOpen = expanded || needsDecision;
  return (
    <article className="ma-task" data-stage={item.stage}>
      <button
        className="ma-task-toggle"
        type="button"
        aria-expanded={isOpen}
        aria-controls={sectionId}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon size={14} aria-hidden />
        <strong>{item.title}</strong>
        <span className="ma-status">{ui(stageText[item.stage])}</span>
        {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {isOpen && (
        <div id={sectionId} className="ma-task-body">
          {item.objective && item.objective !== item.title && <p className="ma-text">{item.objective}</p>}
          {item.progress && <p className="ma-text">{item.progress}</p>}
          {item.inputStatus && <small>{ui(deliveryText[item.inputStatus])}</small>}
          {!multi&&item.decision && (
            <div className="ma-decision">
              <strong>{item.decision.prompt}</strong>
              {item.decision.detail && <pre>{item.decision.detail}</pre>}
            </div>
          )}
          {item.ownerReview&&<div className="ma-decision"><strong>{ui("需要你验收的内容")}</strong><p>{item.ownerReview.prompt}</p></div>}
          {item.ownerReviewHold&&!item.ownerReview&&<div className="ma-decision"><strong>{ui("人工验收要求仍有效")}</strong><p>{item.ownerReviewHold.prompt}</p><p>{ui("待新的实际结果后再请你验收。")}</p></div>}
          {item.stage==="review"&&<p className="ma-text">{ui("助理将核对执行结果，无需你处理。")}</p>}
          {item.stage==="review_pending"&&item.reviewRecovery&&<p className="ma-text">{ui(
            item.reviewRecovery.state==="no_conclusion"
              ?"已核对一次，但未形成验收结论。可重新核对，不会重做工作。"
              :item.reviewRecovery.token?"上次验收回合异常结束。可重新核对已有结果，不会重做工作。"
              :"上次验收结果待核对；原回合状态尚未确认，不会自动重试。"
          )}</p>}
          {item.result && (
            <div className="ma-result">
              <strong>{ui("结果")}</strong>
              <p className="ma-text">{item.result}</p>
            </div>
          )}
          {item.files?.map((file, i) => (
            <span className="ma-file" key={i}>
              <FileText size={13} />
              {file}
            </span>
          ))}
          {item.nextFollowUpAt && (
            <small>
              {ui("下次跟进")} · {new Date(item.nextFollowUpAt).toLocaleString(i18n.language)}
            </small>
          )}
          {item.timeline.length > 0 && (
            <details>
              <summary>
                {ui("进展记录")} ({item.timeline.length})
              </summary>
              <ol className="ma-timeline">
                {item.timeline.map((e, i) => (
                  <li key={i}>
                    <time dateTime={e.at}>{new Date(e.at).toLocaleString(i18n.language)}</time> {e.summary}
                  </li>
                ))}
              </ol>
            </details>
          )}
          <ActivityExecutionBranches item={item} choices={actions} labels={actionText} busy={busy} editing={!!edit} onChoose={begin}/>
          {!edit && globalActions.length > 0 && (
            <div className="ma-actions">
              {globalActions.map((choice) => (
                <SettingsButton key={activityChoiceKey(choice)} type="button" disabled={busy} onClick={() => begin(choice)}>
                  {ui(activityChoiceLabel(choice,actionText,multi))}
                </SettingsButton>
              ))}
            </div>
          )}
          {edit && current && (
            <div className="ma-item-control">
              <label>
                <strong>{ui(activityChoiceLabel(selection!,actionText,multi))}{multi&&selection?.branchToken? " · "+item.branches?.find(b=>b.token===selection.branchToken)?.title:""}</strong>
                {needsText && (
                  <SettingsTextarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={2}
                    autoFocus
                  />
                )}
                {edit === "move" && (
                  <SettingsSelect value={dest} onChange={(e) => setDest(e.target.value)}>
                    <option value="">{ui("选择同一对话中的话题")}</option>
                    {destinations.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </SettingsSelect>
                )}
              </label>
              {edit === "stop" && (
                <small>{ui(selection?.stopAllToken?"向当前每个可控制的工作发送停止请求，等待实际终止回执。不取消后续跟进。":"只停止这次工作，不取消后续跟进。已发生的操作不能由停止撤销。")}</small>
              )}
              {edit==="waive_review"&&<small>{ui("仅撤销本版本的人工验收要求，之后由助理自行核对真实执行结果；此操作不表示已经验收通过。")}</small>}
              {edit === "cancel_future" && (
                <small>{ui("不再触发此事项的后续跟进。正在进行的工作不会因此停止。")}</small>
              )}
              {edit === "recover" && <small>{ui("请核对已经执行的操作；如果仍不确定，先不要恢复。")}</small>}
              {edit === "move" && <small>{ui("只更正事项归属。原执行、历史和回复地址保持不变。")}</small>}
              <div className="ma-actions">
                <SettingsButton
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEdit(undefined);
                    setError("");
                  }}
                >
                  {ui("返回")}
                </SettingsButton>
                <SettingsButton
                  variant="primary"
                  type="button"
                  disabled={
                    busy || (needsText && edit !== "recover" && !draft.trim()) || (edit === "move" && !dest)
                  }
                  onClick={save}
                >
                  {busy ? <LoaderCircle size={14} className="spinning" /> : null}
                  {ui("确认")}
                </SettingsButton>
              </div>
            </div>
          )}
          {edit && !current && (
            <small>
              {ui("事项已更新，请重新选择操作。")}{" "}
              <button type="button" onClick={() => setEdit(undefined)}>
                {ui("返回")}
              </button>
            </small>
          )}
          {error && <p role="alert"><UserFacingErrorText error={error} /></p>}
        </div>
      )}
    </article>
  );
}

export function TopicActivityPanel({
  view,
  submit,
  open,
  onToggle,
}: {
  view: TopicActivityView;
  submit: Submit;
  open: boolean;
  onToggle: () => void;
}) {
  const count = view.topics.reduce((n, t) => n + t.items.length, 0);
  const decisionCount = view.topics.reduce(
    (n, t) => n + t.items.filter((i) => i.stage === "decision").length,
    0,
  );
  const listId = useId();
  return (
    <section className="ma-panel" aria-label={ui("话题与事项")}>
      <div className="ma-overview">
        <button
          type="button"
          className="ma-panel-toggle"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={listId}
        >
          <ListChecks size={16} aria-hidden />
          <strong>{ui("话题与事项")}</strong>
          <span>
            {count} {ui("项工作")}
            {decisionCount > 0 ? " · " + decisionCount + " " + ui("待确认") : ""}
          </span>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      </div>
      {open && (
        <div className="ma-list" id={listId}>
          {view.topics.length === 0 && (
            <p className="ma-empty">{ui("当前对话还没有事项。可以直接告诉助理要做什么。")}</p>
          )}
          {view.topics.map((topic) => (
            <section key={topic.id} aria-label={topic.title} className="ma-topic">
              <header>
                <h4>{topic.title}</h4>
                {topic.summary && <p>{topic.summary}</p>}
                {topic.leaseRecovery&&<p role="status" className="ma-lease-recovery"><strong>{ui("原回合待核对")}</strong> · {ui(topic.leaseRecovery.reason)} {ui("打开话题时会重新核对原回执。")}</p>}
              </header>
              {topic.items.length === 0 && <p className="ma-empty">{ui("暂时没有事项")}</p>}
              {topic.items.map((item) => (
                <ActivityItem
                  key={item.id}
                  topic={topic}
                  item={item}
                  submit={submit}
                  destinations={view.topics.filter((t) => item.moveTargets?.includes(t.id))}
                />
              ))}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

export function TopicActivity({ assistantId, threadId }: { assistantId: string; threadId: string }) {
  const [view, setView] = useState<TopicActivityView>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const request = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++request.current;
    try {
      if (!window.eco) throw new Error(ui("桌面连接不可用。"));
      const next = await window.eco.moriAssistantTopicActivity(assistantId, threadId);
      if (request.current === seq) {
        setView(next);
        setError("");
      }
    } catch {
      // Invalidate any preceding projection, including when the authority is revoked.
      if (request.current === seq) {
        setView(undefined);
        setError(ui("无法读取当前对话的事项。"));
      }
    }
  }, [assistantId, threadId]);
  useEffect(() => {
    void reload();
    if (!window.eco) return;
    const refresh = () => {
      void reload();
    };
    const offOperator = window.eco.onMoriOperatorChanged((id) => {
      if (!id || id === assistantId) refresh();
    });
    const offAssistant = window.eco.onMoriAssistantsChanged((event) => {
      if (event.assistantId === assistantId) refresh();
    });
    const offChanged = window.eco.onMoriAssistantChanged(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      ++request.current;
      offOperator();
      offAssistant();
      offChanged();
      window.removeEventListener("focus", refresh);
    };
  }, [assistantId, reload]);
  if (error)
    return (
      <div className="ma-panel ma-empty" role="status">
        <UserFacingErrorText error={error} /> <SettingsButton onClick={() => void reload()}>{ui("刷新")}</SettingsButton>
      </div>
    );
  if (!view) return null;
  return (
    <TopicActivityPanel
      view={view}
      open={open}
      onToggle={() => setOpen((v) => !v)}
      submit={async (command) => {
        if (!window.eco) throw new Error(ui("桌面连接不可用。"));
        try {
          await window.eco.moriAssistantActOnTopicItem(assistantId, { ...command, threadId });
        } finally {
          await reload();
        }
      }}
    />
  );
}
