import {
  cloneRecommendedAccountPolicy,
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
  recommendedPolicySummary,
} from "../shared/recommended-accounts";
import { RecommendedAccountsEditor } from "./RecommendedAccountsEditor";
import { useTranslation } from "react-i18next";
import { Bot, Pencil, Plus, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { assistantAgents, type WorkerProfile } from "../shared/assistant-subtask";
import type { MoriAssistantSettings, MoriAssistantSnapshot } from "../shared/mori-assistant";
import { SettingsButton, SettingsInput, SettingsSelect } from "./components/SettingsControls";
import { Switch } from "./components/Switch";
import "./assistant-workers.css";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

type ProfileEditor = {
  mode: "default" | "add" | "edit";
  draft: WorkerProfile;
};

function newProfile(agent: WorkerProfile["agent"], name = ""): WorkerProfile {
  const canRecommend = agent === "codex" || agent === "antigravity" || agent === "grok";
  if (canRecommend) {
    return {
      name,
      agent,
      model: "",
      modelSource: "recommended",
      accountMode: "recommended",
      recommendedAccounts: cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY),
    };
  }
  return {
    name,
    agent,
    model: "",
    modelSource: "custom",
    accountMode: "manual",
  };
}

export function defaultWorkerDraft(agent: WorkerProfile["agent"], profiles: WorkerProfile[]) {
  const base = agentNames[agent];
  let name = base;
  for (let n = 2; profiles.some((profile) => profile.name === name); n++) name = base + " " + n;
  return newProfile(agent, name);
}

export function useAssistantAgentSettings(settings?: MoriAssistantSettings) {
  const [editor, setEditor] = useState<ProfileEditor>();
  const options = useAgentOptions(settings);
  useEffect(() => {
    if (!settings) setEditor(undefined);
  }, [settings]);
  return { ...options, editor, setEditor, invalid: !!editor || options.invalid };
}

function useAgentOptions(settings?: MoriAssistantSettings) {
  const [agyAccounts, setAgyAccounts] = useState<import("../shared/ipc").AntigravityAccountView[]>([]);
  const [agyModels, setAgyModels] = useState<import("../shared/acp-model-vendor").AcpModelOption[]>([]);
  const [agyError, setAgyError] = useState("");

  const [grokAccounts, setGrokAccounts] = useState<import("../shared/ipc").GrokApiKeyView[]>([]);
  const [grokModels, setGrokModels] = useState<import("../shared/ipc").GrokModelOption[]>([]);
  const [grokError, setGrokError] = useState("");
  const isRecommended = settings?.accountMode === "recommended";
  const needsGrok = !isRecommended && (settings?.agent === "grok" || settings?.subtaskAgent === "grok");
  useEffect(() => {
    if (!needsGrok) return;
    let live = true;
    setGrokError("");
    setGrokModels([]);
    void (async () => {
      const accounts = await desktopApi().listGrokApiKeys();
      if (!live) return;
      setGrokAccounts(accounts.filter((a) => a.enabled));
      if (!settings?.grokAccountId) return;
      if (
        !accounts.some(
          (a) => a.id === settings.grokAccountId && a.enabled && a.updatedAt === settings.grokVersion,
        )
      )
        throw new Error("Grok 账号已变更，请重新选择。");
      const models = await desktopApi().listGrokModels(settings.grokAccountId);
      if (live) setGrokModels(models);
    })().catch((error) => {
      if (live) setGrokError(String(error));
    });
    return () => {
      live = false;
    };
  }, [needsGrok, settings?.grokAccountId, settings?.grokVersion]);
  const needsAgy = !isRecommended && (settings?.agent === "antigravity" || settings?.subtaskAgent === "antigravity");
  const needsSdk = !isRecommended && [settings?.agent, settings?.subtaskAgent].some((a) => a === "pi" || a === "claude");
  const needsModelSettings = !isRecommended && (needsSdk || settings?.agent === "codex" || settings?.subtaskAgent === "codex");
  useEffect(() => {
    if (!needsAgy) return;
    let live = true;
    setAgyError("");
    setAgyModels([]);
    void (async () => {
      const accounts = await desktopApi().listAntigravityAccounts();
      if (!live) return;
      const connected = accounts.filter((a) => a.connected && a.loginGeneration);
      setAgyAccounts(connected);
      if (!connected.length) throw new Error("请先在账号设置中登录 Antigravity。");
      if (!settings?.agyAccountId) return;
      if (
        !accounts.some(
          (a) =>
            a.id === settings.agyAccountId && a.connected && a.loginGeneration === settings.agyGeneration,
        )
      )
        throw new Error("账号已退出或重新登录，请重新选择。");
      const catalog = await desktopApi().listAntigravityModels(settings.agyAccountId);
      if (!catalog.models.length) throw new Error("该 Antigravity 账号没有可用模型。");
      if (live) setAgyModels(catalog.models);
    })().catch((error) => {
      if (live) setAgyError(String(error));
    });
    return () => {
      live = false;
    };
  }, [needsAgy, settings?.agyAccountId, settings?.agyGeneration]);

  return {
    isRecommended,
    needsAgy,
    agyAccounts,
    agyModels,
    agyError,
    needsGrok,
    grokAccounts,
    grokModels,
    grokError,
    needsSdk,
    needsModelSettings,
    invalid:
      (isRecommended && !settings?.recommendedAccounts?.providers.length) ||
      (needsGrok &&
        (!settings?.grokAccountId || !grokModels.some((m) => m.id === settings.grokModel))) ||
      (needsSdk && settings?.modelSource !== "custom") ||
      (needsAgy && (!settings?.agyAccountId || !agyModels.some((m) => m.id === settings.agyModel))),
  };
}

export function AssistantAgentSettings({
  settings,
  snapshot,
  patch,
  options,
}: {
  settings: MoriAssistantSettings;
  snapshot: MoriAssistantSnapshot;
  patch: <K extends keyof MoriAssistantSettings>(key: K, value: MoriAssistantSettings[K]) => void;
  options: ReturnType<typeof useAssistantAgentSettings>;
}) {
  const { t } = useTranslation();
  const {
    needsAgy,
    agyAccounts,
    agyModels,
    agyError,
    needsGrok,
    grokAccounts,
    grokModels,
    grokError,
    needsSdk,
  } = options;
  const { editor, setEditor } = options;
  const pending = editor?.mode === "default" ? editor.draft : undefined;
  const profile = settings.subtaskProfiles.find((item) => item.name === settings.defaultSubtaskProfile);
  const worker =
    profile?.agent ?? (settings.subtaskAgent === "inherit" ? settings.agent : settings.subtaskAgent);
  return (
    <div className="ma-config">
      <section className="ma-config-section" aria-label={t("moriUi.assistant.mainLabel")}>
        <div className="ma-config-heading">
          <Bot size={17} aria-hidden />
          <h3>{t("moriUi.assistant.main")}</h3>
          <SettingsSelect
            aria-label={t("moriUi.assistant.mainAccountMode")}
            value={settings.accountMode}
            onChange={(event) => {
              const mode = event.target.value as MoriAssistantSettings["accountMode"];
              patch("accountMode", mode);
              if (mode === "recommended" && !settings.recommendedAccounts?.providers.length) {
                patch("recommendedAccounts", cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY));
              }
            }}
          >
            <option value="recommended">{t("moriUi.assistant.accountModeRecommended")}</option>
            <option value="manual">{t("moriUi.assistant.accountModeManual")}</option>
          </SettingsSelect>
          {settings.accountMode === "manual" && (
            <SettingsSelect
              aria-label={t("moriUi.assistant.mainAgent")}
              value={settings.agent}
              onChange={(event) => patch("agent", event.target.value as MoriAssistantSettings["agent"])}
            >
              {agentChoices()}
            </SettingsSelect>
          )}
        </div>
        {settings.accountMode === "recommended" && (
          <RecommendedAccountsEditor
            value={settings.recommendedAccounts ?? DEFAULT_RECOMMENDED_ACCOUNT_POLICY}
            codexAccounts={snapshot.accounts}
            onChange={(next) => patch("recommendedAccounts", next)}
          />
        )}
        {settings.accountMode === "manual" && (needsAgy || needsGrok) && (
          <div className="ma-fields">
            <div className="ma-hint">{t("moriUi.assistant.acpHint")}</div>
            {needsGrok && (
              <>
                <label>
                  {t("moriUi.assistant.grokAccount")}
                  <SettingsSelect
                    value={
                      grokAccounts.find(
                        (a) => a.id === settings.grokAccountId && a.updatedAt === settings.grokVersion,
                      )?.id ?? ""
                    }
                    onChange={(event) => {
                      const account = grokAccounts.find((a) => a.id === event.target.value);
                      patch("grokAccountId", account?.id ?? "");
                      patch("grokVersion", account?.updatedAt ?? "");
                      patch("grokModel", "");
                    }}
                  >
                    <option value="">{t("moriUi.assistant.availableAccount")}</option>
                    {grokAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                <label>
                  {t("moriUi.assistant.grokModel")}
                  <SettingsSelect
                    value={settings.grokModel}
                    onChange={(event) => patch("grokModel", event.target.value)}
                  >
                    <option value="">{t("moriUi.assistant.selectModel")}</option>
                    {grokModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                {grokError && <p role="alert">{grokError}</p>}
              </>
            )}
            {needsAgy && (
              <>
                <label>
                  {t("moriUi.assistant.agyAccount")}
                  <SettingsSelect
                    value={
                      agyAccounts.find(
                        (a) => a.id === settings.agyAccountId && a.loginGeneration === settings.agyGeneration,
                      )?.id ?? ""
                    }
                    onChange={(event) => {
                      const account = agyAccounts.find((a) => a.id === event.target.value);
                      patch("agyAccountId", account?.id ?? "");
                      patch("agyGeneration", account?.loginGeneration ?? "");
                      patch("agyModel", "");
                    }}
                  >
                    <option value="">{t("moriUi.assistant.signedInAccount")}</option>
                    {agyAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                <label>
                  {t("moriUi.assistant.agyModel")}
                  <SettingsSelect
                    value={settings.agyModel}
                    onChange={(event) => patch("agyModel", event.target.value)}
                  >
                    <option value="">{t("moriUi.assistant.selectModel")}</option>
                    {agyModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                {agyError && <p role="alert">{agyError}</p>}
              </>
            )}
          </div>
        )}
        {needsSdk && (
          <div className="ma-hint" role={settings.modelSource !== "custom" ? "alert" : undefined}>
            {settings.modelSource !== "custom"
              ? "请将下方模型来源改为自定义供应商。仅分身需要时，可为它新建独立配置。"
              : "Pi 和 Claude Code 仅支持文字，使用下方的自定义供应商。"}
          </div>
        )}
      </section>
      <section className="ma-config-section" aria-label={t("moriUi.assistant.background")}>
        <div className="ma-config-heading">
          <Users size={17} aria-hidden />
          <h3>{t("moriUi.assistant.background")}</h3>
          <Switch
            aria-label={t("moriUi.assistant.autoAssign")}
            checked={settings.subtasksEnabled}
            onCheckedChange={(value) => patch("subtasksEnabled", value)}
          />
        </div>
        <div className="ma-hint">
          {settings.subtasksEnabled
            ? "分身继承当前助理已授权的工具，可执行项目命令。需要审批的操作仍会请你确认。"
            : "已暂停派发和排队任务。正在执行的分身仍可继续工作。"}
        </div>
        <div className="ma-fields">
          <label>
            {t("moriUi.assistant.defaultAgent")}
            <SettingsSelect
              aria-label={t("moriUi.assistant.defaultAgent")}
              disabled={!!editor && !pending}
              value={
                pending
                  ? "new:" + pending.agent
                  : settings.defaultSubtaskProfile
                    ? "profile:" + settings.defaultSubtaskProfile
                    : settings.subtaskAgent
              }
              onChange={(event) => {
                const next = event.target.value;
                const agent = assistantAgents.find((item) => next === "new:" + item);
                if (agent) {
                  setEditor({ mode: "default", draft: defaultWorkerDraft(agent, settings.subtaskProfiles) });
                  return;
                }
                setEditor(undefined);
                patch("defaultSubtaskProfile", next.startsWith("profile:") ? next.slice(8) : "");
                patch(
                  "subtaskAgent",
                  next.startsWith("profile:") ? "inherit" : (next as MoriAssistantSettings["subtaskAgent"]),
                );
              }}
            >
              <option value="inherit">
                {t("moriUi.assistant.inherit")}{" "}
                {settings.accountMode === "recommended" ? "主助理（推荐账号）" : agentNames[settings.agent]}
              </option>
              {settings.subtaskProfiles.map((item) => (
                <option key={item.name} value={"profile:" + item.name}>
                  {item.accountMode === "recommended" || item.modelSource === "recommended"
                    ? `${item.name} · 推荐 · ${recommendedPolicySummary(item.recommendedAccounts)}`
                    : `${item.name} · ${agentNames[item.agent]} · ${item.model}`}
                </option>
              ))}
              {settings.subtaskAgent !== "inherit" && (
                <option value={settings.subtaskAgent}>{agentNames[settings.subtaskAgent]} {t("moriUi.assistant.shared")}</option>
              )}
              {assistantAgents.map((agent) => (
                <option key={agent} value={"new:" + agent}>
                  {agentNames[agent]} {t("moriUi.assistant.separate")}
                </option>
              ))}
            </SettingsSelect>
          </label>
          <label>
            {t("moriUi.assistant.concurrency")}
            <SettingsSelect
              aria-label={t("moriUi.assistant.concurrency")}
              value={settings.subtaskLimit}
              onChange={(event) => patch("subtaskLimit", Number(event.target.value))}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n} value={n}>
                  {n} {t("moriUi.assistant.agents")}
                </option>
              ))}
            </SettingsSelect>
          </label>
        </div>
        {settings.subtasksEnabled && !editor && (
          <div className="ma-hint">
            {agentNames[worker]} · {steeringHint[worker]}
          </div>
        )}
        <WorkerProfiles
          editor={editor}
          setEditor={setEditor}
          settings={settings}
          snapshot={snapshot}
          onDefault={(name) => {
            patch("defaultSubtaskProfile", name);
            patch("subtaskAgent", "inherit");
          }}
          onChange={(next) => {
            patch("subtaskProfiles", next);
            if (!next.some((profile) => profile.name === settings.defaultSubtaskProfile))
              patch("defaultSubtaskProfile", "");
          }}
        />
      </section>
    </div>
  );
}

const agentNames = {
  codex: "Codex",
  pi: "Pi",
  claude: "Claude Code",
  grok: "Grok",
  antigravity: "Antigravity",
};
const steeringHint = {
  codex: "运行中可追加要求，可确认分身是否已读取。",
  pi: "运行中可追加要求，仅确认送达。",
  claude: "运行中无法插话，结束后可新建关联任务。",
  grok: "运行中无法插话，结束后可新建关联任务。",
  antigravity: "支持实验性插话，暂时无法确认是否已读取。",
};
function agentChoices() {
  return assistantAgents.map((agent) => (
    <option key={agent} value={agent}>
      {agentNames[agent]}
    </option>
  ));
}

function WorkerProfiles({
  editor,
  setEditor,
  onDefault,
  settings,
  snapshot,
  onChange,
}: {
  settings: MoriAssistantSettings;
  snapshot: MoriAssistantSnapshot;
  editor: ProfileEditor | undefined;
  setEditor: (editor: ProfileEditor | undefined) => void;
  onDefault: (name: string) => void;
  onChange: (profiles: WorkerProfile[]) => void;
}) {
  const { t } = useTranslation();
  const open = !!editor;
  const isDefault = editor?.mode === "default";
  const editing = editor?.mode === "edit" ? editor.draft.name : undefined;
  const draft = editor?.draft ?? newProfile("codex");
  function set(next: WorkerProfile) {
    if (editor) setEditor({ ...editor, draft: next });
  }
  const [removing, setRemoving] = useState<string>();
  function closeEditor() {
    setEditor(undefined);
  }
  const draftRecommended =
    draft.accountMode === "recommended" || draft.modelSource === "recommended";
  const agy = !draftRecommended && draft.agent === "antigravity";
  const grok = !draftRecommended && draft.agent === "grok";
  const acp = useAgentOptions({
    ...settings,
    accountMode: draftRecommended ? "recommended" : "manual",
    agent: draft.agent,
    subtaskAgent: "inherit",
    agyAccountId: agy ? (draft.accountId ?? "") : "",
    agyGeneration: draft.generation ?? "",
    agyModel: draft.model,
    grokAccountId: grok ? (draft.accountId ?? "") : "",
    grokVersion: draft.generation ?? "",
    grokModel: draft.model,
  });
  const accounts = agy ? acp.agyAccounts : grok ? acp.grokAccounts : snapshot.accounts;
  const models = agy
    ? acp.agyModels.map((m) => ({ id: m.id, label: m.displayName }))
    : grok
      ? acp.grokModels.map((m) => ({ id: m.id, label: m.displayName }))
      : (snapshot.customProviders.find((p) => p.id === draft.providerId)?.models ?? []);
  const name = draft.name.trim();
  const nameError = !name
    ? ""
    : !/^[\p{L}\p{N} _-]{1,48}$/u.test(name)
      ? "名称可使用字母、汉字、数字、空格、短横线和下划线。"
      : settings.subtaskProfiles.some((p) => p.name === name && p.name !== editing)
        ? "配置名称已存在。"
        : "";
  const invalid =
    !name ||
    Boolean(nameError) ||
    (draftRecommended
      ? !draft.recommendedAccounts?.providers.length
      : !draft.model.trim() ||
        draft.model.trim().length > 160 ||
        (draft.modelSource === "acp" && acp.invalid) ||
        (draft.modelSource !== "custom" && !accounts.some((a) => a.id === draft.accountId)) ||
        (draft.modelSource !== "chatgpt" && !models.some((m) => m.id === draft.model)));
  return (
    <div className="ma-profiles">
      {open && (
        <div className="ma-editor">
          <strong>
            {isDefault ? agentNames[draft.agent] + " · 默认分身" : editing ? "编辑独立配置" : "新增独立配置"}
          </strong>
          <div className="ma-fields">
            <label className={isDefault ? "ma-wide" : undefined}>
              {t("moriUi.assistant.profileName")}
              <SettingsInput
                aria-invalid={Boolean(nameError)}
                value={draft.name}
                disabled={!!editing}
                maxLength={48}
                placeholder={t("moriUi.assistant.profileExample")}
                onChange={(e) => set({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              {t("moriUi.assistant.accountMode")}
              <SettingsSelect
                value={draftRecommended ? "recommended" : "manual"}
                onChange={(e) => {
                  const mode = e.target.value as "recommended" | "manual";
                  if (mode === "recommended") {
                    set({
                      name: draft.name,
                      agent: draft.recommendedAccounts?.providers[0]?.provider ?? "codex",
                      model: "",
                      modelSource: "recommended",
                      accountMode: "recommended",
                      recommendedAccounts:
                        draft.recommendedAccounts?.providers.length
                          ? draft.recommendedAccounts
                          : cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY),
                    });
                  } else {
                    const fallbackAgent = draft.agent === "claude" || draft.agent === "pi" ? draft.agent : "codex";
                    set({
                      name: draft.name,
                      agent: fallbackAgent,
                      model: "",
                      modelSource: fallbackAgent === "codex" ? "chatgpt" : "custom",
                      accountMode: "manual",
                    });
                  }
                }}
              >
                <option value="recommended">{t("moriUi.assistant.accountModeRecommended")}</option>
                <option value="manual">{t("moriUi.assistant.accountModeManual")}</option>
              </SettingsSelect>
            </label>
            {draftRecommended ? (
              <div className="ma-wide">
                <RecommendedAccountsEditor
                  value={draft.recommendedAccounts ?? DEFAULT_RECOMMENDED_ACCOUNT_POLICY}
                  codexAccounts={snapshot.accounts}
                  onChange={(next) =>
                    set({
                      ...draft,
                      agent: next.providers[0]?.provider ?? "codex",
                      modelSource: "recommended",
                      accountMode: "recommended",
                      recommendedAccounts: next,
                    })
                  }
                />
              </div>
            ) : (
            <>
            {!isDefault && (
              <label>
                {t("moriUi.assistant.executionAgent")}
                <SettingsSelect
                  value={draft.agent}
                  onChange={(e) => {
                    const agent = e.target.value as WorkerProfile["agent"];
                    set({
                      name: draft.name,
                      agent,
                      model: "",
                      modelSource: agent === "codex" ? "chatgpt" : agent === "pi" || agent === "claude" ? "custom" : "acp",
                      accountMode: "manual",
                    });
                  }}
                >
                  {assistantAgents.map((agent) => (
                    <option key={agent} value={agent}>
                      {agentNames[agent]}
                    </option>
                  ))}
                </SettingsSelect>
              </label>
            )}
            {draft.agent === "codex" && (
              <label className="ma-wide">
                {t("moriUi.assistant.source")}
                <SettingsSelect
                  value={draft.modelSource}
                  onChange={(e) =>
                    set({
                      name: draft.name,
                      agent: "codex",
                      model: "",
                      modelSource: e.target.value as WorkerProfile["modelSource"],
                      accountMode: "manual",
                    })
                  }
                >
                  <option value="chatgpt">{t("moriUi.assistant.chatgpt")}</option>
                  <option value="custom">{t("moriUi.assistant.custom")}</option>
                </SettingsSelect>
              </label>
            )}
            {draftRecommended ? null : draft.modelSource === "custom" ? (
              <label>
                {t("moriUi.assistant.provider")}
                <SettingsSelect
                  value={draft.providerId ?? ""}
                  onChange={(e) => set({ ...draft, providerId: e.target.value, model: "" })}
                >
                  <option value="">{t("moriUi.assistant.selectProvider")}</option>
                  {snapshot.customProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </SettingsSelect>
              </label>
            ) : (
              <label>
                {t("moriUi.assistant.agentAccount")}
                <SettingsSelect
                  value={
                    agy
                      ? (acp.agyAccounts.find(
                          (a) => a.id === draft.accountId && a.loginGeneration === draft.generation,
                        )?.id ?? "")
                      : grok
                        ? (acp.grokAccounts.find(
                            (a) => a.id === draft.accountId && a.updatedAt === draft.generation,
                          )?.id ?? "")
                        : (draft.accountId ?? "")
                  }
                  onChange={(e) => {
                    const id = e.target.value;
                    const generation = agy
                      ? acp.agyAccounts.find((a) => a.id === id)?.loginGeneration
                      : grok
                        ? acp.grokAccounts.find((a) => a.id === id)?.updatedAt
                        : undefined;
                    set({ ...draft, accountId: id, model: "", ...(generation ? { generation } : {}) });
                  }}
                >
                  <option value="">{t("moriUi.assistant.selectAccount")}</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </SettingsSelect>
              </label>
            )}
            {draftRecommended ? null : draft.modelSource === "chatgpt" ? (
              <label>
                {t("moriUi.assistant.modelId")}
                <SettingsInput
                  maxLength={160}
                  value={draft.model}
                  placeholder={t("moriUi.assistant.modelHint")}
                  onChange={(e) => set({ ...draft, model: e.target.value })}
                />
              </label>
            ) : (
              <label>
                {t("moriUi.assistant.agentModel")}
                <SettingsSelect
                  disabled={!models.length}
                  value={draft.model}
                  onChange={(e) => set({ ...draft, model: e.target.value })}
                >
                  <option value="">{t("moriUi.assistant.selectModel")}</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </SettingsSelect>
              </label>
            )}
            </>
            )}
          </div>
          <div className="ma-hint">
            {draftRecommended
              ? "按优先级分层挑选可用账号；需要中途插话时请确认首选提供商支持。"
              : steeringHint[draft.agent]}{" "}
            {t("moriUi.assistant.saveHint")}
          </div>
          {nameError && <div role="alert">{nameError}</div>}
          {!draftRecommended && draft.modelSource === "custom" && snapshot.customProviders.length === 0 && (
            <div className="ma-hint">{t("moriUi.assistant.providerHint")}</div>
          )}
          {!draftRecommended && draft.modelSource === "chatgpt" && accounts.length === 0 && (
            <div className="ma-hint">{t("moriUi.assistant.loginHint")}</div>
          )}
          {((agy && acp.agyError) || (grok && acp.grokError)) && (
            <p role="alert">{agy ? acp.agyError : acp.grokError}</p>
          )}
          <div className="ma-actions">
            <SettingsButton variant="ghost" onClick={closeEditor}>
              {t("moriUi.assistant.cancel")}
            </SettingsButton>
            <SettingsButton
              variant="primary"
              disabled={invalid}
              onClick={() => {
                const next = { ...draft, name, model: draft.model.trim() };
                onChange(
                  editing
                    ? settings.subtaskProfiles.map((p) => (p.name === editing ? next : p))
                    : [...settings.subtaskProfiles, next],
                );
                if (isDefault) onDefault(name);
                closeEditor();
              }}
            >
              {isDefault ? "添加并设为默认" : editing ? "更新配置" : "添加配置"}
            </SettingsButton>
          </div>
        </div>
      )}
      {(!open || settings.subtaskProfiles.length > 0) && (
        <div className="ma-line">
          <strong>{t("moriUi.assistant.profiles")}</strong>
          {!open && (
            <SettingsButton
              onClick={() => {
                setRemoving(undefined);
                setEditor({ mode: "add", draft: newProfile(settings.agent) });
              }}
            >
              <Plus size={14} aria-hidden />
              {t("moriUi.assistant.addProfile")}
            </SettingsButton>
          )}
        </div>
      )}
      {!open && !settings.subtaskProfiles.length && (
        <div className="ma-hint">{t("moriUi.assistant.profileHint")}</div>
      )}
      {settings.subtaskProfiles.map((item) => {
        const current = settings.defaultSubtaskProfile === item.name;
        const confirm = !open && !current && removing === item.name;
        return (
          <div key={item.name} className="ma-line ma-profile">
            <div className="ma-identity">
              <strong>
                {item.name}
                {current && <small>{t("moriUi.assistant.default")}</small>}
              </strong>
              <span>
                {item.accountMode === "recommended" || item.modelSource === "recommended"
                  ? `推荐账号 · ${recommendedPolicySummary(item.recommendedAccounts)}`
                  : [
                      agentNames[item.agent],
                      item.modelSource === "custom"
                        ? snapshot.customProviders.find((p) => p.id === item.providerId)?.name
                        : item.modelSource === "chatgpt"
                          ? snapshot.accounts.find((a) => a.id === item.accountId)?.name
                          : undefined,
                      item.model,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
              </span>
            </div>
            {confirm ? (
              <div className="ma-actions">
                <SettingsButton variant="ghost" onClick={() => setRemoving(undefined)}>
                  {t("moriUi.assistant.cancel")}
                </SettingsButton>
                <SettingsButton
                  variant="danger"
                  onClick={() => {
                    onChange(settings.subtaskProfiles.filter((p) => p.name !== item.name));
                    setRemoving(undefined);
                  }}
                >
                  {t("moriUi.assistant.remove")}
                </SettingsButton>
              </div>
            ) : (
              <div className="ma-actions">
                {!current && (
                  <SettingsButton disabled={open} onClick={() => onDefault(item.name)}>
                    {t("moriUi.assistant.makeDefault")}
                  </SettingsButton>
                )}
                <SettingsButton
                  variant="ghost"
                  aria-label={"编辑 " + item.name}
                  title={t("moriUi.assistant.edit")}
                  disabled={open}
                  onClick={() => {
                    setEditor({ mode: "edit", draft: item });
                  }}
                >
                  <Pencil size={14} />
                </SettingsButton>
                <SettingsButton
                  variant="ghost"
                  aria-label={"移除 " + item.name}
                  title={current ? "请先更换默认分身" : "移除"}
                  disabled={open || current}
                  onClick={() => setRemoving(item.name)}
                >
                  <Trash2 size={14} />
                </SettingsButton>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
