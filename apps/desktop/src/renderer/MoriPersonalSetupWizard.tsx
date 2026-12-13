import { moriOperatorUiText } from "./mori-ui-copy";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Crown,
  ExternalLink,
  Globe,
  KeyRound,
  LoaderCircle,
  MessageCircle,
  Monitor,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  OWNER_PRINCIPAL_ID,
  type FeishuChannelConfig,
  type OperatorPolicyBundle,
  type OperatorSnapshot,
  type OperatorTestChannelResult,
} from "../shared/im-operator";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  type MoriAssistantSettings,
  type MoriAssistantSnapshot,
} from "../shared/mori-assistant";
import {
  defaultFeishuChannelIdForAssistant,
  PERSONAL_ASSISTANT_ID,
  type AssistantProjectScopeMode,
  type AssistantRoutingMode,
} from "../shared/mori-assistants";
import {
  evaluatePersonalSetupReadiness,
  readFeishuChannelConfig,
  type OperatorSetupStatus,
  type PersonalSetupStepId,
} from "../shared/operator-setup-readiness";
import { AssistantAgentSettings, useAssistantAgentSettings } from "./AssistantAgentSettings";
import { AssistantModelField } from "./AssistantModelPicker";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import { LazyOpenAIAccountsPanel } from "./lazy-app-panels";

const PERSONAL_FEISHU_CHANNEL_ID = defaultFeishuChannelIdForAssistant(PERSONAL_ASSISTANT_ID);

const STEP_ORDER: PersonalSetupStepId[] = [
  "identity_model",
  "channels",
  "capabilities",
  "verify",
];

const FEISHU_STATUS_LABELS: Record<string, string> = {
  connected: "长连接已建立",
  connecting: "正在连接…",
  reconnecting: "正在重连…",
  disconnected: "未连接",
  error: "连接异常",
};

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

function cloneBundle(bundle: OperatorPolicyBundle): OperatorPolicyBundle {
  return JSON.parse(JSON.stringify(bundle)) as OperatorPolicyBundle;
}

function statusToTone(status: OperatorSetupStatus): "pass" | "block" | "fail" {
  if (status === "done") return "pass";
  if (status === "warn") return "block";
  return "fail";
}

function StepStatusIcon({ status }: { status: OperatorSetupStatus }) {
  if (status === "done") return <Check size={13} />;
  if (status === "warn") return <AlertTriangle size={13} />;
  return <span className="mori-op-wizard-dot" aria-hidden />;
}

export interface MoriPersonalSetupWizardProps {
  assistantSnapshot?: MoriAssistantSnapshot | undefined;
  operatorSnapshot?: OperatorSnapshot | undefined;
  initialStep?: PersonalSetupStepId | undefined;
  onReloadAll: () => Promise<void>;
  onClose: () => void;
  onOpenSettings?: (() => void) | undefined;
  onOpenModelProviders?: (() => void) | undefined;
  onOpenKnowledge?: (() => void) | undefined;
}

export function MoriPersonalSetupWizard({
  assistantSnapshot: rawAssistantSnapshot,
  operatorSnapshot,
  initialStep,
  onReloadAll,
  onClose,
  onOpenSettings,
  onOpenModelProviders,
  onOpenKnowledge,
}: MoriPersonalSetupWizardProps) {
  // Never display a work assistant's snapshot inside the Personal setup wizard
  const assistantSnapshot =
    rawAssistantSnapshot &&
    rawAssistantSnapshot.assistantId &&
    rawAssistantSnapshot.assistantId !== PERSONAL_ASSISTANT_ID
      ? undefined
      : rawAssistantSnapshot;
  const readiness = useMemo(
    () => evaluatePersonalSetupReadiness(assistantSnapshot, operatorSnapshot),
    [assistantSnapshot, operatorSnapshot],
  );

  const [step, setStep] = useState<PersonalSetupStepId>(
    initialStep ?? readiness.firstIncompleteStepId,
  );
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wechatBusy, setWechatBusy] = useState(false);
  const [feishuBusy, setFeishuBusy] = useState(false);
  const [testingFeishu, setTestingFeishu] = useState(false);
  const [syncingMembers, setSyncingMembers] = useState(false);
  const [bindingUserId, setBindingUserId] = useState<string | null>(null);
  const [feishuTestResult, setFeishuTestResult] = useState<OperatorTestChannelResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // --- Assistant Settings Form ---
  const [asstForm, setAsstForm] = useState<MoriAssistantSettings | undefined>(
    assistantSnapshot?.settings,
  );
  const asstDirtyRef = useRef(false);
  const prevAsstRef = useRef<MoriAssistantSettings | undefined>(assistantSnapshot?.settings);

  useEffect(() => {
    if (!assistantSnapshot) return;
    const prev = prevAsstRef.current;
    if (!asstDirtyRef.current || !asstForm || JSON.stringify(asstForm) === JSON.stringify(prev)) {
      setAsstForm(assistantSnapshot.settings);
      asstDirtyRef.current = false;
    }
    prevAsstRef.current = assistantSnapshot.settings;
  }, [assistantSnapshot, asstForm]);

  // --- Optional Gate 1 Triage Model (when routingMode === "triage") ---
  const publishedBundle = operatorSnapshot?.policy.published.bundle;
  const publishedTriageKey = publishedBundle?.triageModel
    ? `${publishedBundle.triageModel.providerId}::${publishedBundle.triageModel.candidateModelId}::${publishedBundle.triageModel.modelId}`
    : "";
  const [selectedTriageKey, setSelectedTriageKey] = useState(publishedTriageKey);
  const triageDirtyRef = useRef(false);
  useEffect(() => {
    if (!triageDirtyRef.current) {
      setSelectedTriageKey(publishedTriageKey);
    }
  }, [publishedTriageKey]);

  const triageOptions = operatorSnapshot?.triageModelOptions ?? [];
  const matchedSelectedTriage = useMemo(
    () =>
      triageOptions.find(
        (opt) => `${opt.providerId}::${opt.candidateModelId}::${opt.modelId}` === selectedTriageKey,
      ),
    [triageOptions, selectedTriageKey],
  );

  // --- Optional Personal Feishu Form (hard-locked to owner_only DM, no groups) ---
  const savedFeishuConfig = useMemo(
    () => readFeishuChannelConfig(readiness.feishuChannel),
    [readiness.feishuChannel],
  );
  const [feishuForm, setFeishuForm] = useState<FeishuChannelConfig>(() => ({
    ...savedFeishuConfig,
    directMessageMode: "owner_only",
    groupScopeMode: "allowlist",
    allowedChatIds: [],
    allowedChatNames: {},
  }));
  const feishuDirtyRef = useRef(false);
  useEffect(() => {
    if (!feishuDirtyRef.current) {
      setFeishuForm({
        ...savedFeishuConfig,
        directMessageMode: "owner_only",
        groupScopeMode: "allowlist",
        allowedChatIds: [],
        allowedChatNames: {},
      });
    }
  }, [savedFeishuConfig]);
  const [feishuAppSecret, setFeishuAppSecret] = useState("");

  const clearFeedback = () => {
    setError("");
    setNotice("");
  };

  const goStep = (next: PersonalSetupStepId) => {
    clearFeedback();
    setStep(next);
  };

  const patchAsst = <K extends keyof MoriAssistantSettings>(
    key: K,
    value: MoriAssistantSettings[K],
  ) => {
    asstDirtyRef.current = true;
    setAsstForm((curr) => (curr ? { ...curr, [key]: value } : curr));
    clearFeedback();
  };

  const agentOptions = useAssistantAgentSettings(asstForm);
  const validateAssistantModel = useCallback(
    (candidate: MoriAssistantSettings): string | null => {
      if (!assistantSnapshot) return "个人助理配置尚未加载完成，请稍后重试。";
      if (agentOptions.invalid) return "请确认所选 Agent 的账号、模型和供应商设置。";
      if (!agentOptions.needsModelSettings) return null;
      const isCustom = candidate.modelSource === "custom";
      const selectedProvider = assistantSnapshot.customProviders.find(
        (p) => p.id === candidate.providerId,
      );
      if (!isCustom) {
        if (candidate.accountIds.length === 0) {
          return "请至少勾选 1 个 ChatGPT 账号，或切换为「自定义模型服务商」。";
        }
        const hasUnavailable = candidate.accountIds.some(
          (id) => !assistantSnapshot.accounts.some((acc) => acc.id === id),
        );
        if (hasUnavailable) {
          return "所选 ChatGPT 账号中存在不可用账号，请取消勾选并重新选择。";
        }
      } else if (!selectedProvider) {
        return "请选择一个已启用的自定义模型服务商，或前往「模型服务商设置」添加。";
      }
      if (!candidate.model.trim()) {
        return "请为个人助理选择或填写模型 ID。";
      }
      return null;
    },
    [assistantSnapshot, agentOptions.invalid, agentOptions.needsModelSettings],
  );

  // --- Step 1 Save ---
  const handleSaveStep1 = async () => {
    if (!asstForm || !assistantSnapshot) {
      setError("个人助理配置尚未加载完成，请稍后重试。");
      return;
    }
    const effectiveAsst: MoriAssistantSettings = {
      ...asstForm,
      enabled: true,
    };
    const modelErr = validateAssistantModel(effectiveAsst);
    if (modelErr) {
      setError(modelErr);
      return;
    }
    if (effectiveAsst.routingMode === "triage" && !matchedSelectedTriage) {
      setError("已选择「智能分流」处理方式，请先选择一个分流模型，或切回「直接响应」。");
      return;
    }

    setBusy(true);
    clearFeedback();
    try {
      if (JSON.stringify(effectiveAsst) !== JSON.stringify(assistantSnapshot.settings)) {
        await desktopApi().moriAssistantSaveSettings(effectiveAsst, PERSONAL_ASSISTANT_ID);
        setAsstForm(effectiveAsst);
        asstDirtyRef.current = false;
      }

      if (effectiveAsst.routingMode === "triage" && publishedBundle && matchedSelectedTriage) {
        const nextTriageModel = {
          providerId: matchedSelectedTriage.providerId,
          modelId: matchedSelectedTriage.modelId,
          candidateModelId: matchedSelectedTriage.candidateModelId,
          ...(matchedSelectedTriage.accountId
            ? { accountId: matchedSelectedTriage.accountId }
            : {}),
        };
        if (JSON.stringify(nextTriageModel) !== JSON.stringify(publishedBundle.triageModel)) {
          const nextBundle = cloneBundle(publishedBundle);
          nextBundle.triageModel = nextTriageModel;
          await desktopApi().moriOperatorPublishPolicy(
            {
              bundle: nextBundle,
              requireTriageModel: true,
              changeNote: "通过个人助理快速引导发布分诊模型",
            },
            PERSONAL_ASSISTANT_ID,
          );
          triageDirtyRef.current = false;
        }
      }

      await onReloadAll();
      setStep("channels");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // --- Step 2 WeChat Actions ---
  const handleBindWechat = async () => {
    if (!asstForm || !assistantSnapshot) {
      setError("个人助理配置尚未加载完成，请稍后重试。");
      return;
    }
    const effectiveAsst: MoriAssistantSettings = {
      ...asstForm,
      enabled: true,
      wechatEnabled: true,
    };
    const modelErr = validateAssistantModel(effectiveAsst);
    if (modelErr) {
      setError(`请先在第 1 步完成模型配置：${modelErr}`);
      return;
    }

    setWechatBusy(true);
    clearFeedback();
    try {
      if (JSON.stringify(effectiveAsst) !== JSON.stringify(assistantSnapshot.settings)) {
        await desktopApi().moriAssistantSaveSettings(effectiveAsst, PERSONAL_ASSISTANT_ID);
        setAsstForm(effectiveAsst);
        asstDirtyRef.current = false;
      }
      await desktopApi().moriAssistantBindWechat();
      await onReloadAll();
      setNotice("微信登录二维码已刷新，请使用个人微信扫一扫确认连接。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWechatBusy(false);
    }
  };

  const handleDisconnectWechat = async () => {
    setWechatBusy(true);
    clearFeedback();
    try {
      await desktopApi().moriAssistantDisconnectWechat();
      await onReloadAll();
      setNotice("已断开个人微信连接。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWechatBusy(false);
    }
  };

  // --- Step 2 Optional Personal Feishu Actions ---
  const hasSavedFeishuSecret = readiness.feishuChannel?.hasSecret ?? false;
  const canQueryPersonalFeishu =
    Boolean(feishuForm.appId.trim()) && (Boolean(feishuAppSecret.trim()) || hasSavedFeishuSecret);

  const handleTestPersonalFeishu = async () => {
    setTestingFeishu(true);
    clearFeedback();
    setFeishuTestResult(null);
    try {
      const res = await desktopApi().moriOperatorTestChannel(
        {
          channelId: PERSONAL_FEISHU_CHANNEL_ID,
          ...(feishuForm.appId.trim() ? { appId: feishuForm.appId.trim() } : {}),
          ...(feishuAppSecret.trim() ? { appSecret: feishuAppSecret.trim() } : {}),
          domain: feishuForm.domain,
        },
        PERSONAL_ASSISTANT_ID,
      );
      setFeishuTestResult(res);
      if (!res.ok && res.error) setError(res.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingFeishu(false);
    }
  };

  const handleSaveAndConnectPersonalFeishu = async () => {
    if (operatorSnapshot && !operatorSnapshot.secretStorageAvailable) {
      setError("当前系统安全加密存储不可用，Mori 拒绝明文保存飞书 App Secret。");
      return;
    }
    const trimmedAppId = feishuForm.appId.trim();
    if (!trimmedAppId) {
      setError("请填写个人飞书应用的 App ID（不能与任何工作助理共用同一个 App ID）。");
      return;
    }
    if (!hasSavedFeishuSecret && !feishuAppSecret.trim()) {
      setError("请填写个人飞书应用的 App Secret。");
      return;
    }

    setFeishuBusy(true);
    clearFeedback();
    try {
      await desktopApi().moriOperatorSaveChannel(
        {
          channelId: PERSONAL_FEISHU_CHANNEL_ID,
          config: {
            ...feishuForm,
            appId: trimmedAppId,
            directMessageMode: "owner_only",
            groupScopeMode: "allowlist",
            allowedChatIds: [],
            allowedChatNames: {},
            processingMode: "active",
          },
          ...(feishuAppSecret.trim() ? { appSecret: feishuAppSecret.trim() } : {}),
        },
        PERSONAL_ASSISTANT_ID,
      );
      setFeishuAppSecret("");
      feishuDirtyRef.current = false;

      if (!readiness.feishuChannel?.enabled) {
        await desktopApi().moriOperatorToggleChannel(
          {
            channelId: PERSONAL_FEISHU_CHANNEL_ID,
            enabled: true,
          },
          PERSONAL_ASSISTANT_ID,
        );
      }
      await onReloadAll();
      setNotice("个人飞书已保存并启动连接（仅回复本人私聊）。请在下方同步成员并绑定你的账号。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFeishuBusy(false);
    }
  };

  const handleSyncPersonalFeishuMembers = async () => {
    setSyncingMembers(true);
    clearFeedback();
    try {
      const res = await desktopApi().moriOperatorSyncMembers(
        PERSONAL_FEISHU_CHANNEL_ID,
        PERSONAL_ASSISTANT_ID,
      );
      setNotice(`已同步 ${res.syncedCount} 条个人飞书成员记录。`);
      await onReloadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMembers(false);
    }
  };

  const handleBindPersonalOwner = async (targetChannelId: string, platformUserId: string) => {
    setBindingUserId(platformUserId);
    clearFeedback();
    try {
      await desktopApi().moriOperatorBindOwnerIdentity(
        { channelId: targetChannelId, platformUserId },
        PERSONAL_ASSISTANT_ID,
      );
      setNotice("已绑定你的飞书账号，现在可以直接在飞书私聊个人助理了。");
      await onReloadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBindingUserId(null);
    }
  };

  // --- Step 2 Next (persist wechatEnabled toggle if changed) ---
  const handleSaveStep2AndNext = async () => {
    if (asstForm && assistantSnapshot && asstDirtyRef.current) {
      setBusy(true);
      clearFeedback();
      try {
        await desktopApi().moriAssistantSaveSettings(asstForm, PERSONAL_ASSISTANT_ID);
        asstDirtyRef.current = false;
        await onReloadAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
        return;
      } finally {
        setBusy(false);
      }
    }
    goStep("capabilities");
  };

  // --- Step 3 Save Capabilities ---
  const handleSaveStep3 = async () => {
    if (!asstForm || !assistantSnapshot) {
      goStep("verify");
      return;
    }
    setBusy(true);
    clearFeedback();
    try {
      if (JSON.stringify(asstForm) !== JSON.stringify(assistantSnapshot.settings)) {
        await desktopApi().moriAssistantSaveSettings(asstForm, PERSONAL_ASSISTANT_ID);
        asstDirtyRef.current = false;
        await onReloadAll();
      }
      goStep("verify");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (accountsOpen) {
    return (
      <div className="mori-op-wizard">
        <div className="mori-op-wizard-shell">
          <div className="mori-op-wizard-topbar">
            <SettingsButton
              variant="ghost"
              type="button"
              onClick={() => {
                setAccountsOpen(false);
                void onReloadAll();
              }}
            >
              <ArrowLeft size={14} />
              <span>{moriOperatorUiText("返回个人助理引导")}</span>
            </SettingsButton>
          </div>
          <Suspense fallback={<p role="status">{moriOperatorUiText("正在加载 ChatGPT 账号…")}</p>}>
            <LazyOpenAIAccountsPanel onError={setError} />
          </Suspense>
          {error ? (
            <p role="alert" className="mori-error" style={{ margin: 0 }}>
              {error}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  if (!assistantSnapshot) {
    return (
      <div className="mori-op-wizard">
        <div className="mori-op-wizard-shell" style={{ alignItems: "center", justifyContent: "center", gap: 10 }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, opacity: 0.8 }}>
            <LoaderCircle size={15} className="spinning" />
            <span>{moriOperatorUiText("正在读取个人助理配置…")}</span>
          </div>
        </div>
      </div>
    );
  }

  const ownerPrincipal = operatorSnapshot?.members.find((m) => m.id === OWNER_PRINCIPAL_ID);
  const ownerFeishuIdentities = (ownerPrincipal?.identities ?? []).filter(
    (ident) => ident.platform === "feishu",
  );
  const candidateMembers = (operatorSnapshot?.members ?? [])
    .filter((m) => m.id !== OWNER_PRINCIPAL_ID)
    .map((m) => {
      const feishuIdent = m.identities.find((i) => i.platform === "feishu");
      if (!feishuIdent) return null;
      const label = feishuIdent.rawName.trim() || m.displayName.trim() || feishuIdent.platformUserId;
      return { member: m, identity: feishuIdent, label };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const wechatStatus = assistantSnapshot?.wechat.status ?? "disconnected";
  const feishuStatus = readiness.feishuChannel?.status ?? "disconnected";
  const stepIndex = STEP_ORDER.indexOf(step);
  const knowledgeCount = operatorSnapshot?.knowledgeDocs.length ?? 0;
  const memoryCount = operatorSnapshot?.memories.length ?? 0;

  return (
    <div className="mori-op-wizard">
      <div className="mori-op-wizard-shell">
        {/* Header */}
        <div className="mori-op-wizard-header">
          <div className="mori-op-wizard-title-wrap">
            <span className="mori-op-wizard-icon" aria-hidden>
              <Sparkles size={18} />
            </span>
            <div>
              <h2 className="mori-op-wizard-title">
                {moriOperatorUiText("个人助理（")}{asstForm?.name?.trim() || "Mori"}{moriOperatorUiText("）· 快速引导")}
              </h2>
              <p className="mori-op-wizard-subtitle">
                {moriOperatorUiText("几步完成你的个人助理配置，聊天记录、密码箱与浏览数据均与工作伙伴相互独立。")}
              </p>
            </div>
          </div>
          <div className="mori-op-wizard-header-actions">
            <span
              className="mori-op-badge"
              data-tone={readiness.hasBlockingIssues ? "block" : "pass"}
            >
              {moriOperatorUiText("必配项")} {readiness.requiredDoneCount}/{readiness.requiredTotalCount}
            </span>
            <SettingsButton variant="ghost" type="button" onClick={onClose}>
              <X size={14} />
              <span>{moriOperatorUiText("返回")}</span>
            </SettingsButton>
          </div>
        </div>

        {/* 4-Step Stepper */}
        <nav className="mori-op-wizard-stepper" aria-label={moriOperatorUiText("个人助理引导步骤")}>
          {readiness.steps.map((item) => {
            const active = item.id === step;
            return (
              <button
                key={item.id}
                type="button"
                className={["mori-op-wizard-step", active ? "is-active" : ""].filter(Boolean).join(" ")}
                data-tone={statusToTone(item.status)}
                aria-current={active ? "step" : undefined}
                onClick={() => goStep(item.id)}
              >
                <span className="mori-op-wizard-step-badge">
                  <StepStatusIcon status={item.status} />
                </span>
                <span className="mori-op-wizard-step-copy">
                  <strong>{item.title}</strong>
                  <small>{item.status === "done" ? "已完成" : item.subtitle}</small>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Feedback */}
        {error ? (
          <div role="alert" className="mori-op-wizard-alert is-error">
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        ) : null}
        {notice ? (
          <div role="status" className="mori-op-wizard-alert is-success">
            <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
            <span>{notice}</span>
          </div>
        ) : null}

        {/* Body */}
        <div className="mori-op-wizard-body">
          {/* ================= STEP 1: IDENTITY, MODEL & ROUTING ================= */}
          {step === "identity_model" ? (
            <div className="mori-op-wizard-stack">
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <Sparkles size={15} />
                      <strong>{moriOperatorUiText("个人助理身份与模型（必配）")}</strong>
                      <span
                        className="mori-op-badge"
                        data-tone={
                          readiness.checks.find((c) => c.id === "personal_assistant")?.status === "done"
                            ? "pass"
                            : "fail"
                        }
                      >
                        {asstForm?.enabled ? "已开启" : "未开启"}
                      </span>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("独立于工作伙伴运行，拥有专属的记忆、知识库、密码箱和浏览记录。")}
                    </p>
                  </div>
                  {asstForm ? (
                    <Switch
                      checked={asstForm.enabled}
                      disabled={busy}
                      onCheckedChange={(checked) => patchAsst("enabled", checked)}
                      aria-label={moriOperatorUiText("启用个人助理")}
                    />
                  ) : null}
                </div>

                {!asstForm || !assistantSnapshot ? (
                  <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                    {moriOperatorUiText("正在读取个人助理配置…")}
                  </p>
                ) : (
                  (() => {
                    const isCustom = asstForm.modelSource === "custom";
                    const selectedProvider = assistantSnapshot.customProviders.find(
                      (p) => p.id === asstForm.providerId,
                    );
                    const unavailableAccounts = asstForm.accountIds.filter(
                      (id) => !assistantSnapshot.accounts.some((acc) => acc.id === id),
                    );
                    return (
                      <div className="mori-op-wizard-form-grid">
                        <label className="mori-op-wizard-field">
                          <span>{moriOperatorUiText("助理名称")}</span>
                          <SettingsInput
                            value={asstForm.name}
                            disabled={busy}
                            placeholder={moriOperatorUiText("例如：Mori")}
                            onChange={(e) => patchAsst("name", e.target.value)}
                          />
                        </label>

                        <label className="mori-op-wizard-field">
                          <span>{moriOperatorUiText("个人定位标签（可选）")}</span>
                          <SettingsInput
                            value={asstForm.roleTitle}
                            disabled={busy}
                            placeholder={moriOperatorUiText("例如：个人助理 / 日常与技术参谋")}
                            onChange={(e) => patchAsst("roleTitle", e.target.value)}
                          />
                        </label>

                        <label className="mori-op-wizard-field mori-op-wizard-field-full">
                          <span>{moriOperatorUiText("个人风格与长期说明（可选）")}</span>
                          <SettingsTextarea
                            rows={2}
                            value={asstForm.roleDescription}
                            disabled={busy}
                            placeholder={moriOperatorUiText("例如：回答简洁直接，帮我管理个人日程、查资料与本地项目。")}
                            onChange={(e) => patchAsst("roleDescription", e.target.value)}
                          />
                        </label>

                        <fieldset className="mori-op-wizard-field mori-op-wizard-field-full" disabled={busy}>
                          <AssistantAgentSettings
                            snapshot={assistantSnapshot}
                            settings={asstForm}
                            options={agentOptions}
                            patch={patchAsst}
                          />
                        </fieldset>
                        {agentOptions.needsModelSettings && <>
                        <label className="mori-op-wizard-field">
                          <span>{moriOperatorUiText("模型来源")}</span>
                          <SettingsSelect
                            value={asstForm.modelSource}
                            disabled={busy}
                            onChange={(e) => {
                              const nextSource = e.target.value as MoriAssistantSettings["modelSource"];
                              const firstProvider =
                                selectedProvider ?? assistantSnapshot.customProviders[0];
                              asstDirtyRef.current = true;
                              setAsstForm((curr) =>
                                curr
                                  ? {
                                      ...curr,
                                      modelSource: nextSource,
                                      providerId: firstProvider?.id ?? "",
                                      model:
                                        nextSource === "custom"
                                          ? (firstProvider?.models[0]?.id ?? "")
                                          : DEFAULT_MORI_ASSISTANT_SETTINGS.model,
                                    }
                                  : curr,
                              );
                              clearFeedback();
                            }}
                          >
                            <option value="chatgpt">{moriOperatorUiText("ChatGPT 登录账号")}</option>
                            <option value="custom">{moriOperatorUiText("自定义模型服务商")}</option>
                          </SettingsSelect>
                        </label>

                        {isCustom ? (
                          <label className="mori-op-wizard-field">
                            <span>{moriOperatorUiText("自定义服务商")}</span>
                            <SettingsSelect
                              value={asstForm.providerId}
                              disabled={busy}
                              onChange={(e) => {
                                const provider = assistantSnapshot.customProviders.find(
                                  (p) => p.id === e.target.value,
                                );
                                asstDirtyRef.current = true;
                                setAsstForm((curr) =>
                                  curr
                                    ? {
                                        ...curr,
                                        providerId: e.target.value,
                                        model: provider?.models[0]?.id ?? "",
                                      }
                                    : curr,
                                );
                                clearFeedback();
                              }}
                            >
                              <option value="">{moriOperatorUiText("-- 请选择已启用的服务商 --")}</option>
                              {assistantSnapshot.customProviders.map((provider) => (
                                <option key={provider.id} value={provider.id}>
                                  {provider.name}
                                </option>
                              ))}
                            </SettingsSelect>
                          </label>
                        ) : null}

                        <AssistantModelField
                          settings={asstForm}
                          snapshot={assistantSnapshot}
                          disabled={busy}
                          onPatch={(changes) => {
                            asstDirtyRef.current = true;
                            setAsstForm((curr) => (curr ? { ...curr, ...changes } : curr));
                            clearFeedback();
                          }}
                        />

                        {!isCustom ? (
                          <div className="mori-op-wizard-field mori-op-wizard-field-full">
                            <div className="mori-op-wizard-inline-head">
                              <span>{moriOperatorUiText("选择 ChatGPT 账号")}</span>
                              <SettingsButton
                                variant="ghost"
                                type="button"
                                onClick={() => setAccountsOpen(true)}
                              >
                                <span>{moriOperatorUiText("管理 / 登录账号")}</span>
                                <ChevronRight size={13} />
                              </SettingsButton>
                            </div>
                            {assistantSnapshot.accounts.length === 0 ? (
                              <div className="mori-op-wizard-empty-box">
                                <span>{moriOperatorUiText("暂无已登录的 ChatGPT 账号，可先登录或改选「自定义模型服务商」。")}</span>
                                <SettingsButton
                                  variant="secondary"
                                  type="button"
                                  onClick={() => setAccountsOpen(true)}
                                >
                                  {moriOperatorUiText("立即添加 ChatGPT 账号")}
                                </SettingsButton>
                              </div>
                            ) : (
                              <div className="mori-account-list">
                                {assistantSnapshot.accounts.map((account) => {
                                  const idx = asstForm.accountIds.indexOf(account.id);
                                  const quota = account.quota?.rateLimit.primaryWindow;
                                  return (
                                    <label
                                      key={account.id}
                                      className={`mori-account ${idx >= 0 ? "is-selected" : ""}`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={idx >= 0}
                                        onChange={(event) =>
                                          patchAsst(
                                            "accountIds",
                                            event.target.checked
                                              ? [...asstForm.accountIds, account.id]
                                              : asstForm.accountIds.filter((id) => id !== account.id),
                                          )
                                        }
                                      />
                                      <span>
                                        <strong>{account.name}</strong>
                                        <small>
                                          {account.email ?? (account.isLoggedIn ? "已登录" : "需要登录")}
                                        </small>
                                      </span>
                                      <span className="mori-account-meta">
                                        {quota
                                          ? `已用 ${Math.round(quota.usedPercent)}%`
                                          : account.isLoggedIn
                                            ? "已登录"
                                            : "需要登录"}
                                        {idx >= 0 ? (
                                          <small>{idx === 0 ? "首选账号" : `备用 ${idx}`}</small>
                                        ) : null}
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                            {unavailableAccounts.length > 0 ? (
                              <p className="mori-field-error" style={{ margin: 0 }}>
                                {moriOperatorUiText("存在")} {unavailableAccounts.length} {moriOperatorUiText("个已失效账号：")}
                                <button
                                  type="button"
                                  className="mori-op-wizard-link-btn"
                                  onClick={() =>
                                    patchAsst(
                                      "accountIds",
                                      asstForm.accountIds.filter(
                                        (id) => !unavailableAccounts.includes(id),
                                      ),
                                    )
                                  }
                                >
                                  {moriOperatorUiText("移除失效账号")}
                                </button>
                              </p>
                            ) : null}
                          </div>
                        ) : assistantSnapshot.customProviders.length === 0 ? (
                          <div className="mori-op-wizard-field mori-op-wizard-field-full">
                            <div className="mori-op-wizard-empty-box">
                              <span>
                                {moriOperatorUiText("当前没有已启用的自定义模型服务商，请前往「模型服务商设置」添加后点击刷新。")}
                              </span>
                              <div style={{ display: "flex", gap: 8 }}>
                                {onOpenModelProviders ? (
                                  <SettingsButton
                                    variant="secondary"
                                    type="button"
                                    onClick={onOpenModelProviders}
                                  >
                                    {moriOperatorUiText("打开模型服务商设置")}
                                  </SettingsButton>
                                ) : null}
                                <SettingsButton
                                  variant="ghost"
                                  type="button"
                                  onClick={() => void onReloadAll()}
                                >
                                  <RefreshCw size={13} />
                                  <span>{moriOperatorUiText("刷新")}</span>
                                </SettingsButton>
                              </div>
                            </div>
                          </div>
                        ) : null}
                        </>}
                      </div>
                    );
                  })()
                )}
              </section>

              {/* Card 1B: Routing Mode (Direct vs Gate 1 Triage) */}
              {asstForm ? (
                <section className="mori-op-wizard-card">
                  <div className="mori-op-wizard-card-head">
                    <div>
                      <div className="mori-op-wizard-card-title-row">
                        <ShieldCheck size={15} />
                        <strong>{moriOperatorUiText("消息处理方式")}</strong>
                      </div>
                      <p className="mori-muted mori-op-wizard-card-desc">
                        {moriOperatorUiText("日常使用推荐保持「直接响应」，也可按需开启「智能分流」来自动把消息分配到对应项目。")}
                      </p>
                    </div>
                  </div>

                  <div className="mori-op-wizard-mode-grid">
                    <button
                      type="button"
                      className={`mori-op-wizard-mode-btn ${asstForm.routingMode === "direct" ? "is-selected" : ""}`}
                      onClick={() => patchAsst("routingMode", "direct" as AssistantRoutingMode)}
                    >
                      <div className="mori-op-wizard-mode-head">
                        <strong>{moriOperatorUiText("直接响应（推荐）")}</strong>
                        <span className="mori-op-badge" data-tone="pass">{moriOperatorUiText("开箱即用")}</span>
                      </div>
                      <small className="mori-muted">
                        {moriOperatorUiText("发给个人助理的消息直接由模型思考并回复，响应最快、无需额外配置。")}
                      </small>
                    </button>

                    <button
                      type="button"
                      className={`mori-op-wizard-mode-btn ${asstForm.routingMode === "triage" ? "is-selected" : ""}`}
                      onClick={() => patchAsst("routingMode", "triage" as AssistantRoutingMode)}
                    >
                      <div className="mori-op-wizard-mode-head">
                        <strong>{moriOperatorUiText("智能分流（可选）")}</strong>
                        <span className="mori-op-badge" data-tone="muted">{moriOperatorUiText("自动识别项目")}</span>
                      </div>
                      <small className="mori-muted">
                        {moriOperatorUiText("收到消息后先由轻量模型判断意图，再决定直接回答或自动交给对应项目处理。")}
                      </small>
                    </button>
                  </div>

                  {asstForm.routingMode === "triage" ? (
                    <div style={{ marginTop: 10 }}>
                      {triageOptions.length === 0 ? (
                        <div className="mori-op-wizard-empty-box">
                          <span>
                            {moriOperatorUiText("当前没有可用的分流模型服务商。请先前往「模型服务商设置」启用一个模型，或切回「直接响应」。")}
                          </span>
                          {onOpenModelProviders ? (
                            <SettingsButton
                              variant="secondary"
                              type="button"
                              onClick={onOpenModelProviders}
                            >
                              {moriOperatorUiText("模型服务商设置")}
                            </SettingsButton>
                          ) : null}
                        </div>
                      ) : (
                        <label className="mori-op-wizard-field">
                          <span>{moriOperatorUiText("选择分流模型（下一步时自动生效）")}</span>
                          <SettingsSelect
                            value={selectedTriageKey}
                            disabled={busy}
                            onChange={(e) => {
                              triageDirtyRef.current = true;
                              setSelectedTriageKey(e.target.value);
                              clearFeedback();
                            }}
                          >
                            <option value="">{moriOperatorUiText("-- 请选择分流模型 --")}</option>
                            {triageOptions.map((opt) => {
                              const val = `${opt.providerId}::${opt.candidateModelId}::${opt.modelId}`;
                              return (
                                <option key={val} value={val}>
                                  [{opt.backend === "system_one" ? "SystemOne" : "LLM"}] {opt.providerName} /{" "}
                                  {opt.displayName}
                                </option>
                              );
                            })}
                          </SettingsSelect>
                        </label>
                      )}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : null}

          {/* ================= STEP 2: WECHAT & OPTIONAL PERSONAL FEISHU ================= */}
          {step === "channels" ? (
            <div className="mori-op-wizard-stack">
              {/* Card 2A: WeChat Personal Direct */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <MessageCircle size={15} />
                      <strong>{moriOperatorUiText("1. 微信直连（个人助理专属）")}</strong>
                      <span
                        className="mori-op-badge"
                        data-tone={wechatStatus === "connected" ? "pass" : "block"}
                      >
                        {
                          {
                            connected: "已连接",
                            waiting: "等待扫码",
                            disconnected: "未连接",
                            error: "连接异常",
                          }[wechatStatus]
                        }
                      </span>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("微信完全归个人助理专用，任何工作伙伴的飞书群消息、需求审批卡片或告警都绝不会发到你的微信。")}
                    </p>
                  </div>
                  {asstForm ? (
                    <Switch
                      checked={asstForm.wechatEnabled}
                      disabled={busy || wechatBusy}
                      onCheckedChange={(checked) => patchAsst("wechatEnabled", checked)}
                      aria-label={moriOperatorUiText("开启个人微信直连")}
                    />
                  ) : null}
                </div>

                <div className="mori-wechat-connection" style={{ marginTop: 6 }}>
                  {assistantSnapshot?.wechat.qrContent ? (
                    <div className="mori-qr">
                      <QRCodeSVG value={assistantSnapshot.wechat.qrContent} size={168} />
                    </div>
                  ) : (
                    <MessageCircle size={30} className="mori-muted" />
                  )}
                  <strong>
                    {wechatStatus === "connected"
                      ? "个人微信已连接，现在可以随时从微信发消息"
                      : wechatStatus === "waiting"
                        ? "请用手机微信扫一扫，确认连接"
                        : "把个人助理接到微信（可跳过，仅桌面使用）"}
                  </strong>
                  <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                    {wechatStatus === "connected"
                      ? "保持桌面端运行、电脑唤醒并联网即可随时收发。"
                      : "点击下方按钮会自动启用微信直连并生成登录二维码。"}
                  </p>
                  <div className="mori-settings-actions" style={{ marginTop: 6 }}>
                    <SettingsButton
                      variant="primary"
                      type="button"
                      disabled={wechatBusy || busy}
                      onClick={() => void handleBindWechat()}
                    >
                      {wechatBusy ? <LoaderCircle size={14} className="spinning" /> : <MessageCircle size={14} />}
                      <span>
                        {wechatStatus === "connected"
                          ? "重新扫码连接"
                          : wechatStatus === "waiting"
                            ? "刷新二维码"
                            : "启用并生成二维码"}
                      </span>
                    </SettingsButton>
                    {wechatStatus !== "disconnected" ? (
                      <SettingsButton
                        variant="secondary"
                        type="button"
                        disabled={wechatBusy || busy}
                        onClick={() => void handleDisconnectWechat()}
                      >
                        {moriOperatorUiText("断开微信")}
                      </SettingsButton>
                    ) : null}
                  </div>
                  {assistantSnapshot?.wechat.error ? (
                    <p role="alert" className="mori-error" style={{ margin: 0 }}>
                      {assistantSnapshot.wechat.error}
                    </p>
                  ) : null}
                </div>
              </section>

              {/* Card 2B: Optional Personal Feishu (Owner DM Only) */}
              <details
                className="mori-op-wizard-guide-card"
                open={Boolean(feishuForm.appId.trim()) || Boolean(readiness.feishuChannel?.enabled)}
              >
                <summary className="mori-op-wizard-guide-summary">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Send size={14} />
                    <strong>{moriOperatorUiText("2. 绑定个人飞书私聊（可选 · 仅限本人私聊）")}</strong>
                    <span
                      className="mori-op-badge"
                      data-tone={
                        feishuStatus === "connected" && ownerFeishuIdentities.length > 0
                          ? "pass"
                          : feishuForm.appId.trim()
                            ? "block"
                            : "muted"
                      }
                    >
                      {feishuStatus === "connected"
                        ? ownerFeishuIdentities.length > 0
                          ? "已就绪"
                          : "待绑定本人"
                        : FEISHU_STATUS_LABELS[feishuStatus] ?? "未配置"}
                    </span>
                  </span>
                  <a
                    href={feishuForm.domain === "lark" ? "https://open.larksuite.com/app" : "https://open.feishu.cn/app"}
                    target="_blank"
                    rel="noreferrer"
                    className="mori-op-wizard-ext-link"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span>{moriOperatorUiText("飞书开放平台")}</span>
                    <ExternalLink size={12} />
                  </a>
                </summary>

                <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 12 }}>
                  <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                    {moriOperatorUiText("个人飞书")}<strong>{moriOperatorUiText("仅回复你本人的私聊消息")}</strong>{moriOperatorUiText("，不会接收任何群聊或他人私聊；请使用与工作伙伴不同的飞书应用。")}
                  </p>

                  <SettingsGroup>
                    <SettingsRow
                      label={moriOperatorUiText("飞书站点")}
                      control={(controlProps) => (
                        <SettingsSelect
                          {...controlProps}
                          value={feishuForm.domain}
                          disabled={feishuBusy}
                          onChange={(e) => {
                            feishuDirtyRef.current = true;
                            setFeishuForm((curr) => ({
                              ...curr,
                              domain: e.target.value === "lark" ? "lark" : "feishu",
                            }));
                            setFeishuTestResult(null);
                          }}
                        >
                          <option value="feishu">{moriOperatorUiText("飞书（中国大陆）")}</option>
                          <option value="lark">{moriOperatorUiText("Lark（国际）")}</option>
                        </SettingsSelect>
                      )}
                    />
                    <SettingsRow
                      label={moriOperatorUiText("个人应用 App ID")}
                      control={(controlProps) => (
                        <SettingsInput
                          {...controlProps}
                          value={feishuForm.appId}
                          disabled={feishuBusy}
                          placeholder={moriOperatorUiText("cli_xxxxxxxxxxxxxxxx（独立于工作助理）")}
                          onChange={(e) => {
                            feishuDirtyRef.current = true;
                            setFeishuForm((curr) => ({ ...curr, appId: e.target.value }));
                            setFeishuTestResult(null);
                          }}
                        />
                      )}
                    />
                    <SettingsRow
                      label="App Secret"
                      control={(controlProps) => (
                        <SettingsInput
                          {...controlProps}
                          type="password"
                          autoComplete="off"
                          value={feishuAppSecret}
                          disabled={feishuBusy}
                          placeholder={hasSavedFeishuSecret ? "已加密保存，留空保持不变" : "请输入 App Secret"}
                          onChange={(e) => {
                            setFeishuAppSecret(e.target.value);
                            setFeishuTestResult(null);
                          }}
                        />
                      )}
                    />
                  </SettingsGroup>

                  <div className="mori-feishu-testbar">
                    <SettingsButton
                      variant="secondary"
                      type="button"
                      disabled={!canQueryPersonalFeishu || testingFeishu || feishuBusy}
                      onClick={() => void handleTestPersonalFeishu()}
                    >
                      {testingFeishu ? (
                        <LoaderCircle size={14} className="spinning" />
                      ) : (
                        <ShieldCheck size={14} />
                      )}
                      <span>{moriOperatorUiText("测试连通")}</span>
                    </SettingsButton>
                    <SettingsButton
                      variant="primary"
                      type="button"
                      disabled={!canQueryPersonalFeishu || feishuBusy}
                      onClick={() => void handleSaveAndConnectPersonalFeishu()}
                    >
                      {feishuBusy ? <LoaderCircle size={14} className="spinning" /> : <Wifi size={14} />}
                      <span>{moriOperatorUiText("保存并启动个人飞书")}</span>
                    </SettingsButton>
                    {feishuTestResult?.ok ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--op-pass, #16a34a)" }}>
                        <CheckCircle2 size={14} />
                        <span>
                          {feishuTestResult.botName ? `机器人：${feishuTestResult.botName}` : "连接成功"}
                        </span>
                      </span>
                    ) : null}
                  </div>

                  {/* Owner binding for Personal Feishu */}
                  {canQueryPersonalFeishu ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <Crown size={13} color="#eab308" />
                          <span>{moriOperatorUiText("绑定你的飞书账号（私聊前必做）")}</span>
                        </span>
                        <SettingsButton
                          variant="ghost"
                          type="button"
                          disabled={syncingMembers || !canQueryPersonalFeishu}
                          onClick={() => void handleSyncPersonalFeishuMembers()}
                        >
                          {syncingMembers ? <LoaderCircle size={13} className="spinning" /> : <RefreshCw size={13} />}
                          <span>{moriOperatorUiText("同步成员")}</span>
                        </SettingsButton>
                      </div>
                      {ownerFeishuIdentities.length > 0 ? (
                        <div className="mori-op-wizard-owner-bound">
                          <CheckCircle2 size={14} />
                          <span>
                            {moriOperatorUiText("已绑定本人账号：")}
                            <strong>
                              {ownerFeishuIdentities
                                .map((i) => i.rawName.trim() || i.platformUserId)
                                .join("、")}
                            </strong>
                          </span>
                        </div>
                      ) : candidateMembers.length > 0 ? (
                        <div className="mori-op-wizard-member-list">
                          {candidateMembers.slice(0, 6).map(({ member, identity, label }) => (
                            <div key={member.id} className="mori-op-wizard-member-row">
                              <div className="mori-op-wizard-member-info">
                                <strong>{label}</strong>
                                <code className="mori-op-mono">{identity.platformUserId}</code>
                              </div>
                              <SettingsButton
                                variant="secondary"
                                type="button"
                                disabled={bindingUserId === identity.platformUserId}
                                onClick={() =>
                                  void handleBindPersonalOwner(identity.channelId, identity.platformUserId)
                                }
                              >
                                <Crown size={13} />
                                <span>{moriOperatorUiText("设为本人")}</span>
                              </SettingsButton>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                          {moriOperatorUiText("先在飞书给个人应用发一条私聊消息，再点右上角「同步成员」，即可一键绑定为本人。")}
                        </p>
                      )}
                    </div>
                  ) : null}
                </div>
              </details>
            </div>
          ) : null}

          {/* ================= STEP 3: CAPABILITIES & ISOLATION ================= */}
          {step === "capabilities" ? (
            <div className="mori-op-wizard-stack">
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <ShieldCheck size={15} />
                      <strong>{moriOperatorUiText("个人能力与安全边界")}</strong>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("以下开关仅作用于个人助理，与所有工作助理彼此隔离、互不影响。")}
                    </p>
                  </div>
                </div>

                {asstForm ? (
                  <SettingsGroup>
                    <SettingsRow
                      label={
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <Monitor size={14} />
                          <span>{moriOperatorUiText("本机电脑操作")}</span>
                        </span>
                      }
                      description={moriOperatorUiText("开启后可协助查看和操作你电脑上的桌面应用；关闭后仅进行对话和使用其他已开启能力。")}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={asstForm.computerUseEnabled}
                          disabled={busy}
                          onCheckedChange={(checked) => patchAsst("computerUseEnabled", checked)}
                          aria-label={moriOperatorUiText("允许个人助理使用本机电脑操作")}
                        />
                      )}
                    />
                    <SettingsRow
                      label={
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <Globe size={14} />
                          <span>{moriOperatorUiText("内置浏览器")}</span>
                        </span>
                      }
                      description={moriOperatorUiText("允许个人助理打开和浏览网页，登录状态与浏览记录独立保存，与工作伙伴互不干扰。")}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={asstForm.builtInBrowserEnabled}
                          disabled={busy}
                          onCheckedChange={(checked) => patchAsst("builtInBrowserEnabled", checked)}
                          aria-label={moriOperatorUiText("允许个人助理使用内置浏览器")}
                        />
                      )}
                    />
                    <SettingsRow
                      label={
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <KeyRound size={14} />
                          <span>{moriOperatorUiText("个人密码箱写入确认")}</span>
                        </span>
                      }
                      description={moriOperatorUiText("加密保存在个人密码箱中，工作伙伴无法访问。")}
                      control={(controlProps) => (
                        <SettingsSelect
                          {...controlProps}
                          value={asstForm.vaultWriteApprovalMode}
                          disabled={busy}
                          onChange={(e) =>
                            patchAsst(
                              "vaultWriteApprovalMode",
                              e.target.value === "always_allow" ? "always_allow" : "always_ask",
                            )
                          }
                        >
                          <option value="always_ask">{moriOperatorUiText("每次写入需确认（推荐）")}</option>
                          <option value="always_allow">{moriOperatorUiText("允许直接保存")}</option>
                        </SettingsSelect>
                      )}
                    />
                    <SettingsRow
                      label={moriOperatorUiText("可访问的本地项目")}
                      description={moriOperatorUiText("选择个人助理可以查看和协助处理的本地项目范围。")}
                      control={(controlProps) => (
                        <SettingsSelect
                          {...controlProps}
                          value={asstForm.projectScopeMode}
                          disabled={busy}
                          onChange={(e) =>
                            patchAsst(
                              "projectScopeMode",
                              (e.target.value === "allowlist"
                                ? "allowlist"
                                : "all") as AssistantProjectScopeMode,
                            )
                          }
                        >
                          <option value="all">{moriOperatorUiText("全部本地项目（推荐）")}</option>
                          <option value="allowlist">{moriOperatorUiText("仅允许指定的项目")}</option>
                        </SettingsSelect>
                      )}
                    />
                  </SettingsGroup>
                ) : null}
              </section>

              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <BookOpen size={15} />
                      <strong>{moriOperatorUiText("扩展能力与个人资料")}</strong>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("个人助理的 MCP、Skills、记忆库与知识库均独立保存，与工作伙伴互不混用。")}
                    </p>
                  </div>
                </div>

                <div className="mori-op-wizard-form-grid">
                  <div className="mori-op-wizard-empty-box" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                    <strong>{moriOperatorUiText("MCP 与 Skills")}</strong>
                    <span className="mori-muted" style={{ fontSize: 12 }}>
                      {moriOperatorUiText("已启用")} {asstForm?.mcpServerIds.length ?? 0} {moriOperatorUiText("个 MCP 服务 ·")}{" "}
                      {asstForm?.skillKeys.length ?? 0} {moriOperatorUiText("个全局 Skills")}
                    </span>
                    {onOpenSettings ? (
                      <SettingsButton variant="ghost" type="button" onClick={onOpenSettings}>
                        <span>{moriOperatorUiText("在设置中配置 MCP / Skills / 密码箱")}</span>
                        <ChevronRight size={13} />
                      </SettingsButton>
                    ) : null}
                  </div>
                  <div className="mori-op-wizard-empty-box" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                    <strong>{moriOperatorUiText("个人记忆与知识库")}</strong>
                    <span className="mori-muted" style={{ fontSize: 12 }}>
                      {moriOperatorUiText("已保存")} {memoryCount} {moriOperatorUiText("条个人记忆 ·")} {knowledgeCount} {moriOperatorUiText("篇知识文档")}
                    </span>
                    {onOpenKnowledge ? (
                      <SettingsButton variant="ghost" type="button" onClick={onOpenKnowledge}>
                        <span>{moriOperatorUiText("去管理个人知识库")}</span>
                        <ChevronRight size={13} />
                      </SettingsButton>
                    ) : null}
                  </div>
                </div>
              </section>
            </div>
          ) : null}

          {/* ================= STEP 4: VERIFY & READY ================= */}
          {step === "verify" ? (
            <div className="mori-op-wizard-stack">
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <CheckCircle2 size={15} />
                      <strong>{moriOperatorUiText("个人助理配置自检")}</strong>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("确认个人助理模型、通道与隔离边界均已就绪；未配项可随时返回调整。")}
                    </p>
                  </div>
                </div>

                <div className="mori-op-wizard-verify-list">
                  {readiness.checks.map((item) => (
                    <div
                      key={item.id}
                      className="mori-op-wizard-verify-row"
                      data-tone={statusToTone(item.status)}
                    >
                      <span className="mori-op-wizard-verify-icon">
                        <StepStatusIcon status={item.status} />
                      </span>
                      <div className="mori-op-wizard-verify-copy">
                        <strong>{item.title}</strong>
                        <span>{item.detail}</span>
                      </div>
                      {item.status !== "done" && item.stepId !== "verify" ? (
                        <SettingsButton
                          variant="ghost"
                          type="button"
                          onClick={() => goStep(item.stepId)}
                        >
                          {moriOperatorUiText("去配置")}
                        </SettingsButton>
                      ) : null}
                    </div>
                  ))}
                </div>

                <div className="mori-op-wizard-live-hint">
                  <ShieldCheck size={14} style={{ flexShrink: 0 }} />
                  <span>
                    {moriOperatorUiText("隐私边界已就绪：个人记忆、密码箱与浏览数据均与工作伙伴隔离，微信仅用于你的个人对话；如需飞书群协作，可切换到「工作伙伴」单独配置。")}
                  </span>
                </div>
              </section>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="mori-op-wizard-footer">
          <div className="mori-op-wizard-footer-left">
            {stepIndex > 0 ? (
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => goStep(STEP_ORDER[stepIndex - 1]!)}
              >
                <ArrowLeft size={14} />
                <span>{moriOperatorUiText("上一步")}</span>
              </SettingsButton>
            ) : (
              <SettingsButton variant="ghost" type="button" disabled={busy} onClick={onClose}>
                {moriOperatorUiText("先跳过引导")}
              </SettingsButton>
            )}
          </div>

          <div className="mori-op-wizard-footer-right">
            {step === "identity_model" ? (
              <SettingsButton
                variant="primary"
                type="button"
                disabled={busy}
                onClick={() => void handleSaveStep1()}
              >
                {busy ? <LoaderCircle size={14} className="spinning" /> : null}
                <span>{asstForm?.enabled ? "保存，下一步" : "启用个人助理，下一步"}</span>
                <ArrowRight size={14} />
              </SettingsButton>
            ) : null}

            {step === "channels" ? (
              <SettingsButton
                variant="primary"
                type="button"
                disabled={busy || wechatBusy || feishuBusy}
                onClick={() => void handleSaveStep2AndNext()}
              >
                {busy ? <LoaderCircle size={14} className="spinning" /> : null}
                <span>{moriOperatorUiText("下一步：能力与边界")}</span>
                <ArrowRight size={14} />
              </SettingsButton>
            ) : null}

            {step === "capabilities" ? (
              <SettingsButton
                variant="primary"
                type="button"
                disabled={busy}
                onClick={() => void handleSaveStep3()}
              >
                {busy ? <LoaderCircle size={14} className="spinning" /> : null}
                <span>{moriOperatorUiText("保存能力配置，下一步")}</span>
                <ArrowRight size={14} />
              </SettingsButton>
            ) : null}

            {step === "verify" ? (
              <SettingsButton variant="primary" type="button" onClick={onClose}>
                <Check size={14} />
                <span>{moriOperatorUiText("完成引导，开始使用")}</span>
              </SettingsButton>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
