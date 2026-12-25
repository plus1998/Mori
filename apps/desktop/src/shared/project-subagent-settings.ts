import type { CoreKind } from "@eco/runtime/core-runtime";
import type { CodexGatewayReasoningEffort } from "./codex-gateway-reasoning";
import type { AgentTemplate, ModelRef } from "./agent-orchestration";
import type { CodexSubagentReasoningEffort, ProjectSubagentIssue, ProjectSubagentModelRef, ProjectSubagentRole } from "./project-subagent-config";

export interface ProjectSubagentSettingsRequest {
  workspacePath: string;
  coreKind: CoreKind;
  threadId?: string;
  /** Draft preview only. The host always revalidates from the actual run configuration. */
  mainModel?: ModelRef;
}

export interface ProjectSubagentSettingsUpdate extends ProjectSubagentSettingsRequest {
  expectedRevision: number;
  roles: ProjectSubagentRole[];
  /** Explicit user recovery; the host supplies the last verified snapshot. */
  restoreAppliedCodex?: true;
}

export interface ProjectSubagentDefinition {
  roleId: string;
  agentKey: string;
  name: string;
  source?: "mori" | "legacy" | "codex-native" | "claude-native";
  usesLocalCompatibility?: true;
  description?: string;
  prompt?: string;
  templateId: string;
  template?: AgentTemplate;
}

export interface ProjectSubagentCapability {
  canEditModels: boolean;
  canSelectRoles?: boolean;
  canDisableUnavailableRoles?: boolean;
  /** An idle native session can apply changes before its next turn. */
  canEditExistingCodexSession?: boolean;
  /** Native reductions verified for the pinned App Server. */
  canRestrictCodexFeatures?: boolean;
  canDispatch: boolean;
  reason?: string;
}

export interface CodexLoginSubagentModel {
  id: string;
  modelId: string;
  displayName: string;
  defaultReasoningEffort?: CodexSubagentReasoningEffort;
  supportedReasoningEfforts?: CodexSubagentReasoningEffort[];
}

export interface CodexLoginSubagentChoices {
  accountId: string;
  models: CodexLoginSubagentModel[];
}

export interface CodexSubagentApplication {
  phase: "pending" | "applied" | "failed";
  canRestorePrevious: boolean;
}

export interface CodexGatewaySubagentChoice {
  source: "api" | "oauth";
  label: string;
  group: string;
  groupId: string;
  model: ProjectSubagentModelRef;
  /** Only exact endpoint declarations/account metadata, never the same model name from another route. */
  reasoningEfforts?: CodexGatewayReasoningEffort[];
}

export interface ProjectSubagentSettingsView {
  workspacePath: string;
  coreKind: CoreKind;
  threadId?: string;
  revision: number;
  roles: ProjectSubagentRole[];
  definitions: ProjectSubagentDefinition[];
  issues: ProjectSubagentIssue[];
  /** Host-validated candidates for this main model/Harness; empty permits only restoring inheritance. */
  eligibleCandidateIds?: string[];
  /** Title and stable model IDs from this exact authenticated Login account. */
  codexLoginChoices?: CodexLoginSubagentChoices;
  /** Exact host-approved HTTP Responses routes. Separate from native Login. */
  codexGatewayChoices?: CodexGatewaySubagentChoice[];
  /** OAuth connections already authorized by the user, but whose strict catalog has not been loaded. */
  codexGatewayOAuthPending?: Array<{ id: string; name: string }>;
  codexApplication?: CodexSubagentApplication;
  capability: ProjectSubagentCapability;
}

export function projectSubagentRoleId(templateId: string, agentKey: string): string {
  return `${encodeURIComponent(templateId)}/${encodeURIComponent(agentKey)}`;
}

/** No authority or server-side draft is created by previewing. A first send
 * verifies this exact scope and the live model/role references again. */
export interface DraftSubagentSelection {
  draftId: string;
  projectRevision: number;
  binding: string;
  roles: import("./project-subagent-config").ProjectSubagentRole[];
}
