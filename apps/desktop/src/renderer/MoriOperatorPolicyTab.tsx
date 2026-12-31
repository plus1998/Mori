import { UserFacingErrorText } from "./UserFacingErrorText";
import {i18n} from "./i18n";
import { JevTestPanel } from "./JevTestPanel";
import { OperatorDispatchEditor } from "./OperatorDispatchEditor";
import { moriOperatorUiText } from "./mori-ui-copy";
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  RotateCcw,
  Save,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_OPERATOR_DISPATCH_DEFAULTS,
  type OperatorPolicyBundle,
  type OperatorSnapshot,
  type TriageGateOutcome,
  type TriageRunRecord,
} from "../shared/im-operator";
import { validateOperatorPolicyBundle } from "../shared/im-operator-policy-validator";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { Switch } from "./components/Switch";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

const OUTCOME_STYLE: Record<TriageGateOutcome, { label: string; color: string; bg: string }> = {
  fast_dispatch_owner: { label: "主人高置信直发", color: "#15803d", bg: "rgba(34, 197, 94, 0.16)" },
  direct_answer: { label: "本地知识直答", color: "#0369a1", bg: "rgba(14, 165, 233, 0.16)" },
  to_operator: { label: "交由第二关接线员", color: "#4338ca", bg: "rgba(99, 102, 241, 0.16)" },
  ask_project_picker: { label: "发送项目选择卡片", color: "#b45309", bg: "rgba(245, 158, 11, 0.16)" },
  clarify: { label: "向发送人追问澄清", color: "#b45309", bg: "rgba(245, 158, 11, 0.16)" },
  drop_ignore: { label: "安静忽略", color: "#4b5563", bg: "rgba(107, 114, 128, 0.16)" },
  block_injection: { label: "提示词注入已阻断", color: "#b91c1c", bg: "rgba(239, 68, 68, 0.16)" },
  error: { label: "分诊异常", color: "#b91c1c", bg: "rgba(239, 68, 68, 0.16)" },
};

function ProbBar({ label, value, highlight = false }: { label: string; value: number; highlight?: boolean }) {
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontWeight: highlight ? 600 : 400, wordBreak: "break-all" }}>{label}</span>
        <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: highlight ? 600 : 400 }}>
          {pct}%
        </span>
      </div>
      <div
        style={{
          height: 6,
          borderRadius: 999,
          background: "rgba(128,128,128,0.18)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: "100%",
            background: highlight ? "#3b82f6" : "rgba(59, 130, 246, 0.45)",
          }}
        />
      </div>
    </div>
  );
}

/** Historical diagnostics only; these saved decisions cannot dispatch or approve work. */
export function TriageRunWhiteboxCard({ run }: { run: TriageRunRecord }) {
  const outcomeMeta = OUTCOME_STYLE[run.gateOutcome] ?? OUTCOME_STYLE.error;
  const decision = run.decision;

  return (
    <div
      style={{
        padding: 16,
        borderRadius: 10,
        border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        fontSize: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span
            style={{
              padding: "2px 8px",
              borderRadius: 999,
              fontWeight: 600,
              color: outcomeMeta.color,
              background: outcomeMeta.bg,
            }}
          >
            {moriOperatorUiText(outcomeMeta.label)} ({run.gateOutcome})
          </span>
          <span className="mori-muted">
            {moriOperatorUiText("后端：")}{run.backend === "system_one" ? moriOperatorUiText("SystemOne (校准概率)") : moriOperatorUiText("LLM (JSON 推理)")} · {run.providerId}/{run.modelId}
          </span>
          {run.isDryRun ? (
            <span
              style={{
                fontSize: 11,
                padding: "1px 6px",
                borderRadius: 999,
                background: "rgba(124, 58, 237, 0.14)",
                color: "#7c3aed",
              }}
            >
              {moriOperatorUiText("试运行")}
            </span>
          ) : null}
        </div>
        <small className="mori-muted">
          v{run.policyRevision} · {run.latencyMs}ms · {new Date(run.createdAt).toLocaleTimeString(i18n.language)}
        </small>
      </div>

      <div>
        <strong>{moriOperatorUiText("门禁判定原因：")}</strong>
        <span>{run.gateReason}</span>
      </div>

      {run.error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          {moriOperatorUiText("错误：")}<UserFacingErrorText error={run.error} />
        </p>
      ) : null}

      {decision ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 10,
            padding: 10,
            borderRadius: 8,
            background: "rgba(128,128,128,0.06)",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <strong>{moriOperatorUiText("工作类别（")}{decision.workScope}）</strong>
            {decision.workScopeProbabilities ? (
              Object.entries(decision.workScopeProbabilities)
                .sort((a, b) => b[1] - a[1])
                .map(([key, prob]) => (
                  <ProbBar key={key} label={key} value={prob} highlight={key === decision.workScope} />
                ))
            ) : (
              <ProbBar label={decision.workScope} value={decision.workScopeConfidence} highlight />
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <strong>{moriOperatorUiText("目标项目（")}{decision.targetProjectPath}）</strong>
            {decision.targetProjectProbabilities ? (
              Object.entries(decision.targetProjectProbabilities)
                .sort((a, b) => b[1] - a[1])
                .map(([key, prob]) => (
                  <ProbBar key={key} label={key} value={prob} highlight={key === decision.targetProjectPath} />
                ))
            ) : (
              <ProbBar
                label={decision.targetProjectPath}
                value={decision.targetProjectConfidence}
                highlight
              />
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <strong>{moriOperatorUiText("风险与充分度判别（Noul / Bool）")}</strong>
            <ProbBar
              label={moriOperatorUiText("本地知识足以直答 ({{v0}})", {v0: decision.localKnowledgeSufficient ? moriOperatorUiText("是") : moriOperatorUiText("否")})}
              value={decision.localKnowledgeSufficientProb}
              highlight={decision.localKnowledgeSufficient}
            />
            <ProbBar
              label={moriOperatorUiText("需要追问澄清 ({{v0}})", {v0: decision.needsClarification ? moriOperatorUiText("是") : moriOperatorUiText("否")})}
              value={decision.needsClarificationProb}
              highlight={decision.needsClarification}
            />
            <ProbBar
              label={moriOperatorUiText("提示词注入风险 ({{v0}})", {v0: decision.injectionRisk ? moriOperatorUiText("高") : moriOperatorUiText("低")})}
              value={decision.injectionRiskProb}
              highlight={decision.injectionRisk}
            />
            <div className="mori-muted" style={{ marginTop: 4 }}>
              {moriOperatorUiText("目标会话：")}<code>{decision.targetThreadId}</code>（{Math.round(decision.targetThreadConfidence * 100)}%）
            </div>
            {decision.rationale ? (
              <div style={{ marginTop: 4 }}>
                <strong>{moriOperatorUiText("LLM 理由：")}</strong>
                <span>{decision.rationale}</span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <details>
        <summary style={{ cursor: "pointer", fontWeight: 500 }}>
          {moriOperatorUiText("查看完整渲染后的第一关提示词 / SystemOne 问题定义（Rendered Prompt）")}
        </summary>
        <pre
          style={{
            marginTop: 6,
            padding: 8,
            borderRadius: 6,
            background: "rgba(0,0,0,0.06)",
            fontSize: 11,
            maxHeight: 260,
            overflow: "auto",
          }}
        >
          {JSON.stringify(run.renderedPrompt, null, 2)}
        </pre>
      </details>

      {run.rawResponseText !== undefined ? (
        <details>
          <summary style={{ cursor: "pointer", fontWeight: 500 }}>
            {moriOperatorUiText("查看模型原始返回内容（Raw Response）")}
          </summary>
          <pre
            style={{
              marginTop: 6,
              padding: 8,
              borderRadius: 6,
              background: "rgba(0,0,0,0.06)",
              fontSize: 11,
              maxHeight: 240,
              overflow: "auto",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {run.rawResponseText}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

function cloneBundle(bundle: OperatorPolicyBundle): OperatorPolicyBundle {
  return JSON.parse(JSON.stringify(bundle)) as OperatorPolicyBundle;
}

export function MoriOperatorPolicyTab({
  assistantId,
  snapshot,
  onReload,
  onModalStateChange,
}: {
  assistantId?: string | undefined;
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
  onModalStateChange?: ((state: { dirty: boolean; saving: boolean }) => void) | undefined;
}) {
  const initialBundle = snapshot.policy.draft?.bundle ?? snapshot.policy.published.bundle;
  const [bundle, setBundle] = useState<OperatorPolicyBundle>(() => cloneBundle(initialBundle));
  const [changeNote, setChangeNote] = useState(snapshot.policy.draft?.changeNote ?? "");
  const [dirty, setDirty] = useState(false);


  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [rollingBackRev, setRollingBackRev] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const modalDirty = dirty;
  const modalSaving = savingDraft || publishing || rollingBackRev !== null;
  useEffect(() => {
    onModalStateChange?.({ dirty: modalDirty, saving: modalSaving });
  }, [modalDirty, modalSaving, onModalStateChange]);


  useEffect(() => {
    if (!dirty) {
      const source = snapshot.policy.draft?.bundle ?? snapshot.policy.published.bundle;
      setBundle(cloneBundle(source));
    }
  }, [snapshot.policy.draft, snapshot.policy.published, dirty]);

  const validation = useMemo(
    () => validateOperatorPolicyBundle(bundle, { requireTriageModel: false }),
    [bundle],
  );

  const systemOneOptions = useMemo(
    () => snapshot.triageModelOptions.filter((opt) => opt.backend === "system_one"),
    [snapshot.triageModelOptions],
  );
  const mutateBundle = (updater: (draft: OperatorPolicyBundle) => void) => {
    setBundle((prev) => {
      const next = cloneBundle(prev);
      updater(next);
      return next;
    });
    setDirty(true);
    setError("");
    setNotice("");
  };

  const selectedModelKey = bundle.triageModel
    ? `${bundle.triageModel.providerId}::${bundle.triageModel.candidateModelId}::${bundle.triageModel.modelId}`
    : "";

  const handleModelSelect = (value: string) => {
    if (!value) {
      mutateBundle((d) => {
        d.triageModel = null;
      });
      return;
    }
    const matched = systemOneOptions.find(
      (opt) => `${opt.providerId}::${opt.candidateModelId}::${opt.modelId}` === value,
    );
    if (!matched) return;
    mutateBundle((d) => {
      d.triageModel = {
        providerId: matched.providerId,
        modelId: matched.modelId,
        candidateModelId: matched.candidateModelId,
        ...(matched.accountId ? { accountId: matched.accountId } : {}),
      };
    });
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorSavePolicyDraft(bundle, changeNote, assistantId);
      setDirty(false);
      setNotice(moriOperatorUiText("策略草稿已保存（尚未影响线上生效版本）。"));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    setError("");
    setNotice("");
    try {
      const published = await desktopApi().moriOperatorPublishPolicy({
        bundle,
        changeNote: changeNote.trim() || "通过接线员控制台热更新发布",
        requireTriageModel: false,
      }, assistantId);
      setDirty(false);
      setChangeNote("");
      setNotice(moriOperatorUiText("已热发布策略版本 v{{v0}}，立即生效（无需重启 Mori）。", {v0: published.revision}));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishing(false);
    }
  };

  const handleRollback = async (rev: number) => {
    setRollingBackRev(rev);
    setError("");
    setNotice("");
    try {
      const published = await desktopApi().moriOperatorRollbackPolicy(rev, assistantId);
      setDirty(false);
      setNotice(moriOperatorUiText("已回滚并发布策略版本 v{{v0}}。", {v0: published.revision}));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRollingBackRev(null);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Action Header */}
      <div
        style={{
          padding: 16,
          borderRadius: 10,
          border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div>
            <strong style={{ fontSize: 14 }}>
              {moriOperatorUiText("策略热更新中心 · 当前生效 v")}{snapshot.policy.published.revision}
            </strong>
            {snapshot.policy.draft ? (
              <span
                style={{
                  marginLeft: 8,
                  fontSize: 11,
                  padding: "2px 7px",
                  borderRadius: 999,
                  background: "rgba(245, 158, 11, 0.16)",
                  color: "#b45309",
                }}
              >
                {moriOperatorUiText("存在未发布草稿")}
              </span>
            ) : null}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={!dirty}
              onClick={() => {
                setBundle(cloneBundle(snapshot.policy.published.bundle));
                setDirty(false);
              }}
            >
              {moriOperatorUiText("还原已发布版本")}
            </SettingsButton>
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={savingDraft || !validation.ok}
              onClick={() => void handleSaveDraft()}
            >
              {savingDraft ? <LoaderCircle size={14} className="spinning" /> : <Save size={14} />}
              <span>{moriOperatorUiText("保存草稿")}</span>
            </SettingsButton>
            <SettingsButton
              variant="primary"
              type="button"
              disabled={publishing || !validation.ok}
              onClick={() => void handlePublish()}
            >
              {publishing ? <LoaderCircle size={14} className="spinning" /> : <Upload size={14} />}
              <span>{moriOperatorUiText("校验并热发布")}</span>
            </SettingsButton>
          </div>
        </div>

        {/* Gate 1 Model Selector */}
        <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 10 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
            <strong>{moriOperatorUiText("消息轻分类模型（可选）")}</strong>
            <SettingsSelect value={selectedModelKey} onChange={(e) => handleModelSelect(e.target.value)}>
              <option value="">{moriOperatorUiText("不使用轻分类模型")}</option>
              {systemOneOptions.length > 0 ? (
                <optgroup label={moriOperatorUiText("SystemOne / Jev 决策模型（校准概率）")}>
                  {systemOneOptions.map((opt) => {
                    const val = `${opt.providerId}::${opt.candidateModelId}::${opt.modelId}`;
                    return (
                      <option key={val} value={val}>
                        [SystemOne] {opt.providerName} / {opt.displayName}
                      </option>
                    );
                  })}
                </optgroup>
              ) : null}
            </SettingsSelect>
            {systemOneOptions.length === 0 ? (
              <small style={{ color: "#d97706" }}>
                {moriOperatorUiText("暂无可用的 SystemOne 轻分类服务，不影响正常收件。")}
              </small>
            ) : null}
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
            <strong>{moriOperatorUiText("本次变更备注（用于版本历史与回滚）")}</strong>
            <SettingsInput
              value={changeNote}
              placeholder={moriOperatorUiText("例如：更新工作群的轻分类服务")}
              onChange={(e) => setChangeNote(e.target.value)}
            />
          </label>
        </div>

        <OperatorDispatchEditor snapshot={snapshot} value={bundle.dispatchDefaults ?? DEFAULT_OPERATOR_DISPATCH_DEFAULTS}
          onChange={next => mutateBundle(d => { d.dispatchDefaults = next; })}/>

        {!validation.ok ? (
          <div
            role="alert"
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              background: "rgba(239, 68, 68, 0.12)",
              color: "#dc2626",
              fontSize: 12,
              display: "flex",
              flexDirection: "column",
              gap: 3,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
              <AlertTriangle size={14} />
              <span>{moriOperatorUiText("策略配置存在校验错误（修复后才可保存或发布）：")}</span>
            </div>
            {validation.issues.map((issue, idx) => (
              <div key={idx}>• {issue.field}: {issue.message}</div>
            ))}
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="mori-error" style={{ margin: 0 }}><UserFacingErrorText error={error} /></p>
        ) : null}
        {notice ? (
          <p role="status" style={{ margin: 0, color: "#16a34a", fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
            <CheckCircle2 size={14} />
            <span>{notice}</span>
          </p>
        ) : null}
      </div>

      <div className="mori-op-wizard-card"><div className="mori-op-wizard-form-grid">
          <strong style={{ fontSize: 13 }}>{moriOperatorUiText("并发、防抖与限流参数")}</strong>
          {(
            [
              ["debounceWindowMs", "连发防抖窗口 (ms)"],
              ["debounceMaxWaitMs", "防抖最大等待 (ms)"],
              ["maxTriageConcurrency", "收件判别最大并发"],
              ["maxRunningAgents", "同时进行的工作上限"],
              ["nonOwnerRpmLimit", "非主人每分钟消息上限 (RPM)"],
              ["sleepBacklogThresholdMinutes", "休眠积压保护阈值 (分钟)"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span>{moriOperatorUiText(label)}</span>
              <SettingsInput
                type="number"
                step="1"
                style={{ width: 96 }}
                value={bundle.flowControl[key]}
                onChange={(e) =>
                  mutateBundle((d) => {
                    d.flowControl[key] = Number(e.target.value);
                  })
                }
              />
            </label>
          ))}
        </div>
      </div>

      {/* Operator Tone & Review Defaults */}
      <div
        style={{
          padding: 16,
          borderRadius: 10,
          border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          fontSize: 12,
        }}
      >
        <strong style={{ fontSize: 13 }}>{moriOperatorUiText("接线员语气与出站复核默认值")}</strong>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span>{moriOperatorUiText("面向主人汇报风格")}</span>
          <SettingsTextarea
            rows={2}
            value={bundle.operatorGuidance.ownerToneInstructions}
            onChange={(e) =>
              mutateBundle((d) => {
                d.operatorGuidance.ownerToneInstructions = e.target.value;
              })
            }
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span>{moriOperatorUiText("面向外部协作者接待风格")}</span>
          <SettingsTextarea
            rows={2}
            value={bundle.operatorGuidance.externalToneInstructions}
            onChange={(e) =>
              mutateBundle((d) => {
                d.operatorGuidance.externalToneInstructions = e.target.value;
              })
            }
          />
        </label>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span>{moriOperatorUiText("外部结果交付默认需主人先审草稿")}</span>
          <Switch
            checked={bundle.operatorGuidance.defaultRequireReplyReviewForDelivery}
            onCheckedChange={(checked) =>
              mutateBundle((d) => {
                d.operatorGuidance.defaultRequireReplyReviewForDelivery = checked;
              })
            }
          />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span>{moriOperatorUiText("外部群聊公开发言默认需主人先审草稿")}</span>
          <Switch
            checked={bundle.operatorGuidance.defaultRequireReplyReviewForGroup}
            onCheckedChange={(checked) =>
              mutateBundle((d) => {
                d.operatorGuidance.defaultRequireReplyReviewForGroup = checked;
              })
            }
          />
        </div>
      </div>

      {/* Version History & Rollback */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <strong style={{ fontSize: 13 }}>{moriOperatorUiText("历史策略版本（支持一键回滚）")}</strong>
        {snapshot.policy.revisions.map((rev) => (
          <div
            key={rev.revision}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle, rgba(128,128,128,0.18))",
              fontSize: 12,
            }}
          >
            <div>
              <strong>v{rev.revision}</strong> · <span>{moriOperatorUiText({draft:"草稿",published:"已发布",archived:"已归档"}[rev.status])}</span>
              {rev.changeNote ? <span className="mori-muted"> — {rev.revision === 1 && rev.changeNote === "系统默认策略" ? moriOperatorUiText("系统默认策略") : rev.changeNote}</span> : null}
              <small className="mori-muted" style={{ marginLeft: 8 }}>
                {new Date(rev.createdAt).toLocaleString(i18n.language)}
              </small>
            </div>
            {rev.revision !== snapshot.policy.published.revision ? (
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={rollingBackRev === rev.revision}
                onClick={() => void handleRollback(rev.revision)}
              >
                <RotateCcw size={13} />
                <span>{moriOperatorUiText("回滚到此版本")}</span>
              </SettingsButton>
            ) : (
              <small style={{ color: "#16a34a", fontWeight: 600 }}>{moriOperatorUiText("当前生效")}</small>
            )}
          </div>
        ))}
      </div>
      <JevTestPanel assistantId={assistantId} />
    </div>
  );
}
