import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { GrokAgentInfo, GrokBuiltinSubagentType } from "../shared/ipc";

export interface GrokAgentsRosterCardBodyProps {
  agents: readonly GrokAgentInfo[];
  builtins: readonly GrokBuiltinSubagentType[];
}

function formatSourceLabel(agent: GrokAgentInfo, t: TFunction): string {
  const scope =
    agent.source === "project"
      ? t("workspaceCards.grokAgents.sourceProject")
      : t("workspaceCards.grokAgents.sourceUser");
  return t("workspaceCards.grokAgents.sourceLayout", {
    scope,
    layout: agent.layout,
  });
}

export function GrokAgentsRosterCardBody({ agents, builtins }: GrokAgentsRosterCardBodyProps) {
  const { t } = useTranslation();

  return (
    <div className="composer-agent-models-card-body is-embedded">
      <div className="composer-agents-list">
        {builtins.map((type) => (
          <div key={`builtin:${type}`} className="composer-mcp-row">
            <div className="composer-mcp-row-main">
              <span className="composer-mcp-row-name">{type}</span>
              <span className="composer-mcp-row-transport">{t("workspaceCards.grokAgents.builtin")}</span>
            </div>
            <span className="composer-mcp-row-status">{t("workspaceCards.grokAgents.readOnly")}</span>
          </div>
        ))}
        {agents.map((agent) => {
          const meta = [
            formatSourceLabel(agent, t),
            agent.model?.trim() || undefined,
            agent.readonly ? t("workspaceCards.grokAgents.readonlyFlag") : undefined,
            agent.isBackground ? t("workspaceCards.grokAgents.backgroundFlag") : undefined,
          ]
            .filter(Boolean)
            .join(" · ");
          const description = agent.description.trim();
          return (
            <div key={`${agent.source}:${agent.layout}:${agent.filePath}`} className="composer-mcp-row">
              <div className="composer-mcp-row-main">
                <span className="composer-mcp-row-name" title={description || agent.filePath}>
                  {agent.name}
                </span>
                <span className="composer-mcp-row-transport" title={agent.filePath}>
                  {meta}
                </span>
                {description ? (
                  <span className="composer-mcp-row-transport workspace-grok-agent-description">
                    {description}
                  </span>
                ) : null}
              </div>
              <span className="composer-mcp-row-status">{t("workspaceCards.grokAgents.readOnly")}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
