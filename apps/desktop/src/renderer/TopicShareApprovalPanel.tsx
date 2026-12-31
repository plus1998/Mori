import { useEffect, useRef, useState } from "react";
import type { TopicShareCandidate } from "../shared/assistant-topic-activity";
import { SettingsButton } from "./components/SettingsControls";
import { moriOperatorUiText as ui } from "./mori-ui-copy";

const states: Record<TopicShareCandidate["state"], string> = {
  ready: "双方已明确同意",
  awaiting_target: "待接收群明确同意",
  ambiguous: "待澄清群或事项",
  unknown: "发送结果待核对",
  sent: "已确认发送",
  failed: "未能送达",
};
const signature = (r: TopicShareCandidate) =>
  JSON.stringify([
    r.candidateId,
    r.sourceName,
    r.targetName,
    r.sourceTopicName,
    r.targetTopicName,
    r.itemName,
    r.summary,
  ]);
/** The candidate is not editable; changing any content or recipient requires new consent at source. */
export function TopicShareRows({
  rows,
  review,
  setReview,
  busy,
  notice,
  submit,
}: {
  rows: TopicShareCandidate[];
  review?: TopicShareCandidate | undefined;
  setReview: (r?: TopicShareCandidate) => void;
  busy: boolean;
  notice: string;
  submit: (r: TopicShareCandidate) => void;
}) {
  if (!rows.length && !notice) return null;
  return (
    <section className="ma-share-approvals" aria-label={ui("经双方同意的摘要分享")}>
      <h4>{ui("经双方同意的摘要分享")}</h4>
      {rows.map((row) => {
        const selected = review && signature(review) === signature(row) && row.state === "ready";
        return (
          <article key={row.candidateId}>
            <header>
              <strong>{row.itemName}</strong>
              <small role="status">{ui(states[row.state])}</small>
            </header>
            <div>
              <span>
                {ui("来源群")}：{row.sourceName}
              </span>{" "}
              · {row.sourceTopicName}
            </div>
            <div>
              <span>
                {ui("接收群")}：{row.targetName}
              </span>
              {row.targetTopicName && <> · {row.targetTopicName}</>}
            </div>
            <blockquote>{row.summary}</blockquote>
            {selected ? (
              <div className="ma-share-confirm">
                <p>{ui("只分享获准的原文，不附聊天记录、文件或额外链接。")}</p>
                <SettingsButton disabled={busy} variant="ghost" onClick={() => setReview()}>
                  {ui("取消")}
                </SettingsButton>
                <SettingsButton disabled={busy} onClick={() => submit(review!)}>
                  {ui("确认分享此摘要")}
                </SettingsButton>
              </div>
            ) : row.state === "ready" ? (
              <SettingsButton variant="ghost" disabled={busy} onClick={() => setReview(row)}>
                {ui("核对并分享摘要")}
              </SettingsButton>
            ) : null}
          </article>
        );
      })}
      {notice && <p role="status">{ui(notice)}</p>}
    </section>
  );
}
export function TopicShareApprovalPanel({ assistantId }: { assistantId: string }) {
  const [rows, setRows] = useState<TopicShareCandidate[]>([]),
    [review, setReview] = useState<TopicShareCandidate>();
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const serial = useRef(0),
    inflight = useRef(false);
  useEffect(() => {
    let disposed = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const r = ++serial.current;
      const data = await window.eco?.moriOperatorListTopicShareApprovals?.(assistantId).catch(() => []);
      if (disposed || r !== serial.current) return;
      setRows(data ?? []);
      setReview((current) =>
        data?.some((row) => row.state === "ready" && current && signature(row) === signature(current))
          ? current
          : undefined,
      );
    };
    const queue = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 100);
    };
    const off = window.eco?.onMoriOperatorChanged?.(queue);
    window.addEventListener("focus", queue);
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
      off?.();
      window.removeEventListener("focus", queue);
    };
  }, [assistantId]);
  const submit = async (r: TopicShareCandidate) => {
    const api = window.eco;
    if (
      !api ||
      inflight.current ||
      !review ||
      signature(review) !== signature(r) ||
      !rows.some((x) => x.state === "ready" && signature(x) === signature(r))
    )
      return;
    inflight.current = true;
    setBusy(true);
    setNotice("");
    try {
      const receipt = await api.moriOperatorApproveAndSendTopicShare(r.candidateId, assistantId);
      setNotice(
        receipt.sent && receipt.state === "sent" && !!receipt.messageId
          ? ui("已确认发送")
          : receipt.state === "failed"
            ? ui("未能送达")
            : receipt.state === "unknown"
              ? ui("发送结果待核对")
              : ui("发送已提交，尚未确认送达。"),
      );
    } catch {
      setNotice(ui("分享授权已改变，请重新核对。"));
    } finally {
      setReview(undefined);
      setRows(await api.moriOperatorListTopicShareApprovals(assistantId).catch(() => []));
      setBusy(false);
      inflight.current = false;
    }
  };
  return (
    <TopicShareRows
      rows={rows}
      review={review}
      setReview={setReview}
      busy={busy}
      notice={notice}
      submit={(r) => void submit(r)}
    />
  );
}
