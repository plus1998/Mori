import { AssistantAgentSettings, useAssistantAgentSettings } from "./AssistantAgentSettings";
import { moriOperatorUiText } from "./mori-ui-copy";
import type { CoreKind } from "@eco/runtime/core-runtime";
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
  FolderGit2,
  Globe,
  KeyRound,
  LoaderCircle,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BashReviewMode } from "../shared/bash-review-ui";
import type { ChannelChatSummary } from "../shared/im-channel";
import {
  DEFAULT_OPERATOR_DISPATCH_DEFAULTS,
  OWNER_PRINCIPAL_ID,
  type FeishuChannelConfig,
  type FeishuDirectMessageMode,
  type FeishuGroupScopeMode,
  type OperatorChannelProcessingMode,
  type OperatorDispatchDefaults,
  type OperatorPolicyBundle,
  type OperatorProjectView,
  type OperatorSnapshot,
  type OperatorTestChannelResult,
  type TriageRunRecord,
} from "../shared/im-operator";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  type MoriAssistantSettings,
  type MoriAssistantSnapshot,
} from "../shared/mori-assistant";
import {
  type OperatorSetupReadiness,
  type OperatorSetupStatus,
  type OperatorSetupStepId,
  readFeishuChannelConfig,
} from "../shared/operator-setup-readiness";
import { AssistantModelField } from "./AssistantModelPicker";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import {
  defaultFeishuChannelIdForAssistant,
  type AssistantRoutingMode,
} from "../shared/mori-assistants";
import { LazyOpenAIAccountsPanel } from "./lazy-app-panels";

const FEISHU_CHANNEL_ID = "feishu:default";

const STEP_ORDER: OperatorSetupStepId[] = [
  "models",
  "feishu_app",
  "scope_connect",
  "owner_verify",
];

const CHANNEL_STATUS_LABELS: Record<string, string> = {
  connected: "长连接已建立",
  connecting: "正在连接…",
  reconnecting: "正在重连…",
  disconnected: "未连接",
  error: "连接异常",
};

const TRIAGE_OUTCOME_LABELS: Record<string, string> = {
  fast_dispatch_owner: "主人高置信直发",
  direct_answer: "本地知识直答",
  to_operator: "交由第二关接线员",
  ask_project_picker: "发送项目选择卡片",
  clarify: "向发送人追问澄清",
  drop_ignore: "安静忽略",
  block_injection: "提示词注入已阻断",
  error: "分诊异常",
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

export interface MoriOperatorSetupWizardProps {
  assistantId?: string | undefined;
  operatorSnapshot: OperatorSnapshot;
  assistantSnapshot?: MoriAssistantSnapshot | undefined;
  readiness: OperatorSetupReadiness;
  initialStep?: OperatorSetupStepId | undefined;
  onReloadAll: () => Promise<void>;
  onClose: () => void;
  onOpenModelProviders?: (() => void) | undefined;
}

export function MoriOperatorSetupWizard({
  assistantId,
  operatorSnapshot,
  assistantSnapshot: rawAssistantSnapshot,
  readiness,
  initialStep,
  onReloadAll,
  onClose,
  onOpenModelProviders,
}: MoriOperatorSetupWizardProps) {
  const assistantSnapshot =
    rawAssistantSnapshot &&
    assistantId &&
    rawAssistantSnapshot.assistantId &&
    rawAssistantSnapshot.assistantId !== assistantId
      ? undefined
      : rawAssistantSnapshot;
  const channelId = assistantId ? defaultFeishuChannelIdForAssistant(assistantId) : FEISHU_CHANNEL_ID;
  const [step, setStep] = useState<OperatorSetupStepId>(
    initialStep ?? readiness.firstIncompleteStepId,
  );
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // --- Step 1: Mori Assistant + Triage Model + Dispatch Defaults ---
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

  const publishedBundle = operatorSnapshot.policy.published.bundle;
  const publishedTriageKey = publishedBundle.triageModel
    ? `${publishedBundle.triageModel.providerId}::${publishedBundle.triageModel.candidateModelId}::${publishedBundle.triageModel.modelId}`
    : "";

  const [selectedTriageKey, setSelectedTriageKey] = useState(publishedTriageKey);
  const triageDirtyRef = useRef(false);
  useEffect(() => {
    if (!triageDirtyRef.current) {
      setSelectedTriageKey(publishedTriageKey);
    }
  }, [publishedTriageKey]);

  const publishedDispatch = publishedBundle.dispatchDefaults ?? DEFAULT_OPERATOR_DISPATCH_DEFAULTS;
  const [dispatchForm, setDispatchForm] = useState<OperatorDispatchDefaults>(publishedDispatch);
  const dispatchDirtyRef = useRef(false);
  useEffect(() => {
    if (!dispatchDirtyRef.current) {
      setDispatchForm(publishedBundle.dispatchDefaults ?? DEFAULT_OPERATOR_DISPATCH_DEFAULTS);
    }
  }, [publishedBundle.dispatchDefaults]);

  // --- Step 2 & Step 3: Feishu Channel Config ---
  const savedFeishuConfig = useMemo(
    () => readFeishuChannelConfig(readiness.feishuChannel),
    [readiness.feishuChannel],
  );
  const [feishuForm, setFeishuForm] = useState<FeishuChannelConfig>(savedFeishuConfig);
  const feishuDirtyRef = useRef(false);
  useEffect(() => {
    if (!feishuDirtyRef.current) {
      setFeishuForm(savedFeishuConfig);
    }
  }, [savedFeishuConfig]);

  const [appSecret, setAppSecret] = useState("");
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<OperatorTestChannelResult | null>(null);

  // Step 3: Chats
  const [loadingChats, setLoadingChats] = useState(false);
  const [chats, setChats] = useState<ChannelChatSummary[]>([]);
  const [chatsLoadedOnce, setChatsLoadedOnce] = useState(false);
  const [manualChatId, setManualChatId] = useState("");
  const chatReqRef = useRef(0);

  // Step 4: Members, Projects, Verification
  const [syncingMembers, setSyncingMembers] = useState(false);
  const [syncWarnings, setSyncWarnings] = useState<string[]>([]);
  const [memberQuery, setMemberQuery] = useState("");
  const [bindingUserId, setBindingUserId] = useState<string | null>(null);

  const [allProjects, setAllProjects] = useState<OperatorProjectView[] | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [savingProjectPath, setSavingProjectPath] = useState<string | null>(null);

  const [dryRunText, setDryRunText] = useState("你好，帮我看一下当前工作状态");
  const [runningDryRun, setRunningDryRun] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<TriageRunRecord | null>(null);

  const clearFeedback = () => {
    setError("");
    setNotice("");
  };

  const goStep = (next: OperatorSetupStepId) => {
    clearFeedback();
    setStep(next);
  };

  const agentOptions = useAssistantAgentSettings(asstForm);
  const patchAsst = <K extends keyof MoriAssistantSettings>(
    key: K,
    value: MoriAssistantSettings[K],
  ) => {
    asstDirtyRef.current = true;
    setAsstForm((curr) => (curr ? { ...curr, [key]: value } : curr));
    clearFeedback();
  };

  const updateFeishu = <K extends keyof FeishuChannelConfig>(
    key: K,
    value: FeishuChannelConfig[K],
  ) => {
    feishuDirtyRef.current = true;
    if (key === "appId" || key === "domain") {
      chatReqRef.current += 1;
      setChats([]);
      setChatsLoadedOnce(false);
      setTestResult(null);
    }
    setFeishuForm((curr) => ({ ...curr, [key]: value }));
    clearFeedback();
  };

  const toggleAllowedChat = (chatId: string, name?: string) => {
    const trimmed = chatId.trim();
    if (!trimmed) return;
    feishuDirtyRef.current = true;
    setFeishuForm((curr) => {
      const names = { ...(curr.allowedChatNames ?? {}) };
      if (curr.allowedChatIds.includes(trimmed)) {
        delete names[trimmed];
        return {
          ...curr,
          allowedChatIds: curr.allowedChatIds.filter((id) => id !== trimmed),
          allowedChatNames: names,
        };
      }
      const label = (name ?? "").trim();
      if (label) names[trimmed] = label;
      return {
        ...curr,
        allowedChatIds: [...curr.allowedChatIds, trimmed],
        allowedChatNames: names,
      };
    });
    clearFeedback();
  };

  const addManualChat = () => {
    const trimmed = manualChatId.trim();
    if (!trimmed) return;
    if (!feishuForm.allowedChatIds.includes(trimmed)) {
      updateFeishu("allowedChatIds", [...feishuForm.allowedChatIds, trimmed]);
    }
    setManualChatId("");
  };

  // --- Computed values ---
  const hasSavedSecret = readiness.feishuChannel?.hasSecret ?? false;
  const canQueryFeishu = Boolean(feishuForm.appId.trim()) && (Boolean(appSecret.trim()) || hasSavedSecret);

  const systemOneOptions = useMemo(
    () => operatorSnapshot.triageModelOptions.filter((opt) => opt.backend === "system_one"),
    [operatorSnapshot.triageModelOptions],
  );
  const llmTriageOptions = useMemo(
    () => operatorSnapshot.triageModelOptions.filter((opt) => opt.backend === "llm"),
    [operatorSnapshot.triageModelOptions],
  );
  const matchedSelectedTriage = useMemo(
    () =>
      operatorSnapshot.triageModelOptions.find(
        (opt) => `${opt.providerId}::${opt.candidateModelId}::${opt.modelId}` === selectedTriageKey,
      ),
    [operatorSnapshot.triageModelOptions, selectedTriageKey],
  );

  const publishedTriageReady = useMemo(() => {
    const check = readiness.checks.find((c) => c.id === "triage_model");
    return check?.status === "done";
  }, [readiness.checks]);

  // Auto-load joined groups on entering Step 3 when credentials are ready
  const handleLoadChats = useCallback(async () => {
    const req = ++chatReqRef.current;
    setLoadingChats(true);
    setError("");
    try {
      const trimmedAppId = feishuForm.appId.trim();
      const trimmedSecret = appSecret.trim();
      const hasDraftCreds =
        trimmedAppId !== savedFeishuConfig.appId ||
        feishuForm.domain !== savedFeishuConfig.domain ||
        Boolean(trimmedSecret);
      const list = await desktopApi().moriOperatorListChats(
        {
          channelId,
          ...(hasDraftCreds
            ? {
                appId: trimmedAppId,
                domain: feishuForm.domain,
                ...(trimmedSecret ? { appSecret: trimmedSecret } : {}),
              }
            : {}),
        },
        assistantId,
      );
      if (req === chatReqRef.current) {
        setChats(list);
        setChatsLoadedOnce(true);
      }
    } catch (err) {
      if (req === chatReqRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (req === chatReqRef.current) {
        setLoadingChats(false);
      }
    }
  }, [
    appSecret,
    assistantId,
    channelId,
    feishuForm.appId,
    feishuForm.domain,
    savedFeishuConfig.appId,
    savedFeishuConfig.domain,
  ]);

  useEffect(() => {
    if (step === "scope_connect" && canQueryFeishu && !chatsLoadedOnce && !loadingChats) {
      void handleLoadChats();
    }
  }, [step, canQueryFeishu, chatsLoadedOnce, loadingChats, handleLoadChats]);

  // Load desktop projects on entering Step 4
  const handleLoadProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const list = await desktopApi().moriOperatorListProjects(assistantId);
      setAllProjects(list.filter((p) => p.inDesktopWorkspace || p.enabledForOperator));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingProjects(false);
    }
  }, [assistantId]);

  useEffect(() => {
    if (step === "owner_verify" && allProjects === null && !loadingProjects) {
      void handleLoadProjects();
    }
  }, [step, allProjects, loadingProjects, handleLoadProjects]);

  // --- Step 1 Action: Save Mori Assistant + Publish Triage Policy ---
  const handleSaveStep1 = async (allowSkipTriage = false) => {
    if (!asstForm || !assistantSnapshot) {
      setError("Mori 助手配置尚未加载完成，请稍后重试。");
      return;
    }

    const effectiveAsst: MoriAssistantSettings = {
      ...asstForm,
      enabled: true,
    };

    const isCustom = effectiveAsst.modelSource === "custom";
    const selectedProvider = assistantSnapshot.customProviders.find(
      (p) => p.id === effectiveAsst.providerId,
    );
    if (agentOptions.invalid) {
      setError("请确认所选 Agent 的账号、模型和供应商设置。");
      return;
    }
    if (agentOptions.needsModelSettings) {
      if (!isCustom) {
        if (effectiveAsst.accountIds.length === 0) {
          setError("请至少勾选 1 个 ChatGPT 账号，或切换为「自定义模型服务商」。");
          return;
        }
        const hasUnavailable = effectiveAsst.accountIds.some(
          (id) => !assistantSnapshot.accounts.some((acc) => acc.id === id),
        );
        if (hasUnavailable) {
          setError("所选 ChatGPT 账号中存在不可用账号，请取消勾选并重新选择。");
          return;
        }
      } else if (!selectedProvider) {
        setError("请选择一个已启用的自定义模型服务商，或前往「模型服务商设置」添加。");
        return;
      }
      if (!effectiveAsst.model.trim()) {
        setError("请为工作伙伴选择或填写模型 ID。");
        return;
      }
    }
    setBusy(true);
    clearFeedback();
    try {
      const asstChanged =
        JSON.stringify(effectiveAsst) !== JSON.stringify(assistantSnapshot.settings);
      if (asstChanged) {
        await desktopApi().moriAssistantSaveSettings(effectiveAsst, assistantId);
        setAsstForm(effectiveAsst);
        asstDirtyRef.current = false;
      }

      const nextTriageModel = matchedSelectedTriage
        ? {
            providerId: matchedSelectedTriage.providerId,
            modelId: matchedSelectedTriage.modelId,
            candidateModelId: matchedSelectedTriage.candidateModelId,
            ...(matchedSelectedTriage.accountId
              ? { accountId: matchedSelectedTriage.accountId }
              : {}),
          }
        : publishedBundle.triageModel;

      const triageChanged =
        JSON.stringify(nextTriageModel) !== JSON.stringify(publishedBundle.triageModel);
      const dispatchChanged =
        JSON.stringify(dispatchForm) !== JSON.stringify(publishedDispatch);

      if (triageChanged || dispatchChanged) {
        const nextBundle = cloneBundle(publishedBundle);
        nextBundle.triageModel = nextTriageModel;
        nextBundle.dispatchDefaults = { ...dispatchForm };
        await desktopApi().moriOperatorPublishPolicy({
          bundle: nextBundle,
          requireTriageModel: Boolean(nextTriageModel),
          changeNote: "通过快速引导配置分诊模型与派发预设",
        }, assistantId);
        triageDirtyRef.current = false;
        dispatchDirtyRef.current = false;
      }

      await onReloadAll();
      setStep("feishu_app");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // --- Step 2 Actions: Test & Save Feishu Credentials ---
  const handleTestConnection = async () => {
    setTestingConn(true);
    clearFeedback();
    setTestResult(null);
    try {
      const trimmedAppId = feishuForm.appId.trim();
      const res = await desktopApi().moriOperatorTestChannel({
        channelId,
        ...(trimmedAppId ? { appId: trimmedAppId } : {}),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        domain: feishuForm.domain,
      }, assistantId);
      setTestResult(res);
      if (!res.ok && res.error) {
        setError(res.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingConn(false);
    }
  };

  const handleSaveStep2 = async () => {
    if (!operatorSnapshot.secretStorageAvailable) {
      setError("当前系统安全加密存储不可用，无法保存 App Secret。");
      return;
    }
    const trimmedAppId = feishuForm.appId.trim();
    if (!trimmedAppId) {
      setError("请先填写飞书应用的 App ID（以 cli_ 开头）。");
      return;
    }
    if (!hasSavedSecret && !appSecret.trim()) {
      setError("请先填写飞书应用的 App Secret。");
      return;
    }

    setBusy(true);
    clearFeedback();
    try {
      const credsChanged =
        trimmedAppId !== savedFeishuConfig.appId ||
        feishuForm.domain !== savedFeishuConfig.domain ||
        Boolean(appSecret.trim());
      if (credsChanged) {
        await desktopApi().moriOperatorSaveChannel({
          channelId,
          config: {
            ...savedFeishuConfig,
            appId: trimmedAppId,
            domain: feishuForm.domain,
          },
          ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        }, assistantId);
        setAppSecret("");
        feishuDirtyRef.current = false;
      }
      await onReloadAll();

      // If this is a fresh setup (channel not yet enabled & triage model is already ready),
      // default the Step 3 draft processing mode to "active" and DM to "owner_only" when both
      // group allowlist and DM are still untouched defaults, so the user sees the sensible choice
      // explicitly before clicking save.
      const nextCfg = readFeishuChannelConfig(readiness.feishuChannel);
      if (
        !readiness.feishuChannel?.enabled &&
        nextCfg.processingMode === "observe_only" &&
        publishedTriageReady
      ) {
        setFeishuForm((curr) => ({
          ...curr,
          appId: trimmedAppId,
          domain: feishuForm.domain,
          processingMode: "active",
          directMessageMode:
            curr.directMessageMode === "disabled" && curr.allowedChatIds.length === 0
              ? "owner_only"
              : curr.directMessageMode,
        }));
        feishuDirtyRef.current = true;
      }

      setStep("scope_connect");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // --- Step 3 Action: Save Scope/Mode & Start Feishu Long Connection ---
  const handleSaveAndConnectStep3 = async () => {
    if (!canQueryFeishu) {
      setError("尚未配置飞书 App ID 与 App Secret，请先完成第 2 步。");
      return;
    }
    const groupAllowsAny =
      feishuForm.groupScopeMode === "all" || feishuForm.allowedChatIds.length > 0;
    const dmAllowsAny = feishuForm.directMessageMode !== "disabled";
    if (!groupAllowsAny && !dmAllowsAny) {
      setError("群白名单为空且已禁止私聊，启动后所有消息都会被拦截。请至少勾选 1 个群或开启私聊。");
      return;
    }

    setBusy(true);
    clearFeedback();
    try {
      await desktopApi().moriOperatorSaveChannel({
        channelId,
        config: feishuForm,
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
      }, assistantId);
      setAppSecret("");
      feishuDirtyRef.current = false;

      if (!readiness.feishuChannel?.enabled) {
        await desktopApi().moriOperatorToggleChannel({
          channelId,
          enabled: true,
        }, assistantId);
      }

      if (
        asstForm &&
        assistantSnapshot &&
        JSON.stringify(asstForm) !== JSON.stringify(assistantSnapshot.settings)
      ) {
        await desktopApi().moriAssistantSaveSettings(asstForm, assistantId);
        asstDirtyRef.current = false;
      }

      await onReloadAll();
      setNotice("飞书与群协作配置已保存，长连接已启动。");
      setStep("owner_verify");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // --- Step 4 Actions: Sync Members, Bind Owner, Toggle Projects, Dry-Run ---
  const handleSyncMembers = async () => {
    setSyncingMembers(true);
    clearFeedback();
    try {
      const res = await desktopApi().moriOperatorSyncMembers(channelId, assistantId);
      setSyncWarnings(res.warnings);
      setNotice(`已同步 ${res.syncedCount} 条飞书成员身份记录。`);
      await onReloadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMembers(false);
    }
  };

  const handleBindOwner = async (targetChannelId: string, platformUserId: string) => {
    setBindingUserId(platformUserId);
    clearFeedback();
    try {
      await desktopApi().moriOperatorBindOwnerIdentity({ channelId: targetChannelId, platformUserId }, assistantId);
      setNotice("已成功将该飞书账号绑定为主人（owner）身份。");
      await onReloadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBindingUserId(null);
    }
  };

  const handleToggleProject = async (project: OperatorProjectView, enabled: boolean) => {
    setSavingProjectPath(project.projectPath);
    clearFeedback();
    try {
      await desktopApi().moriOperatorSaveProjectProfile({
        projectPath: project.projectPath,
        displayName: project.displayName,
        enabledForOperator: enabled,
      }, assistantId);
      await Promise.all([onReloadAll(), handleLoadProjects()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProjectPath(null);
    }
  };

  const handleDryRun = async () => {
    if (!dryRunText.trim()) return;
    setRunningDryRun(true);
    clearFeedback();
    try {
      const run = await desktopApi().moriOperatorDryRunTriage({
        text: dryRunText.trim(),
        chatType: "direct",
        senderRole: "owner",
      }, assistantId);
      setDryRunResult(run);
      if (run.error) {
        setError(`分诊返回异常：${run.error}`);
      } else {
        setNotice(`分诊测试通过（${run.latencyMs}ms）。`);
      }
      await onReloadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningDryRun(false);
    }
  };

  // --- Inline OpenAI Accounts Panel when managing ChatGPT accounts ---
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
              <span>{moriOperatorUiText("返回快速引导")}</span>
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

  const ownerPrincipal = operatorSnapshot.members.find((m) => m.id === OWNER_PRINCIPAL_ID);
  const ownerFeishuIdentities = (ownerPrincipal?.identities ?? []).filter(
    (ident) => ident.platform === "feishu",
  );
  const candidateMembers = operatorSnapshot.members
    .filter((m) => m.id !== OWNER_PRINCIPAL_ID)
    .map((m) => {
      const feishuIdent = m.identities.find((i) => i.platform === "feishu");
      if (!feishuIdent) return null;
      const label = feishuIdent.rawName.trim() || m.displayName.trim() || feishuIdent.platformUserId;
      return { member: m, identity: feishuIdent, label };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .filter((item) => {
      const q = memberQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.identity.platformUserId.toLowerCase().includes(q)
      );
    });

  const feishuPlatformUrl =
    feishuForm.domain === "lark"
      ? "https://open.larksuite.com/app"
      : "https://open.feishu.cn/app";

  const feishuStatus = readiness.feishuChannel?.status ?? "disconnected";
  const latestInboundEvent = operatorSnapshot.recentEvents[0];
  const stepIndex = STEP_ORDER.indexOf(step);

  return (
    <div className="mori-op-wizard">
      <div className="mori-op-wizard-shell">
        {/* Header */}
        <div className="mori-op-wizard-header">
          <div className="mori-op-wizard-title-wrap">
            <span className="mori-op-wizard-icon" aria-hidden>
              <Radio size={18} />
            </span>
            <div>
              <h2 className="mori-op-wizard-title">
                {asstForm?.name?.trim()
                  ? `工作伙伴「${asstForm.name.trim()}」· 快速引导`
                  : "工作伙伴 · 快速引导"}
              </h2>
              <p className="mori-op-wizard-subtitle">
                {moriOperatorUiText("按顺序完成角色定位、独立模型、专属飞书应用、群协作防环与主人绑定；工作能力与个人助理完全隔离。")}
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
              <span>{moriOperatorUiText("进入工作台")}</span>
            </SettingsButton>
          </div>
        </div>

        {/* 4-Step Stepper */}
        <nav className="mori-op-wizard-stepper" aria-label={moriOperatorUiText("快速引导步骤")}>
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

        {/* Global Error / Notice */}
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

        {/* Step Body */}
        <div className="mori-op-wizard-body">
          {/* ================= STEP 1: MODELS & ASSISTANT ================= */}
          {step === "models" ? (
            <div className="mori-op-wizard-stack">
              {/* Card 1A: Mori Assistant */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <Sparkles size={15} />
                      <strong>{moriOperatorUiText("工作伙伴角色与模型（必配）")}</strong>
                      <span
                        className="mori-op-badge"
                        data-tone={
                          readiness.checks.find((c) => c.id === "assistant")?.status === "done"
                            ? "pass"
                            : "fail"
                        }
                      >
                        {asstForm?.enabled ? "已开启" : "未开启"}
                      </span>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("为当前工作伙伴设定专属角色与模型；多工作伙伴拉入同一飞书群时，各自独立思考与分工协作。")}
                    </p>
                  </div>
                  {asstForm ? (
                    <Switch
                      checked={asstForm.enabled}
                      disabled={busy}
                      onCheckedChange={(checked) => patchAsst("enabled", checked)}
                      aria-label={moriOperatorUiText("启用 Mori 助手")}
                    />
                  ) : null}
                </div>

                {!asstForm || !assistantSnapshot ? (
                  <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                    {moriOperatorUiText("正在读取 Mori 助手设置…")}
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
                          <span>{moriOperatorUiText("工作伙伴名称")}</span>
                          <SettingsInput
                            value={asstForm.name}
                            disabled={busy}
                            placeholder={moriOperatorUiText("例如：研发助理 / 产品助理")}
                            onChange={(e) => patchAsst("name", e.target.value)}
                          />
                        </label>

                        <label className="mori-op-wizard-field">
                          <span>{moriOperatorUiText("角色定位（同群协作身份）")}</span>
                          <SettingsInput
                            value={asstForm.roleTitle}
                            disabled={busy}
                            placeholder={moriOperatorUiText("例如：后端架构师 / 需求评审 / 运维值守")}
                            onChange={(e) => patchAsst("roleTitle", e.target.value)}
                          />
                        </label>

                        <label className="mori-op-wizard-field mori-op-wizard-field-full">
                          <span>{moriOperatorUiText("职责范围与边界说明（可选）")}</span>
                          <SettingsTextarea
                            rows={2}
                            value={asstForm.roleDescription}
                            disabled={busy}
                            placeholder={moriOperatorUiText("描述该工作伙伴负责什么、不负责什么，方便多助理在同群里明确分工。")}
                            onChange={(e) => patchAsst("roleDescription", e.target.value)}
                          />
                        </label>

                        <fieldset className="mori-op-wizard-field mori-op-wizard-field-full" disabled={busy}>
                          <AssistantAgentSettings snapshot={assistantSnapshot} settings={asstForm} options={agentOptions} patch={patchAsst} />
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
                                <span>{moriOperatorUiText("暂无已登录的 ChatGPT 账号，可先登录账号或改选「自定义模型服务商」。")}</span>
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
                                {moriOperatorUiText("存在")} {unavailableAccounts.length} {moriOperatorUiText("个已失效账号，请点击清除：")}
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
                                {moriOperatorUiText("当前没有已启用的自定义模型服务商。请前往「模型服务商设置」添加并启用，返回后会自动刷新。")}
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
                        ) : null}</>}
                      </div>
                    );
                  })()
                )}
              </section>

              {/* Card 1B: Gate 1 Triage Model */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <ShieldCheck size={15} />
                      <strong>{moriOperatorUiText("消息处理方式（默认直进助理）")}</strong>
                      <span className="mori-op-badge" data-tone="pass">
                        {moriOperatorUiText("开箱即用")}
                      </span>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("主人消息直接进入工作伙伴主 Agent，每个飞书群/私聊独立维护上下文并支持跨群全局调度；非主人消息自动走隔离接待，无需额外配置分诊模型。")}
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    {onOpenModelProviders ? (
                      <SettingsButton
                        variant="ghost"
                        type="button"
                        onClick={onOpenModelProviders}
                      >
                        <span>{moriOperatorUiText("模型服务商设置")}</span>
                        <ExternalLink size={12} />
                      </SettingsButton>
                    ) : null}
                    <SettingsButton
                      variant="ghost"
                      type="button"
                      onClick={() => void onReloadAll()}
                    >
                      <RefreshCw size={13} />
                    </SettingsButton>
                  </div>
                </div>

                {asstForm ? (
                  <div className="mori-op-wizard-mode-grid" style={{ marginBottom: 10 }}>
                    <button
                      type="button"
                      className={`mori-op-wizard-mode-btn ${asstForm.routingMode === "triage" ? "is-selected" : ""}`}
                      onClick={() => patchAsst("routingMode", "triage" as AssistantRoutingMode)}
                    >
                      <div className="mori-op-wizard-mode-head">
                        <strong>{moriOperatorUiText("第一关分诊（工作伙伴推荐）")}</strong>
                        <span className="mori-op-badge" data-tone="pass">{moriOperatorUiText("智能分流 + 审批")}</span>
                      </div>
                      <small className="mori-muted">
                        {moriOperatorUiText("先判断意图与项目，外部需求走需求卡审批，主人高置信任务自动派发。")}
                      </small>
                    </button>
                    <button
                      type="button"
                      className={`mori-op-wizard-mode-btn ${asstForm.routingMode === "direct" ? "is-selected" : ""}`}
                      onClick={() => patchAsst("routingMode", "direct" as AssistantRoutingMode)}
                    >
                      <div className="mori-op-wizard-mode-head">
                        <strong>{moriOperatorUiText("主人消息直通 Agent")}</strong>
                        <span className="mori-op-badge" data-tone="muted">{moriOperatorUiText("低延迟直达")}</span>
                      </div>
                      <small className="mori-muted">
                        {moriOperatorUiText("主人的飞书消息跳过分诊直接进入工作助理 Agent；外部同事与群协作仍受安全边界保护。")}
                      </small>
                    </button>
                  </div>
                ) : null}

                {operatorSnapshot.triageModelOptions.length === 0 ? (
                  <div className="mori-op-wizard-empty-box">
                    <span>
                      {moriOperatorUiText("未检测到已启用的模型服务商。请先在「模型服务商设置」中配置并启用至少一个服务商及候选模型（点击右侧刷新即可读取）。")}
                    </span>
                    {onOpenModelProviders ? (
                      <SettingsButton
                        variant="secondary"
                        type="button"
                        onClick={onOpenModelProviders}
                      >
                        {moriOperatorUiText("去添加模型服务商")}
                      </SettingsButton>
                    ) : null}
                  </div>
                ) : (
                  <label className="mori-op-wizard-field">
                    <span>{moriOperatorUiText("选择分诊模型（保存下一步时自动热发布）")}</span>
                    <SettingsSelect
                      value={selectedTriageKey}
                      disabled={busy}
                      onChange={(e) => {
                        triageDirtyRef.current = true;
                        setSelectedTriageKey(e.target.value);
                        clearFeedback();
                      }}
                    >
                      <option value="">{moriOperatorUiText("-- 请选择分诊模型 --")}</option>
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
                      {llmTriageOptions.length > 0 ? (
                        <optgroup label={moriOperatorUiText("快速 LLM（Structured JSON）")}>
                          {llmTriageOptions.map((opt) => {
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
                  </label>
                )}

                {matchedSelectedTriage?.backend === "system_one" &&
                operatorSnapshot.dispatchModelOptions.length === 0 ? (
                  <div className="mori-op-wizard-inline-warn">
                    <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                    <span>
                      {moriOperatorUiText("你选择了 SystemOne 决策模型，但当前没有配置任何普通对话 LLM。如需自动接待非主人同事消息，建议同时启用一个对话 LLM。")}
                    </span>
                  </div>
                ) : null}

                {/* Collapsible Dispatch Defaults */}
                <details className="mori-op-wizard-details">
                  <summary>
                    {moriOperatorUiText("高级（可选）：任务 Agent 默认派发预设 · 当前")} {dispatchForm.coreKind} /{" "}
                    {dispatchForm.bashReviewMode === "allow_all"
                      ? "完全访问"
                      : dispatchForm.bashReviewMode === "auto"
                        ? "AI 自动审批"
                        : "每次确认"}
                  </summary>
                  <div className="mori-op-wizard-form-grid" style={{ marginTop: 10 }}>
                    <label className="mori-op-wizard-field">
                      <span>{moriOperatorUiText("默认 Harness")}</span>
                      <SettingsSelect
                        value={dispatchForm.coreKind}
                        onChange={(e) => {
                          dispatchDirtyRef.current = true;
                          setDispatchForm({
                            coreKind: e.target.value as CoreKind,
                            bashReviewMode: dispatchForm.bashReviewMode,
                          });
                        }}
                      >
                        <option value="codex">Codex (codex)</option>
                        <option value="claude">Claude Code (claude)</option>
                        <option value="pi">Pi (pi)</option>
                        <option value="acp">ACP (Antigravity / Cursor)</option>
                      </SettingsSelect>
                    </label>
                    <label className="mori-op-wizard-field">
                      <span>{moriOperatorUiText("默认执行权限")}</span>
                      <SettingsSelect
                        value={dispatchForm.bashReviewMode}
                        onChange={(e) => {
                          dispatchDirtyRef.current = true;
                          setDispatchForm((prev) => ({
                            ...prev,
                            bashReviewMode: e.target.value as BashReviewMode,
                          }));
                        }}
                      >
                        <option value="allow_all">{moriOperatorUiText("完全访问 (allow_all)")}</option>
                        <option value="auto">{moriOperatorUiText("AI 自动审批 (auto)")}</option>
                        <option value="always">{moriOperatorUiText("每次确认 (always)")}</option>
                      </SettingsSelect>
                    </label>
                    {dispatchForm.coreKind !== "acp" ? (
                      <label className="mori-op-wizard-field">
                        <span>{moriOperatorUiText("默认服务商 + 模型")}</span>
                        <SettingsSelect
                          value={
                            dispatchForm.providerId && dispatchForm.modelId
                              ? `${dispatchForm.providerId}::${dispatchForm.modelId}`
                              : ""
                          }
                          onChange={(e) => {
                            dispatchDirtyRef.current = true;
                            const val = e.target.value;
                            if (!val) {
                              setDispatchForm((prev) => {
                                const next = { ...prev };
                                delete next.providerId;
                                delete next.modelId;
                                return next;
                              });
                              return;
                            }
                            const sep = val.indexOf("::");
                            setDispatchForm((prev) => ({
                              ...prev,
                              providerId: val.slice(0, sep),
                              modelId: val.slice(sep + 2),
                            }));
                          }}
                        >
                          <option value="">{moriOperatorUiText("跟随桌面端默认模型")}</option>
                          {operatorSnapshot.dispatchModelOptions.map((opt) => {
                            const val = `${opt.providerId}::${opt.modelId}`;
                            return (
                              <option key={val} value={val}>
                                {opt.providerName} / {opt.displayName}
                              </option>
                            );
                          })}
                        </SettingsSelect>
                      </label>
                    ) : null}
                  </div>
                </details>
              </section>
            </div>
          ) : null}

          {/* ================= STEP 2: FEISHU APP CREDENTIALS ================= */}
          {step === "feishu_app" ? (
            <div className="mori-op-wizard-stack">
              {/* Feishu Open Platform Checklist */}
              <details
                className="mori-op-wizard-guide-card"
                open={!feishuForm.appId.trim() || !hasSavedSecret}
              >
                <summary className="mori-op-wizard-guide-summary">
                  <span>{moriOperatorUiText("飞书开放平台 4 项必配清单（使用官方长连接，无需公网域名）")}</span>
                  <a
                    href={feishuPlatformUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mori-op-wizard-ext-link"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span>{moriOperatorUiText("打开开放平台")}</span>
                    <ExternalLink size={12} />
                  </a>
                </summary>
                <ol className="mori-op-wizard-checklist">
                  <li>
                    <strong>{moriOperatorUiText("创建应用并开启机器人：")}</strong>
                    {moriOperatorUiText("新建「企业自建应用」→ 在「添加应用能力」中启用")} <code>{moriOperatorUiText("机器人")}</code>{moriOperatorUiText("，在「凭证与基础信息」复制")}{" "}
                    <code>App ID</code> {moriOperatorUiText("与")} <code>App Secret</code>。
                  </li>
                  <li>
                    <strong>{moriOperatorUiText("开通核心权限：")}</strong>
                    {moriOperatorUiText("在「权限管理」开通")} <code>im:message</code>{moriOperatorUiText("（收发消息）、")}
                    <code>im:resource</code>{moriOperatorUiText("（读取消息中的图片与附件）、")}
                    <code>im:chat:readonly</code>{moriOperatorUiText("（读取群列表）、")}
                    <code>contact:user.base:readonly</code>{moriOperatorUiText("（读取成员姓名，推荐）；如需读写云文档可追加")}{" "}
                    <code>docx:document:readonly</code> / <code>wiki:wiki:readonly</code> /{" "}
                    <code>docx:document</code>。
                  </li>
                  <li>
                    <strong>{moriOperatorUiText("配置事件与回调（长连接）：")}</strong>
                    {moriOperatorUiText("在「事件与回调」将订阅方式选为")} <strong>{moriOperatorUiText("「使用长连接接收事件」")}</strong>{moriOperatorUiText("，添加事件")}{" "}
                    <code>im.message.receive_v1</code>{moriOperatorUiText("；在回调配置中添加")}{" "}
                    <code>card.action.trigger</code>{moriOperatorUiText("（用于飞书审批卡片交互）。")}
                  </li>
                  <li>
                    <strong>{moriOperatorUiText("发布版本并进群：")}</strong>
                    {moriOperatorUiText("在「版本管理与发布」创建并发布版本，然后把机器人拉入你的测试群。")}
                  </li>
                </ol>
              </details>

              {!operatorSnapshot.secretStorageAvailable ? (
                <div role="alert" className="mori-op-wizard-alert is-error">
                  <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                  <span>{moriOperatorUiText("当前系统安全加密存储不可用，Mori 拒绝明文保存飞书 App Secret。")}</span>
                </div>
              ) : null}

              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <strong style={{ fontSize: 14 }}>{moriOperatorUiText("填写当前工作伙伴的专属飞书应用凭据")}</strong>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("App Secret 使用系统安全钥匙串加密存储。")}<strong>{moriOperatorUiText("每个工作伙伴必须绑定不同的飞书 App ID")}</strong>{moriOperatorUiText("（全局唯一校验），拉入同一个飞书群后即可通过各自 @机器人 独立分工协作。")}
                    </p>
                  </div>
                </div>

                <SettingsGroup>
                  <SettingsRow
                    label={moriOperatorUiText("飞书站点")}
                    control={(controlProps) => (
                      <SettingsSelect
                        {...controlProps}
                        value={feishuForm.domain}
                        disabled={busy}
                        onChange={(e) =>
                          updateFeishu("domain", e.target.value === "lark" ? "lark" : "feishu")
                        }
                      >
                        <option value="feishu">{moriOperatorUiText("飞书（中国大陆）")}</option>
                        <option value="lark">{moriOperatorUiText("Lark（国际）")}</option>
                      </SettingsSelect>
                    )}
                  />
                  <SettingsRow
                    label="App ID"
                    control={(controlProps) => (
                      <SettingsInput
                        {...controlProps}
                        value={feishuForm.appId}
                        disabled={busy}
                        placeholder="cli_xxxxxxxxxxxxxxxx"
                        onChange={(e) => updateFeishu("appId", e.target.value)}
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
                        value={appSecret}
                        disabled={busy}
                        placeholder={hasSavedSecret ? "已加密保存，留空保持不变" : "请输入 App Secret"}
                        onChange={(e) => {
                          chatReqRef.current += 1;
                          setChats([]);
                          setChatsLoadedOnce(false);
                          setTestResult(null);
                          setAppSecret(e.target.value);
                          clearFeedback();
                        }}
                      />
                    )}
                  />
                </SettingsGroup>

                <div className="mori-feishu-testbar">
                  <SettingsButton
                    variant="secondary"
                    type="button"
                    disabled={!canQueryFeishu || testingConn || busy}
                    onClick={() => void handleTestConnection()}
                  >
                    {testingConn ? (
                      <LoaderCircle size={14} className="spinning" />
                    ) : (
                      <ShieldCheck size={14} />
                    )}
                    <span>{testingConn ? "正在测试连通性…" : "测试凭据连通性"}</span>
                  </SettingsButton>
                  {testResult?.ok ? (
                    <span
                      role="status"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        color: "var(--op-pass, #16a34a)",
                        fontSize: 13,
                      }}
                    >
                      <CheckCircle2 size={15} />
                      <span>
                        {testResult.detail ?? "连接成功"}
                        {testResult.botName ? ` · 机器人：${testResult.botName}` : ""}
                        {testResult.botOpenId ? `（${testResult.botOpenId}）` : ""}
                      </span>
                    </span>
                  ) : null}
                </div>
              </section>
            </div>
          ) : null}

          {/* ================= STEP 3: SCOPE, MODE & START CONNECTION ================= */}
          {step === "scope_connect" ? (
            <div className="mori-op-wizard-stack">
              {/* Gate Trap Warning */}
              {feishuForm.groupScopeMode === "allowlist" &&
              feishuForm.allowedChatIds.length === 0 &&
              feishuForm.directMessageMode === "disabled" ? (
                <div className="mori-op-wizard-inline-warn">
                  <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                  <span>
                    {moriOperatorUiText("当前群白名单为空且已禁止私聊：启动后")}<strong>{moriOperatorUiText("所有飞书消息都会被门禁拦截")}</strong>{moriOperatorUiText("。请至少在下方勾选 1 个测试群，或开启「仅主人私聊」。")}
                  </span>
                </div>
              ) : null}

              {/* Processing Mode */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <strong style={{ fontSize: 14 }}>{moriOperatorUiText("1. 选择消息处理模式")}</strong>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("「仅观察模式」只记录不回复；跑通日常使用请选择「自动处理模式」。")}
                    </p>
                  </div>
                  <span className={`mori-status-pill ${feishuStatus === "connected" ? "is-ready" : ""}`}>
                    {feishuStatus === "connected" ? <Wifi size={12} /> : <WifiOff size={12} />}
                    <span style={{ marginLeft: 4 }}>
                      {CHANNEL_STATUS_LABELS[feishuStatus] ?? feishuStatus}
                    </span>
                  </span>
                </div>

                <div className="mori-op-wizard-mode-grid">
                  <button
                    type="button"
                    className={`mori-op-wizard-mode-btn ${feishuForm.processingMode === "active" ? "is-selected" : ""}`}
                    onClick={() => updateFeishu("processingMode", "active")}
                  >
                    <div className="mori-op-wizard-mode-head">
                      <strong>{moriOperatorUiText("自动处理模式（推荐）")}</strong>
                      <span className="mori-op-badge" data-tone="pass">
                        {moriOperatorUiText("开箱即用")}
                      </span>
                    </div>
                    <small className="mori-muted">
                      {moriOperatorUiText("主人消息直接交由工作伙伴处理并按群独立保留上下文；非主人消息自动进入安全隔离接待。")}
                    </small>
                  </button>

                  <button
                    type="button"
                    className={`mori-op-wizard-mode-btn ${feishuForm.processingMode === "observe_only" ? "is-selected" : ""}`}
                    onClick={() => updateFeishu("processingMode", "observe_only")}
                  >
                    <div className="mori-op-wizard-mode-head">
                      <strong>{moriOperatorUiText("仅观察模式（安全试听）")}</strong>
                      <span className="mori-op-badge" data-tone="muted">{moriOperatorUiText("不发回复")}</span>
                    </div>
                    <small className="mori-muted">
                      {moriOperatorUiText("只建立长连接并记录入站与门禁日志，不调用模型也不往飞书发任何消息。")}
                    </small>
                  </button>
                </div>
              </section>

              {/* Scope Gate */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <strong style={{ fontSize: 14 }}>{moriOperatorUiText("2. 配置群聊与私聊接入范围")}</strong>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("推荐先勾选 1 个测试群 + 开启「仅主人私聊」，验证无误后再按需放开。")}
                    </p>
                  </div>
                </div>

                <SettingsGroup>
                  <SettingsRow
                    label={moriOperatorUiText("私聊接入范围")}
                    description={moriOperatorUiText("选「仅主人私聊」时，请在第 4 步绑定你的飞书账号。")}
                    control={(controlProps) => (
                      <SettingsSelect
                        {...controlProps}
                        value={feishuForm.directMessageMode}
                        disabled={busy}
                        onChange={(e) =>
                          updateFeishu("directMessageMode", e.target.value as FeishuDirectMessageMode)
                        }
                      >
                        <option value="owner_only">{moriOperatorUiText("仅主人私聊（推荐）")}</option>
                        <option value="all">{moriOperatorUiText("允许所有私聊")}</option>
                        <option value="disabled">{moriOperatorUiText("禁止所有私聊")}</option>
                      </SettingsSelect>
                    )}
                  />
                  <SettingsRow
                    label={moriOperatorUiText("群聊接入范围")}
                    control={(controlProps) => (
                      <SettingsSelect
                        {...controlProps}
                        value={feishuForm.groupScopeMode}
                        disabled={busy}
                        onChange={(e) =>
                          updateFeishu("groupScopeMode", e.target.value as FeishuGroupScopeMode)
                        }
                      >
                        <option value="allowlist">{moriOperatorUiText("仅白名单指定群（推荐）")}</option>
                        <option value="all">{moriOperatorUiText("所有已加入的群")}</option>
                      </SettingsSelect>
                    )}
                  />
                  <SettingsRow
                    label={moriOperatorUiText("群聊要求 @机器人")}
                    control={(controlProps) => (
                      <Switch
                        {...controlProps}
                        checked={feishuForm.groupRequireMention}
                        disabled={busy}
                        onCheckedChange={(checked) => updateFeishu("groupRequireMention", checked)}
                        aria-label={moriOperatorUiText("群聊要求 @机器人")}
                      />
                    )}
                  />
                </SettingsGroup>

                {feishuForm.groupScopeMode === "allowlist" ? (
                  <div className="mori-feishu-allowlist">
                    <div className="mori-feishu-allowlist-head">
                      <div>
                        <strong className="mori-feishu-allowlist-title">
                          {moriOperatorUiText("已选白名单群（")}{feishuForm.allowedChatIds.length}）
                        </strong>
                        <p className="mori-muted mori-feishu-allowlist-hint">
                          {moriOperatorUiText("自动只读拉取机器人已加入的群，勾选要接入的群聊。")}
                        </p>
                      </div>
                      <SettingsButton
                        variant="secondary"
                        type="button"
                        disabled={!canQueryFeishu || loadingChats || busy}
                        onClick={() => void handleLoadChats()}
                      >
                        {loadingChats ? (
                          <LoaderCircle size={14} className="spinning" />
                        ) : (
                          <RefreshCw size={14} />
                        )}
                        <span>{loadingChats ? "拉取中…" : "刷新群列表"}</span>
                      </SettingsButton>
                    </div>

                    {chatsLoadedOnce && chats.length === 0 ? (
                      <p className="mori-muted mori-feishu-allowlist-hint">
                        {moriOperatorUiText("未查到群聊：请先把机器人拉入测试群，并确认已授予")} <code>im:chat:readonly</code> {moriOperatorUiText("权限。")}
                      </p>
                    ) : null}

                    {chats.length > 0 ? (
                      <ul className="mori-feishu-chat-list">
                        {chats.map((chat) => {
                          const checked = feishuForm.allowedChatIds.includes(chat.chatId);
                          return (
                            <li key={chat.chatId}>
                              <label
                                className={[
                                  "mori-check",
                                  "mori-feishu-chat-row",
                                  checked ? "is-checked" : "",
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleAllowedChat(chat.chatId, chat.name)}
                                />
                                <span className="mori-feishu-chat-name">
                                  {chat.name || "未命名群"}
                                </span>
                                <span
                                  className={[
                                    "mori-feishu-chat-tag",
                                    chat.isExternal ? "is-external" : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" ")}
                                >
                                  {chat.isExternal ? "外部群" : "内部群"}
                                </span>
                                {chat.memberCount !== undefined ? (
                                  <span className="mori-feishu-chat-count">
                                    {chat.memberCount} {moriOperatorUiText("人")}
                                  </span>
                                ) : null}
                                <code className="mori-feishu-chat-id" title={chat.chatId}>
                                  {chat.chatId}
                                </code>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}

                    {feishuForm.allowedChatIds.length > 0 ? (
                      <div className="mori-feishu-chat-chips">
                        {feishuForm.allowedChatIds.map((chatId) => {
                          const label =
                            chats.find((item) => item.chatId === chatId)?.name ||
                            feishuForm.allowedChatNames?.[chatId] ||
                            chatId;
                          return (
                            <span key={chatId} className="mori-feishu-chat-chip" title={chatId}>
                              <span className="mori-feishu-chat-chip-label">{label}</span>
                              <button
                                type="button"
                                onClick={() => toggleAllowedChat(chatId)}
                                aria-label={`移除白名单群 ${label}`}
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    ) : null}

                    <div className="mori-feishu-chat-manual">
                      <SettingsInput
                        value={manualChatId}
                        placeholder={moriOperatorUiText("或手动输入 chat_id（如 oc_xxx）")}
                        onChange={(e) => setManualChatId(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addManualChat();
                          }
                        }}
                      />
                      <SettingsButton
                        variant="secondary"
                        type="button"
                        disabled={!manualChatId.trim()}
                        onClick={addManualChat}
                      >
                        {moriOperatorUiText("添加")}
                      </SettingsButton>
                    </div>
                  </div>
                ) : null}

                {readiness.feishuChannel?.lastError ? (
                  <p role="alert" className="mori-error" style={{ margin: 0 }}>
                    {moriOperatorUiText("最近通道错误：")}{readiness.feishuChannel.lastError}
                  </p>
                ) : null}
              </section>

              {/* Multi-Work-Assistant Group Peer Collaboration */}
              {asstForm ? (
                <section className="mori-op-wizard-card">
                  <div className="mori-op-wizard-card-head">
                    <div>
                      <div className="mori-op-wizard-card-title-row">
                        <Users size={15} />
                        <strong>{moriOperatorUiText("3. 同群多工作伙伴协作与防环熔断（可选）")}</strong>
                        <span
                          className="mori-op-badge"
                          data-tone={asstForm.groupPeerCollaboration.enabled ? "pass" : "muted"}
                        >
                          {asstForm.groupPeerCollaboration.enabled ? "已开启" : "已关闭"}
                        </span>
                      </div>
                      <p className="mori-muted mori-op-wizard-card-desc">
                        {moriOperatorUiText("将多个工作伙伴拉进同一个飞书群时，仅响应本地已注册的同伴 Bot 且必须显式 @自己；未知外部 Bot 一律丢弃，超过最大跳数自动熔断防止死循环互刷。")}
                      </p>
                    </div>
                    <Switch
                      checked={asstForm.groupPeerCollaboration.enabled}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        patchAsst("groupPeerCollaboration", {
                          ...asstForm.groupPeerCollaboration,
                          enabled: checked,
                        })
                      }
                      aria-label={moriOperatorUiText("允许同群多工作助理协作")}
                    />
                  </div>

                  {asstForm.groupPeerCollaboration.enabled ? (
                    <div className="mori-op-wizard-form-grid" style={{ marginTop: 8 }}>
                      <label className="mori-op-wizard-field">
                        <span>{moriOperatorUiText("单轮最大连续互呼跳数")}</span>
                        <SettingsInput
                          type="number"
                          min={1}
                          max={10}
                          value={String(asstForm.groupPeerCollaboration.maxHops)}
                          disabled={busy}
                          onChange={(e) => {
                            const parsed = Number.parseInt(e.target.value, 10);
                            patchAsst("groupPeerCollaboration", {
                              ...asstForm.groupPeerCollaboration,
                              maxHops: Number.isFinite(parsed) ? Math.max(1, Math.min(10, parsed)) : 2,
                            });
                          }}
                        />
                      </label>
                      <label className="mori-op-wizard-field">
                        <span>{moriOperatorUiText("熔断冷却秒数（人类发消息立即重置）")}</span>
                        <SettingsInput
                          type="number"
                          min={5}
                          max={600}
                          value={String(asstForm.groupPeerCollaboration.cooldownSeconds)}
                          disabled={busy}
                          onChange={(e) => {
                            const parsed = Number.parseInt(e.target.value, 10);
                            patchAsst("groupPeerCollaboration", {
                              ...asstForm.groupPeerCollaboration,
                              cooldownSeconds: Number.isFinite(parsed)
                                ? Math.max(5, Math.min(600, parsed))
                                : 30,
                            });
                          }}
                        />
                      </label>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : null}

          {/* ================= STEP 4: OWNER, PROJECTS & VERIFY ================= */}
          {step === "owner_verify" ? (
            <div className="mori-op-wizard-stack">
              {/* 4A: Bind Owner */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <Crown size={15} color="#eab308" />
                      <strong>{moriOperatorUiText("1. 绑定你的飞书账号为主人（Owner）")}</strong>
                      <span
                        className="mori-op-badge"
                        data-tone={ownerFeishuIdentities.length > 0 ? "pass" : "block"}
                      >
                        {ownerFeishuIdentities.length > 0 ? "已绑定" : "待绑定"}
                      </span>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("绑定后 Mori 才会识别你的指令为「主人」（支持仅主人私聊、高置信直派任务与审批卡片推送）。")}
                    </p>
                  </div>
                  <SettingsButton
                    variant="secondary"
                    type="button"
                    disabled={syncingMembers || !canQueryFeishu}
                    onClick={() => void handleSyncMembers()}
                  >
                    {syncingMembers ? (
                      <LoaderCircle size={14} className="spinning" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    <span>{syncingMembers ? "同步中…" : "同步飞书成员"}</span>
                  </SettingsButton>
                </div>

                {syncWarnings.length > 0 ? (
                  <div className="mori-op-wizard-inline-warn">
                    <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <strong>{moriOperatorUiText("成员同步权限提示：")}</strong>
                      {syncWarnings.map((w, i) => (
                        <span key={i}>• {w}</span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {ownerFeishuIdentities.length > 0 ? (
                  <div className="mori-op-wizard-owner-bound">
                    <CheckCircle2 size={15} />
                    <span>
                      {moriOperatorUiText("已绑定主人飞书账号：")}
                      <strong>
                        {ownerFeishuIdentities
                          .map((i) =>
                            i.rawName.trim()
                              ? `${i.rawName}（${i.platformUserId}）`
                              : i.platformUserId,
                          )
                          .join("、")}
                      </strong>
                    </span>
                  </div>
                ) : (
                  <>
                    {readiness.feishuConfig.directMessageMode === "owner_only" ? (
                      <div className="mori-op-wizard-inline-warn">
                        <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                        <span>
                          {moriOperatorUiText("你开启了「仅主人私聊」，请先点击右上角「同步飞书成员」并把你自己的账号设为主人，否则你的私聊会被拦截。")}
                        </span>
                      </div>
                    ) : null}

                    {candidateMembers.length > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {candidateMembers.length > 5 ? (
                          <div className="mori-op-wizard-search">
                            <Search size={13} />
                            <SettingsInput
                              value={memberQuery}
                              placeholder={moriOperatorUiText("按姓名或 open_id 搜索你自己…")}
                              onChange={(e) => setMemberQuery(e.target.value)}
                            />
                          </div>
                        ) : null}
                        <div className="mori-op-wizard-member-list">
                          {candidateMembers.slice(0, 12).map(({ member, identity, label }) => (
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
                                  void handleBindOwner(identity.channelId, identity.platformUserId)
                                }
                              >
                                {bindingUserId === identity.platformUserId ? (
                                  <LoaderCircle size={13} className="spinning" />
                                ) : (
                                  <Crown size={13} />
                                )}
                                <span>{moriOperatorUiText("设为主人")}</span>
                              </SettingsButton>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                        {moriOperatorUiText("暂无可绑定的飞书成员记录。请先点击「同步飞书成员」（确认机器人已加入至少 1 个包含你的群，或在飞书先给机器人发条消息后再同步）。")}
                      </p>
                    )}
                  </>
                )}
              </section>

              {/* 4B: Local Projects (Optional) */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <FolderGit2 size={15} />
                      <strong>{moriOperatorUiText("2. 接入本地代码项目（可选）")}</strong>
                      <span className="mori-op-badge" data-tone="muted">
                        {moriOperatorUiText("已接入")} {operatorSnapshot.projects.length} {moriOperatorUiText("个")}
                      </span>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("勾选后，飞书消息可以自动路由并派发工作 Agent 到对应代码仓库；如果只做日常问答可先跳过。")}
                    </p>
                  </div>
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    disabled={loadingProjects}
                    onClick={() => void handleLoadProjects()}
                  >
                    {loadingProjects ? (
                      <LoaderCircle size={13} className="spinning" />
                    ) : (
                      <RefreshCw size={13} />
                    )}
                  </SettingsButton>
                </div>

                {loadingProjects && allProjects === null ? (
                  <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                    {moriOperatorUiText("正在读取工作区项目…")}
                  </p>
                ) : !allProjects || allProjects.length === 0 ? (
                  <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                    {moriOperatorUiText("当前桌面工作区暂无本地项目，稍后可随时在「项目与描述」Tab 接入。")}
                  </p>
                ) : (
                  <div className="mori-op-wizard-project-list">
                    {allProjects.map((proj) => {
                      const isSaving = savingProjectPath === proj.projectPath;
                      return (
                        <label
                          key={proj.projectPath}
                          className={`mori-check mori-op-wizard-project-row ${proj.enabledForOperator ? "is-checked" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={proj.enabledForOperator}
                            disabled={isSaving}
                            onChange={(e) => void handleToggleProject(proj, e.target.checked)}
                          />
                          <div className="mori-op-wizard-project-copy">
                            <strong>{proj.displayName}</strong>
                            <code className="mori-op-mono">{proj.projectPath}</code>
                          </div>
                          {isSaving ? <LoaderCircle size={13} className="spinning" /> : null}
                        </label>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 4C: End-to-End Verification */}
              <section className="mori-op-wizard-card">
                <div className="mori-op-wizard-card-head">
                  <div>
                    <div className="mori-op-wizard-card-title-row">
                      <CheckCircle2 size={15} />
                      <strong>{moriOperatorUiText("3. 跑通自检与一键验证")}</strong>
                    </div>
                    <p className="mori-muted mori-op-wizard-card-desc">
                      {moriOperatorUiText("核对所有关键项状态，并可立即测试第一关分诊模型是否正常返回。")}
                    </p>
                  </div>
                </div>

                <div className="mori-op-wizard-verify-list">
                  {readiness.checks
                    .filter((c) => c.severity !== "optional" || c.id === "projects")
                    .map((item) => (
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
                        {item.status !== "done" && item.stepId !== "owner_verify" ? (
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

                {/* Dry-Run Triage Check */}
                <div className="mori-op-wizard-dryrun">
                  <div className="mori-op-wizard-dryrun-row">
                    <SettingsInput
                      value={dryRunText}
                      disabled={!publishedTriageReady || runningDryRun}
                      placeholder={moriOperatorUiText("输入一句测试消息，验证分诊模型接口是否通畅…")}
                      onChange={(e) => setDryRunText(e.target.value)}
                    />
                    <SettingsButton
                      variant="secondary"
                      type="button"
                      disabled={!publishedTriageReady || runningDryRun || !dryRunText.trim()}
                      onClick={() => void handleDryRun()}
                    >
                      {runningDryRun ? (
                        <LoaderCircle size={14} className="spinning" />
                      ) : (
                        <Play size={14} />
                      )}
                      <span>{runningDryRun ? "测试中…" : "测试分诊模型"}</span>
                    </SettingsButton>
                  </div>
                  {dryRunResult ? (
                    <div className="mori-op-wizard-dryrun-result">
                      <span
                        className="mori-op-badge"
                        data-tone={dryRunResult.error ? "fail" : "pass"}
                      >
                        {TRIAGE_OUTCOME_LABELS[dryRunResult.gateOutcome] ?? dryRunResult.gateOutcome}
                      </span>
                      <span>
                        {dryRunResult.error
                          ? dryRunResult.error
                          : `${dryRunResult.gateReason}（${dryRunResult.providerId}/${dryRunResult.modelId} · ${dryRunResult.latencyMs}ms）`}
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Live Inbound Hint */}
                <div className="mori-op-wizard-live-hint">
                  <Users size={14} style={{ flexShrink: 0 }} />
                  {latestInboundEvent ? (
                    <span>
                      {moriOperatorUiText("已收到")} <strong>{operatorSnapshot.recentEvents.length}</strong> {moriOperatorUiText("条飞书入站消息 · 最近一条（")}
                      {new Date(latestInboundEvent.receivedAt).toLocaleTimeString("zh-CN")}）：
                      「{latestInboundEvent.textContent.slice(0, 40) || "非文本消息"}」
                    </span>
                  ) : (
                    <span>
                      {moriOperatorUiText("现在可以去飞书")}{feishuForm.directMessageMode !== "disabled" ? "私聊机器人或" : ""}
                      {moriOperatorUiText("在白名单群里 @机器人 发一句「你好」，收到消息后这里会实时显示。")}
                    </span>
                  )}
                </div>
              </section>

              {/* 4D: Work Assistant Isolation & Unified Capabilities Summary */}
              {asstForm ? (
                <section className="mori-op-wizard-card">
                  <div className="mori-op-wizard-card-head">
                    <div>
                      <div className="mori-op-wizard-card-title-row">
                        <KeyRound size={15} />
                        <strong>{moriOperatorUiText("4. 独立工作隔离能力确认")}</strong>
                      </div>
                      <p className="mori-muted mori-op-wizard-card-desc">
                        {moriOperatorUiText("当前工作伙伴拥有独立工作密码箱、独立工作浏览器分区（与个人浏览器 Cookie 完全隔离）、独立知识库与记忆；所有工作审批仅走桌面端与飞书，")}<strong>{moriOperatorUiText("绝不推送到个人微信")}</strong>。
                      </p>
                    </div>
                  </div>
                  <div className="mori-op-wizard-form-grid">
                    <div className="mori-op-wizard-empty-box" style={{ justifyContent: "space-between" }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <Globe size={14} />
                        <span>{moriOperatorUiText("独立工作浏览器（")}{asstForm.builtInBrowserEnabled ? "已开启" : "已关闭"}）</span>
                      </span>
                      <Switch
                        checked={asstForm.builtInBrowserEnabled}
                        disabled={busy}
                        onCheckedChange={(checked) => {
                          const next = { ...asstForm, builtInBrowserEnabled: checked };
                          patchAsst("builtInBrowserEnabled", checked);
                          void desktopApi()
                            .moriAssistantSaveSettings(next, assistantId)
                            .then(() => {
                              asstDirtyRef.current = false;
                              return onReloadAll();
                            })
                            .catch((err) => setError(err instanceof Error ? err.message : String(err)));
                        }}
                        aria-label={moriOperatorUiText("开启独立工作浏览器")}
                      />
                    </div>
                    <div className="mori-op-wizard-empty-box" style={{ justifyContent: "space-between" }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <BookOpen size={14} />
                        <span>
                          {moriOperatorUiText("独立知识库")} {operatorSnapshot.knowledgeDocs.length} {moriOperatorUiText("篇 · 记忆")}{" "}
                          {operatorSnapshot.memories.length} {moriOperatorUiText("条")}
                        </span>
                      </span>
                      <span className="mori-op-badge" data-tone="pass">{moriOperatorUiText("物理隔离")}</span>
                    </div>
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Footer Actions */}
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
            {step === "models" ? (
              <SettingsButton
                variant="primary"
                type="button"
                disabled={busy}
                onClick={() => void handleSaveStep1(true)}
              >
                {busy ? <LoaderCircle size={14} className="spinning" /> : null}
                <span>
                  {asstForm?.enabled ? "保存并继续" : "启用工作伙伴，下一步"}
                </span>
                <ArrowRight size={14} />
              </SettingsButton>
            ) : null}

            {step === "feishu_app" ? (
              <SettingsButton
                variant="primary"
                type="button"
                disabled={busy || !operatorSnapshot.secretStorageAvailable}
                onClick={() => void handleSaveStep2()}
              >
                {busy ? <LoaderCircle size={14} className="spinning" /> : null}
                <span>{moriOperatorUiText("保存凭据，下一步")}</span>
                <ArrowRight size={14} />
              </SettingsButton>
            ) : null}

            {step === "scope_connect" ? (
              <SettingsButton
                variant="primary"
                type="button"
                disabled={busy}
                onClick={() => void handleSaveAndConnectStep3()}
              >
                {busy ? <LoaderCircle size={14} className="spinning" /> : <Wifi size={14} />}
                <span>
                  {readiness.feishuChannel?.enabled
                    ? "保存配置，下一步"
                    : "保存并启动飞书长连接"}
                </span>
                <ArrowRight size={14} />
              </SettingsButton>
            ) : null}

            {step === "owner_verify" ? (
              <SettingsButton variant="primary" type="button" onClick={onClose}>
                <Check size={14} />
                <span>{moriOperatorUiText("完成引导，进入工作台")}</span>
              </SettingsButton>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
