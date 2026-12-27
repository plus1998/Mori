import { moriOperatorUiText } from "./mori-ui-copy";
import { ArrowUpRight, ChevronRight, CircleAlert, Clock3, Layers3, Workflow } from "lucide-react";
import { useState } from "react";
import type { OperatorSnapshot } from "../shared/im-operator";
import type { MoriAssistantSnapshot } from "../shared/mori-assistant";
import {
  EXECUTION_LABELS,
  WORK_ACTIONS,
  WORK_EVENTS,
  type WorkAction,
  type WorkEvent,
} from "../shared/work-automation";
import { CustomSelect } from "./components/CustomSelect";
import { MoriOperatorWorkTrackerTab } from "./MoriOperatorWorkTrackerTab";
import { MoriScheduledCards } from "./MoriScheduledCards";

export function MoriWorkHome({
  id,
  assistant,
  operator,
  reload,
  refresh,
  inbox,
  chat,
}: {
  id: string;
  assistant: MoriAssistantSnapshot;
  operator: OperatorSnapshot;
  reload(): Promise<void>;
  refresh(): Promise<void>;
  inbox(): void;
  chat(threadId?: string): void;
}) {
  const [selection, setSelection] = useState<string>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const api = window.eco;
  if (!api) return <p role="alert">{moriOperatorUiText("桌面连接尚未就绪，无法管理工作事项。")}</p>;
  const items = operator.workItems ?? [];
  const pending =
    operator.requestCards.filter((card) => card.status === "pending_owner").length +
    operator.pendingDraftJobs.length;
  const rules = operator.workRules;
  const groups = [
    {
      title: "需要你处理",
      icon: CircleAlert,
      items: items.filter((item) => item.status === "waiting_owner"),
    },
    {
      title: "正在推进",
      icon: Layers3,
      items: items.filter((item) => ["active", "waiting_agent"].includes(item.status)),
    },
    { title: "等待回复", icon: Clock3, items: items.filter((item) => item.status === "waiting_others") },
  ];
  const linked = new Set(items.flatMap((item) => item.executions?.map((run) => run.threadId) ?? []));
  const otherTasks = assistant.tasks.filter((task) => !linked.has(task.id) && task.status !== "completed");
  const changeRule = async (event: WorkEvent, action: WorkAction) => {
    setSaving(true);
    setError("");
    try {
      await api.moriOperatorSetWorkRule(id, event, action);
      await reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };
  if (selection !== undefined)
    return (
      <div className="mori-work-home">
        <button type="button" onClick={() => setSelection(undefined)}>
          {moriOperatorUiText("← 工作主页")}
        </button>
        <MoriOperatorWorkTrackerTab
          assistantId={id}
          assistantKind="work"
          initialId={selection}
          snapshot={operator}
          onReload={reload}
          onSource={chat}
        />
      </div>
    );
  return (
    <div className="mori-work-home">
      <header>
        <h2>{moriOperatorUiText("工作主页")}</h2>
        <button type="button" onClick={() => setSelection("")}>
          {moriOperatorUiText("跟进清单")} <ChevronRight size={14} />
        </button>
        <button type="button" onClick={inbox}>
          {moriOperatorUiText("消息与审批")}{pending > 0 && ` · ${pending}`}
        </button>
      </header>
      {assistant.settings.roleDescription && <p>{assistant.settings.roleDescription}</p>}
      {!assistant.settings.enabled && <p>{moriOperatorUiText("工作助理未启用。可在对话页完成配置。")}</p>}
      {assistant.error && <p role="alert">{assistant.error}</p>}
      {items.length === 200 && <p>{moriOperatorUiText("当前展示跟进清单返回的前 200 项。")}</p>}
      {groups.map(({ title, icon: Icon, items: group }, index) => (
        <section key={title}>
          <h3>
            <Icon size={16} />
            {moriOperatorUiText(title)}
            <small>
              {group.length + (index === 0 ? pending + Number(Boolean(assistant.pendingInput)) : 0)}
            </small>
          </h3>
          {index === 0 && assistant.pendingInput && (
            <button type="button" className="work-row" onClick={() => chat(assistant.activeThreadId)}>
              {assistant.pendingInput.title}
              <ArrowUpRight size={14} />
            </button>
          )}
          {index === 0 && pending > 0 && (
            <button type="button" className="work-row" onClick={inbox}>
              {pending} {moriOperatorUiText("项消息需要审核")} <ChevronRight size={14} />
            </button>
          )}
          {group.length === 0 && !(index === 0 && (pending || assistant.pendingInput)) && <p>{moriOperatorUiText("暂无事项")}</p>}
          {group.map((item) => (
            <button key={item.id} type="button" className="work-row" onClick={() => setSelection(item.id)}>
              <small>{item.code}</small>
              <span>
                {item.title}
                <small>
                  {[item.waitingOnLabel, item.latestLogSummary, item.nextAction].filter(Boolean).join(" · ")}
                </small>
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
        </section>
      ))}
      {otherTasks.length > 0 && (
        <section>
          <h3>{moriOperatorUiText("其他 Agent 会话")}</h3>
          {otherTasks.map((task) => (
            <button
              type="button"
              className="work-row"
              key={task.id}
              onClick={() => void api.moriAssistantOpenTask(task.id).catch((err) => setError(String(err)))}
            >
              {task.title} <small>{moriOperatorUiText(EXECUTION_LABELS[task.status])}</small> <ArrowUpRight size={14} />
            </button>
          ))}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {rules && (
        <section>
          <h3>
            <Workflow size={16} />
            {moriOperatorUiText("事件自动化")}
          </h3>
          <p>{moriOperatorUiText("规则从下一次事件生效。助理验收通过后可关闭独立事项，关联到已有事项的任务只更新进展。")}</p>
          <div className="work-rules">
            {(Object.keys(WORK_EVENTS) as WorkEvent[]).map((event) => (
              <label key={event}>
                {moriOperatorUiText(WORK_EVENTS[event])}
                <CustomSelect
                  value={rules[event]}
                  disabled={saving}
                  onChange={(e) => void changeRule(event, e.target.value as WorkAction)}
                >
                  {Object.entries(WORK_ACTIONS).filter(([value]) => value !== "auto" || event === "completed").map(([value, label]) => (
                    <option key={value} value={value}>
                      {moriOperatorUiText(label)}
                    </option>
                  ))}
                </CustomSelect>
              </label>
            ))}
          </div>
        </section>
      )}
      {(assistant.schedules.length > 0 || assistant.scheduledOccurrences.length > 0) && (
        <section>
          <MoriScheduledCards
            schedules={assistant.schedules}
            occurrences={assistant.scheduledOccurrences}
            onChanged={refresh}
            onOpenSession={chat}
          />
        </section>
      )}
    </div>
  );
}
