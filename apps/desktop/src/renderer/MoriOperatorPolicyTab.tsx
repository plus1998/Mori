import { moriOperatorUiText } from "./mori-ui-copy";
import {
  AlertTriangle,
  CheckCircle2,
  GitCompare,
  LoaderCircle,
  Play,
  RotateCcw,
  Save,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type { BashReviewMode } from "../shared/bash-review-ui";
import {
  DEFAULT_OPERATOR_DISPATCH_DEFAULTS,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  PRINCIPAL_ROLES,
  TRIAGE_WORK_SCOPES,
  type OperatorPolicyBundle,
  type OperatorReplayTriageDiffResult,
  type OperatorSnapshot,
  type PrincipalRole,
  type TriageGateOutcome,
  type TriageRunRecord,
  type TriageWorkScope,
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
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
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

const SCOPE_LABELS: Record<TriageWorkScope, string> = {
  operator_direct: "接线员直接回答 (operator_direct)",
  project_agent_readonly: "项目只读排查 (project_agent_readonly)",
  project_agent_mutate: "项目改代码/交付 (project_agent_mutate)",
  mori_personal_tool: "Mori 本机助手工具 (mori_personal_tool)",
  doc_ingest: "外部文档收录/刷新 (doc_ingest)",
  ignore: "无关闲聊忽略 (ignore)",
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
            {outcomeMeta.label} ({run.gateOutcome})
          </span>
          <span className="mori-muted">
            {moriOperatorUiText("后端：")}{run.backend === "system_one" ? "SystemOne (校准概率)" : "LLM (JSON 推理)"} · {run.providerId}/{run.modelId}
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
              Dry-Run
            </span>
          ) : null}
        </div>
        <small className="mori-muted">
          v{run.policyRevision} · {run.latencyMs}ms · {new Date(run.createdAt).toLocaleTimeString("zh-CN")}
        </small>
      </div>

      <div>
        <strong>{moriOperatorUiText("门禁判定原因：")}</strong>
        <span>{run.gateReason}</span>
      </div>

      {run.error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          {moriOperatorUiText("错误：")}{run.error}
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
              label={`本地知识足以直答 (${decision.localKnowledgeSufficient ? "是" : "否"})`}
              value={decision.localKnowledgeSufficientProb}
              highlight={decision.localKnowledgeSufficient}
            />
            <ProbBar
              label={`需要追问澄清 (${decision.needsClarification ? "是" : "否"})`}
              value={decision.needsClarificationProb}
              highlight={decision.needsClarification}
            />
            <ProbBar
              label={`提示词注入风险 (${decision.injectionRisk ? "高" : "低"})`}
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
}: {
  assistantId?: string | undefined;
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
}) {
  const initialBundle = snapshot.policy.draft?.bundle ?? snapshot.policy.published.bundle;
  const [bundle, setBundle] = useState<OperatorPolicyBundle>(() => cloneBundle(initialBundle));
  const [changeNote, setChangeNote] = useState(snapshot.policy.draft?.changeNote ?? "");
  const [dirty, setDirty] = useState(false);
  const [promptSection, setPromptSection] = useState<"llm" | "system_one">("llm");

  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [rollingBackRev, setRollingBackRev] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Dry-Run state
  const [dryText, setDryText] = useState("帮我查一下最近支付回调超时的问题");
  const [dryRole, setDryRole] = useState<PrincipalRole>("owner");
  const [dryChatType, setDryChatType] = useState<"group" | "direct">("group");
  const [dryChatId, setDryChatId] = useState("");
  const [runningDry, setRunningDry] = useState(false);
  const [dryResult, setDryResult] = useState<TriageRunRecord | null>(null);

  // Replay Diff state
  const [runningReplay, setRunningReplay] = useState(false);
  const [replayResult, setReplayResult] = useState<OperatorReplayTriageDiffResult | null>(null);

  useEffect(() => {
    if (!dirty) {
      const source = snapshot.policy.draft?.bundle ?? snapshot.policy.published.bundle;
      setBundle(cloneBundle(source));
    }
  }, [snapshot.policy.draft, snapshot.policy.published, dirty]);

  const selectedModelOption = useMemo(() => {
    const sel = bundle.triageModel;
    if (!sel) return undefined;
    return snapshot.triageModelOptions.find(
      (opt) =>
        opt.providerId === sel.providerId &&
        opt.candidateModelId === sel.candidateModelId &&
        opt.modelId === sel.modelId,
    );
  }, [bundle.triageModel, snapshot.triageModelOptions]);

  useEffect(() => {
    if (selectedModelOption) {
      setPromptSection(selectedModelOption.backend);
    }
  }, [selectedModelOption]);

  const validation = useMemo(
    () => validateOperatorPolicyBundle(bundle, { requireTriageModel: false }),
    [bundle],
  );

  const systemOneOptions = useMemo(
    () => snapshot.triageModelOptions.filter((opt) => opt.backend === "system_one"),
    [snapshot.triageModelOptions],
  );
  const llmOptions = useMemo(
    () => snapshot.triageModelOptions.filter((opt) => opt.backend === "llm"),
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
    const matched = snapshot.triageModelOptions.find(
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

  const handleResetDefaultPrompts = () => {
    mutateBundle((d) => {
      const defaults = cloneBundle(DEFAULT_OPERATOR_POLICY_BUNDLE);
      d.llmPrompt = defaults.llmPrompt;
      d.systemOneQuestions = defaults.systemOneQuestions;
      d.operatorGuidance = {
        ...d.operatorGuidance,
        ownerToneInstructions: defaults.operatorGuidance.ownerToneInstructions,
        externalToneInstructions: defaults.operatorGuidance.externalToneInstructions,
      };
    });
    setChangeNote("恢复系统默认分诊提示词与接待话术（保留已选模型与派发预设）");
    setNotice("已载入最新系统默认分诊标准与接待话术（保留当前模型与派发设置），点击「校验并热发布」即可生效。");
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorSavePolicyDraft(bundle, changeNote, assistantId);
      setDirty(false);
      setNotice("策略草稿已保存（尚未影响线上生效版本）。");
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
        requireTriageModel: Boolean(bundle.triageModel),
      }, assistantId);
      setDirty(false);
      setChangeNote("");
      setNotice(`已热发布策略版本 v${published.revision}，立即生效（无需重启 Mori）。`);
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
      setNotice(`已回滚并发布策略版本 v${published.revision}。`);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRollingBackRev(null);
    }
  };

  const handleDryRun = async () => {
    setRunningDry(true);
    setError("");
    setNotice("");
    try {
      const run = await desktopApi().moriOperatorDryRunTriage({
        text: dryText,
        chatType: dryChatType,
        ...(dryChatId.trim() ? { chatId: dryChatId.trim() } : {}),
        senderRole: dryRole,
        bundleOverride: bundle,
      }, assistantId);
      setDryResult(run);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningDry(false);
    }
  };

  const handleReplayDiff = async () => {
    setRunningReplay(true);
    setError("");
    setNotice("");
    try {
      const diff = await desktopApi().moriOperatorReplayTriageDiff({
        bundleOverride: bundle,
        limit: 10,
      }, assistantId);
      setReplayResult(diff);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningReplay(false);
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
              onClick={handleResetDefaultPrompts}
            >
              <RotateCcw size={14} />
              <span>{moriOperatorUiText("恢复默认提示词")}</span>
            </SettingsButton>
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
            <strong>{moriOperatorUiText("第一关分诊模型（启用自动处理模式前必填）")}</strong>
            <SettingsSelect value={selectedModelKey} onChange={(e) => handleModelSelect(e.target.value)}>
              <option value="">{moriOperatorUiText("-- 未选择（仅允许观察模式） --")}</option>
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
              {llmOptions.length > 0 ? (
                <optgroup label={moriOperatorUiText("快速 LLM（Structured JSON）")}>
                  {llmOptions.map((opt) => {
                    const val = `${opt.providerId}::${opt.candidateModelId}::${opt.modelId}`;
                    return (
                      <option key={val} value={val}>
                        [LLM] {opt.providerName} / {opt.displayName}
                      </option>
                    );
                  })}
                </optgroup>
              ) : null}
            </SettingsSelect>
            {snapshot.triageModelOptions.length === 0 ? (
              <small style={{ color: "#d97706" }}>
                {moriOperatorUiText("当前未检测到已启用的模型服务商，请先在 Mori「模型设置」中添加 SystemOne (Jev) 或快速 LLM。")}
              </small>
            ) : null}
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
            <strong>{moriOperatorUiText("本次变更备注（用于版本历史与回滚）")}</strong>
            <SettingsInput
              value={changeNote}
              placeholder={moriOperatorUiText("例如：收紧外部群直发阈值至 0.92")}
              onChange={(e) => setChangeNote(e.target.value)}
            />
          </label>
        </div>

        {/* Global default Work Agent Dispatch preset (Harness + Provider + Model + Account + Permission) */}
        {(() => {
          const dd = bundle.dispatchDefaults ?? DEFAULT_OPERATOR_DISPATCH_DEFAULTS;
          const dispatchModels = snapshot.dispatchModelOptions ?? [];
          const dispatchAccounts = snapshot.dispatchAccountOptions ?? [];
          const codexAccounts = dispatchAccounts.filter((a) => a.kind === "codex_chatgpt");
          const acpAccounts = dispatchAccounts.filter(
            (a) => a.kind === "antigravity" || a.kind === "cursor",
          );
          const selectedModelValue =
            dd.providerId && dd.modelId ? `${dd.providerId}::${dd.modelId}` : "";
          const selectedAcpAccountValue = dd.antigravityAccountId
            ? `antigravity::${dd.antigravityAccountId}`
            : dd.cursorAccountId
              ? `cursor::${dd.cursorAccountId}`
              : "";
          return (
            <div
              style={{
                borderTop: "1px solid var(--border-subtle, rgba(128,128,128,0.18))",
                paddingTop: 10,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                <strong style={{ fontSize: 13 }}>
                  {moriOperatorUiText("任务 Agent 全局默认派发预设")}
                </strong>
                <span className="mori-muted" style={{ fontSize: 11 }}>
                  {moriOperatorUiText("单个项目可在「项目与描述」Tab 单独覆盖")}
                </span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 10,
                }}
              >
                <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                  <span>{moriOperatorUiText("默认 Harness")}</span>
                  <SettingsSelect
                    value={dd.coreKind}
                    onChange={(e) => {
                      const nextCore = e.target.value as CoreKind;
                      mutateBundle((d) => {
                        const prev = d.dispatchDefaults ?? { ...DEFAULT_OPERATOR_DISPATCH_DEFAULTS };
                        d.dispatchDefaults = {
                          coreKind: nextCore,
                          bashReviewMode: prev.bashReviewMode,
                        };
                      });
                    }}
                  >
                    <option value="codex">Codex (codex)</option>
                    <option value="claude">Claude Code (claude)</option>
                    <option value="pi">Pi (pi)</option>
                    <option value="acp">ACP (Antigravity / Cursor)</option>
                  </SettingsSelect>
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                  <span>{moriOperatorUiText("默认执行权限")}</span>
                  <SettingsSelect
                    value={dd.bashReviewMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as BashReviewMode;
                      mutateBundle((d) => {
                        const prev = d.dispatchDefaults ?? { ...DEFAULT_OPERATOR_DISPATCH_DEFAULTS };
                        d.dispatchDefaults = { ...prev, bashReviewMode: nextMode };
                      });
                    }}
                  >
                    <option value="allow_all">{moriOperatorUiText("完全访问 (allow_all)")}</option>
                    <option value="auto">{moriOperatorUiText("AI 自动审批 (auto)")}</option>
                    <option value="always">{moriOperatorUiText("每次确认 (always)")}</option>
                  </SettingsSelect>
                </label>

                {dd.coreKind !== "acp" ? (
                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                    <span>{moriOperatorUiText("默认服务商 + 模型")}</span>
                    <SettingsSelect
                      value={selectedModelValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        mutateBundle((d) => {
                          const prev = d.dispatchDefaults ?? { ...DEFAULT_OPERATOR_DISPATCH_DEFAULTS };
                          if (!val) {
                            const next = { ...prev };
                            delete next.providerId;
                            delete next.modelId;
                            d.dispatchDefaults = next;
                            return;
                          }
                          const sep = val.indexOf("::");
                          const providerId = val.slice(0, sep);
                          const modelId = val.slice(sep + 2);
                          d.dispatchDefaults = { ...prev, providerId, modelId };
                        });
                      }}
                    >
                      <option value="">{moriOperatorUiText("跟随桌面端工作流默认模型")}</option>
                      {dispatchModels.map((opt) => {
                        const val = `${opt.providerId}::${opt.modelId}`;
                        return (
                          <option key={val} value={val}>
                            {opt.providerName} / {opt.displayName}
                          </option>
                        );
                      })}
                    </SettingsSelect>
                  </label>
                ) : (
                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                    <span>{moriOperatorUiText("ACP 模型 ID（可选，留空用账号默认）")}</span>
                    <SettingsInput
                      value={dd.modelId ?? ""}
                      placeholder={moriOperatorUiText("例如：gemini-3-pro / claude-sonnet-4")}
                      onChange={(e) => {
                        const nextModel = e.target.value.trim();
                        mutateBundle((d) => {
                          const prev = d.dispatchDefaults ?? { ...DEFAULT_OPERATOR_DISPATCH_DEFAULTS };
                          const next = { ...prev };
                          if (nextModel) next.modelId = nextModel;
                          else delete next.modelId;
                          d.dispatchDefaults = next;
                        });
                      }}
                    />
                  </label>
                )}

                {dd.coreKind === "codex" ? (
                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                    <span>{moriOperatorUiText("Codex ChatGPT 账号（可选）")}</span>
                    <SettingsSelect
                      value={dd.accountId ?? ""}
                      onChange={(e) => {
                        const nextAcc = e.target.value;
                        mutateBundle((d) => {
                          const prev = d.dispatchDefaults ?? { ...DEFAULT_OPERATOR_DISPATCH_DEFAULTS };
                          const next = { ...prev };
                          if (nextAcc) next.accountId = nextAcc;
                          else delete next.accountId;
                          d.dispatchDefaults = next;
                        });
                      }}
                    >
                      <option value="">{moriOperatorUiText("不指定账号（跟随全局默认）")}</option>
                      {codexAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.label}
                        </option>
                      ))}
                    </SettingsSelect>
                  </label>
                ) : null}

                {dd.coreKind === "acp" ? (
                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                    <span>{moriOperatorUiText("ACP 账号（Antigravity / Cursor）")}</span>
                    <SettingsSelect
                      value={selectedAcpAccountValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        mutateBundle((d) => {
                          const prev = d.dispatchDefaults ?? { ...DEFAULT_OPERATOR_DISPATCH_DEFAULTS };
                          const next = { ...prev };
                          delete next.antigravityAccountId;
                          delete next.cursorAccountId;
                          if (val.startsWith("antigravity::")) {
                            next.antigravityAccountId = val.slice("antigravity::".length);
                          } else if (val.startsWith("cursor::")) {
                            next.cursorAccountId = val.slice("cursor::".length);
                          }
                          d.dispatchDefaults = next;
                        });
                      }}
                    >
                      <option value="">{moriOperatorUiText("跟随桌面端 ACP 默认账号")}</option>
                      {acpAccounts.map((acc) => (
                        <option key={`${acc.kind}::${acc.id}`} value={`${acc.kind}::${acc.id}`}>
                          {acc.label}
                        </option>
                      ))}
                    </SettingsSelect>
                  </label>
                ) : null}
              </div>
            </div>
          );
        })()}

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
          <p role="alert" className="mori-error" style={{ margin: 0 }}>{error}</p>
        ) : null}
        {notice ? (
          <p role="status" style={{ margin: 0, color: "#16a34a", fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
            <CheckCircle2 size={14} />
            <span>{notice}</span>
          </p>
        ) : null}
      </div>

      {/* Prompt / SystemOne Criteria Editor */}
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
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{moriOperatorUiText("第一关判别提示词与准则编辑")}</strong>
          <div style={{ display: "flex", gap: 6 }}>
            <SettingsButton
              type="button"
              variant={promptSection === "llm" ? "primary" : "ghost"}
              onClick={() => setPromptSection("llm")}
            >
              {moriOperatorUiText("LLM 提示词模板")}
            </SettingsButton>
            <SettingsButton
              type="button"
              variant={promptSection === "system_one" ? "primary" : "ghost"}
              onClick={() => setPromptSection("system_one")}
            >
              {moriOperatorUiText("SystemOne (Jev) 判别准则")}
            </SettingsButton>
          </div>
        </div>

        {promptSection === "llm" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span>{moriOperatorUiText("System Prompt 模板（必须包含")} <code>{"{{rules}}"}</code> {moriOperatorUiText("占位符）")}</span>
              <SettingsTextarea
                rows={5}
                value={bundle.llmPrompt.systemTemplate}
                onChange={(e) =>
                  mutateBundle((d) => {
                    d.llmPrompt.systemTemplate = e.target.value;
                  })
                }
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span>{moriOperatorUiText("User Prompt 模板（必须包含")} <code>{"{{state_json}}"}</code> {moriOperatorUiText("占位符）")}</span>
              <SettingsTextarea
                rows={3}
                value={bundle.llmPrompt.userTemplate}
                onChange={(e) =>
                  mutateBundle((d) => {
                    d.llmPrompt.userTemplate = e.target.value;
                  })
                }
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span>{moriOperatorUiText("额外补充规则（注入到")} <code>{"{{rules}}"}</code> {moriOperatorUiText("位置，随时热调）")}</span>
              <SettingsTextarea
                rows={3}
                value={bundle.llmPrompt.extraRules}
                placeholder={moriOperatorUiText("例如：当客户提到账单导出异常时，优先路由到 billing-service 项目。")}
                onChange={(e) =>
                  mutateBundle((d) => {
                    d.llmPrompt.extraRules = e.target.value;
                  })
                }
              />
            </label>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <strong>{moriOperatorUiText("1. workScope 问题指令")}</strong>
              <SettingsInput
                value={bundle.systemOneQuestions.workScope.instructions}
                onChange={(e) =>
                  mutateBundle((d) => {
                    d.systemOneQuestions.workScope.instructions = e.target.value;
                  })
                }
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {TRIAGE_WORK_SCOPES.map((scope) => (
                <label key={scope} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span>{SCOPE_LABELS[scope]}</span>
                  <SettingsTextarea
                    rows={2}
                    value={bundle.systemOneQuestions.workScope.criteria[scope]}
                    onChange={(e) =>
                      mutateBundle((d) => {
                        d.systemOneQuestions.workScope.criteria[scope] = e.target.value;
                      })
                    }
                  />
                </label>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <strong>{moriOperatorUiText("2. targetProject 指令")}</strong>
                <SettingsInput
                  value={bundle.systemOneQuestions.targetProject.instructions}
                  onChange={(e) =>
                    mutateBundle((d) => {
                      d.systemOneQuestions.targetProject.instructions = e.target.value;
                    })
                  }
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <strong>{moriOperatorUiText("3. targetThread 指令")}</strong>
                <SettingsInput
                  value={bundle.systemOneQuestions.targetThread.instructions}
                  onChange={(e) =>
                    mutateBundle((d) => {
                      d.systemOneQuestions.targetThread.instructions = e.target.value;
                    })
                  }
                />
              </label>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span>Noul: localKnowledgeSufficient</span>
                <SettingsTextarea
                  rows={2}
                  value={bundle.systemOneQuestions.localKnowledgeSufficient.instructions}
                  onChange={(e) =>
                    mutateBundle((d) => {
                      d.systemOneQuestions.localKnowledgeSufficient.instructions = e.target.value;
                    })
                  }
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span>Noul: needsClarification</span>
                <SettingsTextarea
                  rows={2}
                  value={bundle.systemOneQuestions.needsClarification.instructions}
                  onChange={(e) =>
                    mutateBundle((d) => {
                      d.systemOneQuestions.needsClarification.instructions = e.target.value;
                    })
                  }
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span>Noul: injectionRisk</span>
                <SettingsTextarea
                  rows={2}
                  value={bundle.systemOneQuestions.injectionRisk.instructions}
                  onChange={(e) =>
                    mutateBundle((d) => {
                      d.systemOneQuestions.injectionRisk.instructions = e.target.value;
                    })
                  }
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Thresholds & Flow Control */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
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
          <strong style={{ fontSize: 13 }}>{moriOperatorUiText("置信度阈值（0 ~ 1）")}</strong>
          {(
            [
              ["directAnswerMinConfidence", "本地知识直答最低置信度"],
              ["projectRouteMinConfidence", "项目路由最低置信度"],
              ["fastDispatchMinConfidence", "主人高置信直发短路阈值"],
              ["clarificationThreshold", "触发追问澄清阈值"],
              ["injectionBlockThreshold", "提示词注入阻断阈值"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span>{label}</span>
              <SettingsInput
                type="number"
                step="0.05"
                min="0"
                max="1"
                style={{ width: 96 }}
                value={bundle.thresholds[key]}
                onChange={(e) =>
                  mutateBundle((d) => {
                    d.thresholds[key] = Number(e.target.value);
                  })
                }
              />
            </label>
          ))}
        </div>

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
          <strong style={{ fontSize: 13 }}>{moriOperatorUiText("并发、防抖与限流参数")}</strong>
          {(
            [
              ["debounceWindowMs", "连发防抖窗口 (ms)"],
              ["debounceMaxWaitMs", "防抖最大等待 (ms)"],
              ["maxTriageConcurrency", "分诊最大并发（含主人预留槽）"],
              ["maxRunningAgents", "最大并发工作 Agent 数"],
              ["nonOwnerRpmLimit", "非主人每分钟消息上限 (RPM)"],
              ["sleepBacklogThresholdMinutes", "休眠积压保护阈值 (分钟)"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span>{label}</span>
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
              <strong>v{rev.revision}</strong> · <span>{rev.status}</span>
              {rev.changeNote ? <span className="mori-muted"> — {rev.changeNote}</span> : null}
              <small className="mori-muted" style={{ marginLeft: 8 }}>
                {new Date(rev.createdAt).toLocaleString("zh-CN")}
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
      {/* Dry-Run & Replay Diff Lab */}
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
          <strong style={{ fontSize: 13 }}>{moriOperatorUiText("在线 Dry-Run 调试与历史重放 Diff（零 IM 外发）")}</strong>
          <div style={{ display: "flex", gap: 8 }}>
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={runningReplay || !bundle.triageModel || !validation.ok}
              onClick={() => void handleReplayDiff()}
            >
              {runningReplay ? <LoaderCircle size={14} className="spinning" /> : <GitCompare size={14} />}
              <span>{runningReplay ? "重放对比中…" : "用当前草稿重放历史 Diff"}</span>
            </SettingsButton>
            <SettingsButton
              variant="primary"
              type="button"
              disabled={runningDry || !bundle.triageModel || !validation.ok || !dryText.trim()}
              onClick={() => void handleDryRun()}
            >
              {runningDry ? <LoaderCircle size={14} className="spinning" /> : <Play size={14} />}
              <span>{runningDry ? "分诊中…" : "执行 Dry-Run"}</span>
            </SettingsButton>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 140px 120px 180px", gap: 8 }}>
          <SettingsInput
            value={dryText}
            placeholder={moriOperatorUiText("输入模拟 IM 消息文本…")}
            onChange={(e) => setDryText(e.target.value)}
          />
          <SettingsSelect value={dryRole} onChange={(e) => setDryRole(e.target.value as PrincipalRole)}>
            {PRINCIPAL_ROLES.map((r) => (
              <option key={r} value={r}>{moriOperatorUiText("角色：")}{r}</option>
            ))}
          </SettingsSelect>
          <SettingsSelect
            value={dryChatType}
            onChange={(e) => setDryChatType(e.target.value === "direct" ? "direct" : "group")}
          >
            <option value="group">{moriOperatorUiText("群聊")}</option>
            <option value="direct">{moriOperatorUiText("私聊")}</option>
          </SettingsSelect>
          <SettingsInput
            value={dryChatId}
            placeholder={moriOperatorUiText("可选模拟群 chat_id")}
            onChange={(e) => setDryChatId(e.target.value)}
          />
        </div>

        {dryResult ? <TriageRunWhiteboxCard run={dryResult} /> : null}

        {replayResult ? (
          <div
            style={{
              padding: 10,
              borderRadius: 8,
              background: "rgba(128,128,128,0.06)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
              fontSize: 12,
            }}
          >
            <div style={{ display: "flex", gap: 12 }}>
              <strong>{moriOperatorUiText("重放汇总：共")} {replayResult.total} {moriOperatorUiText("条")}</strong>
              <span style={{ color: replayResult.changedCount > 0 ? "#d97706" : "#16a34a" }}>
                {moriOperatorUiText("变更")} {replayResult.changedCount} {moriOperatorUiText("条")}
              </span>
              {replayResult.errorCount > 0 ? (
                <span style={{ color: "#dc2626" }}>{moriOperatorUiText("异常")} {replayResult.errorCount} {moriOperatorUiText("条")}</span>
              ) : null}
            </div>
            {replayResult.items.map((item) => (
              <div
                key={item.originalRunId}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: item.changed
                    ? "1px solid #f59e0b"
                    : "1px solid var(--border-subtle, rgba(128,128,128,0.18))",
                  background: item.changed ? "rgba(245, 158, 11, 0.08)" : "transparent",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong>{item.messagePreview || "(空)"}</strong>
                  <span style={{ fontWeight: 600, color: item.changed ? "#b45309" : "#16a34a" }}>
                    {item.changed ? "有变化" : "一致"}
                  </span>
                </div>
                <div className="mori-muted">
                  Gate：<code>{item.oldOutcome}</code> → <code>{item.newOutcome}</code>
                  {" · "}{moriOperatorUiText("类别：")}<code>{item.oldWorkScope ?? "-"}</code> → <code>{item.newWorkScope ?? "-"}</code>
                  {" · "}{moriOperatorUiText("项目：")}<code>{item.oldProject ?? "-"}</code> → <code>{item.newProject ?? "-"}</code>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

    </div>
  );
}
