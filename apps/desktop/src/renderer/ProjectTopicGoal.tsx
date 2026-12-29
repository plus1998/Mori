import { useEffect, useRef, useState } from "react";
import type { BoundProjectGoal } from "../shared/assistant-topic-activity";
import { SettingsButton, SettingsTextarea } from "./components/SettingsControls";
import { moriOperatorUiText as ui } from "./mori-ui-copy";

export function ProjectTopicGoal({ threadId }: { threadId: string }) {
  const [goal, setGoal] = useState<BoundProjectGoal | null>(null);
  const [observed, setObserved] = useState<BoundProjectGoal>();
  const [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const serial = useRef(0),
    pending = useRef(false),
    attempt = useRef<{ shape: string; id: string } | undefined>(undefined);
  useEffect(() => {
    let disposed = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const request = ++serial.current;
      const v = await window.eco?.moriProjectTopicGoal?.(threadId).catch(() => null);
      if (disposed || request !== serial.current) return;
      setGoal(v ?? null);
      if (!v) {
        setObserved(undefined);
        setText("");
      }
    };
    const queue = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 90);
    };
    const off = window.eco?.onMoriAssistantChanged?.(queue);
    window.addEventListener("focus", queue);
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
      off?.();
      window.removeEventListener("focus", queue);
    };
  }, [threadId]);
  if (!goal) return null;
  const current =
    observed?.bindingKey === goal.bindingKey &&
    observed.revision === goal.revision &&
    observed.specRevision === goal.specRevision;
  const open = () => {
    setText(goal.objective);
    setObserved(goal);
    setError(false);
    attempt.current = undefined;
  };
  const save = async () => {
    const api = window.eco;
    if (!api || !observed || !current || !text.trim() || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(false);
    const shape = JSON.stringify([
      observed.bindingKey,
      observed.revision,
      observed.specRevision,
      text.trim(),
    ]);
    if (attempt.current?.shape !== shape) attempt.current = { shape, id: crypto.randomUUID() };
    try {
      await api.moriReviseProjectTopicGoal(threadId, {
        bindingKey: observed.bindingKey,
        commandId: attempt.current.id,
        expectedRevision: observed.revision,
        expectedSpecRevision: observed.specRevision,
        text: text.trim(),
      });
      setObserved(undefined);
      setText("");
      attempt.current = undefined;
      setGoal(await api.moriProjectTopicGoal(threadId));
    } catch {
      setError(true);
      setGoal(await api.moriProjectTopicGoal(threadId).catch(() => null));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <aside className="ma-project-goal" aria-label={ui("修改所属事项目标")}>
      <SettingsButton variant="ghost" type="button" disabled={busy} onClick={open}>
        {ui("修改所属事项目标")}：{goal.title}
      </SettingsButton>
      {observed && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <small>
            {goal.topicTitle} · {ui("在这里修改会同步到助理的原事项，不会改写项目计划。")}
          </small>
          <SettingsTextarea
            aria-label={ui("编辑目标")}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={busy || !current}
          />
          {!current || error ? (
            <span role="alert">
              {ui(!current ? "事项已更新，请重新选择操作。" : "未能确认操作结果，请查看最新进度。")}
            </span>
          ) : null}
          <div>
            <SettingsButton
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setObserved(undefined)}
            >
              {ui("取消")}
            </SettingsButton>
            <SettingsButton type="submit" disabled={busy || !current || !text.trim()}>
              {ui("确认")}
            </SettingsButton>
          </div>
        </form>
      )}
    </aside>
  );
}
