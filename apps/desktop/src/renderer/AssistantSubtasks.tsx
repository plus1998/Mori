import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  LoaderCircle,
  MessageCircle,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useId, useState } from "react";
import { assistantSteering, canDeleteSubtask, type SubtaskAction, type SubtaskView } from "../shared/assistant-subtask";
import { SettingsButton, SettingsTextarea } from "./components/SettingsControls";
import "./assistant-workers.css";

const deliveries = {
  submitted: "发送中",
  accepted: "已接收，尚未确认读取",
  consumed: "已读取",
  rejected: "未送达",
  unknown: "送达状态未知",
};
export function latestDelivery(task: SubtaskView) {
  const input = task.inputs.at(-1);
  return input ? deliveries[input.status] : undefined;
}

type Control = (action: SubtaskAction) => Promise<void>;
type Props = {
  tasks: SubtaskView[];
  control: Control;
  onTarget: (task: SubtaskView) => void;
  targetRunId: string | undefined;
  enabled: boolean;
  defaultOpen?: boolean;
  onClose?: () => void;
};

function status(task: SubtaskView) {
  if (task.status === "question") return task.approvalDetail !== undefined ? "待审批" : "待回答";
  if (task.review === "failed") return "验收失败";
  if (task.report === "failed") return "汇报失败";
  if (task.report === "unknown") return "汇报待核对";
  if (task.review === "pending") return "等待验收";
  if (task.review === "reviewing") return "验收中";
  if (task.review === "rework") return "已派发返工";
  if (task.review === "accepted") return "已验收";
  return {
    waiting: "等待中",
    starting: "连接中",
    running: "执行中",
    stopping: "停止中",
    interrupted: "已中断",
    completed: "已完成",
    failed: "执行失败",
    cancelled: "已停止",
  }[task.status];
}

function group(task: SubtaskView) {
  if (
    task.status === "question" ||
    task.review === "failed" ||
    task.report === "failed" ||
    task.report === "unknown" ||
    task.status === "interrupted" ||
    task.status === "failed"
  )
    return "attention";
  if (
    task.review === "pending" ||
    task.review === "reviewing" ||
    ["waiting", "starting", "running", "stopping"].includes(task.status)
  )
    return "active";
  return "history";
}

export function hasCurrentSubtasks(tasks: readonly SubtaskView[]): boolean {
  return tasks.some((task) => group(task) !== "history");
}

export function canDirect(task: SubtaskView) {
  return (
    task.status === "waiting" ||
    (task.status === "running" && assistantSteering[task.agent] !== "unsupported")
  );
}

function duration(ms: number) {
  const sec = Math.max(0, Math.round(ms / 1000));
  return sec < 1 ? "不足 1 秒" : sec < 60 ? sec + " 秒" : Math.floor(sec / 60) + " 分 " + (sec % 60) + " 秒";
}

function Task({
  task,
  control,
  onTarget,
  enabled,
  targetRunId,
  hidden,
}: Omit<Props, "tasks"> & { task: SubtaskView; hidden: boolean }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [dismissedQuestion, setDismissedQuestion] = useState<string>();
  const shown = expanded || (task.status === "question" && task.questionId !== dismissedQuestion);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"stop" | "delete">();
  const [error, setError] = useState("");
  const detailsId = useId();
  const ended = ["completed", "cancelled", "failed", "interrupted"].includes(task.status);
  const reviewing = task.review === "pending" || task.review === "reviewing";
  const approval = task.approvalDetail !== undefined;
  const answer = task.status === "question" && !approval;
  const canContinue = enabled && ended && !reviewing;
  const active = task.runId === targetRunId;
  const kind = group(task);
  const label = status(task);
  const Icon = approval
    ? ShieldCheck
    : answer
      ? MessageCircle
      : kind === "attention"
        ? AlertCircle
        : task.status === "waiting" || task.status === "cancelled"
          ? Clock3
          : kind === "active"
            ? LoaderCircle
            : CheckCircle2;
  const action = async (kind: SubtaskAction["action"]) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await control({
        taskId: task.taskId,
        runId: task.runId,
        commandId: crypto.randomUUID(),
        action: kind,
        ...(["recover", "resume", "answer", "steer"].includes(kind) ? { text: draft } : {}),
        ...(task.questionId ? { questionId: task.questionId } : {}),
      });
      setConfirm(undefined);
      if (["answer", "recover", "resume", "steer"].includes(kind)) setDraft("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article hidden={hidden} className="ma-task" data-kind={kind} data-target={active}>
      <div className="ma-task-row">
        <button
          type="button"
          className="ma-task-toggle"
          aria-expanded={shown}
          aria-controls={detailsId}
          onClick={() => {
            setExpanded(!shown);
            if (shown) setDismissedQuestion(task.questionId);
            setConfirm(undefined);
          }}
        >
          <Icon size={15} className={Icon === LoaderCircle ? "spinning" : undefined} aria-hidden />
          <strong title={task.title}>{task.title}</strong>
          <span className="ma-status">{label}</span>
          {shown ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {canDirect(task) && !active && (
          <SettingsButton
            aria-label={"向" + task.title + "追加要求"}
            title={t("moriUi.assistant.appendHint")}
            onClick={() => onTarget(task)}
          >
            {t("moriUi.assistant.append")}
            <ArrowUpRight size={13} />
          </SettingsButton>
        )}
        {active && <span className="ma-meta">{t("moriUi.assistant.goal")}</span>}
      </div>
      <div id={detailsId} hidden={!shown} className="ma-task-body">
        {shown && (
          <>
            <div className="ma-meta">
              <span>{[task.profile, task.agent, task.model].filter(Boolean).join(" · ")}</span>
              <code>{task.taskId}</code>
              {task.startedAt && task.createdAt ? (
                <span>{t("moriUi.assistant.waiting")} {duration(task.startedAt - task.createdAt)}</span>
              ) : null}
              {task.finishedAt && task.startedAt ? (
                <span>{t("moriUi.assistant.elapsed")} {duration(task.finishedAt - task.startedAt)}</span>
              ) : null}
            </div>
            {task.progress && task.progress !== label && !task.question && (
              <div className="ma-text">{task.progress}</div>
            )}
            {task.question && <strong className="ma-text">{task.question}</strong>}
            {approval && (
              <>
                <pre className="ma-approval">{task.approvalDetail}</pre>
                <div className="ma-actions">
                  <SettingsButton disabled={busy} onClick={() => void action("reject")}>
                    {t("moriUi.assistant.deny")}
                  </SettingsButton>
                  <SettingsButton variant="primary" disabled={busy} onClick={() => void action("approve")}>
                    {t("moriUi.assistant.allowOnce")}
                  </SettingsButton>
                </div>
              </>
            )}
            {task.reviewText && (
              <div className="ma-text">
                <strong>
                  {task.review === "accepted"
                    ? "本体验收结果"
                    : task.review === "rework"
                      ? "返工要求"
                      : "验收说明"}
                </strong>
                {"\n"}
                {task.reviewText}
              </div>
            )}
            {task.report === "failed" && <div role="alert">{t("moriUi.assistant.reportFailed")}{task.reportError}</div>}
            {task.report === "unknown" && (
              <div role="alert">{t("moriUi.assistant.verifyReport")}{task.reportError}</div>
            )}
            {task.review === "failed" && (
              <div className="ma-actions">
                <SettingsButton disabled={busy} onClick={() => void action("review")}>
                  {t("moriUi.assistant.reviewAgain")}
                </SettingsButton>
              </div>
            )}
            {task.files?.map((file) => (
              <div key={file} className="ma-file">
                <FileText size={14} />
                {file}
              </div>
            ))}
            {task.result && (
              <details>
                <summary>{t("moriUi.assistant.original")}</summary>
                <div className="ma-text">{task.result}</div>
              </details>
            )}
            {task.inputs.length > 0 && (
              <details>
                <summary>
                  {t("moriUi.assistant.updates")} {task.inputs.length} {t("moriUi.assistant.entries")} {latestDelivery(task)}
                </summary>
                {task.inputs.map((input) => (
                  <div key={input.id} className="ma-text">
                    {input.text} <small>{deliveries[input.status]}</small>
                  </div>
                ))}
              </details>
            )}
            {task.status === "running" && !canDirect(task) && (
              <div className="ma-hint">{t("moriUi.assistant.noInterrupt")}</div>
            )}
            {(canContinue || canDirect(task) || answer) && !approval && (
              <>
                {task.canRecover && (
                  <div className="ma-hint">
                    {t("moriUi.assistant.resumeHint")}
                  </div>
                )}
                <SettingsTextarea
                  rows={2}
                  maxLength={20000}
                  aria-label={"发给 " + task.title}
                  placeholder={answer ? "回答分身的问题" : ended ? "填写下一步要求" : "补充这项任务的要求"}
                  value={draft}
                  disabled={busy}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </>
            )}
            <div className="ma-actions">
              {!ended &&
                task.status !== "stopping" &&
                (confirm === "stop" ? (
                  <>
                    <SettingsButton variant="ghost" disabled={busy} onClick={() => setConfirm(undefined)}>
                      {t("moriUi.assistant.keepRunning")}
                    </SettingsButton>
                    <SettingsButton variant="danger" disabled={busy} onClick={() => void action("cancel")}>
                      {t("moriUi.assistant.confirmStop")}
                    </SettingsButton>
                  </>
                ) : (
                  <SettingsButton
                    className="ma-stop"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirm("stop")}
                  >
                    {t("moriUi.assistant.stop")}
                  </SettingsButton>
                ))}
              {canDeleteSubtask(task) &&
                (confirm === "delete" ? (
                  <>
                    <span className="ma-hint">{t("moriUi.assistant.deleteTaskHint")}</span>
                    <SettingsButton variant="ghost" disabled={busy} onClick={() => setConfirm(undefined)}>
                      {t("moriUi.assistant.keepTask")}
                    </SettingsButton>
                    <SettingsButton variant="danger" disabled={busy} onClick={() => void action("delete")}>
                      {t("moriUi.assistant.confirmDeleteTask")}
                    </SettingsButton>
                  </>
                ) : (
                  <SettingsButton
                    className="ma-stop"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirm("delete")}
                  >
                    {t("moriUi.assistant.deleteTask")}
                  </SettingsButton>
                ))}
              {canContinue && confirm !== "delete" && (
                <SettingsButton
                  variant={task.canRecover ? "secondary" : "primary"}
                  disabled={busy || !draft.trim()}
                  onClick={() => void action("resume")}
                >
                  {t("moriUi.assistant.linkedTask")}
                </SettingsButton>
              )}
              {canContinue && confirm !== "delete" && task.canRecover && (
                <SettingsButton
                  variant="primary"
                  disabled={busy || !draft.trim()}
                  onClick={() => void action("recover")}
                >
                  {t("moriUi.assistant.resume")}
                </SettingsButton>
              )}
              {(canDirect(task) || answer) && (
                <SettingsButton
                  variant="primary"
                  disabled={busy || !draft.trim()}
                  onClick={() => void action(answer ? "answer" : "steer")}
                >
                  {answer ? "发送回答" : task.status === "waiting" ? "补充要求" : "中途插入"}
                </SettingsButton>
              )}
            </div>
            {error && <div role="alert">{error}</div>}
          </>
        )}
      </div>
    </article>
  );
}

export function AssistantSubtasks({ tasks, onTarget, defaultOpen = false, onClose, ...rest }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const [history, setHistory] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(10);
  const panelId = useId();
  const attention = tasks
    .filter((t) => group(t) === "attention")
    .sort((a, b) => Number(b.status === "question") - Number(a.status === "question"));
  const active = tasks.filter((t) => group(t) === "active");
  const past = tasks.filter((t) => group(t) === "history").reverse();
  const current = attention.length + active.length;
  const approvals = attention.filter((t) => t.approvalDetail !== undefined).length;
  const questions = attention.filter((t) => t.status === "question").length - approvals;
  const other = attention.length - approvals - questions;
  const attentionLabel = [
    approvals && approvals + " 待审批",
    questions && questions + " 待回答",
    other && other + " 待处理",
  ]
    .filter(Boolean)
    .join(" · ");
  const showPast = history || !current;
  return (
    <section className="ma-panel" aria-label={t("moriUi.assistant.background")}>
      <div className="ma-overview">
        <button
          className="ma-panel-toggle"
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            if (!current && open && onClose) {
              onClose();
              return;
            }
            setOpen(!open);
            if (!open) setHistory(false);
          }}
        >
          <Users size={15} />
          <strong>{t("moriUi.assistant.background")}</strong>
          <span aria-live="polite">
            {attention.length > 0 && <span className="ma-urgent">{attentionLabel}</span>}
            {active.length > 0 && <span>{active.length} {t("moriUi.assistant.running")}</span>}
            {!current && <span>{past.length} {t("moriUi.assistant.records")}</span>}
          </span>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {open && past.length > 0 && current > 0 && (
          <SettingsButton variant="ghost" onClick={() => setHistory(!history)}>
            {showPast ? "返回当前" : "历史 · " + past.length}
          </SettingsButton>
        )}
      </div>
      <div className="ma-list" hidden={!open} id={panelId}>
        {[...attention, ...active, ...past.slice(0, historyLimit)].map((task) => (
          <Task
            key={task.runId}
            task={task}
            hidden={showPast !== (group(task) === "history")}
            {...rest}
            onTarget={(item) => {
              onTarget(item);
              setOpen(false);
            }}
          />
        ))}
        {showPast && past.length > historyLimit && (
          <SettingsButton variant="ghost" onClick={() => setHistoryLimit((n) => n + 10)}>
            {t("moriUi.assistant.more")}
          </SettingsButton>
        )}
      </div>
    </section>
  );
}
