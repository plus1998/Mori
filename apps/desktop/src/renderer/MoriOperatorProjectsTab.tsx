import { UserFacingErrorText } from "./UserFacingErrorText";
import {
  cloneRecommendedAccountPolicy,
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
  type RecommendedAccountPolicy,
} from "../shared/recommended-accounts";
import { RecommendedAccountsEditor } from "./RecommendedAccountsEditor";
import { DispatchFields } from "./OperatorDispatchEditor";
import { moriOperatorUiText } from "./mori-ui-copy";
import type { CoreKind } from "@eco/runtime/core-runtime";
import { LoaderCircle, Plus, Save } from "lucide-react";
import { useEffect, useState } from "react";
import type { BashReviewMode } from "../shared/bash-review-ui";
import type { OperatorProjectView, OperatorSnapshot } from "../shared/im-operator";
import { AppMessage, useAppMessage } from "./AppMessage";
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

interface ProjectEditorDraft {
  projectPath: string;
  displayName: string;
  aliasesText: string;
  description: string;
  techStack: string;
  defaultBranch: string;
  defaultCoreKind: CoreKind | "";
  defaultProviderId: string;
  defaultModelId: string;
  defaultAccountId: string;
  defaultAntigravityAccountId: string;
  defaultGrokAccountId: string;
  defaultDispatchMode: "recommended" | "manual" | "";
  defaultRecommendedAccounts: RecommendedAccountPolicy | null;
  defaultBashReviewMode: BashReviewMode | "";
  boundChatIdsText: string;
  useWorktreeForIm: boolean;
}

function toProjectDraft(project: OperatorProjectView): ProjectEditorDraft {
  return {
    projectPath: project.projectPath,
    displayName: project.displayName,
    aliasesText: project.aliases.join(", "),
    description: project.description,
    techStack: project.techStack,
    defaultBranch: project.defaultBranch,
    defaultCoreKind: project.defaultCoreKind ?? "",
    defaultProviderId: project.defaultProviderId ?? "",
    defaultModelId: project.defaultModelId ?? "",
    defaultAccountId: project.defaultAccountId ?? "",
    defaultAntigravityAccountId: project.defaultAntigravityAccountId ?? "",
    defaultGrokAccountId: project.defaultGrokAccountId ?? "",
    defaultDispatchMode: project.defaultDispatchMode ?? "",
    defaultRecommendedAccounts: project.defaultRecommendedAccounts
      ? cloneRecommendedAccountPolicy(project.defaultRecommendedAccounts)
      : null,
    defaultBashReviewMode: project.defaultBashReviewMode ?? "",
    boundChatIdsText: project.boundChatIds.join(", "),
    useWorktreeForIm: project.useWorktreeForIm,
  };
}

function splitCommaList(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function MoriOperatorProjectsTab({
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
  const [projectDraft, setProjectDraft] = useState<ProjectEditorDraft | null>(null);
  const [savingProject, setSavingProject] = useState(false);
  const [projectCandidates, setProjectCandidates] = useState<OperatorProjectView[] | null>(null);
  const [projectToAdd, setProjectToAdd] = useState("");
  const [error, setError] = useState("");
  const { state: appMessage, dismiss: dismissAppMessage, showSuccess } = useAppMessage();

  useEffect(() => {
    setProjectDraft(null);
    setProjectCandidates(null);
    setProjectToAdd("");
    setError("");
  }, [assistantId]);

  const selectedProject = snapshot.projects.find(
    (project) => project.projectPath === projectDraft?.projectPath,
  );

  const modalDirty = !!projectDraft && (!selectedProject || JSON.stringify(projectDraft) !== JSON.stringify(toProjectDraft(selectedProject)));
  const modalSaving = savingProject;
  useEffect(() => {
    onModalStateChange?.({ dirty: modalDirty, saving: modalSaving });
  }, [modalDirty, modalSaving, onModalStateChange]);
  const selectProject = (project: OperatorProjectView) => {
    setProjectDraft(toProjectDraft(project));
    dismissAppMessage();
    setError("");
  };

  const openProjectPicker = async () => {
    setSavingProject(true);
    setError("");
    try {
      const projects = await desktopApi().moriOperatorListProjects(assistantId);
      setProjectCandidates(
        projects.filter((project) => project.inDesktopWorkspace && !project.enabledForOperator),
      );
      setProjectToAdd("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProject(false);
    }
  };

  const setProjectEnabled = async (project: OperatorProjectView, enabled: boolean) => {
    setSavingProject(true);
    setError("");
    dismissAppMessage();
    try {
      const saved = await desktopApi().moriOperatorSaveProjectProfile(
        {
          projectPath: project.projectPath,
          displayName: project.displayName,
          enabledForOperator: enabled,
        },
        assistantId,
      );
      setProjectCandidates(null);
      setProjectToAdd("");
      if (enabled) {
        setProjectDraft(toProjectDraft(saved));
        showSuccess(moriOperatorUiText("已将项目「{{v0}}」接入当前助理。", {v0: saved.displayName}));
      } else {
        setProjectDraft(null);
        showSuccess(moriOperatorUiText("已移除项目「{{v0}}」的授权路由。", {v0: saved.displayName}));
      }
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProject(false);
    }
  };

  const handleSaveProject = async () => {
    if (!projectDraft) return;
    setSavingProject(true);
    setError("");
    dismissAppMessage();
    try {
      const saved = await desktopApi().moriOperatorSaveProjectProfile(
        {
          projectPath: projectDraft.projectPath,
          displayName: projectDraft.displayName.trim() || projectDraft.projectPath,
          aliases: splitCommaList(projectDraft.aliasesText),
          description: projectDraft.description,
          techStack: projectDraft.techStack,
          defaultBranch: projectDraft.defaultBranch,
          defaultCoreKind: projectDraft.defaultCoreKind || null,
          defaultProviderId: projectDraft.defaultProviderId.trim() || null,
          defaultModelId: projectDraft.defaultModelId.trim() || null,
          defaultAccountId: projectDraft.defaultAccountId.trim() || null,
          defaultAntigravityAccountId: projectDraft.defaultAntigravityAccountId.trim() || null,
          defaultGrokAccountId: projectDraft.defaultGrokAccountId.trim() || null,
          defaultDispatchMode: projectDraft.defaultDispatchMode || null,
          defaultRecommendedAccounts:
            projectDraft.defaultDispatchMode === "recommended"
              ? (projectDraft.defaultRecommendedAccounts ??
                cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY))
              : null,
          defaultBashReviewMode: projectDraft.defaultBashReviewMode || null,
          boundChatIds: splitCommaList(projectDraft.boundChatIdsText),
          useWorktreeForIm: projectDraft.useWorktreeForIm,
        },
        assistantId,
      );
      setProjectDraft(toProjectDraft(saved));
      showSuccess(moriOperatorUiText("已保存项目「{{v0}}」的描述与路由配置。", {v0: saved.displayName}));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProject(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          <UserFacingErrorText error={error} />
        </p>
      ) : null}
      {appMessage ? (
        <AppMessage kind={appMessage.kind} message={appMessage.message} onDismiss={dismissAppMessage} />
      ) : null}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(220px, 0.9fr) minmax(300px, 1.4fr)",
          gap: 14,
          minHeight: 360,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <strong style={{ fontSize: 13 }}>{moriOperatorUiText("已接入项目（")}{snapshot.projects.length}）</strong>
            <SettingsButton
              disabled={savingProject}
              aria-expanded={projectCandidates !== null}
              onClick={() => (projectCandidates ? setProjectCandidates(null) : void openProjectPicker())}
            >
              {projectCandidates ? (
                moriOperatorUiText("取消")
              ) : (
                <>
                  <Plus size={14} /> {moriOperatorUiText("添加项目")}
                </>
              )}
            </SettingsButton>
          </div>
          {projectCandidates ? (
            projectCandidates.length > 0 ? (
              <div style={{ display: "grid", gap: 6 }}>
                <SettingsSelect
                  aria-label={moriOperatorUiText("选择要接入的本地项目")}
                  disabled={savingProject}
                  value={projectToAdd}
                  onChange={(event) => setProjectToAdd(event.target.value)}
                >
                  <option value="">{moriOperatorUiText("选择要接入的本地项目")}</option>
                  {projectCandidates.map((project) => (
                    <option key={project.projectPath} value={project.projectPath}>
                      {project.displayName} ({project.projectPath})
                    </option>
                  ))}
                </SettingsSelect>
                <SettingsButton
                  variant="primary"
                  disabled={savingProject || !projectToAdd}
                  onClick={() => {
                    const project = projectCandidates.find((item) => item.projectPath === projectToAdd);
                    if (project) void setProjectEnabled(project, true);
                  }}
                >
                  {moriOperatorUiText("确认接入")}
                </SettingsButton>
              </div>
            ) : (
              <p className="mori-muted" style={{ fontSize: 12 }}>
                {moriOperatorUiText("当前没有可添加的本地项目。")}
              </p>
            )
          ) : null}
          {snapshot.projects.length === 0 && !projectCandidates ? (
            <p className="mori-muted" style={{ fontSize: 12 }}>
              {moriOperatorUiText("暂无已接入项目。点击「添加项目」选择当前助理可以路由到的代码项目。")}
            </p>
          ) : null}
          {snapshot.projects.map((proj) => {
            const active = selectedProject?.projectPath === proj.projectPath;
            return (
              <button
                key={proj.projectPath}
                type="button"
                disabled={savingProject}
                onClick={() => selectProject(proj)}
                style={{
                  textAlign: "left",
                  padding: "10px 12px",
                  borderRadius: 10,
                  cursor: "pointer",
                  border: active
                    ? "1px solid #3b82f6"
                    : "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                  background: active ? "rgba(59, 130, 246, 0.08)" : "transparent",
                  color: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <strong style={{ fontSize: 13 }}>{proj.displayName}</strong>
                  <small className="mori-muted">
                    {moriOperatorUiText("会话")} {proj.threadCount}
                    {proj.runningThreadCount ? " " + moriOperatorUiText("· 运行中 {{v0}}", {v0: proj.runningThreadCount}) : ""}
                  </small>
                </div>
                <small
                  className="mori-muted"
                  style={{ fontFamily: "monospace", fontSize: 11, wordBreak: "break-all" }}
                >
                  {proj.projectPath}
                </small>
                <small className="mori-muted" style={{ fontSize: 12 }}>
                  {proj.description
                    ? proj.description.slice(0, 72)
                    : moriOperatorUiText("（尚未填写项目描述，建议补充以便第一关准确路由）")}
                </small>
              </button>
            );
          })}
        </div>

        <div
          style={{
            border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
            borderRadius: 10,
            padding: 14,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          {!projectDraft || !selectedProject ? (
            <p className="mori-muted" style={{ fontSize: 13 }}>
              {moriOperatorUiText("选择已接入的项目，编辑项目描述和路由配置。")}
            </p>
          ) : (
            (() => {
              const { defaultCoreKind, defaultProviderId, defaultModelId, defaultAccountId,
                defaultAntigravityAccountId, defaultGrokAccountId, defaultDispatchMode } = projectDraft;
              const fixed = !!(defaultCoreKind || defaultProviderId || defaultModelId || defaultAccountId || defaultAntigravityAccountId || defaultGrokAccountId);
              const projectMode =
                defaultDispatchMode === "recommended"
                  ? "recommended"
                  : defaultDispatchMode === "manual" || fixed
                    ? "fixed"
                    : "inherit";
              const setFixed = (row?: import("../shared/im-operator").OperatorDispatchCandidate) =>
                setProjectDraft(d => d ? { ...d, defaultCoreKind: row?.coreKind ?? "",
                  defaultProviderId: row?.providerId ?? "", defaultModelId: row?.modelId ?? "",
                  defaultAccountId: row?.accountId ?? "", defaultAntigravityAccountId: row?.antigravityAccountId ?? "",
                  defaultGrokAccountId: row?.grokAccountId ?? "" } : d);
              return (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <strong style={{ fontSize: 14 }}>{moriOperatorUiText("编辑项目档案")}</strong>
                    <SettingsButton
                      variant="primary"
                      type="button"
                      disabled={savingProject}
                      onClick={() => void handleSaveProject()}
                    >
                      {savingProject ? <LoaderCircle size={14} className="spinning" /> : <Save size={14} />}
                      <span>{moriOperatorUiText("保存项目描述")}</span>
                    </SettingsButton>
                  </div>
                  <small className="mori-muted" style={{ fontFamily: "monospace", fontSize: 11 }}>
                    {projectDraft.projectPath}
                  </small>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>{moriOperatorUiText("项目显示名")}</span>
                    <SettingsInput
                      value={projectDraft.displayName}
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, displayName: e.target.value } : d))
                      }
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>{moriOperatorUiText("口语别名（逗号分隔，例如：支付中心, billing, 结算）")}</span>
                    <SettingsInput
                      value={projectDraft.aliasesText}
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, aliasesText: e.target.value } : d))
                      }
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>{moriOperatorUiText("项目业务与职责描述（喂给第一关分诊与助理判断路由）")}</span>
                    <SettingsTextarea
                      rows={4}
                      value={projectDraft.description}
                      placeholder={moriOperatorUiText("例如：负责公司核心订单支付、微信/支付宝回调与对账服务，核心入口在 src/payment...")}
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, description: e.target.value } : d))
                      }
                    />
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                      <span>{moriOperatorUiText("技术栈")}</span>
                      <SettingsInput
                        value={projectDraft.techStack}
                        placeholder="TypeScript / Electron / SQLite"
                        onChange={(e) =>
                          setProjectDraft((d) => (d ? { ...d, techStack: e.target.value } : d))
                        }
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                      <span>{moriOperatorUiText("默认分支")}</span>
                      <SettingsInput
                        value={projectDraft.defaultBranch}
                        placeholder="main"
                        onChange={(e) =>
                          setProjectDraft((d) => (d ? { ...d, defaultBranch: e.target.value } : d))
                        }
                      />
                    </label>
                  </div>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>{moriOperatorUiText("强绑定的飞书群 chat_id（逗号分隔）")}</span>
                    <SettingsInput
                      value={projectDraft.boundChatIdsText}
                      placeholder="oc_xxx, oc_yyy"
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, boundChatIdsText: e.target.value } : d))
                      }
                    />
                  </label>

                  <div
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      background: "rgba(128, 128, 128, 0.06)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: 12 }}>
                      {moriOperatorUiText("本项目专属任务 Agent 派发配置（留空则继承「分诊与策略」中的全局预设）")}
                    </strong>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                        <span>{moriOperatorUiText("派发方式")}</span>
                        <SettingsSelect
                          value={projectMode}
                          onChange={(e) => {
                            const next = e.target.value;
                            if (next === "recommended") {
                              setProjectDraft((d) =>
                                d
                                  ? {
                                      ...d,
                                      defaultDispatchMode: "recommended",
                                      defaultRecommendedAccounts:
                                        d.defaultRecommendedAccounts?.providers.length
                                          ? d.defaultRecommendedAccounts
                                          : cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY),
                                      defaultCoreKind: "",
                                      defaultProviderId: "",
                                      defaultModelId: "",
                                      defaultAccountId: "",
                                      defaultAntigravityAccountId: "",
                                      defaultGrokAccountId: "",
                                    }
                                  : d,
                              );
                            } else if (next === "fixed") {
                              setProjectDraft((d) =>
                                d
                                  ? {
                                      ...d,
                                      defaultDispatchMode: "manual",
                                      defaultCoreKind: d.defaultCoreKind || "codex",
                                    }
                                  : d,
                              );
                            } else {
                              setProjectDraft((d) =>
                                d
                                  ? {
                                      ...d,
                                      defaultDispatchMode: "",
                                      defaultRecommendedAccounts: null,
                                      defaultCoreKind: "",
                                      defaultProviderId: "",
                                      defaultModelId: "",
                                      defaultAccountId: "",
                                      defaultAntigravityAccountId: "",
                                      defaultGrokAccountId: "",
                                    }
                                  : d,
                              );
                            }
                          }}
                        >
                          <option value="inherit">{moriOperatorUiText("继承全局配置")}</option>
                          <option value="recommended">{moriOperatorUiText("推荐账号（分层自动选号）")}</option>
                          <option value="fixed">{moriOperatorUiText("手动固定候选")}</option>
                        </SettingsSelect>
                      </label>

                      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                        <span>{moriOperatorUiText("专属执行权限")}</span>
                        <SettingsSelect
                          value={projectDraft.defaultBashReviewMode}
                          onChange={(e) =>
                            setProjectDraft((d) =>
                              d
                                ? { ...d, defaultBashReviewMode: e.target.value as BashReviewMode | "" }
                                : d,
                            )
                          }
                        >
                          <option value="">
                            {moriOperatorUiText("继承全局默认 (")}
                            {snapshot.policy.published.bundle.dispatchDefaults?.bashReviewMode ?? "allow_all"})
                          </option>
                          <option value="allow_all">{moriOperatorUiText("完全访问 (allow_all)")}</option>
                          <option value="auto">{moriOperatorUiText("AI 自动审批 (auto)")}</option>
                          <option value="always">{moriOperatorUiText("每次确认 (always)")}</option>
                        </SettingsSelect>
                      </label>

                    </div>
                    {projectMode === "recommended" && (
                      <RecommendedAccountsEditor
                        value={projectDraft.defaultRecommendedAccounts ?? DEFAULT_RECOMMENDED_ACCOUNT_POLICY}
                        onChange={(next) =>
                          setProjectDraft((d) =>
                            d ? { ...d, defaultDispatchMode: "recommended", defaultRecommendedAccounts: next } : d,
                          )
                        }
                      />
                    )}
                    {projectMode === "fixed" && <DispatchFields snapshot={snapshot} onChange={setFixed} value={{
                      coreKind: defaultCoreKind || (defaultAntigravityAccountId || defaultGrokAccountId ? "acp" :
                        defaultAccountId ? "codex" : snapshot.policy.published.bundle.dispatchDefaults?.coreKind ?? "codex"),
                      ...(defaultProviderId ? { providerId: defaultProviderId } : {}),
                      ...(defaultModelId ? { modelId: defaultModelId } : {}),
                      ...(defaultAccountId ? { accountId: defaultAccountId } : {}),
                      ...(defaultAntigravityAccountId ? { antigravityAccountId: defaultAntigravityAccountId } : {}),
                      ...(defaultGrokAccountId ? { grokAccountId: defaultGrokAccountId } : {}),
                    }}/>}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 12,
                    }}
                  >
                    <span>{moriOperatorUiText("IM 任务卡写入任务使用 Git Worktree 隔离（工作助理自行判断是否隔离）")}</span>
                    <Switch
                      checked={projectDraft.useWorktreeForIm}
                      onCheckedChange={(checked) =>
                        setProjectDraft((d) => (d ? { ...d, useWorktreeForIm: checked } : d))
                      }
                    />
                  </div>

                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <SettingsButton
                      variant="danger"
                      disabled={savingProject}
                      onClick={() => void setProjectEnabled(selectedProject, false)}
                    >
                      {moriOperatorUiText("移除授权")}
                    </SettingsButton>
                  </div>
                </>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}
