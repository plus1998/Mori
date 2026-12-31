import { UserFacingErrorText } from "./UserFacingErrorText";
import { useTranslation } from "react-i18next";
import type { ModelRef } from "../shared/agent-orchestration";
import { formatModelDisplayName } from "../shared/model-id";
import type { ProjectSubagentSettingsView } from "../shared/project-subagent-settings";
import { roleHints } from "./composer-subagent-list";
import "./workspace-project-subagents.css";

export interface WorkspaceProjectSubagentsProps {
  view?: ProjectSubagentSettingsView | undefined;
  mainModel?: ModelRef | undefined;
  issues?: Readonly<Record<string, string>> | undefined;
  error?: string | undefined;
}

/** Selection is separate from the actual subagent run projection. */
export function WorkspaceProjectSubagents({ view, mainModel, issues, error }: WorkspaceProjectSubagentsProps) {
  const { t } = useTranslation();
  const key = "workspaceCards.projectSubagents.";
  if (error && !view) return <p className="workspace-project-subagent-note" role="alert"><UserFacingErrorText error={error} /></p>;
  if (!view) return <p className="workspace-project-subagent-note" role="status">{t(key + "loading")}</p>;
  const enabled = view.roles.filter(role => role.enabled);
  const byId = new Map(view.definitions.map(def => [def.roleId, def]));
  const hints = roleHints(enabled.flatMap(role => {
    const def = byId.get(role.roleId);
    return def ? [{ id: role.roleId, name: def.name, ...(def.description ? { description: def.description } : {}) }] : [];
  }));
  const groups = view.coreKind === "claude" ? [
    { title: t("composer.subagentsClaudeNative"), rows: enabled.filter(role => byId.get(role.roleId)?.source === "claude-native") },
    { title: t("composer.subagentsCustom"), rows: enabled.filter(role => byId.get(role.roleId)?.source !== "claude-native") },
  ] : [{ title: "", rows: enabled }];
  const phase = view.codexApplication?.phase;
  return <div className="workspace-project-subagents">
    {phase && phase !== "applied" && <p className="workspace-project-subagent-note" role={phase === "failed" ? "alert" : "status"}>
      {t(key + phase)}
    </p>}
    {enabled.length ? groups.filter(group => group.rows.length).map(({ title, rows }) => <div key={title}>
      {title && <strong className="workspace-project-subagent-note">{title}</strong>}
      <ul className="workspace-project-subagent-list">
      {rows.map(role => {
        const def = byId.get(role.roleId);
        const name = def?.name ?? t(key + "removed");
        const explicit = role.selection.mode === "explicit" ? role.selection.model : undefined;
        const model = explicit ?? mainModel;
        const modelTitle = model ? formatModelDisplayName(model.modelId) : undefined;
        const modelLabel = explicit
          ? (view.codexLoginChoices?.models.find(item => item.id === explicit.candidateModelId &&
            item.modelId === explicit.modelId)?.displayName || modelTitle)
          : t("composer.subagentsFollowMain");
        const hint = def?.source === "codex-native" ? t("composer.subagentsCodexNative") : hints.get(role.roleId);
        return <li key={role.roleId} className="workspace-project-subagent-row">
          <span className="workspace-project-subagent-name" title={name}>
            {name}{hint && <small>{hint}</small>}
          </span>
          <span className="workspace-project-subagent-model"
            title={role.selection.mode === "explicit" ? model?.modelId : modelTitle}>{modelLabel}</span>
          {issues?.[role.roleId] && <span className="workspace-project-subagent-issue">{issues[role.roleId]}</span>}
        </li>;
      })}
    </ul></div>) : <p className="workspace-project-subagent-note">{t(key + "noSelection")}</p>}
  </div>;
}
