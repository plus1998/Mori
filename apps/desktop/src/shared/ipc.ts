import type { CodexGatewayReasoningEffort } from "./codex-gateway-reasoning";
import { isAuxiliaryModelSelection, type AuxiliaryModelSelection } from "./auxiliary-model";
import type {
  ThreadRunProjectionRequestSpan,
  ThreadRunProjectionSnapshot,
} from "./conversation-v2-projection";
import type {
  ChatGptWebImageModelCatalogSnapshot,
  ImageGenerationArtifact,
  ImageGenerationArtifactListRequest,
  ImageGenerationArtifactReadRequest,
  ImageGenerationArtifactReadResult,
  ImageGenerationProfileSaveInput,
  ImageGenerationProfileSnapshot,
  ImageGenerationSettingsSaveInput,
  ImageGenerationSettingsSnapshot,
} from "./image-generation";
import type { IntegrationAvailabilitySnapshot, IntegrationsEnabledSettings } from "./integrations";
import type { McpSettingsSnapshot } from "./mcp";
import type { ThreadRunToolMetadata } from "./thread-run-events";
import type {
  TtsArtifact,
  TtsArtifactListRequest,
  TtsArtifactReadRequest,
  TtsArtifactReadResult,
  TtsProfileSaveInput,
  TtsProfileSnapshot,
  TtsSettingsSaveInput,
  TtsSettingsSnapshot,
} from "./tts";

const ACCOUNT_BROWSER_PROVIDERS = ["codex", "claude", "grok", "antigravity"] as const;
export type AccountBrowserProvider = typeof ACCOUNT_BROWSER_PROVIDERS[number];

export function isAccountBrowserProvider(value: unknown): value is AccountBrowserProvider {
  return ACCOUNT_BROWSER_PROVIDERS.some(provider => provider === value);
}

export const IPC_CHANNELS = {
  imageLibraryList: "image-library:list",
  imageLibraryGet: "image-library:get",
  imageLibraryRead: "image-library:read",
  imageLibraryChangeState: "image-library:change-state",
  imageLibraryExport: "image-library:export",
  imageLibraryChanged: "image-library:changed",
  schedulingList: "scheduling:list",
  schedulingCreate: "scheduling:create",
  schedulingUpdate: "scheduling:update",
  schedulingDelete: "scheduling:delete",
  schedulingRunNow: "scheduling:run-now",
  schedulingPreview: "scheduling:preview",
  schedulingRetryNotification: "scheduling:retry-notification",
  schedulingChanged: "scheduling:changed",
  appMenuCommand: "app:menu-command",
  keyboardShortcutsRecording: "keyboard-shortcuts:recording",
  keyboardShortcutsGet: "keyboard-shortcuts:get",
  keyboardShortcutsSave: "keyboard-shortcuts:save",
  keyboardShortcutsChanged: "keyboard-shortcuts:changed",
  appRendererReady: "app:renderer-ready",
  displayControlGet: "display-control:get",
  displayControlSet: "display-control:set",
  appScreenRecordingAppLabel: "app:screen-recording-app-label",
  appSetThemeSource: "app:set-theme-source",
  appSetWindowTitlebarMode: "app:set-window-titlebar-mode",
  appSetLocale: "app:set-locale",
  appUpdateGetState: "app:update-get-state",
  appUpdateCheck: "app:update-check",
  appUpdateDownload: "app:update-download",
  appUpdateInstall: "app:update-install",
  appUpdateOpenRelease: "app:update-open-release",
  appUpdateStateChanged: "app:update-state-changed",
  appShowThreadCompletionNotification: "app:show-thread-completion-notification",
  appShowThreadApprovalNotification: "app:show-thread-approval-notification",
  appShowThreadClarificationNotification: "app:show-thread-clarification-notification",
  appConsumePendingThreadOpen: "app:consume-pending-thread-open",
  appThreadOpenRequested: "app:thread-open-requested",
  appThreadViewChanged: "app:thread-view-changed",
  appThreadNotificationsDismiss: "app:thread-notifications-dismiss",
  appThreadNotificationDismissed: "app:thread-notification-dismissed",
  coreAvailabilityGet: "core:availability-get",
  clipboardReadText: "clipboard:read-text",
  clipboardReadImage: "clipboard:read-image",
  clipboardWriteImage: "clipboard:write-image",
  grokModelsList: "grok:models-list",
  workspaceOpen: "workspace:open",
  workspaceOpenPath: "workspace:open-path",
  workspaceSyncProjectList: "workspace:sync-project-list",
  workspaceGetProjectNames: "workspace:get-project-names",
  workspaceGetCurrent: "workspace:get-current",
  workspaceGetHomePath: "workspace:get-home-path",
  workspaceGetUserHomePath: "workspace:get-user-home-path",
  workspaceListDirectories: "workspace:list-directories",
  workspaceListEntries: "workspace:list-entries",
  workspaceInspectPath: "workspace:inspect-path",
  workspaceReadFile: "workspace:read-file",
  workspaceWriteFile: "workspace:write-file",
  workspaceInspect: "workspace:inspect",
  workspaceOpenInFileManager: "workspace:open-in-file-manager",
  workspaceOpenFileExternally: "workspace:open-file-externally",
  workspaceOpenContainingFolder: "workspace:open-containing-folder",
  workspaceDeletePath: "workspace:delete-path",
  workspaceGetAssociatedApps: "workspace:get-associated-apps",
  workspaceOpenFileWithApp: "workspace:open-file-with-app",
  workspaceListPackageScripts: "workspace:list-package-scripts",
  workspaceSavePackageScriptArgs: "workspace:save-package-script-args",
  workspaceWatchPackageJson: "workspace:watch-package-json",
  workspacePackageJsonChanged: "workspace:package-json-changed",
  workspaceStartPackageScript: "workspace:start-package-script",
  workspacePackageScriptTerminal: "workspace:package-script-terminal",
  backgroundTerminalList: "background-terminal:list",
  backgroundTerminalStart: "background-terminal:start",
  backgroundTerminalOpen: "background-terminal:open",
  backgroundTerminalStop: "background-terminal:stop",
  startupScriptList: "startup-script:list",
  startupScriptSave: "startup-script:save",
  startupScriptDelete: "startup-script:delete",
  startupScriptStart: "startup-script:start",
  startupScriptChooseDirectory: "startup-script:choose-directory",
  codexBackgroundTerminalList: "codex-background-terminal:list",
  codexBackgroundTerminalTerminate: "codex-background-terminal:terminate",
  codexAppServerProcessList: "codex-app-server:process-list",
  codexAppServerProcessStop: "codex-app-server:process-stop",
  acpProcessList: "acp:process-list",
  acpProcessStop: "acp:process-stop",
  acpObservedSubagentsList: "acp:observed-subagents-list",
  acpObservedSubagentCancel: "acp:observed-subagent-cancel",
  claudeBackgroundTaskList: "claude-background-task:list",
  claudeBackgroundTaskStop: "claude-background-task:stop",
  piBashTaskList: "pi-bash-task:list",
  piBashTaskStop: "pi-bash-task:stop",
  workspacePrepareGit: "workspace:prepare-git",
  modelSettingsGet: "model-settings:get",
  settingsDigest: "settings:digest",
  modelProviderSave: "model-provider:save",
  modelProviderDelete: "model-provider:delete",
  modelProviderListModels: "model-provider:list-models",
  modelProviderTest: "model-provider:test",
  visionModelTest: "vision-model:test",
  visionModelTestCancel: "vision-model:test-cancel",
  grokApiKeysList: "grok-api-keys:list",
  grokQuotaSnapshot: "grok:quota-snapshot",
  grokAccountQueryQuota: "grok-account:query-quota",
  grokQuotaChanged: "grok:quota-changed",
  grokAccountOpenWeb: "grok-account:open-web",
  accountBrowserClearCache: "account-browser:clear-cache",
  antigravityAccountsList: "antigravity:accounts-list",
  antigravityModelsList: "antigravity:models-list",
  antigravityModelsRefresh: "antigravity:models-refresh",
  antigravityThreadModelsList: "antigravity:thread-models-list",
  antigravityThreadModelsRefresh: "antigravity:thread-models-refresh",
  antigravityModelsRefreshed: "antigravity:models-refreshed",
  antigravityThreadThinkingLevels: "antigravity:thread-thinking-levels",
  antigravityAgentsList: "antigravity:agents-list",
  antigravityManagedAgentsGet: "antigravity:managed-agents-get",
  antigravityManagedAgentApply: "antigravity:managed-agent-apply",
  antigravityQuotaQuery: "antigravity:quota-query",
  antigravityQuotaChanged: "antigravity:quota-changed",
  antigravityAccountsWake: "antigravity:wake",
  antigravityAccountsWakeBatchesList: "antigravity:wake-batches:list",
  antigravityAccountsWakeBatchesSave: "antigravity:wake-batches:save",
  antigravityAccountsWakeBatchesRemove: "antigravity:wake-batches:remove",
  antigravityAccountsWakeBatchesRun: "antigravity:wake-batches:run",
  antigravityAccountsGetWakeModel: "antigravity:wake-model:get",
  antigravityAccountsSetWakeModel: "antigravity:wake-model:set",
  antigravityCachedWakeModelsList: "antigravity:wake-models-cached:list",
  antigravityAccountSave: "antigravity:account-save",
  antigravityAccountDetails: "antigravity:account-details",
  antigravityAccountDelete: "antigravity:account-delete",
  antigravityOpenWeb: "antigravity:open-web",
  antigravityRefreshWebSession: "antigravity:refresh-web-session",
  antigravityWebSessionChanged: "antigravity:web-session-changed",
  antigravityClearWeb: "antigravity:clear-web",
  antigravityLoginStart: "antigravity:login-start",
  antigravityLoginStatus: "antigravity:login-status",
  antigravityLoginSubmit: "antigravity:login-submit",
  antigravityLoginCancel: "antigravity:login-cancel",
  antigravityLogout: "antigravity:logout",
  antigravityTerminalsList: "antigravity:terminals-list",
  antigravityOpenTerminal: "antigravity:open-terminal",
  antigravityBuildTerminalCommand: "antigravity:build-terminal-command",
  codexOpenTerminal: "codex:open-terminal",
  codexBuildTerminalCommand: "codex:build-terminal-command",
  grokOpenTerminal: "grok-account:open-terminal",
  grokBuildTerminalCommand: "grok-account:build-terminal-command",
  grokOAuthLogin: "grok-oauth:login",
  grokExternalLoginStart: "grok-oauth:external-start",
  grokExternalLoginStatus: "grok-oauth:external-status",
  grokExternalLoginCancel: "grok-oauth:external-cancel",
  grokApiKeySave: "grok-api-keys:save",
  grokApiKeyDelete: "grok-api-keys:delete",
  grokApiKeySetEnabled: "grok-api-keys:set-enabled",
  grokApiKeysImport: "grok-api-keys:import",
  chatGptSubscriptionAccountsList: "chatgpt-subscription:accounts-list",
  chatGptSubscriptionAccountModelsList: "chatgpt-subscription:account-models-list",
  accountUsageHistory: "account-usage:history",
  projectSearchTerms: "workspace:project-search-terms",
  usageOverview: "usage:overview",
  chatGptSubscriptionAccountCreate: "chatgpt-subscription:account-create",
  chatGptSubscriptionAccountDelete: "chatgpt-subscription:account-delete",
  chatGptSubscriptionAccountLogin: "chatgpt-subscription:account-login",
  chatGptSubscriptionAccountCancelLogin: "chatgpt-subscription:account-cancel-login",
  chatGptSubscriptionAccountAuthorizationUrl: "chatgpt-subscription:account-authorization-url",
  chatGptSubscriptionAccountSetEnabled: "chatgpt-subscription:account-set-enabled",
  chatGptSubscriptionAccountResetAvailability: "chatgpt-subscription:account-reset-availability",
  chatGptSubscriptionAccountSetProxy: "chatgpt-subscription:account-set-proxy",
  chatGptSubscriptionAccountTest: "chatgpt-subscription:account-test",
  chatGptModelCatalogGet: "chatgpt-model-catalog:get",
  chatGptModelCatalogRefresh: "chatgpt-model-catalog:refresh",
  chatGptModelCatalogAdd: "chatgpt-model-catalog:add",
  chatGptModelCatalogRemove: "chatgpt-model-catalog:remove",
  claudeLoginList: "claude-login:list",
  claudeLoginDetails: "claude-login:details",
  claudeLoginResult: "claude-login:result",
  claudeLoginAction: "claude-login:action",
  openAIAccountsList: "openai-accounts:list",
  openAIAccountsSharingGet: "openai-accounts:sharing:get",
  openAIAccountsSharingSave: "openai-accounts:sharing:save",
  openAIAccountsSharingConnect: "openai-accounts:sharing:connect",
  openAIAccountsCreate: "openai-accounts:create",
  openAIAccountsDelete: "openai-accounts:delete",
  openAIAccountsStartLogin: "openai-accounts:start-login",
  openAIAccountsSubmitLoginCallback: "openai-accounts:submit-login-callback",
  openAIAccountsCancelLogin: "openai-accounts:cancel-login",
  openAIAccountsSetAuthJson: "openai-accounts:set-auth-json",
  openAIAccountsUltrafastModels: "openai-accounts:ultrafast-models",
  openAIAccountsQueryQuota: "openai-accounts:query-quota",
  openAIAccountsRefreshMetadata: "openai-accounts:refresh-metadata",
  openAIAccountsWake: "openai-accounts:wake",
  openAIAccountsWakeBatchesList: "openai-accounts:wake-batches:list",
  openAIAccountsWakeBatchesSave: "openai-accounts:wake-batches:save",
  openAIAccountsWakeBatchesRemove: "openai-accounts:wake-batches:remove",
  openAIAccountsWakeBatchesRun: "openai-accounts:wake-batches:run",
  openAIAccountsGetWakeModel: "openai-accounts:wake-model:get",
  openAIAccountsSetWakeModel: "openai-accounts:wake-model:set",
  openAIAccountsGetCodexDesktopSync: "openai-accounts:codex-desktop-sync:get",
  openAIAccountsSetCodexDesktopAccount: "openai-accounts:codex-desktop-sync:set",
  openAIAccountsRestoreCodexDesktopBackup: "openai-accounts:codex-desktop-sync:restore-backup",
  openAIAccountsRestartCodexDesktop: "openai-accounts:codex-desktop:restart",
  openAIAccountsResetQuota: "openai-accounts:reset-quota",
  openAIAccountsImageEnabled: "openai-accounts:image-enabled",
  openAIAccountsImageQuota: "openai-accounts:image-quota",
  openAIAccountsUpdate: "openai-accounts:update",
  openAIAccountsGetAuthJson: "openai-accounts:get-auth-json",
  openAIAccountsGetDetails: "openai-accounts:get-details",
  openAIAccountsImport: "openai-accounts:import",
  openAIAccountsChanged: "openai-accounts:changed",
  openAIAccountsOpenChatGPT: "openai-accounts:open-chatgpt",
  openAIAccountsOpenAssistant: "openai-accounts:open-assistant",
  openAIAccountsAssistantState: "openai-accounts:assistant-state",
  openAIAccountsAssistantAction: "openai-accounts:assistant-action",
  openAIAccountsWebLoginResult: "openai-accounts:web-login-result",
  agentTemplateList: "agent-template:list",
  agentTemplateSave: "agent-template:save",
  agentTemplateDelete: "agent-template:delete",
  agentTemplateExport: "agent-template:export",
  agentTemplateImport: "agent-template:import",
  mainAgentPromptSave: "main-agent-prompt:save",
  mainAgentPromptDelete: "main-agent-prompt:delete",
  threadStart: "thread:start",
  threadUpdateRuntimeConfig: "thread:update-runtime-config",
  threadSwitchHarness: "thread:switch-harness",
  composerReferencesSearch: "composer-references:search",
  threadList: "thread:list",
  threadListInitial: "thread:list-initial",
  threadListMore: "thread:list-more",
  threadGet: "thread:get",
  threadReadFile: "thread:read-file",
  threadListDirectory: "thread:list-directory",
  threadWechatFollow: "thread:wechat-follow",
  projectTodoList: "project-todo:list",
  projectTodoQuery: "project-todo:query",
  projectTodoGet: "project-todo:get",
  projectTodoImageRead: "project-todo:image-read",
  projectTodoChanged: "project-todo:changed",
  projectTodoSave: "project-todo:save",
  projectTodoCompose: "project-todo:compose",
  projectTodoTrash: "project-todo:trash",
  composerDraftGet: "composer-draft:get",
  composerDraftListLanding: "composer-draft:list-landing",
  composerDraftSave: "composer-draft:save",
  composerDraftDelete: "composer-draft:delete",
  promptImageStage: "prompt-image:stage",
  promptImageRelease: "prompt-image:release",
  promptImageUploadBegin: "prompt-image:upload-begin",
  promptImageUploadChunk: "prompt-image:upload-chunk",
  promptImageUploadFinish: "prompt-image:upload-finish",
  promptImageReadChunk: "prompt-image:read-chunk",
  composerFileUploadBegin: "composer-file:upload-begin",
  composerFileUploadChunk: "composer-file:upload-chunk",
  composerFileUploadFinish: "composer-file:upload-finish",
  threadSessionBootstrap: "thread:session-bootstrap",
  conversationFeedWindow: "conversation:feed-window",
  conversationFeedSubscribe: "conversation:feed-subscribe",
  conversationCapabilities: "conversation:capabilities",
  conversationBootstrap: "conversation:bootstrap",
  conversationProjection: "conversation:projection",
  conversationMessagesPage: "conversation:messages-page",
  conversationDetailsPage: "conversation:details-page",
  conversationSubagentPage: "conversation:subagent-page",
  conversationSubagentTextChunk: "conversation:subagent-text-chunk",
  conversationToolsPage: "conversation:tools-page",
  conversationSync: "conversation:sync",
  conversationHead: "conversation:head",
  conversationMessageGet: "conversation:message-get",
  conversationRunGet: "conversation:run-get",
  conversationDetailGet: "conversation:detail-get",
  conversationSendMessage: "conversation:send-message",
  threadUserMessageEditGet: "thread:user-message-edit-get",
  threadRewriteFromMessage: "thread:rewrite-from-message",
  threadForkFromMessage: "thread:fork-from-message",
  threadRetryFromMessage: "thread:retry-from-message",
  threadDelete: "thread:delete",
  threadRegenerateTitle: "thread:regenerate-title",
  threadCancel: "thread:cancel",
  threadRollbackTo: "thread:rollback-to",
  threadGetAppliedDiff: "thread:get-applied-diff",
  threadRevertAppliedDiff: "thread:revert-applied-diff",
  threadApprovePlan: "thread:approve-plan",
  multiAgentsSnapshot: "multi-agents:snapshot",
  multiAgentsSave: "multi-agents:save",
  multiAgentsDelete: "multi-agents:delete",
  multiAgentsControl: "multi-agents:control",
  sessionMessagingGetControl: "session-messaging:get-control",
  sessionMessagingSetMuted: "session-messaging:set-muted",
  sessionMessagingResetCircuit: "session-messaging:reset-circuit",
  sessionMessagingListForThread: "session-messaging:list-for-thread",
  sessionMessagingChanged: "session-messaging:changed",
  threadDismissPlan: "thread:dismiss-plan",
  threadPlanExecutions: "thread:plan-executions",
  threadFollowUpEnqueue: "thread:follow-up-enqueue",
  threadFollowUpEscalate: "thread:follow-up-escalate",
  threadFollowUpEditing: "thread:follow-up-editing",
  threadFollowUpQueuePaused: "thread:follow-up-queue-paused",
  threadFollowUpUpdate: "thread:follow-up-update",
  threadFollowUpReorder: "thread:follow-up-reorder",
  threadFollowUpList: "thread:follow-up-list",
  threadFollowUpCancel: "thread:follow-up-cancel",
  threadFollowUpToTodo: "thread:follow-up-to-todo",
  threadFollowUpMerge: "thread:follow-up-merge",
  threadFollowUpSplit: "thread:follow-up-split",
  threadGetPendingPlan: "thread:get-pending-plan",
  threadGetApprovedPlan: "thread:get-approved-plan",
  clarificationGetPending: "clarification:get-pending",
  clarificationSubmit: "clarification:submit",
  clarificationDismiss: "clarification:dismiss",
  bashApprovalGetPending: "bash-approval:get-pending",
  bashApprovalListPending: "bash-approval:list-pending",
  bashApprovalResolve: "bash-approval:resolve",
  threadEventsSubscribe: "thread-events:subscribe",
  approvalResolve: "approval:resolve",
  modelProfilesList: "model-profiles:list",
  modelProfileSave: "model-profile:save",
  conformanceRun: "conformance:run",
  worktreeApply: "worktree:apply",
  worktreeGetStatus: "worktree:get-status",
  worktreeConfirmMerged: "worktree:confirm-merged",
  worktreeCleanup: "worktree:cleanup",
  worktreeSelectLocation: "worktree:select-location",
  threadSidebarInitialize: "thread:sidebar-initialize",
  threadSidebarSet: "thread:sidebar-set",
  threadSidebarChanged: "thread:sidebar-changed",
  worktreeBranchCreate: "worktree:branch-create",
  worktreeSettingsGet: "worktree:settings-get",
  worktreeSettingsSave: "worktree:settings-save",
  worktreeManagedList: "worktree:managed-list",
  worktreeManagedArchive: "worktree:managed-archive",
  worktreeManagedRestore: "worktree:managed-restore",
  worktreeManagedDeleteArchived: "worktree:managed-delete-archived",
  worktreeManagedCleanArtifacts: "worktree:managed-clean-artifacts",
  worktreeManagedCleanup: "worktree:managed-cleanup",
  worktreeManagedForceReview: "worktree:managed-force-review",
  worktreeManagedForceDelete: "worktree:managed-force-delete",
  worktreeManagedForget: "worktree:managed-forget",
  worktreeManagedDiscardMissing: "worktree:managed-discard-missing",
  worktreeManagedConfirmMerged: "worktree:managed-confirm-merged",
  terminalList: "terminal:list",
  terminalSpawn: "terminal:spawn",
  projectTerminalSettingsGet: "project-terminal-settings:get",
  projectTerminalSettingsSave: "project-terminal-settings:save",
  terminalInput: "terminal:input",
  terminalResize: "terminal:resize",
  terminalKill: "terminal:kill",
  terminalEvent: "terminal:event",
  mcpSettingsGet: "mcp-settings:get",
  mcpServerSave: "mcp-server:save",
  mcpServerDelete: "mcp-server:delete",
  mcpServerCheck: "mcp-server:check",
  mcpServerCheckCancel: "mcp-server:check-cancel",
  mcpServerCheckProgress: "mcp-server:check-progress",
  skillsList: "skills:list",
  skillsLinkAgents: "skills:link-agents",
  skillsUninstall: "skills:uninstall",
  skillsCatalogLeaderboard: "skills:catalog-leaderboard",
  skillsCatalogSearch: "skills:catalog-search",
  skillsCatalogInstall: "skills:catalog-install",
  grokAgentsList: "grok-agents:list",
  projectSkillsSettingsGet: "project-skills-settings:get",
  projectSkillsSettingsSave: "project-skills-settings:save",
  projectMcpSettingsGet: "project-mcp-settings:get",
  projectMcpSettingsSave: "project-mcp-settings:save",
  projectIntegrationsSettingsGet: "project-integrations-settings:get",
  projectIntegrationsSettingsSave: "project-integrations-settings:save",
  projectOrchestrationSettingsGet: "project-orchestration-settings:get",
  projectOrchestrationSettingsSave: "project-orchestration-settings:save",
  moriSubagentRoleList: "mori-subagent-role:list",
  moriSubagentRoleSave: "mori-subagent-role:save",
  moriSubagentRoleDelete: "mori-subagent-role:delete",
  projectSubagentSettingsGet: "project-subagent-settings:get",
  projectSubagentSettingsSave: "project-subagent-settings:save",
  threadSubagentSettingsGet: "thread:subagent-settings-get",
  threadSubagentSettingsSave: "thread:subagent-settings-save",
  threadSubagentDraft: "thread:subagent-draft",
  workflowSettingsGet: "workflow-settings:get",
  workflowSettingsSave: "workflow-settings:save",
  composerPredictionGet: "composer-prediction:get",
  composerPredictionUpdated: "composer-prediction:updated",
  composerPredictionCancel: "composer-prediction:cancel",
  integratedWebSearchSettingsGet: "integrated-web-search-settings:get",
  integratedWebSearchSettingsSave: "integrated-web-search-settings:save",
  integratedWebSearchTest: "integrated-web-search:test",
  tailscaleControl: "tailscale:control",
  centerServerSettingsGet: "center-server-settings:get",
  supabaseDeploymentGet: "supabase-deployment:get",
  supabaseSelfHostContext: "supabase-deployment:self-host-context",
  supabaseDeploymentAuthorize: "supabase-deployment:authorize",
  supabaseDeploymentForget: "supabase-deployment:forget",
  supabaseDeploymentInspect: "supabase-deployment:inspect",
  supabaseDeploymentRun: "supabase-deployment:run",
  supabaseDeploymentConnection: "supabase-deployment:connection",
  supabaseDeploymentChanged: "supabase-deployment:changed",
  centerServerSettingsSave: "center-server-settings:save",
  centerServerRegisterDesktop: "center-server:register-desktop",
  centerServerSignUp: "center-server:sign-up",
  centerServerSignIn: "center-server:sign-in",
  centerServerCreatePairing: "center-server:create-pairing",
  centerServerBuildConnectQr: "center-server:build-connect-qr",
  centerServerListBindings: "center-server:list-bindings",
  centerServerListPresence: "center-server:list-presence",
  centerServerRevokeBinding: "center-server:revoke-binding",
  centerServerConnect: "center-server:connect",
  centerServerDisconnect: "center-server:disconnect",
  centerServerRemoveConnection: "center-server:remove-connection",
  centerServerTestConnection: "center-server:test-connection",
  centerServerStatusChanged: "center-server:status-changed",
  centerServerVaultStatusGet: "center-server:vault-status-get",
  centerServerSyncConfig: "center-server:sync-config",
  centerServerSyncConfigDomain: "center-server:sync-config-domain",
  centerServerGetSyncStatus: "center-server:get-sync-status",
  centerServerDiagnoseVaultCredentials: "center-server:diagnose-vault-credentials",
  centerServerUnlockVaultWithPassword: "center-server:unlock-vault-with-password",
  centerServerWrapVaultWithPassword: "center-server:wrap-vault-with-password",
  centerServerRequestVaultClaim: "center-server:request-vault-claim",
  centerServerListPendingVaultClaims: "center-server:list-pending-vault-claims",
  centerServerApproveVaultClaim: "center-server:approve-vault-claim",
  centerServerSubmitVaultClaimCode: "center-server:submit-vault-claim-code",
  centerServerCancelVaultClaim: "center-server:cancel-vault-claim",
  billingRefreshPricing: "billing:refresh-pricing",
  billingRoutePricing: "billing:route-pricing",
  billingRouteCapabilities: "billing:route-capabilities",
  billingModelsDevList: "billing:models-dev-list",
  candidateModelList: "candidate-model:list",
  candidateModelReferences: "candidate-model:references",
  candidateModelTest: "candidate-model:test",
  mediaCandidatesList: "candidate-model:list-media",
  candidateModelSave: "candidate-model:save",
  candidateModelDelete: "candidate-model:delete",
  candidateModelReorder: "candidate-model:reorder",
  candidateModelBulkImport: "candidate-model:bulk-import",
  quotaPoolsRead: "quota-pools:read",
  quotaPoolsSetMember: "quota-pools:set-member",
  quotaPoolsChanged: "quota-pools:changed",
  quotaPoolsMobileSnapshot: "quota-pools:mobile-snapshot",
  quotaPoolsMobileSetMember: "quota-pools:mobile-set-member",
  codexModelCatalogGet: "codex-model-catalog:get",
  codexModelCatalogRefresh: "codex-model-catalog:refresh",
  codexModelCatalogAdd: "codex-model-catalog:add",
  codexModelCatalogRemove: "codex-model-catalog:remove",
  gitGetStatus: "git:get-status",
  gitGetWorkspaceDiff: "git:get-workspace-diff",
  gitGetWorkspaceFileDiff: "git:get-workspace-file-diff",
  gitDiffChanged: "git:diff-changed",
  gitStatusChanged: "git:status-changed",
  gitDiscardWorkspaceChanges: "git:discard-workspace-changes",
  gitListCommits: "git:list-commits",
  gitGetCommitDetail: "git:get-commit-detail",
  gitCheckoutBranch: "git:checkout-branch",
  gitCreateBranch: "git:create-branch",
  gitGenerateCommitMessage: "git:generate-commit-message",
  gitGenerateCommitMessageDelta: "git:generate-commit-message-delta",
  gitCancelCommitMessage: "git:cancel-commit-message",
  gitListCommitModelOptions: "git:list-commit-model-options",
  approvalListModelOptions: "approval:list-model-options",
  gitSaveCommitModelPreference: "git:save-commit-model-preference",
  gitCommit: "git:commit",
  gitPush: "git:push",
  gitFetch: "git:fetch",
  gitPull: "git:pull",
  gitRemoteFetched: "git:remote-fetched",
  gitSettingsGet: "git-settings:get",
  gitSettingsSave: "git-settings:save",
  personalizationSettingsGet: "personalization-settings:get",
  personalizationSettingsSave: "personalization-settings:save",
  asrSettingsGet: "asr-settings:get",
  asrSettingsSave: "asr-settings:save",
  asrProfilesList: "asr-profiles:list",
  asrProfileSave: "asr-profile:save",
  asrProfileDelete: "asr-profile:delete",
  asrProfileActivate: "asr-profile:activate",
  asrInputDeviceSave: "asr-input-device:save",
  asrTranscribe: "asr:transcribe",
  asrTranscribeCancel: "asr:transcribe-cancel",
  asrSettingsGetStatus: "asr-settings:get-status",
  asrSettingsGetClientConfig: "asr-settings:get-client-config",
  storageGetUsage: "storage:get-usage",
  storageCleanup: "storage:cleanup",
  storageCleanupProgress: "storage:cleanup-progress",
  storageGetCleanupProgress: "storage:get-cleanup-progress",
  browserSettingsGet: "browser-settings:get",
  browserSettingsSave: "browser-settings:save",
  cloakBrowserGetStatus: "cloakbrowser:get-status",
  cloakBrowserStatusChanged: "cloakbrowser:status-changed",
  cloakBrowserInstall: "cloakbrowser:install",
  cloakBrowserCancelInstall: "cloakbrowser:cancel-install",
  cloakBrowserUninstall: "cloakbrowser:uninstall",
  cloakBrowserSetGlobalLicenseKey: "cloakbrowser:set-global-license-key",
  cloakBrowserSetCustomBinaryPath: "cloakbrowser:set-custom-binary-path",
  accountWebBrowserGetPreferences: "account-web-browser:get-preferences",
  accountWebBrowserSetPreference: "account-web-browser:set-preference",
  accountWebBrowserSetAccountLicenseKey: "account-web-browser:set-account-license-key",
  accountWebBrowserSetAccountBuild: "account-web-browser:set-account-build",
  accountWebBrowserGetProfileVersion: "account-web-browser:get-profile-version",
  accountWebBrowserBackupAndResetProfile: "account-web-browser:backup-and-reset-profile",
  computerUseSettingsGet: "computer-use-settings:get",
  computerUseSettingsSave: "computer-use-settings:save",
  computerUseDoctor: "computer-use:doctor",
  computerUsePermissionStatus: "computer-use:permission-status",
  computerUseCuaStatus: "computer-use:cua-status",
  computerUseCuaDownload: "computer-use:cua-download",
  computerUseCuaDownloadProgress: "computer-use:cua-download-progress",
  computerUseCuaReveal: "computer-use:cua-reveal",
  computerUseCuaDragStart: "computer-use:cua-drag-start",
  computerUseCuaFloatingOpen: "computer-use:cua-floating-open",
  webChatListGet: "web-chat-list:get",
  webChatListSave: "web-chat-list:save",
  sshBookmarksGet: "ssh-bookmarks:get",
  sshBookmarksSave: "ssh-bookmarks:save",
  sshBookmarksDelete: "ssh-bookmarks:delete",
  sshBookmarksConnect: "ssh-bookmarks:connect",
  sshBookmarksGetDefaultKeyPath: "ssh-bookmarks:get-default-key-path",
  notificationSettingsGet: "notification-settings:get",
  notificationSettingsSave: "notification-settings:save",
  browserOpen: "browser:open",
  browserNavigate: "browser:navigate",
  browserFocus: "browser:focus",
  browserClose: "browser:close",
  browserSetWindowed: "browser:set-windowed",
  browserWindowAction: "browser:window-action",
  browserSetUiScope: "browser:set-ui-scope",
  browserGoBack: "browser:go-back",
  browserGoForward: "browser:go-forward",
  browserReload: "browser:reload",
  browserSetViewport: "browser:set-viewport",
  browserRegisterGuest: "browser:register-guest",
  browserSetVisible: "browser:set-visible",
  browserGetState: "browser:get-state",
  browserAgentProcessesList: "browser:agent-processes-list",
  browserAgentProcessStop: "browser:agent-process-stop",
  /** Dev-only: mint thread-scoped browser CDP for smoke/probe scripts. */
  browserDevPrepareAgentCdp: "browser:dev-prepare-agent-cdp",
  browserOpenExternal: "browser:open-external",
  browserCaptureScreenshot: "browser:capture-screenshot",
  browserDownloadAction: "browser:download-action",
  browserCaptureSelection: "browser:capture-selection",
  browserCancelSelection: "browser:cancel-selection",
  browserReadSelection: "browser:read-selection",
  browserRevealSelection: "browser:reveal-selection",
  browserStateChanged: "browser:state-changed",
  /** Agent operating the built-in browser (rainbow edge / synthetic cursor). */
  browserAgentPresence: "browser:agent-presence",
  integrationAvailabilityGet: "integration-availability:get",
  imageGenerationSettingsGet: "image-generation-settings:get",
  imageGenerationWebModelsGet: "image-generation-web-models:get",
  imageGenerationWebModelsRefresh: "image-generation-web-models:refresh",
  imageGenerationSettingsSave: "image-generation-settings:save",
  imageGenerationSourceSelect: "image-generation-source:select",
  imageGenerationProfileSave: "image-generation-profile:save",
  imageGenerationProfileDelete: "image-generation-profile:delete",
  imageGenerationProfileActivate: "image-generation-profile:activate",
  imageGenerationCreate: "image-generation:create",
  imageGenerationPickInputs: "image-generation:pick-inputs",
  imageGenerationArtifactsList: "image-generation-artifacts:list",
  imageGenerationArtifactRead: "image-generation-artifact:read",
  imageGenerationArtifactReveal: "image-generation-artifact:reveal",
  imageGenerationArtifactChanged: "image-generation-artifact:changed",
  ttsReadAloudStatus: "tts-read-aloud:status",
  ttsReadAloudSettingsGet: "tts-read-aloud:settings:get",
  ttsReadAloudSettingsSave: "tts-read-aloud:settings:save",
  ttsReadAloudStart: "tts-read-aloud:start",
  ttsReadAloudSegment: "tts-read-aloud:segment",
  ttsReadAloudRead: "tts-read-aloud:read",
  ttsReadAloudCancel: "tts-read-aloud:cancel",
  videoSettingsGet: "video-settings:get",
  videoSettingsSave: "video-settings:save",
  videoApprovalImage: "video-generation:approval-image",
  videoReview: "video-generation:review",
  videoReviewDiscard: "video-generation:discard-review",
  videoCreate: "video-generation:create",
  videoResume: "video-generation:resume",
  videoPending: "video-generation:pending",
  ttsSettingsGet: "tts-settings:get",
  ttsSettingsSave: "tts-settings:save",
  ttsProfileSave: "tts-profile:save",
  ttsProfileDelete: "tts-profile:delete",
  ttsProfileActivate: "tts-profile:activate",
  ttsCreate: "tts:create",
  ttsArtifactsList: "tts-artifacts:list",
  ttsArtifactRead: "tts-artifact:read",
  ttsArtifactReveal: "tts-artifact:reveal",
  ttsArtifactChanged: "tts-artifact:changed",
  imageViewRead: "image-view:read",
  imageRevealInFolder: "image:reveal-in-folder",
  imageDisplayArtifactsList: "image-display-artifacts:list",
  imageDisplayArtifactDelete: "image-display-artifact:delete",
  imageDisplayArtifactDeleted: "image-display-artifact:deleted",
  imageDisplayRead: "image-display:read",
  imageDisplayArtifactChanged: "image-display-artifact:changed",
  htmlHostArtifactsList: "html-host-artifacts:list",
  fileShare: "file-share:local",
  fileShareChanged: "file-share:changed",
  conversationShare: "conversation:share",
  htmlHostArtifactChanged: "html-host-artifact:changed",
  centerServerHtmlHostingRefresh: "center-server:html-hosting-refresh",
  appEcoDeepLinkOpen: "app:eco-deep-link-open",
} as const;

export const APP_MENU_COMMANDS = [
  "open-mori", "open-scheduling", "open-image-library", "open-todos", "open-codex-quota-pool", "open-search", "open-settings",
  "new-chat", "open-folder", "check-for-updates", "toggle-sidebar", "toggle-bottom-panel",
  "toggle-work-panel", "toggle-review-panel", "toggle-file-tree", "toggle-browser",
] as const;
export type AppMenuCommand = (typeof APP_MENU_COMMANDS)[number];

export type {
  CenterServerAccountAuthResult,
  CenterServerAccountView,
  CenterServerApproveVaultClaimResult,
  CenterServerConnectionState,
  CenterServerConnectionStatus,
  CenterServerCreatePairingResult,
  CenterServerDeviceBindingView,
  CenterServerDevicePresenceView,
  CenterServerDeviceView,
  CenterServerRegisterDesktopRequest,
  CenterServerRegisterDesktopResult,
  CenterServerRemoveConnectionOptions,
  CenterServerRemoveConnectionResult,
  CenterServerRequestVaultClaimResult,
  CenterServerSettingsInput,
  CenterServerSettingsSnapshot,
  CenterServerSettingsView,
  CenterServerSignInRequest,
  CenterServerSignUpRequest,
  CenterServerSubmitVaultClaimCodeResult,
  CenterServerSyncConfigResult,
  CenterServerSyncDomain,
  CenterServerSyncDomainResult,
  CenterServerSyncStatusSnapshot,
  CenterServerTestConnectionRequest,
  CenterServerTestConnectionResult,
  CenterServerVaultClaimView,
  CenterServerVaultStatus,
  CenterServerVaultSyncState,
  EcoConnectDeepLink,
} from "./center-server";

export { parseEcoConnectDeepLink } from "./center-server";

export interface AntigravityAccountProfileFields {
  email: boolean;
  password: boolean;
  twoFactorSecret: boolean;
}

export interface AntigravityAccountInput {
  id?: string;
  name: string;
  proxyMode: import("./openai-account").OpenAIAccountProxyMode;
  proxyUrl?: string;
  email?: string;
  password?: string;
  twoFactorSecret?: string;
}

export interface AntigravityAccount {
  id: string;
  name: string;
  proxyMode: import("./openai-account").OpenAIAccountProxyMode;
  proxyUrl?: string;
  email?: string;
  hasProfileData?: boolean;
  profileFields?: AntigravityAccountProfileFields;
  connected: boolean;
  loginGeneration?: string;
  quota?: AntigravityAccountQuota;
}

export interface AntigravityAccountDetails {
  id: string;
  name: string;
  proxyMode: import("./openai-account").OpenAIAccountProxyMode;
  proxyUrl?: string;
  email?: string;
  password?: string;
  twoFactorSecret?: string;
}

export interface AntigravityAccountView extends AntigravityAccount {
  /** Unset until this account's Gemini Web session has been observed. */
  webHasSession?: boolean;
}

export type AntigravityLoginMode = "cloakbrowser" | "code" | "refresh-token";

export type AntigravityLoginStatus =
  | { state: "idle" | "connected" | "cancelled" }
  | { state: "pending"; authorizationUrl?: string }
  | { state: "failed"; message: string };

export type ExternalTerminalId =
  | "terminal"
  | "iterm"
  | "ghostty"
  | "wezterm"
  | "kitty"
  | "alacritty";

export interface ExternalTerminalApp {
  id: ExternalTerminalId;
  name: string;
}

export interface AccountTerminalLaunchRequest {
  accountId: string;
  workspacePath: string;
  terminalId: ExternalTerminalId;
}

export interface AntigravityTerminalLaunchResult {
  usesMoriProxyBridge: boolean;
}

export interface AntigravityTerminalCommandResult {
  command: string;
  usesMoriProxyBridge: boolean;
}

export type GrokTerminalLaunchResult = AntigravityTerminalLaunchResult;
export type GrokTerminalCommandResult = AntigravityTerminalCommandResult;

export interface CoreAvailabilitySnapshot {
  antigravity?: { available: boolean; version?: string };
  claude: { available: true; version?: string };
  codex: { available: boolean; reason?: string; version?: string };
  pi: { available: boolean; reason?: string; version?: string };
  grok: { available: boolean; reason?: string; version?: string };
}

export type GrokExternalLoginStatus =
  | { state: "pending"; url?: string }
  | { state: "connected"; account: GrokApiKeyView }
  | { state: "failed"; message: string }
  | { state: "cancelled" };

export interface GrokModelOption {
  id: string;
  displayName: string;
  current: boolean;
  default: boolean;
}

export type AntigravityModelOption = import("./acp-model-vendor").AcpModelOption & {
  apiPricing?: import("./antigravity-api-pricing").AntigravityApiPricing;
};

export interface AntigravityModelCatalog {
  models: AntigravityModelOption[];
  modelId?: string;
  thinkingLevels: { value: string; label: string }[];
  currentThinkingLevel?: string;
}

export interface AntigravityQuotaCountedBucket {
  id: string;
  group: string;
  name: string;
  window: string;
  remainingAmount: number;
  resetAt?: number;
}

export interface AntigravityQuotaUnavailableBucket {
  id: string;
  group: string;
  name: string;
  window: string;
  resetAt?: number;
}

export interface AntigravityAccountQuota {
  fetchedAt: number;
  windows: {
    id: string;
    group: string;
    name: string;
    window: string;
    remainingFraction: number;
    resetAt?: number;
  }[];
  /** AGY 1.5.29+ count-based buckets (`remaining_amount` / `<N> remaining`) without a percentage fraction. */
  countedBuckets?: AntigravityQuotaCountedBucket[];
  /** AGY 1.5.28+ buckets whose remaining telemetry is omitted / `"Quota info unavailable"`. */
  unavailableBuckets?: AntigravityQuotaUnavailableBucket[];
  /** AGY 1.5.28+ groups that report no metered buckets (e.g. shared/informational pools). */
  informationalGroups?: string[];
}

export type AntigravityQuotaChange = { accountId: string; loginGeneration: string } &
  ({ quota: AntigravityAccountQuota } | { error: string });
export type {
  ThreadRunProjectionAgent,
  ThreadRunProjectionAgentKind,
  ThreadRunProjectionAgentStatus,
  ThreadRunProjectionAttempt,
  ThreadRunProjectionAttemptStatus,
  ThreadRunProjectionContext,
  ThreadRunProjectionDetailKind,
  ThreadRunProjectionDetailRequest,
  ThreadRunProjectionDetailResult,
  ThreadRunProjectionDiagnostic,
  ThreadRunProjectionDiagnosticCode,
  ThreadRunProjectionRequestSpan,
  ThreadRunProjectionRequestStatus,
  ThreadRunProjectionSnapshot,
  ThreadRunProjectionTimelineItem,
  ThreadRunProjectionUsage,
  ThreadRunProjectionWritingTool,
  ToolWritingActivity,
} from "./conversation-v2-projection";
export type {
  AntigravityAgentInfo,
  AntigravityAgentSource,
  AntigravityAgentsListResult,
  AntigravityBuiltinSubagentType,
} from "./antigravity-agents";
export {
  ANTIGRAVITY_BUILTIN_SUBAGENT_TYPES,
} from "./antigravity-agents";
export type {
  GrokAgentInfo,
  GrokAgentLayout,
  GrokAgentSource,
  GrokAgentsListResult,
  GrokBuiltinSubagentType,
} from "./grok-agents";
export {
  GROK_AGENTS_REL,
  GROK_BUILTIN_SUBAGENT_TYPES,
} from "./grok-agents";
export type {
  EventCenterEnvelope,
  EventCenterEventKind,
  EventCenterInvokeParams,
  EventCenterInvokeResult,
  EventCenterJsonRpcFailure,
  EventCenterJsonRpcNotification,
  EventCenterJsonRpcRequest,
  EventCenterJsonRpcResponse,
  EventCenterJsonRpcSuccess,
  EventCenterPackageJsonChangedPayload,
  EventCenterPayloadMap,
  EventCenterSource,
  ThreadEventCenterEventKind,
} from "./event-center";
export {
  buildEventCenterJsonRpcFailure,
  buildEventCenterJsonRpcNotification,
  buildEventCenterJsonRpcSuccess,
  classifyThreadLiveEventForCenter,
  EVENT_CENTER_JSON_RPC_ERROR,
  EVENT_CENTER_JSON_RPC_METHODS,
  EVENT_CENTER_JSON_RPC_VERSION,
  EVENT_CENTER_PROTOCOL_VERSION,
  isEventCenterInvokeParams,
  isEventCenterJsonRpcRequest,
  isThreadPlanLiveEvent,
} from "./event-center";
export type {
  McpServerCheckPhase,
  McpServerCheckProgress,
  McpServerCheckResult,
  McpServerConfigInput,
  McpServerConfigView,
  McpSettingsSnapshot,
  McpTransport,
} from "./mcp";
export type {
  AddCodexCatalogModelRequest,
  CodexCatalogModelOrigin,
  CodexCatalogModelView,
  CodexModelCatalogSnapshot,
  CodexModelCatalogStatusView,
  ListUpstreamModelsRequest,
  ListUpstreamModelsResult,
  ProviderRequestError,
  RoleRouteTestResult,
  TestProviderConnectionRequest,
  TestProviderConnectionResult,
  TestRoleRouteItem,
  TestRoleRoutesRequest,
  TestRoleRoutesResult,
  UpstreamModelOption,
} from "./models";
export type {
  LinkAgentsSkillsRequest,
  LinkAgentsSkillsResult,
  SkillCatalogInstallRequest,
  SkillCatalogInstallResult,
  SkillCatalogSearchRequest,
  SkillCatalogSearchResult,
  SkillInfo,
  SkillSource,
  SkillsListResult,
  SkillUninstallRequest,
  SkillUninstallResult,
} from "./skills";
export type {
  ThreadRunBashApprovalMetadata,
  ThreadRunBashApprovalPhase,
  ThreadRunEvent,
  ThreadRunEventInput,
  ThreadRunEventScope,
  ThreadRunEventStreamState,
  ThreadRunEventType,
  ThreadRunImageGenerationMetadata,
  ThreadRunImageViewMetadata,
  ThreadRunToolMetadata,
  ThreadRunWebSearchMetadata,
} from "./thread-run-events";

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/** V2-owned projection extras used by the desktop Feed panels. */
export interface ConversationV2ProjectionExtras {
  requestSpans: ThreadRunProjectionRequestSpan[];
  /** Ephemeral display IDs witnessed on the active ACP process; never stored or a control grant. */
  observedAcpChildIds?: string[];
  /** Provider request IDs indexed by durable assistant answer message ID. */
  answerRequestIds?: Record<string, string>;
  billing?: ThreadBillingSnapshot;
  /** V2-owned per-request billing observations used by the events breakdown. */
  ledgerEvents?: ThreadUsageLedgerEventView[];
  context?: ThreadContextSnapshot;
  subagentTimings?: ThreadSubagentSessionTiming[];
  subagentMetrics?: ThreadSubagentMetricsSummary[];
}

export type {
  ImageDisplayArtifact,
  ImageDisplayArtifactDeleted,
  ImageDisplayArtifactReadRequest,
  ImageDisplayArtifactReadResult,
  ImageDisplayReadFailureCode,
  ImageDisplayReadResult,
} from "./image-display";

export interface ImageViewReadRequest {
  path: string;
}

export interface ImageRevealInFolderRequest {
  path: string;
}

/**
 * PNG bytes for a system-clipboard image write performed in the main process.
 *
 * The renderer's `navigator.clipboard.write` needs a focused document, so the image viewer
 * falls back to this channel when that write is refused (see `image-clipboard.ts`).
 */
export interface ClipboardWriteImageRequest {
  pngBase64: string;
}

/**
 * PNG bytes read out of the system clipboard by the main process.
 *
 * Renderer clipboard-read stays denied (see `session-permissions.ts`), so right-click "Paste"
 * in the Composer asks main for the clipboard image the same way the terminal asks for text.
 * `null` means the clipboard holds no image.
 */
export interface ClipboardReadImageResult {
  pngBase64: string;
  byteLength: number;
}

/** Upper bound for the base64 PNG accepted by `clipboard:write-image` (≈30 MB of image bytes). */
export const MAX_CLIPBOARD_IMAGE_BASE64_CHARS = 40_000_000;

export type ImageViewReadFailureCode =
  | "invalid_path"
  | "not_found"
  | "symbolic_link"
  | "not_file"
  | "too_large"
  | "unsupported_type";

export type ImageViewReadResult =
  | {
      ok: true;
      dataBase64: string;
      mimeType:
        | "image/png"
        | "image/jpeg"
        | "image/gif"
        | "image/webp"
        | "image/svg+xml"
        | "image/x-icon"
        | "image/bmp";
      path: string;
      fileName: string;
      bytes: number;
      width: number;
      height: number;
    }
  | {
      ok: false;
      code: ImageViewReadFailureCode;
    };

/** ASR upstream protocol: Qwen-style chat completions, OpenAI audio transcriptions, or Doubao Voice. */
export type AsrApiMode = "chat_completions" | "audio_transcriptions" | "doubao";

/** Display metadata only. Never send a resolved credential or proxy to the renderer. */
export interface AsrBindingSummary {
  candidateModelId?: string;
  providerName?: string;
  apiCompat?: import("./asr").AsrCandidateProtocol;
  bindingState?: "ready" | "unbound" | "pending" | "unavailable";
  /** Opaque, credential-independent target identity captured before recording. */
  targetId?: string;
}

export interface AsrSettingsSnapshot extends AsrBindingSummary {
  endpoint: string;
  apiMode: AsrApiMode;
  model: string;
  systemPrompt: string;
  hasApiKey: boolean;
  apiKeyEncryptionAvailable: boolean;
  /** Present for profile-aware callers; legacy callers can ignore it. */
  profileId?: string;
  /** Present for profile-aware callers; legacy callers can ignore it. */
  profileName?: string;
  inputDeviceId?: string;
}
export interface AsrSettingsStatus {
  activeProfileId: string;
  activeProfileName: string;
  hasApiKey: boolean;
  apiKeyEncryptionAvailable: boolean;
  model: string;
}

export interface AsrSettingsInput {
  candidateModelId?: string;
  /** Edit the current prompt without choosing, enabling, or changing any model. */
  promptOnly?: true;
  /** Explicitly disable this binding without restoring legacy credentials. */
  disconnect?: boolean;
  systemPrompt: string;
  /** Legacy import only. The IPC save handlers accept a candidate binding instead. */
  endpoint?: string;
  apiMode?: AsrApiMode;
  model?: string;
  apiKey?: string;
}

export interface AsrProfileSnapshot extends AsrBindingSummary {
  /** Explicitly detached; different from an old profile that has yet to migrate. */
  disconnected?: boolean;
  id: string;
  name: string;
  endpoint: string;
  apiMode: AsrApiMode;
  model: string;
  systemPrompt: string;
  hasApiKey: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AsrProfilesSnapshot {
  profiles: AsrProfileSnapshot[];
  activeProfileId: string;
  inputDeviceId?: string;
  apiKeyEncryptionAvailable: boolean;
}

export interface AsrProfileSaveInput extends AsrSettingsInput {
  /** Omit to create a new profile. */
  id?: string;
  name: string;
}

export interface AsrProfileDeleteRequest {
  id: string;
}

export interface AsrProfileActivateRequest {
  id: string;
}

export interface AsrInputDeviceSaveInput {
  /** Empty or null clears the saved input device. */
  inputDeviceId?: string | null;
}

export interface AsrTranscribeRequest {
  audioWavBase64: string;
  /** Pins transcription to the profile selected when recording started. */
  profileId?: string;
  candidateModelId?: string;
  targetId?: string;
  requestId?: string;
}

export interface AsrTranscribeResult {
  text: string;
}

export function isKnownIpcChannel(channel: string): channel is IpcChannel {
  return Object.values(IPC_CHANNELS).includes(channel as IpcChannel);
}

export interface WorkspaceInfo {
  path: string;
  name: string;
  isGitRepository: boolean;
  /** False when the repo exists but has no commits yet (HEAD invalid for worktrees). */
  hasGitCommits?: boolean;
  gitRoot?: string;
  branch?: string;
  dirtyFileCount: number;
  packageManager?: "bun" | "pnpm" | "yarn" | "npm";
}

export interface WorkspaceDirectoryEntry {
  name: string;
  path: string;
}

export interface WorkspaceDirectoryListing {
  path: string;
  parentPath?: string;
  directories: WorkspaceDirectoryEntry[];
}

export interface WorkspaceFileBrowserRequest {
  workspacePath: string;
  directoryPath: string;
}

export interface WorkspaceFileEntry {
  name: string;
  path: string;
  kind: "directory" | "file";
  size?: number;
}

export interface WorkspacePathInfo {
  path: string;
  kind: "file" | "directory" | "unsupported" | "missing";
}

export interface WorkspaceFileReadRequest {
  workspacePath: string;
  filePath: string;
  /** UTF-8 byte boundary returned by the preceding chunk. */
  offset?: number;
  revision?: string;
}

export interface ThreadFileReadRequest {
  threadId: string;
  filePath: string;
  relativeTo?: string;
  offset?: number;
  revision?: string;
}

export interface FilePreviewChunk {
  path: string;
  name: string;
  size: number;
  revision: string;
  offset: number;
  nextOffset: number;
  data: string;
  unsupportedReason?: "too_large";
}

/** Stable marker: Electron serializes invoked handler errors as messages. */
export const WORKSPACE_FILE_REVISION_CONFLICT = "WORKSPACE_FILE_REVISION_CONFLICT";

export interface WorkspaceFileWriteRequest {
  workspacePath: string;
  filePath: string;
  content: string;
  /** Revision returned by read or the preceding successful save. Omission is a legacy unconditional write. */
  revision?: string;
}

export interface WorkspaceFileWriteResult {
  path: string;
  name: string;
  size: number;
  revision: string;
}

export interface WorkspaceDeletePathRequest {
  workspacePath: string;
  path: string;
}

export type WorkspaceFileKind =
  | "text"
  | "image"
  | "audio"
  | "video"
  | "pdf"
  | "spreadsheet"
  | "docx"
  | "unsupported";

export interface WorkspaceFileReadResult {
  path: string;
  name: string;
  size: number;
  kind: WorkspaceFileKind;
  mimeType?: string;
  content?: string;
  /** True for UTF-8 text with an original leading BOM; omitted for non-text previews. */
  utf8Bom?: boolean;
  base64?: string;
  url?: string;
  nextOffset?: number;
  truncated?: boolean;
  reason?: string;
  revision?: string;
  /** Previewing local files is unrestricted; editing remains scoped to the workspace. */
  readOnly?: boolean;
}

export type PackageManagerKind = "bun" | "pnpm" | "yarn" | "npm";

export interface PackageScriptInfo {
  name: string;
  command: string;
}

export interface PackageScriptsListResult {
  workspacePath: string;
  hasPackageJson: boolean;
  packageName?: string;
  packageManager: PackageManagerKind;
  scripts: PackageScriptInfo[];
  /** Per-script trailing args saved on Desktop; synced to Mobile via list RPC. */
  scriptArgs: Record<string, string>;
  /** Per-script leading shell commands (nvm switch, env exports) saved on Desktop. */
  scriptPrefixes: Record<string, string>;
}

/** Saved per-script overrides for one workspace: trailing args + leading command. */
export interface PackageScriptOverrides {
  args: Record<string, string>;
  prefixes: Record<string, string>;
}

export interface SavePackageScriptArgsRequest {
  workspacePath: string;
  script: string;
  /** Trailing args. Omitted keeps the stored value; blank clears it. */
  args?: string;
  /** Leading shell command. Omitted keeps the stored value; blank clears it. */
  prefix?: string;
}

export interface SavePackageScriptArgsResult {
  workspacePath: string;
  /** Full per-workspace args map after the write (key kept for Mobile compatibility). */
  scriptArgs: Record<string, string>;
  /** Full per-workspace leading-command map after the write. */
  scriptPrefixes: Record<string, string>;
}

export interface RunPackageScriptRequest {
  workspacePath: string;
  script: string;
  /** Ad-hoc trailing args; when blank/omitted the saved value is used. */
  args?: string;
  /** Ad-hoc leading command; when blank/omitted the saved value is used. */
  prefix?: string;
  threadId?: string;
}

export type StartPackageScriptRequest = RunPackageScriptRequest;

export interface StartPackageScriptResult {
  script: string;
  command: string[];
  /** Human-readable run line (prefix + argv) for tabs / notifications. */
  commandLabel: string;
  sessionId: string;
  taskId: string;
}

export interface PackageScriptTerminalLaunchPayload {
  workspacePath: string;
  sessionId: string;
  script: string;
  command: string[];
  commandLabel?: string;
  taskId?: string;
}

export type BackgroundTerminalTaskStatus = "starting" | "running" | "exited" | "failed" | "stopped";

export interface BackgroundTerminalTask {
  taskId: string;
  workspacePath: string;
  command: string[];
  label: string;
  sessionId: string;
  status: BackgroundTerminalTaskStatus;
  startedAt: string;
  threadId?: string;
  startupScriptId?: string;
  exitCode?: number;
  signal?: number;
  endedAt?: string;
  output?: string;
  outputTruncated?: boolean;
}

export interface BackgroundTerminalListRequest {
  workspacePath?: string;
  threadId?: string;
  startupScriptId?: string;
}

export interface BackgroundTerminalStartRequest {
  workspacePath: string;
  command: string[];
  label?: string;
  threadId?: string;
}

export interface BackgroundTerminalOpenRequest {
  taskId: string;
}

export interface BackgroundTerminalStopRequest {
  taskId: string;
}

export interface BackgroundTerminalStopResult {
  stopped: boolean;
  task?: BackgroundTerminalTask;
}

export interface StartupScript {
  id: string;
  name: string;
  workspacePath: string;
  command: string;
  creationOrder: number;
}

export interface StartupScriptSaveInput {
  /** Omit to create a script. IDs update the existing script. */
  id?: string;
  name: string;
  workspacePath: string;
  command: string;
}

export interface StartupScriptIdRequest {
  id: string;
}

export interface StartupScriptChooseDirectoryRequest {
  defaultPath?: string;
}

/**
 * A live Unified Exec process owned by Codex. Runtime state comes from
 * `thread/backgroundTerminals/list`; processId and osPid are deliberately separate.
 */
export interface CodexBackgroundTerminal {
  codexThreadId: string;
  threadId: string;
  itemId: string;
  processId: string;
  workspacePath: string;
  command: string;
  osPid?: number;
  cpuPercent?: number;
  rssKb?: number;
}

export interface CodexBackgroundTerminalTerminateRequest {
  codexThreadId: string;
  processId: string;
}

export interface CodexBackgroundTerminalTerminateResult {
  terminated: boolean;
}

/** Release unused Codex processes after ten minutes. */
export const CODEX_APP_SERVER_IDLE_TIMEOUT_MS = 10 * 60_000;

/** Release unused ACP processes (Antigravity / Grok) after ten minutes. */
export const ACP_PROCESS_IDLE_TIMEOUT_MS = 10 * 60_000;

/** Release unused in-process PI sessions (and attached stdio MCP servers) after ten minutes. */
export const PI_SESSION_IDLE_TIMEOUT_MS = 10 * 60_000;

/** A live Codex app-server child process owned by the desktop main process. */
export interface CodexAppServerProcessView {
  pid: number;
  busy: boolean;
  account: {
    id: string;
    status: "binding" | "bound";
    name?: string;
    email?: string;
  } | null;
  /** The route resolved at spawn time; endpoints never contain credentials. */
  proxy: {
    mode: "system" | "direct" | "manual";
    endpoint?: string;
    bridgeEndpoint?: string;
  };
}

/** A live ACP child process (Antigravity `agy acp` / Grok `agent acp`) owned by the desktop main process. */
export interface AcpProcessView {
  pid: number;
  threadId: string;
  acpAgentId: "grok" | "antigravity";
  executable: string;
  workspacePath: string;
  busy: boolean;
  account: {
    id: string;
    name?: string;
  } | null;
  /** The route resolved at spawn time; endpoints never contain credentials. */
  proxy: {
    mode?: "system" | "direct" | "manual";
    /** The account's upstream proxy this process really traverses, not Mori's loopback hop. */
    endpoint?: string;
  } | null;
}

/** A live Bash execution owned by an agent runtime. */
export interface AgentBashTask {
  threadId: string;
  taskId: string;
  workspacePath: string;
  label: string;
  status: "running";
  taskType: string;
}

export interface ClaudeBackgroundTask extends AgentBashTask {
  isBackgrounded?: boolean;
}

export type PiBashTask = AgentBashTask;
export type PiBashTaskStopRequest = ClaudeBackgroundTaskStopRequest;
export interface PiBashTaskStopResult {
  stopped: boolean;
}

export interface ClaudeBackgroundTaskStopRequest {
  threadId: string;
  taskId: string;
}

export interface ClaudeBackgroundTaskStopResult {
  stopped: boolean;
  mode?: "task";
}

export interface TerminalSpawnRequest {
  workspacePath: string;
  cols?: number;
  rows?: number;
}

export interface TerminalListRequest {
  workspacePath?: string;
}

/**
 * What a live PTY is running. The renderer derives the terminal tab identity from
 * this: an SSH tab must never look like a local shell tab.
 */
export type TerminalSessionKind = "local" | "command" | "ssh";

export interface TerminalSessionView {
  sessionId: string;
  workspacePath: string;
  kind: TerminalSessionKind;
  /** Tab label supplied when the PTY was spawned (SSH bookmark name). */
  label?: string;
  /** SSH endpoint (`user@host[:port]`) shown in the tab tooltip. */
  endpoint?: string;
}

export interface TerminalSpawnResult {
  sessionId: string;
}

export type {
  SshAuthType,
  SshBookmarkConnectResult,
  SshBookmarkListSnapshot,
  SshBookmarkPublic,
  SshBookmarkSaveInput,
  SshBookmarkView,
  SshKeySource,
} from "./ssh-bookmarks";

export interface SshBookmarkDeleteRequest {
  id: string;
}

export interface SshBookmarkConnectRequest {
  workspacePath: string;
  bookmarkId: string;
}

export interface TerminalInputRequest {
  sessionId: string;
  data: string;
}

export interface TerminalResizeRequest {
  sessionId: string;
  cols: number;
  rows: number;
}

export interface TerminalKillRequest {
  sessionId: string;
}

export type TerminalStreamEvent =
  | { type: "started"; sessionId: string; workspacePath: string }
  | { type: "output"; sessionId: string; data: string }
  | { type: "exit"; sessionId: string; exitCode: number; signal?: number }
  | { type: "error"; sessionId: string; message: string };

export interface WorkspaceOpenResult {
  canceled: boolean;
  workspace?: WorkspaceInfo;
}

export interface WorkspacePrepareGitRequest {
  workspacePath: string;
}

export const AGENT_ROLES = ["main", "explore", "architect", "coder", "reviewer", "tester"] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];
export type RuntimeAgentRole = string;

export const SUBAGENT_ROLES = ["explore", "architect", "coder", "reviewer", "tester"] as const;

export type SubagentRole = (typeof SUBAGENT_ROLES)[number];

export type SubagentEnabledSettings = Record<SubagentRole, boolean>;

export type OrchestrationModeSetting = "autonomous" | "manual";

/** Default follow-up delivery while a run is active (Codex-style queue vs mid-turn steer). */
export type FollowUpDeliveryMode = "queue" | "steer";

export interface WorkflowSettingsSnapshot {
  sessionMode: import("./session-mode").SessionMode;
  defaultCoreKind?: import("@eco/runtime/core-runtime").CoreKind;
  /** Per-ACP-agent opt-in. Absent/false = off. */
  acpAgentsEnabled?: { grok?: boolean };
  /** Grok ACP model id; absent means let Grok use its own current/default. */
  acpGrokModelId?: string;
  /** Grok ACP API key (spawned as `CURSOR_API_KEY`); absent = use local Grok login. */
  acpGrokApiKey?: string;
  /** Agent for new conversations when defaultCoreKind is `"acp"`. */
  defaultAcpAgentId?: import("@eco/runtime/core-runtime").AcpAgentId;
  defaultAntigravityAccountId?: string;
  /** Whether Composer shows billing usage. Defaults to true for older settings. */
  showBilling?: boolean;
  /** Whether Composer suggests the next message on Codex Login threads. Defaults to true. */
  composerPredictionsEnabled?: boolean;
  /** Default execution approval mode for new sessions. Absent → `"always"`. */
  defaultBashReviewMode?: import("../../../../packages/bash-policy/src").BashReviewMode;
  contextWindowLimitTokens: number;
  maxOutputLimitTokens: import("@eco/runtime/models-dev-limits").GlobalMaxOutputTokens;
  /**
   * When a thread is running: `steer` prefers mid-turn inject (streamInput / turn/steer);
   * `queue` only enqueues for post-turn drain. Escalated / "handle now" still tries mid-turn first.
   */
  followUpDeliveryMode: FollowUpDeliveryMode;
  harnessSelections?: import("./project-orchestration-settings").HarnessSelections;
  defaultOrchestrationSelection?: import("./agent-orchestration").OrchestrationSelection;
  defaultAuxiliaryModel?: import("./auxiliary-model").AuxiliaryModelSelection;
  defaultApprovalModel?: import("./approval-model").ApprovalModelSelection;
  defaultVisionModel?: import("./vision-model").VisionModelSelection;
  /** Last model and reasoning choice made with the built-in Codex Auth config. */
  codexAuthModel?: import("./thread-runtime-config").MainAgentModelOverride;
  mcpServersEnabled?: Record<string, boolean>;
  integrationsEnabled?: IntegrationsEnabledSettings;
}

export interface ComposerPredictionUpdateEvent {
  threadId: string;
  sourceTurnId: string;
  suggestion: string | null;
}

export type {
  ImageGenerationArtifact,
  ImageGenerationArtifactListRequest,
  ImageGenerationArtifactReadRequest,
  ImageGenerationArtifactReadResult,
  ImageGenerationProfileSaveInput,
  ImageGenerationProfileSnapshot,
  ImageGenerationSettingsSaveInput,
  ImageGenerationSettingsSnapshot,
  ChatGptWebImageModelCatalogSnapshot,
  IntegrationAvailabilitySnapshot,
  TtsArtifact,
  TtsArtifactListRequest,
  TtsArtifactReadRequest,
  TtsArtifactReadResult,
  TtsProfileSaveInput,
  TtsProfileSnapshot,
  TtsSettingsSaveInput,
  TtsSettingsSnapshot,
};

export interface GhAvailabilityView {
  available: boolean;
  authenticated: boolean;
  reason?: string;
}

export interface GitWorkingTreeStatus {
  workspacePath: string;
  isGitRepository: boolean;
  hasGitCommits: boolean;
  branch?: string;
  branches: string[];
  dirtyFileCount: number;
  insertions: number;
  deletions: number;
  canCommit: boolean;
  aheadCount: number;
  behindCount: number;
  hasUpstream: boolean;
  remoteOriginUrl?: string;
  gh: GhAvailabilityView;
}

export interface GitCheckoutBranchRequest {
  workspacePath: string;
  branch: string;
}

export interface GitCreateBranchRequest {
  workspacePath: string;
  branch: string;
}

export interface GitCommitRecord {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  relativeDate: string;
  decorations: string[];
  tags: string[];
  parents: string[];
  authorEmail?: string;
  authoredAt?: string;
  isHead?: boolean;
  branches?: string[];
  remoteBranches?: string[];
}

export interface GitGetCommitDetailRequest {
  workspacePath: string;
  sha: string;
}

export interface GitCommitDetailFile {
  path: string;
  previousPath?: string;
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "other";
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface GitCommitDetailResult {
  sha: string;
  shortSha: string;
  parents: string[];
  subject: string;
  body: string;
  author: string;
  authorEmail: string;
  authoredAt: string;
  relativeDate: string;
  committer: string;
  committedAt: string;
  decorations: string[];
  branches: string[];
  remoteBranches: string[];
  tags: string[];
  isHead: boolean;
  files: GitCommitDetailFile[];
  totalAdditions: number;
  totalDeletions: number;
}

export type WorkspaceDiffFileStatus = "modified" | "untracked" | "added" | "deleted";

export interface WorkspaceDiffResult {
  workspacePath: string;
  revision?: number;
  watchError?: string;
  patch: string;
  patchTruncated: boolean;
  fileCount: number;
  files: Array<{
    path: string;
    additions: number;
    deletions: number;
    status: WorkspaceDiffFileStatus;
    revision?: number;
    previousPath?: string;
    binary?: boolean;
    originalContent: string;
    currentContent: string;
  }>;
  totalAdditions: number;
  totalDeletions: number;
}

export interface WorkspaceDiffChangedEvent {
  workspacePath: string;
  revision: number;
  changedPaths?: string[];
  error?: string;
}

export interface GitGetWorkspaceFileDiffRequest {
  workspacePath: string;
  path: string;
}

/** 图片预览数据，随单文件 diff 惰性加载。 */
export interface WorkspaceFileDiffImagePreview {
  mimeType: string;
  base64: string;
  /** workingTree：当前工作区版本；head：文件已删除，回退为 HEAD 版本。 */
  source: "workingTree" | "head";
}

/** Single-file unified patch for lazy review/diff views. */
export interface WorkspaceFileDiffResult {
  path: string;
  patch: string;
  patchTruncated: boolean;
  additions: number;
  deletions: number;
  status: WorkspaceDiffFileStatus;
  /** git 判定为二进制内容，patch 中不含文本行，review 视图需特殊渲染。 */
  binary: boolean;
  /** 支持的二进制图片或 SVG 可同时携带预览。 */
  imagePreview?: WorkspaceFileDiffImagePreview;
}

export interface GitDiscardWorkspaceChangesRequest {
  workspacePath: string;
  path?: string;
}

export interface GitDiscardWorkspaceChangesResult {
  discardedPaths: string[];
}

export interface GitListCommitsRequest {
  workspacePath: string;
  skip: number;
  limit: number;
  all?: boolean;
}

export interface GitListCommitsResult {
  commits: GitCommitRecord[];
  hasMore: boolean;
}

export interface GitGenerateCommitMessageRequest {
  modelSelection?: AuxiliaryModelSelection;
  workspacePath: string;
  includeUnstaged: boolean;
  /** Correlates streaming deltas pushed on gitGenerateCommitMessageDelta. */
  requestId?: string;
  /** @deprecated Use candidateModelId */
  role?: RuntimeAgentRole | "auto";
  candidateModelId?: string | "auto";
}

export interface GitGenerateCommitMessageDeltaPayload {
  requestId: string;
  /** Accumulated assistant text so far. */
  text: string;
}

export interface GitGenerateCommitMessageResult {
  message: string;
  candidateModelId: string;
  modelId: string;
  providerName: string;
  /** @deprecated Always "explore" for commit message generation */
  role?: RuntimeAgentRole;
}

export type GitCommitMessageFailureCode =
  | "model_not_ready" | "no_changes" | "git_read_failed"
  | "no_text" | "reasoning_only" | "invalid_message"
  | "context_limit" | "output_truncated" | "incomplete_response"
  | "timeout" | "cancelled" | "authentication" | "rate_limited" | "request_failed";

export type GitGenerateCommitMessageReply = GitGenerateCommitMessageResult | {
  ok: false;
  code: GitCommitMessageFailureCode;
  httpStatus?: number;
};

export interface GitCommitRequest {
  modelSelection?: AuxiliaryModelSelection;
  workspacePath: string;
  includeUnstaged: boolean;
  message?: string;
  /** @deprecated Use candidateModelId */
  role?: RuntimeAgentRole | "auto";
  candidateModelId?: string | "auto";
}

export interface GitListCommitModelOptionsRequest {
  /** Model selectors only need local identities; omit pricing to avoid catalog network reads. */
  includePricing?: boolean;
}

export interface GitListCommitModelOptionsResult {
  options: CommitModelOptionView[];
  savedCandidateModelId: string | "auto";
}

export interface GitSaveCommitModelPreferenceRequest {
  candidateModelId: string;
  accountId?: string;
}

export interface GitSaveCommitModelPreferenceResult {
  savedCandidateModelId: string;
}

export interface CommitModelOptionView {
  id: string;
  candidateModelId: string;
  providerId: string;
  providerName: string;
  providerBaseUrl?: string;
  providerApiCompat?: UpstreamApiCompat;
  modelId: string;
  modelLabel: string;
  providerColor: string;
  hint?: CommitModelPricingHint;
}

export interface GitCommitResult {
  commitSha: string;
  message: string;
  generated: boolean;
  candidateModelId?: string;
  modelId?: string;
  /** @deprecated Always "explore" when generated */
  role?: RuntimeAgentRole;
}

export interface GitPushRequest {
  workspacePath: string;
  branch?: string;
}

export interface GitPushResult {
  method: "git" | "gh";
  output: string;
}

export interface GitFetchRequest {
  workspacePath: string;
}

export interface GitFetchResult {
  output: string;
}

export interface GitPullRequest {
  workspacePath: string;
  branch?: string;
}

export interface GitPullResult {
  output: string;
  pulled: boolean;
  conflicted: boolean;
  conflictFiles: string[];
}

export interface GitSettingsSnapshot {
  /** 生成提交信息时附加给大模型的额外指令（格式、语言、长度等） */
  commitMessageInstructions?: string;
  /** 窗口聚焦且仓库空闲时周期性 git fetch，对齐 VS Code git.autofetch */
  autofetch?: boolean;
  /** 自动 fetch 间隔（秒），默认 180 */
  autofetchPeriod?: number;
}

export interface PersonalizationSettingsSnapshot {
  /** 注入 Claude systemPrompt.append / Codex developerInstructions 的全局个人规则 */
  globalRules?: string;
}

export type {
  BrowserCloseRequest,
  BrowserFocusRequest,
  BrowserInstanceView,
  BrowserNavigateRequest,
  BrowserOpenRequest,
  BrowserRegisterGuestRequest,
  BrowserSettingsSnapshot,
  BrowserSetUiScopeRequest,
  BrowserSetVisibleRequest,
  BrowserViewState,
} from "./browser";
export type {
  AccountWebBrowserEngine,
  AccountWebBrowserPreference,
  AccountWebBrowserPreferencesMap,
  CloakBrowserActiveWindow,
  CloakBrowserBuildSelection,
  CloakBrowserBuildStatus,
  CloakBrowserInstallPhase,
  CloakBrowserInstallProgress,
  CloakBrowserProfileVersionInfo,
  CloakBrowserStatus,
} from "./cloakbrowser";
export {
  ACCOUNT_WEB_BROWSER_ENGINES,
  CLOAKBROWSER_BUILD_SELECTIONS,
  accountWebBrowserPreferenceKey,
  isAccountWebBrowserEngine,
  isCloakBrowserBuildSelection,
  maskLicenseKey,
  parseChromiumMajorVersion,
  resolveEffectiveCloakBuild,
} from "./cloakbrowser";
export type { BrowserAgentPresenceEvent } from "./browser-agent-presence";
export { BROWSER_AGENT_PRESENCE_IDLE_MS } from "./browser-agent-presence";
export type {
  ComputerUseActionApprovalMode,
  ComputerUseSettingsSnapshot,
} from "./computer-use";
export {
  defaultComputerUseSettings,
  isComputerUseSettingsSnapshot,
  normalizeComputerUseSettingsSnapshot,
} from "./computer-use";

/** Harnesses that can carry their own upstream User-Agent. */
export const UPSTREAM_AGENT_CORES = ["codex", "claude", "pi"] as const;

export type UpstreamAgentCore = (typeof UPSTREAM_AGENT_CORES)[number];

export interface ProxyBridgeSettingsSnapshot {
  /** 出站代理总开关；关闭时忽略 upstreamProxyUrl */
  enabled?: boolean;
  /** 全局覆盖：未识别 Harness 时生效；留空 = 透传 SDK User-Agent */
  upstreamUserAgent?: string;
  /** 按 Harness 单独覆盖；留空（或缺失）表示回到该项目 SDK 自己的 UA */
  upstreamUserAgents?: Partial<Record<UpstreamAgentCore, string>>;
  /** 出站 HTTP/HTTPS/SOCKS5 代理 URL（gateway upstream + 在线升级）；留空直连 */
  upstreamProxyUrl?: string;
}

export type IntegratedWebSearchProvider = "brave" | "tavily" | "doubao" | "deepseek";

export interface IntegratedWebSearchSettingsSnapshot {
  enabled: boolean;
  provider: IntegratedWebSearchProvider;
  hasApiKey: boolean;
  approvalMode: WebSearchApprovalMode;
}

export interface IntegratedWebSearchSettingsSaveInput {
  enabled?: boolean;
  provider?: IntegratedWebSearchProvider;
  approvalMode?: WebSearchApprovalMode;
  /** Empty string clears the stored key. */
  apiKey?: string;
}

export interface IntegratedWebSearchTestInput {
  provider: IntegratedWebSearchProvider;
  query: string;
}

export interface IntegratedWebSearchTestResult {
  results: Array<{ title: string; url: string; description: string }>;
  elapsedMs: number;
}

import type { AgentTemplate } from "./agent-orchestration";
import type { ModelCapability, UpstreamApiCompat } from "./api-compat";
import type { WebSearchApprovalMode } from "./integrated-web-search";
import type { ProviderTokenCountMode } from "./provider-token-count";
import type { ThreadRuntimeConfig, ThreadRuntimeConfigInput } from "./thread-runtime-config";

export type {
  AgentInstanceConfig,
  AgentTemplate,
  EcoOrchestrationConfig,
  MainAgentConfig,
  MainAgentConfigResource,
  MainAgentPromptMode,
  MainAgentPromptResource,
  MainAgentPromptSelection,
  ModelRef,
  ModelRequirementCapability,
  ModelRequirements,
  OrchestrationSelection,
  OrchestrationStrategy,
  ResolvedOrchestrationSnapshot,
  SubagentOrchestrationResource,
  SubagentSelection,
  ToolPolicy,
} from "./agent-orchestration";
export type { ProjectMcpSettingsSnapshot } from "./composer-mcp";
export type { ProjectSkillsSettingsSnapshot } from "./composer-skills-settings";
export type { ProjectTerminalSettingsSnapshot } from "./project-terminal-settings";
export type { ProjectIntegrationsSettingsSnapshot } from "./integrations";
export type { ProjectOrchestrationSettingsSnapshot, ProjectOrchestrationSettingsUpdate } from "./project-orchestration-settings";
export type { ProviderTokenCountMode, UpstreamApiCompat };

export interface GrokAccountQuota {
  planType: string;
  fetchedAt: number;
  resetAt?: number;
  buckets: Array<{ kind: "total" | "auto" | "api"; usedPercent: number }>;
}

export type GrokAccountQuotaResult =
  | { ok: true; quota: GrokAccountQuota }
  | { ok: false; code: "quotaHttpError"; status: number }
  | { ok: false; code: "quotaLoginRequired" | "quotaUnavailable" | "quotaInvalidResponse" | "quotaTimeout" | "quotaRequestFailed" };

export interface GrokApiKeyView {
  id: string;
  name: string;
  enabled: boolean;
  apiKeyPreview: string;
  oauthExpiresAt?: number;
  quota?: GrokAccountQuota;
  proxyMode?: import("./openai-account").OpenAIAccountProxyMode;
  proxyUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GrokApiKeyInput {
  authKind?: "oauth";
  proxyMode?: import("./openai-account").OpenAIAccountProxyMode;
  proxyUrl?: string;
  id?: string;
  name: string;
  apiKey?: string;
  enabled?: boolean;
}

export interface GrokApiKeyImportResult {
  added: number;
  updated: number;
  skipped: number;
  accounts: GrokApiKeyView[];
}

/** Additional supplier-owned endpoints. An omitted baseUrl follows the supplier address. */
export interface ProviderEndpoint {
  /** Device-local consent for sending this provider's credentials to an alternative origin. */
  credentialOrigin?: string;
  versionPolicy?: "append" | "none";
  id: string;
  name: string;
  baseUrl?: string;
  requestPath: string;
  version: string;
  apiCompat: UpstreamApiCompat;
  tokenCountMode?: ProviderTokenCountMode;
}

export interface ProviderConfigInput {
  /** Transient approval for reusing a saved credential after editing the provider's origin. */
  confirmedCredentialOrigin?: string;
  endpoints?: ProviderEndpoint[];
  id?: string;
  name: string;
  baseUrl: string;
  /** Path prefix for Anthropic-compatible API requests, e.g. `/anthropic`. */
  requestPath?: string;
  /**
   * API path version segment (e.g. `v1`). Empty/missing defaults to `v1`.
   * Forms `{baseUrl}{requestPath}/{version}/messages|responses|...`.
   */
  version?: string;
  /** Default upstream API for this provider (role routes may override). */
  apiCompat?: UpstreamApiCompat;
  /** Explicit count_tokens implementation; never inferred from apiCompat. */
  tokenCountMode?: ProviderTokenCountMode;
  /** Authentication method: API key or OAuth. */
  authMethod?: "api_key" | "oauth" | "auth_json" | "chatgpt_subscription";
  /** Local ChatGPT subscription credential pool. Never contains tokens. */
  credentialPoolId?: string;
  /** Raw auth.json content for manual authentication. */
  authJsonContent?: string;
  apiKey?: string;
  /**
   * Per-provider upstream proxy (http/https/socks5). Empty/missing means Mori does not add its own proxy.
   */
  upstreamProxyUrl?: string;
  defaultModel: string;
  enabled: boolean;
}

export interface ProviderConfigView {
  credentialError?: string;
  endpoints?: ProviderEndpoint[];
  id: string;
  name: string;
  baseUrl: string;
  requestPath: string;
  /** Always normalized; empty historical values surface as `v1`. */
  version: string;
  apiCompat: UpstreamApiCompat;
  tokenCountMode?: ProviderTokenCountMode;
  /** Authentication method for this provider. */
  authMethod?: "api_key" | "oauth" | "auth_json" | "chatgpt_subscription";
  credentialPoolId?: string;
  defaultModel: string;
  enabled: boolean;
  hasApiKey: boolean;
  apiKeyPreview?: string;
  /** Set only when the provider has a per-provider upstream proxy. */
  upstreamProxyUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export type ProviderDeleteReferenceKind =
  | "candidate_binding"
  | "route_profile"
  | "subagent_orchestration"
  | "active_thread";

export interface ProviderDeleteReference {
  kind: ProviderDeleteReferenceKind;
  id: string;
  name: string;
}

export type ProviderDeleteResult =
  | { ok: true }
  | {
      ok: false;
      reason: "not_found" | "in_use";
      references: ProviderDeleteReference[];
    };

export type ThinkingEffort = "off" | "low" | "medium" | "high" | "xhigh" | "max";

export interface ModelsDevMapping {
  providerKey: string;
  modelId: string;
}

/** User-provided pricing/context/capabilities when models.dev is absent or should be overridden. */
export interface RouteManualSpec {
  /** Context window in tokens. */
  contextTokens?: number;
  /** Max output tokens. */
  maxOutputTokens?: number;
  /** When set, overrides models.dev multimodal detection. */
  supportsImageInput?: boolean;
  /** When set, overrides models.dev reasoning detection. */
  supportsReasoning?: boolean;
  /** When false, PI uses Integrated web search instead of provider-native pi-web-search. Default true when omitted. */
  supportsNativeWebSearch?: boolean;
  /** Opt in to Codex remote compaction (Responses compaction_trigger). Default false. */
  supportsRemoteCompaction?: boolean;
  /** USD per million input tokens. */
  inputPerM?: number;
  /** USD per million output tokens. */
  outputPerM?: number;
  cacheReadPerM?: number;
  cacheWritePerM?: number;
  /** Multiplier applied to models.dev catalog rates; default 1. */
  priceMultiplier?: number;
}

export interface CandidateModelInput {
  /** User-verified Responses effort values for this candidate endpoint; [] clears. */
  codexGatewayReasoningEfforts?: CodexGatewayReasoningEffort[];
  capabilities?: ModelCapability[];
  /** Supplier endpoint reference; "default" follows its default endpoint. */
  endpointId?: string;
  id?: string;
  providerId: string;
  modelId: string;
  /** Legacy import fields, normalized into a supplier endpoint. New writes use endpointId. */
  baseUrl?: string;
  requestPath?: string;
  version?: string;
  apiCompat?: UpstreamApiCompat;
  tokenCountMode?: ProviderTokenCountMode;
  displayName?: string;
  modelsDevMapping?: ModelsDevMapping;
  manualSpec?: RouteManualSpec;
  sortOrder?: number;
}

export interface CandidateModelView {
  codexGatewayReasoningEfforts?: CodexGatewayReasoningEffort[];
  capabilities?: ModelCapability[];
  versionPolicy?: "append" | "none";
  endpointId?: string;
  id: string;
  providerId: string;
  modelId: string;
  /** Derived from the referenced supplier endpoint; never stored as model address copies. Account catalogs leave them unset. */
  baseUrl?: string;
  requestPath?: string;
  version?: string;
  apiCompat?: UpstreamApiCompat;
  tokenCountMode?: ProviderTokenCountMode;
  displayName?: string;
  modelsDevMapping?: ModelsDevMapping;
  manualSpec?: RouteManualSpec;
  sortOrder: number;
  /** models.dev 实时解析后的最终有效值（不持久化） */
  resolvedContextTokens?: number;
  resolvedMaxOutputTokens?: number;
  resolvedSupportsImageInput?: boolean;
  resolvedSupportsReasoning?: boolean;
  /** Default true when manualSpec omits supportsNativeWebSearch. */
  resolvedSupportsNativeWebSearch?: boolean;
  /** Default false; only enabled explicitly on the candidate model. */
  resolvedSupportsRemoteCompaction?: boolean;
  resolvedInputPerM?: number;
  resolvedOutputPerM?: number;
  resolvedCacheReadPerM?: number;
  resolvedCacheWritePerM?: number;
  modelsDevLabel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RuntimeRoleRouteConfig {
  role: RuntimeAgentRole;
  providerId: string;
  modelId: string;
  /** Exact OAuth account bound to this role, independent of the main role. */
  accountId?: string;
  /** Overrides provider default when set. */
  apiCompat?: UpstreamApiCompat;
  /** Concrete candidate endpoint; populated before runtime routing. */
  baseUrl?: string;
  requestPath?: string;
  version?: string;
  tokenCountMode?: ProviderTokenCountMode;
  thinkingEffort?: ThinkingEffort;
  /** ChatGPT Login speed preference; standard explicitly clears a previous Fast turn. */
  serviceTier?: "fast" | "ultrafast" | "default";
  /** Codex Login main turns only. Keep the regular slider effort for switching back. */
  persistentMode?: boolean;
  modelsDevMapping?: ModelsDevMapping;
  manualSpec?: RouteManualSpec;
  candidateModelId?: string;
}

export interface RoleRouteConfig extends RuntimeRoleRouteConfig {
  role: AgentRole;
}

export interface RouteProfileView {
  id: string;
  name: string;
  routes: RoleRouteConfig[];
  createdAt: string;
  updatedAt: string;
}

export interface RouteProfileInput {
  id?: string;
  name: string;
  routes: RoleRouteConfig[];
}

export {
  countEnabledMcpServers,
  deriveMcpServersEnabled,
  listEnabledGlobalMcpServerKeys,
} from "./composer-mcp";
export type {
  ApprovalModelSelection,
  AuxiliaryModelSelection,
  MainAgentModelOverride,
  MainAgentSystemPromptPreset,
  McpServersEnabledSettings,
  ThreadRuntimeConfig,
  ThreadRuntimeConfigInput,
  VisionModelSelection,
} from "./thread-runtime-config";
export {
  applyBusyMutableRuntimeConfigFields,
  buildAcpThreadRuntimeConfig,
  buildThreadRuntimeConfigFromDefaults,
  deriveSubagentEnabledFromSnapshot,
  hasCompleteOrchestrationSelection,
  isAskSessionMode,
  isBashReviewModeOnlyRuntimeConfigUpdate,
  isBusyMutableOnlyRuntimeConfigUpdate,
  isThreadRuntimeConfig,
  lockThreadRuntimeConfigSnapshotOnContinue,
  materializeThreadOrchestrationSnapshot,
  normalizeThreadRuntimeConfig,
  orchestrationResourceLookupFromSettings,
  resolveAcpGrokModelIdForSend,
  resolveBusyThreadRuntimeConfigUpdate,
  resolveMainAgentModelOverrideForProvider,
  resolveMainAgentSystemPromptPreset,
  resolveSessionMode,
  resolveThreadOrchestrationConfig,
  resolveThreadOrchestrationSnapshot,
  resolveThreadRuntimeMcpServerKeys,
  runtimeRoleRoutesFromOrchestrationSnapshot,
  serializeThreadRuntimeConfigForCompare,
  shouldRematerializeThreadRuntimeConfigOnContinue,
  threadRuntimeConfigsEquivalent,
  withAgentSessionMode,
} from "./thread-runtime-config";

export interface PromptImageAttachment {
  mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  /** Base64 payload without data: URL prefix. */
  data?: string;
  /** Absolute path under Eco userData prompt-images store. */
  path?: string;
  /** Content-addressed durable reference. Local paths must never be the V2 wire identity. */
  contentRef?: string;
  /** Original byte length for bounded remote reads and integrity checks. */
  byteLength?: number;
}

export interface PromptImageStageRequest {
  contextKey: string;
  imageId: string;
  mediaType: PromptImageAttachment["mediaType"];
  data: string;
}

export interface PromptImageStageResult {
  path: string;
  contentRef: string;
  byteLength: number;
}

export interface PromptImageReleaseRequest {
  paths: string[];
}

export interface PromptImageUploadBeginRequest {
  contextKey: string;
  imageId: string;
  mediaType: PromptImageAttachment["mediaType"];
  totalBytes: number;
}

export interface PromptImageUploadBeginResult {
  path: string;
  receivedBytes: number;
  complete: boolean;
  contentRef?: string;
  byteLength?: number;
}

export interface PromptImageUploadChunkRequest {
  contextKey: string;
  imageId: string;
  mediaType: PromptImageAttachment["mediaType"];
  offset: number;
  data: string;
}

export interface PromptImageUploadChunkResult {
  receivedBytes: number;
}

export interface PromptImageUploadFinishRequest {
  contextKey: string;
  imageId: string;
  mediaType: PromptImageAttachment["mediaType"];
  totalBytes: number;
}

export interface PromptImageUploadFinishResult {
  path: string;
  contentRef: string;
  byteLength: number;
}

export interface PromptImageReadChunkRequest {
  contextKey: string;
  contentRef: string;
  mediaType: PromptImageAttachment["mediaType"];
  offset: number;
  maxBytes?: number;
}

export interface PromptImageReadChunkResult {
  contentRef: string;
  mediaType: PromptImageAttachment["mediaType"];
  offset: number;
  nextOffset: number;
  totalBytes: number;
  complete: boolean;
  data: string;
}

export interface ComposerFileUploadBeginRequest {
  uploadId: string;
  fileName: string;
  totalBytes: number;
}

export interface ComposerFileUploadBeginResult {
  path: string;
  receivedBytes: number;
  complete: boolean;
}

export interface ComposerFileUploadChunkRequest {
  uploadId: string;
  fileName: string;
  offset: number;
  data: string;
}

export interface ComposerFileUploadChunkResult {
  receivedBytes: number;
}

export interface ComposerFileUploadFinishRequest {
  uploadId: string;
  fileName: string;
  totalBytes: number;
}

export interface ComposerFileUploadFinishResult {
  path: string;
  byteLength: number;
}

export interface ModelSettingsSnapshot {
  providers: ProviderConfigView[];
  routeProfiles: RouteProfileView[];
  agentTemplates: AgentTemplate[];
  mainAgentConfigs: import("./agent-orchestration").MainAgentConfigResource[];
  mainAgentPrompts: import("./agent-orchestration").MainAgentPromptResource[];
  subagentOrchestrations: import("./agent-orchestration").SubagentOrchestrationResource[];
  mcpSettings?: McpSettingsSnapshot;
}

export interface AgentTemplateExportRequest {
  templateIds?: string[];
}

export interface AgentTemplateExportResult {
  ok: true;
  canceled: boolean;
  exported: number;
  path?: string;
}

export interface AgentTemplateImportResult {
  ok: true;
  canceled: boolean;
  imported: number;
  templates: AgentTemplate[];
  errors: string[];
}

export type ThreadStatus =
  | "queued"
  | "running"
  | "blocked"
  | "awaiting_plan"
  | "idle"
  | "completed"
  | "failed";

export interface ThreadPendingPlan {
  referenceId?: string;
  version?: number;
  threadId: string;
  userPrompt: string;
  analysis: string;
  plan: string;
  workspacePath: string;
  worktreePath: string;
  /** Claude Code `.claude/plans/` path (workspace-relative when possible). */
  planFilePath?: string;
  /** Exact deferred ExitPlanMode call that may complete after approval. */
  deferredExitPlanToolUseId?: string;
}

/** Approve execution of the pending plan captured from the planner. */
export interface ThreadApprovePlanRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  expectedHistoryRevision: number;
  /** @deprecated UI no longer edits plan text; ignored if sent. */
  plan?: string;
  /** @deprecated UI no longer edits plan text; ignored if sent. */
  analysis?: string;
  runtimeConfig?: ThreadRuntimeConfigInput;
  /**
   * Which agent executes the approved plan. Omitted (or `main`) preserves the
   * legacy main-agent execution; `subagent` forces a one-shot delegation to the
   * named role from the thread's locked orchestration snapshot.
   */
  executionTarget?: import("@eco/runtime/forced-plan-delegation").PlanExecutionTarget;
}

export interface ThreadDismissPlanRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  expectedHistoryRevision: number;
}

export interface ThreadSummary {
  workLocation?: import("./thread-worktree").ThreadWorkLocation;
  id: string;
  title: string;
  prompt: string;
  workspacePath: string;
  status: ThreadStatus;
  createdAt: string;
  updatedAt: string;
  message: string;
  /** Live-only: user asked to stop and the run is still winding down. Never persisted. */
  cancelling?: boolean;
  /** Live-only: desktop is currently auto-generating the thread title. Never persisted. */
  titleGenerating?: boolean;
  /** Last reserved step in the Codex Login title sequence, including interrupted attempts. */
  codexTitleStep?: number;
  /** Derived from the saved composer draft; never persisted on the thread itself. */
  hasComposerDraft?: boolean;
  /** Derived from the follow-up queue; independent of the thread run status. */
  hasQueuedFollowUps?: boolean;
  /** Harness permanently selected for this thread after first run. */
  coreKind?: import("@eco/runtime/core-runtime").CoreKind;
  /** ACP agent under `coreKind: "acp"` (MVP: `"grok"`). */
  acpAgentId?: import("@eco/runtime/core-runtime").AcpAgentId;
  /** Derived ACP host UI visibility; never persisted. */
  hostUiFeatures?: import("@eco/runtime/acp-host-ui-features").AcpHostUiFeatures;
  /** ISO timestamp marking the point after which coreKind cannot change. */
  coreLockedAt?: string;
  /** Claude Agent SDK session ID when resume is available. */
  sdkSessionId?: string;
  /** Worktree path used as SDK cwd when the session was created. */
  sdkCwd?: string;
  /** External runtime session ID (ACP session/new, Codex thread, PI session). */
  externalSessionId?: string;
  /** Per-thread orchestration, subagent switches, and session mode (snapshotted at start). */
  runtimeConfig?: ThreadRuntimeConfig;
  /** Set when the user switched Harness/account on an existing thread and the next turn will hand off context. */
  pendingContextHandoff?: import("./thread-context-handoff").PendingContextHandoffSummary;
  /**
   * When true, queued follow-ups are not auto-drained / mid-turn steered until the user resumes.
   * Set by the user or automatically when the thread enters failed/blocked.
   */
  followUpQueuePaused?: boolean;
  /** User explicitly follows this thread and wants a WeChat completion notice. */
  wechatFollowEnabled?: boolean;
}

export interface ThreadWechatFollowRequest {
  threadId: string;
  enabled: boolean;
}

export interface ThreadCompletionNotificationRequest {
  threadId: string;
  /** Whether this thread is selected. Native window focus is checked in main. */
  threadSelected: boolean;
}

export interface ThreadCompletionNotificationResult {
  shown: boolean;
  reason?:
    | "unsupported"
    | "invalid_request"
    | "thread_not_found"
    | "thread_not_completed"
    | "notification_content_unavailable"
    | "preference_disabled"
    | "multi_agents_sub_thread";
}

export type ThreadApprovalNotificationKind = "plan" | "bash";

export interface ThreadApprovalNotificationRequest {
  threadId: string;
  kind: ThreadApprovalNotificationKind;
  threadSelected: boolean;
}

export interface ThreadApprovalNotificationResult {
  shown: boolean;
  reason?:
    | "unsupported"
    | "invalid_request"
    | "thread_not_found"
    | "approval_not_pending"
    | "notification_content_unavailable"
    | "preference_disabled"
    | "multi_agents_sub_thread";
}

export interface ThreadClarificationNotificationRequest {
  threadId: string;
  toolUseId: string;
  threadSelected: boolean;
}

export interface ThreadClarificationNotificationResult {
  shown: boolean;
  reason?:
    | "unsupported"
    | "invalid_request"
    | "thread_not_found"
    | "clarification_not_pending"
    | "notification_content_unavailable"
    | "preference_disabled"
    | "multi_agents_sub_thread";
}

export interface ThreadStartRequest {
  /** Paired compose-only override; the host revalidates it before freezing the new session. */
  draftSubagents?: import("./project-subagent-settings").DraftSubagentSelection;
  /** Idempotent first-send identity for the desktop Codex Login intent. */
  projectSubagentDispatchClientId?: string;
  /** Last saved project × Harness selection acknowledged by the composer. */
  projectSubagentSelectionRevision?: number;
  /** Unambiguous result of picking a role. Text must still explicitly request it. */
  projectSubagentPickedRoleId?: string;
  /** Ordered stable IDs picked for a Codex turn. Do not combine with the single-role field. */
  projectSubagentPickedRoleIds?: string[];
  /** Explicit new-session execution; ordinary plan references remain discussion context. */
  planExecutionId?: string;
  developmentMode?: import("./thread-worktree").ThreadDevelopmentMode;
  managedWorktreeId?: string;
  workspacePath: string;
  prompt: string;
  coreKind?: import("@eco/runtime/core-runtime").CoreKind;
  attachments?: PromptImageAttachment[];
  runtimeConfig: ThreadRuntimeConfigInput;
}

export interface ThreadToolToggle {
  kind: "mcp" | "integration";
  key: string;
  enabled: boolean;
}

export interface ThreadUpdateRuntimeConfigRequest {
  /** If present, apply only this change to the latest stored configuration. */
  toolToggle?: ThreadToolToggle;
  principalId: string;
  clientCommandId: string;
  threadId: string;
  runtimeConfig: ThreadRuntimeConfigInput;
  /** Explicit user action to adopt the current global orchestration resources. */
  refreshOrchestrationSnapshot?: boolean;
  expectedHistoryRevision: number;
}

export interface ThreadStartResult {
  thread: ThreadSummary;
  /** Exact accepted first user message, never the latest message after dispatch. */
  messageId?: string;
}

export interface ThreadContinueResult {
  thread: ThreadSummary;
}

/** Internal compatibility type retained for migration-only projection tests. */
export interface ThreadProjectionFocusReport {
  selectedThreadId?: string;
  feedThreadId?: string;
  recentlyViewedThreadIds?: string[];
}

export type ThreadUserMessageEditReasonCode =
  | "thread_not_found"
  | "thread_running"
  | "unsupported_core"
  | "cross_harness_handoff"
  | "missing_upstream_mapping"
  | "missing_durable_attachment"
  | "workspace_unavailable"
  | "history_changed"
  | "invalid_message"
  | "runtime_unavailable";

export interface ThreadUserMessageEditCapability {
  status: "ready" | "unavailable";
  reasonCode?: ThreadUserMessageEditReasonCode;
  reason?: string;
}

export interface ThreadUserMessageEditGetRequest {
  threadId: string;
  activityLineId: string;
}

export interface ThreadUserMessageEditGetResult {
  threadId: string;
  activityLineId: string;
  upstreamMessageId?: string;
  text: string;
  attachments: PromptImageAttachment[];
  capability: ThreadUserMessageEditCapability;
  historyRevision: number;
}

export interface ThreadRewriteFromMessageRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  activityLineId: string;
  prompt: string;
  attachments?: PromptImageAttachment[];
  expectedHistoryRevision: number;
  runtimeConfig?: ThreadRuntimeConfigInput;
}

export interface ThreadForkFromMessageRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  activityLineId: string;
  expectedHistoryRevision: number;
  /** Optional child runtime configuration. When set, the fork uses this configuration. */
  runtimeConfig?: ThreadRuntimeConfigInput;
}

export interface ThreadForkFromMessageResult {
  thread: ThreadSummary;
  sourceThreadId: string;
  draft: { prompt: string; attachments: PromptImageAttachment[] };
}

export interface ThreadRetryFromMessageRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  /** Stored user-message id when available; ACP fallback may only have feed text. */
  activityLineId?: string;
  prompt: string;
  /** True when the feed user bubble showed images. Missing originals is a hard gap. */
  hasImages?: boolean;
  expectedHistoryRevision: number;
  runtimeConfig?: ThreadRuntimeConfigInput;
  /** Continue a settled Codex turn with empty app-server input. */
  continueInterrupted?: boolean;
  /** Terminal run being continued; rejects stale UI actions. */
  sourceAttemptId?: string;
}

export interface ThreadResumeSubagentRequest {
  threadId: string;
  agentId: string;
  followupTask?: string;
}

export interface ThreadResumeSubagentResult {
  thread: ThreadSummary;
  agentId: string;
  codexThreadId: string;
}

export type ThreadFollowUpStatus = "queued" | "delivered" | "applied" | "superseded" | "cancelled" | "failed";

export type ThreadFollowUpPriority = "normal" | "escalated";

export type ThreadFollowUpDeliveryMode = "queued" | "resume" | "interrupt_resume" | "streaming_push";

export type ThreadFollowUpRunPhase = "planning" | "execution" | "ask" | "continuation";

export type ThreadFollowUpBoundary = "safe_boundary" | "forced_interrupt";

export interface ThreadPendingFollowUp {
  /** Last durable Mori queue control revision (content or order), supplied for compare-and-set controls. */
  contentVersion?: number;
  id: string;
  threadId: string;
  prompt: string;
  attachments?: PromptImageAttachment[];
  priority: ThreadFollowUpPriority;
  status: ThreadFollowUpStatus;
  deliveryMode: ThreadFollowUpDeliveryMode;
  createdAt: string;
  updatedAt: string;
  deliveredAt?: string;
  appliedAt?: string;
  sourceRunAttemptId?: string;
  targetRunAttemptId?: string;
  queuedDuringPhase?: ThreadFollowUpRunPhase;
  deliveryBoundary?: ThreadFollowUpBoundary;
  queuePosition?: number;
  error?: string;
  /** V2 message accepted before the legacy runtime queue was created. */
  conversationMessageId?: string;
}

export interface ThreadFollowUpEnqueueRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  prompt: string;
  attachments?: PromptImageAttachment[];
  expectedHistoryRevision: number;
  priority?: ThreadFollowUpPriority;
  /**
   * Per-message override of the default follow-up delivery mode
   * (e.g. ⌘↩ does the opposite of the settings default).
   */
  followUpDeliveryMode?: FollowUpDeliveryMode;
}

export interface ThreadFollowUpEscalateRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  followUpId?: string;
  prompt?: string;
  attachments?: PromptImageAttachment[];
  expectedHistoryRevision: number;
}

export interface ThreadFollowUpCancelRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  followUpId: string;
  expectedHistoryRevision: number;
}

export type ThreadFollowUpToTodoRequest = ThreadFollowUpCancelRequest;
export interface ThreadFollowUpToTodoResult extends ThreadFollowUpMutationResult {
  todo: import("./project-todos").ProjectTodo;
}

export interface ThreadFollowUpEditingRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  followUpId?: string;
  /** Hold queue auto-drain while a client is selecting items to merge. */
  holdQueue?: boolean;
  expectedHistoryRevision: number;
}

export interface ThreadFollowUpEditingResult {
  editing: boolean;
}

export interface ThreadFollowUpQueuePausedRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  paused: boolean;
  expectedHistoryRevision: number;
}

export interface ThreadFollowUpQueuePausedResult {
  paused: boolean;
  thread: ThreadSummary;
}

export interface ThreadFollowUpUpdateRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  followUpId: string;
  prompt: string;
  attachments?: PromptImageAttachment[];
  expectedHistoryRevision: number;
}

export interface ThreadFollowUpReorderRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  followUpIds: string[];
  expectedHistoryRevision: number;
}

export interface ThreadFollowUpMergeRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  followUpIds: string[];
  note?: string;
  /** When true, immediately escalate/guide the newly merged follow-up. */
  escalate?: boolean;
  expectedHistoryRevision: number;
}

export interface ThreadFollowUpSplitRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  followUpId: string;
  /** When provided, eject only this item from the bundle instead of splitting all. */
  removeItemId?: string;
  expectedHistoryRevision: number;
}

export interface ThreadFollowUpSplitResult extends ThreadFollowUpListResult {
  restored: ThreadPendingFollowUp[];
  updated?: ThreadPendingFollowUp;
}

export interface ThreadFollowUpListResult {
  followUps: ThreadPendingFollowUp[];
}

export interface ThreadFollowUpMutationResult extends ThreadFollowUpListResult {
  followUp: ThreadPendingFollowUp;
}

export interface ThreadDeleteResult {
  ok: true;
  alreadyDeleted: boolean;
}

export interface ThreadDeleteRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  expectedHistoryRevision: number;
}

export interface ComposerDraftRecord {
  managedWorktreeId?: string;
  contextKey: string;
  prompt: string;
  attachments?: PromptImageAttachment[];
  /** Present only for a recoverable runtime failure, not an ordinary unsent draft. */
  recoveryReason?: string;
  /** Opaque compare-and-delete token; never infer it from updatedAt. */
  revision: string;
  updatedAt: string;
}

export interface LandingComposerDraftSummary {
  projectPath: string;
  prompt: string;
  hasAttachments: boolean;
  updatedAt: string;
}

export interface ComposerDraftSaveRequest {
  /** Omit to preserve; null explicitly selects the project directory. */
  managedWorktreeId?: string | null;
  contextKey: string;
  prompt: string;
  attachments?: PromptImageAttachment[];
  recoveryReason?: string;
}

export interface ComposerDraftDeleteRequest {
  contextKey: string;
  /** Delete only when this exact opaque draft revision is still current. */
  expectedRevision?: string;
  /**
   * When false, keep staged prompt-image spool files (send handoff).
   * Default true: abandoning a draft also releases its images.
   */
  releaseAttachments?: boolean;
}

export interface ComposerDraftDeleteResult {
  ok: true;
  deleted: boolean;
}

export interface ThreadRollbackResult {
  ok: true;
  revertedThreads: number;
  files: string[];
  message: string;
}

export type WorktreeCancelDisposition = "apply" | "keep" | "discard";

export interface ThreadCancelRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  expectedHistoryRevision: number;
  worktreeDisposition?: WorktreeCancelDisposition;
}

export type CoderTodoStatus = "pending" | "running" | "completed" | "blocked" | "cancelled";

export interface CoderTodoItem {
  id: string;
  threadId: string;
  title: string;
  detail: string;
  status: CoderTodoStatus;
  position: number;
  updatedAt: string;
}

export type WorktreeStatusResult = import("./thread-worktree").ThreadWorktreeStatus;

export interface WorktreeApplyResult {
  ok: true;
  files: string[];
  message: string;
}

export interface ThreadAppliedDiffFileStat {
  path: string;
  additions: number;
  deletions: number;
}

export interface ThreadAppliedDiffResult {
  diff: string;
  files: string[];
  fileStats: ThreadAppliedDiffFileStat[];
  totalAdditions: number;
  totalDeletions: number;
  rolledBackAt?: string;
}

export interface ThreadRevertAppliedDiffResult {
  ok: true;
  files: string[];
  message: string;
}

export interface ClarificationQuestionOption {
  label: string;
  description?: string;
  kind?: "skip" | "empty";
  /** Matches AskUserQuestion option hint; shown as （推荐） in UI */
  recommended?: boolean;
}

export interface ClarificationQuestion {
  question: string;
  header?: string;
  options: ClarificationQuestionOption[];
  multiSelect?: boolean;
  allowCustom?: boolean;
  preserveCustomText?: boolean;
  form?: {
    required?: boolean;
    minSelections?: number;
    maxSelections?: number;
    text?: { label?: string; required?: boolean; minLength?: number; maxLength?: number };
  };
}

export interface ClarificationRequest {
  toolUseId: string;
  threadId: string;
  questions: ClarificationQuestion[];
  presentation?: "form";
  declineOnDismiss?: boolean;
  contextMessage?: string;
  /**
   * Codex 0.153+ async user input: turn continues while Eco shows the panel.
   * Omitted / "sync" = blocking `item/tool/requestUserInput`.
   */
  delivery?: "sync" | "async";
}

/** selections[i] contains labels, or form option values followed by any custom text. */
export interface ClarificationAnswers {
  toolUseId: string;
  selections: string[][];
  customInputIndices?: number[];
  dismissed?: true;
}

export interface ClarificationSubmitPayload {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  toolUseId: string;
  selections: string[][];
  customInputIndices?: number[];
  /** Only async clarifications are delivered as conversation messages with attachments. */
  attachments?: PromptImageAttachment[];
  expectedHistoryRevision: number;
}

export interface ClarificationDismissPayload {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  toolUseId: string;
  expectedHistoryRevision: number;
}

/**
 * What happened to an async answer after it was recorded.
 *
 * The answer is persisted first, so a submission is never lost; this reports only
 * whether the Codex run actually received it. `unknown` means we cannot tell —
 * the UI must keep the answer on screen and must not resend on its own.
 */
export interface ClarificationAsyncDelivery {
  state: "delivered" | "queued" | "unknown";
  /** Follow-up row carrying the answer, when one was created. */
  followUpId?: string;
  /** Queued conversation message the follow-up row points at. */
  followUpMessageId?: string;
  /** Human-readable reason for `unknown` / `queued`. */
  message?: string;
}

/**
 * Result of answering or dismissing a question.
 *
 * `delivery` is present only for async questions: a blocking `item/tool/requestUserInput`
 * RPC is answered by the response itself, so there is nothing to confirm separately.
 */
export interface ClarificationSubmitResult {
  ok: true;
  delivery?: ClarificationAsyncDelivery;
}

export type BashApprovalKind =
  | "command"
  | "human_command"
  | "file_change"
  | "network"
  | "video_generation"
  | "image_generation"
  | "mcp";

export interface BashApprovalNetworkPolicyAmendment {
  host: string;
  action: "allow" | "deny";
}

export interface BashApprovalRequest {
  videoReview?: import("./video-generation").VideoReview;
  mcpToolApproval?: import("./mcp").McpToolApprovalTarget;
  defaultToNo?: boolean;
  suppressAlwaysAllowRule?: boolean;
  mcpServer?: { name: string; source: string };
  toolUseId: string;
  threadId: string;
  command: string;
  cwd: string;
  reason: string;
  riskScore: number;
  riskLevel: "low" | "medium" | "high" | "critical";
  agentId: string;
  agentType?: string;
  /**
   * When set (e.g. Antigravity `agy acp` `<childConversationId>:<call_id>`),
   * identifies the subagent conversation that originated this permission request.
   */
  subagentConversationId?: string;
  description?: string;
  /** Auxiliary-model explanation, kept separate from the original approval request. */
  reviewRationale?: string;
  /** Host-generated observations only. Never include file contents. */
  reviewEvidence?: string[];
  kind?: BashApprovalKind;
  /** Codex 0.167+ marks interactive commands as human-only approvals. */
  humanCommand?: boolean;
  /** Codex 0.179+ unsandboxed retry callback carrying a distinct approvalId. */
  sandboxRetry?: boolean;
  /** Codex interactive writeStdin approval prompt. */
  writeStdin?: boolean;
  /** When set, this approval is for a filesystem tool outside the workspace. */
  filesystemTool?: string;
  filesystemPath?: string;
  proposedExecpolicyAmendment?: string[];
  proposedNetworkPolicyAmendments?: BashApprovalNetworkPolicyAmendment[];
}

export type BashApprovalDecision =
  | "approved"
  | "approved_remember_prefix"
  | "approved_remember_mcp_tool"
  | "approved_for_session"
  | "approved_execpolicy_amendment"
  | "approved_network_policy_amendment"
  | "denied"
  | "cancelled";

export interface BashApprovalResolvePayload {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  toolUseId: string;
  decision: BashApprovalDecision;
  /** When denying, optional instructions for Eco on how to adjust. */
  feedback?: string;
  expectedHistoryRevision: number;
}

/** Result of `bash-approval:resolve`. `alreadyResolved` is true when the tool use was already gone (idempotent). */
export interface BashApprovalResolveResult {
  ok: true;
  alreadyResolved?: boolean;
}

export interface PlanApprovalRequest {
  toolUseId: string;
  threadId: string;
  userPrompt: string;
  analysis: string;
  plan: string;
  planFilePath?: string;
}

export type PlanApprovalDecision = "approved" | "denied";

export type ThreadNotificationNoticeKind = "completion" | "approval" | "question" | "reminder";

export interface ThreadViewChangedPayload {
  selectedThreadId?: string;
  moriOpen: boolean;
  activeMoriAssistantId?: string;
  overlayOpen: boolean;
}

export interface ThreadNotificationsDismissPayload {
  threadId: string;
  kinds?: ThreadNotificationNoticeKind[];
  attentionIds?: string[];
  reason: "viewed" | "dismissed" | "deleted" | "resolved";
}

export interface ThreadNotificationDismissedEvent {
  threadId: string;
  kind: ThreadNotificationNoticeKind;
  attentionId?: string;
  revision?: string;
}

export type ContextSegmentKey =
  | "systemPrompt"
  | "toolDefinitions"
  | "rules"
  | "skills"
  | "mcp"
  | "subagentDefinitions"
  | "conversation"
  | "unattributed";

export interface ContextBreakdownSegment {
  key: ContextSegmentKey;
  label: string;
  tokens: number;
  color: string;
}

export interface ThreadRoleContextSnapshot {
  role: RuntimeAgentRole;
  occupied: number;
  limit: number;
  occupancyPct: number;
  limitsResolved: boolean;
  modelId?: string;
  segments: ContextBreakdownSegment[];
  maxOutputTokens?: number;
}

export interface ThreadContextInstanceSnapshot {
  agentId: string;
  role: RuntimeAgentRole;
  occupied: number;
  limit: number;
  occupancyPct: number;
  limitsResolved: boolean;
  modelId?: string;
  segments: ContextBreakdownSegment[];
  maxOutputTokens?: number;
  updatedAt: number;
}

export interface ThreadContextSnapshot {
  source?: "antigravity" | "grok";
  /** True when only the context window limit is known and live occupancy is unavailable. */
  occupancyUnknown?: boolean;
  /** Context is unavailable; render this error instead of a window or percentage. */
  error?: string;
  occupied: number;
  limit: number;
  occupancyPct: number;
  limitsResolved: boolean;
  /** Which agent role/key's session fill is shown. */
  displayRole?: RuntimeAgentRole;
  modelId?: string;
  segments: ContextBreakdownSegment[];
  roles?: ThreadRoleContextSnapshot[];
  instances?: ThreadContextInstanceSnapshot[];
  updatedAt: number;
  maxOutputTokens?: number;
}

export interface ThreadUsageSnapshot {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  contextTokens: number;
  contextLimit?: number;
  occupancyPct?: number;
  modelId?: string;
}

export interface ThreadModelUsageEntry {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  costUsd?: number;
  thinkingTokens?: number;
  costBasis?: "list" | "managed" | "unknown";
}

export type BillingUsageSource = "proxy" | "sdk" | "codex" | "pi" | "antigravity" | "grok";

export interface TokenCostBreakdown {
  inputUsd: number;
  outputUsd: number;
  cacheReadUsd: number;
  cacheCreationUsd: number;
  totalUsd: number;
}

export interface ThreadBillingModelSnapshot {
  modelId: string;
  /** Safe display identity; same-name models on different endpoints stay separate. */
  billingRoute?: { id: string; providerName?: string };
  roles: RuntimeAgentRole[];
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  ecoCostUsd: number;
  /** Cost reported by the source itself, when available (SDK estimate). */
  reportedCostUsd?: number;
}

export interface ThreadBillingSourceSnapshot {
  source: BillingUsageSource;
  totalTokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheCreation: number;
  };
  plannerTokenCostUsd: number;
  ecoCostUsd: number;
  /** Cost reported by the source itself, when available (SDK estimate). */
  reportedCostUsd?: number;
  pricingResolved: boolean;
  byModel?: ThreadBillingModelSnapshot[];
  byRole?: Partial<
    Record<
      RuntimeAgentRole,
      {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheCreationTokens: number;
        ecoCostUsd: number;
        modelId?: string;
      }
    >
  >;
}

export interface ThreadSubagentBillingSnapshot {
  agentId: string;
  role: RuntimeAgentRole;
  status: "active" | "stopped";
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  contextOccupied: number;
  contextLimit?: number;
  ecoCostUsd: number;
  ecoCostBreakdown?: TokenCostBreakdown;
  modelId?: string;
  /** Model from attributed invocation evidence, not pricing or configuration. */
  observedModelId?: string;
}

export type ThreadBillingDiagnosticSeverity = "info" | "warning" | "error";

export type ThreadBillingDiagnosticType =
  | "pricing_unresolved"
  | "projection_missing"
  | "primary_source_mismatch"
  | "token_mismatch"
  | "cost_mismatch"
  | "subagent_metrics_mismatch"
  | "unattributed_usage"
  | "unresolved_usage"
  | "pending_attribution"
  | "shadow_reconciliation";

export interface ThreadBillingDiagnostic {
  type: ThreadBillingDiagnosticType;
  severity: ThreadBillingDiagnosticSeverity;
  message: string;
  source?: BillingUsageSource;
  agentId?: string;
  field?: string;
  delta?: number;
  count?: number;
}

export interface ThreadBillingSnapshot {
  totalTokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheCreation: number;
  };
  sourceReportedCostUsd: number;
  plannerTokenCostUsd: number;
  ecoCostUsd: number;
  savedUsd: number;
  savedPct: number;
  ecoCostBreakdown?: TokenCostBreakdown;
  plannerCostBreakdown?: TokenCostBreakdown;
  plannerModelLabel?: string;
  pricingResolved: boolean;
  /** Primary source used for settlement and validation; SDK-first when present. */
  primarySource?: BillingUsageSource;
  /** Headline totals shown in UI; uses proxy while running, otherwise matches primarySource. */
  displaySource?: BillingUsageSource;
  sourceBreakdown?: Partial<Record<BillingUsageSource, ThreadBillingSourceSnapshot>>;
  byModel?: ThreadBillingModelSnapshot[];
  byRole?: Partial<
    Record<
      RuntimeAgentRole,
      {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheCreationTokens: number;
        ecoCostUsd: number;
        modelId?: string;
      }
    >
  >;
  subagents?: ThreadSubagentBillingSnapshot[];
  diagnostics?: ThreadBillingDiagnostic[];
}

export interface ThreadSessionBootstrapResult {
  thread?: ThreadSummary;
  followUps: ThreadPendingFollowUp[];
  pendingPlan?: ThreadPendingPlan;
  pendingBash?: BashApprovalRequest;
  pendingBashApprovals?: BashApprovalRequest[];
  pendingClarification?: ClarificationRequest;
}

export interface RoutePricingRates {
  inputPerM: number;
  outputPerM: number;
  cacheReadPerM?: number;
  cacheWritePerM?: number;
}

export interface RoutePricingHint {
  role: RuntimeAgentRole;
  modelId: string;
  providerName: string;
  /** models.dev 参考单价（每百万 token，USD） */
  rates?: RoutePricingRates;
  /** catalog 原始单价，用于手动覆盖面板的「自动」提示 */
  catalogRates?: RoutePricingRates;
  /** 完整说明，用于悬停提示 */
  pricingLabel?: string;
  pricingResolved: boolean;
}

export interface CommitModelPricingHint {
  candidateModelId: string;
  modelId: string;
  providerName: string;
  rates?: RoutePricingRates;
  catalogRates?: RoutePricingRates;
  pricingLabel?: string;
  pricingResolved: boolean;
}

export interface RouteCapabilityHint {
  role: RuntimeAgentRole;
  modelId: string;
  providerName: string;
  supportsImageInput: boolean;
  supportsReasoning: boolean;
  /** PI provider-native web search; default true when omitted from manualSpec. */
  supportsNativeWebSearch?: boolean;
  /** Codex remote compaction; default false when omitted from manualSpec. */
  supportsRemoteCompaction?: boolean;
  capabilitiesResolved: boolean;
  contextTokens?: number;
  maxOutputTokens?: number;
  contextLimitResolved: boolean;
  /** catalog 原始能力，用于手动覆盖面板的「自动」提示 */
  catalogSupportsImageInput?: boolean;
  catalogSupportsReasoning?: boolean;
  catalogContextTokens?: number;
  catalogMaxOutputTokens?: number;
  modelsDevMapping?: ModelsDevMapping;
  modelsDevLabel?: string;
  /** 自动匹配命中的 models.dev 模型（非手动映射） */
  resolvedModelsDevMapping?: ModelsDevMapping;
  resolvedModelsDevLabel?: string;
}

export interface ModelsDevModelOption {
  providerKey: string;
  modelId: string;
  displayName: string;
}

export interface ThreadSubagentSessionTiming {
  agentId: string;
  role: RuntimeAgentRole;
  phase?: "planning" | "execution" | "ask";
  status: "active" | "stopped" | "handed_off";
  startedAt: string;
  lastActiveAt: string;
  endedAt?: string;
  accumulatedMs: number;
  /** Active processing duration (accumulated + current segment when active). */
  durationMs: number;
}

export interface ThreadSubagentMetricsSummary {
  agentId: string;
  role: RuntimeAgentRole;
  status: "active" | "stopped";
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  contextOccupied: number;
  contextLimit?: number;
  ecoCostUsd: number;
  modelId?: string;
  lastRequestKey?: string;
  ecoCostBreakdown?: TokenCostBreakdown;
}

export interface ThreadLiveEvent {
  threadId: string;
  type: string;
  message: string;
  /** Live-only overlay mirrored from the main-process cancelling set. */
  cancelling?: boolean;
  title?: string;
  /** Whether title generation is currently in progress. */
  titleGenerating?: boolean;
  codexTitleStep?: number;
  role?: RuntimeAgentRole | "system" | "thinking" | "tool" | "user";
  stream?: boolean;
  /** Set when the main process persisted this event in the durable V2 activity source. */
  activityLine?: ThreadActivityLine;
  plan?: Pick<ThreadPendingPlan, "analysis" | "plan" | "userPrompt" | "planFilePath">;
  planApproval?: PlanApprovalRequest;
  clarification?: ClarificationRequest;
  bashApproval?: BashApprovalRequest;
  followUp?: ThreadPendingFollowUp;
  usage?: ThreadUsageSnapshot;
  modelId?: string;
  /** Cumulative SDK-estimated cost across all query() calls in this thread. */
  totalCostUsd?: number;
  modelUsage?: Record<string, ThreadModelUsageEntry>;
  billing?: ThreadBillingSnapshot;
  context?: ThreadContextSnapshot;
  projection?: ThreadRunProjectionSnapshot;
  subagentSessions?: ThreadSubagentSessionTiming[];
  apiError?: ThreadApiErrorInfo;
  runtimeConfig?: ThreadRuntimeConfig;
  /**
   * Present when a thread's pending cross-Harness context handoff changes (`null` clears it).
   */
  pendingContextHandoff?: import("./thread-context-handoff").PendingContextHandoffSummary | null;
  /**
   * Content digest of global model + workflow settings (see settings:digest).
   * Present on `settings.updated` so clients can skip a full pull when unchanged.
   */
  settingsDigest?: string;
  /** ACP/Codex/PI session id captured for resume; patches ThreadSummary.externalSessionId. */
  externalSessionId?: string;
  /** ACP `available_commands_update` slash commands advertised for this session (e.g. AGY `/usage`, `/compact`). */
  acpAvailableCommands?: import("@eco/shared").AcpAvailableCommand[];
  tool?: ThreadRunToolMetadata;
  /** Restore composer after a zero-output ACP start failure discarded the turn. */
  composerRestore?: {
    prompt: string;
    attachments?: PromptImageAttachment[];
    /** Opaque revision used for compare-and-delete acknowledgement. */
    revision?: string;
  };
  /**
   * When set, patches ThreadSummary.prompt (e.g. clear after unstarted first-turn discard
   * so the Feed does not re-show the prompt via showThreadPrompt).
   */
  threadPrompt?: string;
  /** Present when follow-up auto-drain pause state changes (or on failed/blocked). */
  followUpQueuePaused?: boolean;
  /** Queue membership after the follow-up event was recorded. */
  hasQueuedFollowUps?: boolean;
}

export interface ThreadApiErrorInfo {
  statusCode?: number;
  code?: string;
  message: string;
  model?: string;
  codexErrorInfo?: unknown;
  additionalDetails?: string;
  rawTurnError?: unknown;
  param?: string;
  logicalRequestId?: string;
  providerRequestId?: string;
  responseId?: string;
  accountId?: string;
  threadId?: string;
  turnId?: string;
  runAttemptId?: string;
}

export interface ThreadActivityLine {
  id: string;
  role: string;
  message: string;
  stream?: boolean;
  /** SDK-backed target that can be used to fork from this user message. */
  rewindTarget?: ThreadActivityRewindTarget;
  /** Sub-agent instance id (SDK session_id / SubagentStart agent_id). */
  agentId?: string;
  /** Structured API failure from OTLP api_error event (not parsed from stream text). */
  apiError?: ThreadApiErrorInfo;
}

export interface ThreadUsageLedgerEventView {
  id: string;
  source: BillingUsageSource;
  role: RuntimeAgentRole;
  routeRole: RuntimeAgentRole;
  billingRole: RuntimeAgentRole;
  modelId?: string;
  aliasModelId?: string;
  providerId?: string;
  agentId?: string;
  requestKey?: string;
  providerRequestId?: string;
  attributionStatus: "attributed" | "pending" | "unattributed";
  attributionReason?: string;
  usageKind: "request_final" | "request_partial" | "assistant_fallback" | "context" | "session_total";
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  reasoningTokens?: number;
  /** Gateway-measured time to first content token (ms), when known. */
  ttftMs?: number;
  /** Gateway-measured first-chunk → stream-end window (ms, new-api generationMs). */
  generationMs?: number;
  /** Gateway-measured network RTT estimate (ms): upstream start → first headers. */
  firstHeadersMs?: number;
  /** Gateway-measured time to first text token delta (ms): upstream start → first content token. */
  firstTokenMs?: number;
  /** Feed logical request id — joins multi-invocation rows onto one span. */
  logicalRequestId?: string;
  /** Client-side request span start (fallback timing for rows without gateway timing). */
  spanStartedAt?: string;
  /** Client-side first narrative delta time (fallback timing). */
  spanFirstTokenAt?: string;
  /** Client-side request span end (fallback timing). */
  spanEndedAt?: string;
  ecoCostUsd?: number;
  reportedCostUsd?: number;
  pricingResolved?: boolean;
  observedAt: string;
}

export interface ThreadActivityRewindTarget {
  activityLineId: string;
  /** Current provider message id. Deprecated for new edit RPCs; server resolves it. */
  userMessageId?: string;
}

export function isGitGenerateCommitMessageRequest(value: unknown): value is GitGenerateCommitMessageRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    typeof record.includeUnstaged === "boolean" &&
    (record.modelSelection === undefined || isAuxiliaryModelSelection(record.modelSelection))
  );
}

export function parseGitListCommitModelOptionsRequest(value: unknown): GitListCommitModelOptionsRequest {
  if (!isGitListCommitModelOptionsRequest(value)) {
    throw new Error("Invalid git list commit model options request.");
  }
  return value.includePricing === undefined ? {} : { includePricing: value.includePricing };
}

export function isGitListCommitModelOptionsRequest(
  value: unknown,
): value is GitListCommitModelOptionsRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const includePricing = (value as Record<string, unknown>).includePricing;
  return includePricing === undefined || typeof includePricing === "boolean";
}

export function parseGitSaveCommitModelPreferenceRequest(
  value: unknown,
): GitSaveCommitModelPreferenceRequest {
  if (!value || typeof value !== "object") {
    throw new Error("Invalid git save commit model preference request.");
  }
  const record = value as Record<string, unknown>;
  const candidateModelId = typeof record.candidateModelId === "string" ? record.candidateModelId.trim() : "";
  if (!candidateModelId || candidateModelId === "auto") {
    throw new Error("Invalid git save commit model preference request.");
  }
  if (record.accountId !== undefined && (typeof record.accountId !== "string" || !record.accountId.trim())) {
    throw new Error("Invalid Git commit model account.");
  }
  return { candidateModelId, ...(typeof record.accountId === "string" ? { accountId: record.accountId.trim() } : {}) };
}

export function isGitSaveCommitModelPreferenceRequest(
  value: unknown,
): value is GitSaveCommitModelPreferenceRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.candidateModelId !== "string" || !record.candidateModelId.trim()) {
    return false;
  }
  return record.accountId === undefined || (typeof record.accountId === "string" && Boolean(record.accountId.trim()));
}

export function isGitListCommitsRequest(value: unknown): value is GitListCommitsRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    typeof record.skip === "number" &&
    Number.isFinite(record.skip) &&
    typeof record.limit === "number" &&
    Number.isFinite(record.limit) &&
    record.limit > 0 &&
    (record.all === undefined || typeof record.all === "boolean")
  );
}

export function isGitGetCommitDetailRequest(value: unknown): value is GitGetCommitDetailRequest {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    record.workspacePath.trim().length > 0 &&
    typeof record.sha === "string" &&
    /^[0-9a-fA-F]{4,64}$/.test(record.sha)
  );
}

export function isGitCommitRequest(value: unknown): value is GitCommitRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    typeof record.includeUnstaged === "boolean" &&
    (record.modelSelection === undefined || isAuxiliaryModelSelection(record.modelSelection))
  );
}

export function isGitPushRequest(value: unknown): value is GitPushRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.workspacePath === "string";
}

export function isGitFetchRequest(value: unknown): value is GitFetchRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.workspacePath === "string";
}

export function isGitPullRequest(value: unknown): value is GitPullRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.workspacePath === "string";
}

export function isRunPackageScriptRequest(value: unknown): value is RunPackageScriptRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    typeof record.script === "string" &&
    (record.args === undefined || typeof record.args === "string") &&
    (record.prefix === undefined || typeof record.prefix === "string") &&
    (record.threadId === undefined || typeof record.threadId === "string")
  );
}

export function isSavePackageScriptArgsRequest(value: unknown): value is SavePackageScriptArgsRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    typeof record.script === "string" &&
    (record.args === undefined || typeof record.args === "string") &&
    (record.prefix === undefined || typeof record.prefix === "string")
  );
}

export function isPackageScriptTerminalLaunchPayload(
  value: unknown,
): value is PackageScriptTerminalLaunchPayload {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    typeof record.sessionId === "string" &&
    typeof record.script === "string" &&
    (record.taskId === undefined || typeof record.taskId === "string") &&
    (record.commandLabel === undefined || typeof record.commandLabel === "string") &&
    Array.isArray(record.command) &&
    record.command.every((entry) => typeof entry === "string")
  );
}

export function isBackgroundTerminalListRequest(value: unknown): value is BackgroundTerminalListRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    (record.workspacePath === undefined || typeof record.workspacePath === "string") &&
    (record.threadId === undefined || typeof record.threadId === "string") &&
    (record.startupScriptId === undefined || typeof record.startupScriptId === "string")
  );
}

export function isStartupScriptSaveInput(value: unknown): value is StartupScriptSaveInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    (record.id === undefined || (typeof record.id === "string" && Boolean(record.id.trim()))) &&
    typeof record.name === "string" &&
    typeof record.workspacePath === "string" &&
    typeof record.command === "string"
  );
}

export function isStartupScriptIdRequest(value: unknown): value is StartupScriptIdRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 1 &&
    typeof record.id === "string" &&
    Boolean(record.id.trim())
  );
}

export function isStartupScriptChooseDirectoryRequest(
  value: unknown,
): value is StartupScriptChooseDirectoryRequest {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).every((key) => key === "defaultPath") &&
    (record.defaultPath === undefined || typeof record.defaultPath === "string")
  );
}

export function isBackgroundTerminalStartRequest(value: unknown): value is BackgroundTerminalStartRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    Array.isArray(record.command) &&
    record.command.length > 0 &&
    record.command.every((entry) => typeof entry === "string") &&
    (record.label === undefined || typeof record.label === "string") &&
    (record.threadId === undefined || typeof record.threadId === "string")
  );
}

export function isBackgroundTerminalOpenRequest(value: unknown): value is BackgroundTerminalOpenRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.taskId === "string";
}

export function isBackgroundTerminalStopRequest(value: unknown): value is BackgroundTerminalStopRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.taskId === "string";
}

export function isCodexBackgroundTerminalTerminateRequest(
  value: unknown,
): value is CodexBackgroundTerminalTerminateRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.codexThreadId === "string" &&
    Boolean(record.codexThreadId.trim()) &&
    typeof record.processId === "string" &&
    Boolean(record.processId.trim())
  );
}

export const isPiBashTaskStopRequest = isClaudeBackgroundTaskStopRequest;

export function isClaudeBackgroundTaskStopRequest(
  value: unknown,
): value is ClaudeBackgroundTaskStopRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.threadId === "string" &&
    Boolean(record.threadId.trim()) &&
    typeof record.taskId === "string" &&
    Boolean(record.taskId.trim())
  );
}

export function isTerminalSpawnRequest(value: unknown): value is TerminalSpawnRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspacePath === "string" &&
    (record.cols === undefined || typeof record.cols === "number") &&
    (record.rows === undefined || typeof record.rows === "number")
  );
}

export function isSshBookmarkSaveInput(
  value: unknown,
): value is import("./ssh-bookmarks").SshBookmarkSaveInput {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === "string" &&
    typeof record.host === "string" &&
    typeof record.username === "string" &&
    (record.authType === "password" || record.authType === "key") &&
    (record.id === undefined || typeof record.id === "string") &&
    (record.port === undefined || typeof record.port === "number") &&
    (record.keySource === undefined || record.keySource === "path" || record.keySource === "stored") &&
    (record.keyPath === undefined || typeof record.keyPath === "string") &&
    (record.password === undefined || typeof record.password === "string") &&
    (record.storedKey === undefined || typeof record.storedKey === "string") &&
    (record.extraArgs === undefined || typeof record.extraArgs === "string")
  );
}

export function isSshBookmarkDeleteRequest(value: unknown): value is SshBookmarkDeleteRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && record.id.trim().length > 0;
}

export function isSshBookmarkConnectRequest(value: unknown): value is SshBookmarkConnectRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.workspacePath === "string" && typeof record.bookmarkId === "string";
}

export function isTerminalListRequest(value: unknown): value is TerminalListRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record.workspacePath === undefined || typeof record.workspacePath === "string";
}

export function isTerminalInputRequest(value: unknown): value is TerminalInputRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.sessionId === "string" && typeof record.data === "string";
}

export function isTerminalResizeRequest(value: unknown): value is TerminalResizeRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.sessionId === "string" && typeof record.cols === "number" && typeof record.rows === "number"
  );
}

export function isTerminalKillRequest(value: unknown): value is TerminalKillRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.sessionId === "string";
}

export function isTerminalStreamEvent(value: unknown): value is TerminalStreamEvent {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.type === "started") {
    return typeof record.sessionId === "string" && typeof record.workspacePath === "string";
  }
  if (record.type === "output") {
    return typeof record.sessionId === "string" && typeof record.data === "string";
  }
  if (record.type === "exit") {
    return typeof record.sessionId === "string" && typeof record.exitCode === "number";
  }
  if (record.type === "error") {
    return typeof record.sessionId === "string" && typeof record.message === "string";
  }
  return false;
}

export type {
  StorageCategoryId,
  StorageCategoryUsage,
  StorageCleanupAction,
  StorageCleanupOlderThanUnit,
  StorageCleanupRequest,
  StorageCleanupResult,
  StorageCleanupProgress,
  StorageUnmeteredId,
  StorageUnmeteredItem,
  StorageUsageSnapshot,
} from "./storage-usage";

export function isStorageCleanupRequest(
  value: unknown,
): value is import("./storage-usage").StorageCleanupRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  const action = record.action;
  if (
    action !== "clearLogs" &&
    action !== "clearCodexHomeCaches" &&
    action !== "clearCodexSessions" &&
    action !== "clearClaudeSessions" &&
    action !== "clearPiAgent" &&
    action !== "clearGrokSessions" &&
    action !== "clearAntigravityCaches" &&
    action !== "clearAntigravityOrphanSessions" &&
    action !== "clearAntigravitySessions" &&
    action !== "clearMediaAttachments" &&
    action !== "purgeImageLibraryTrash" &&
    action !== "clearBrowserCaches" &&
    action !== "clearOrphanWorktrees" &&
    action !== "clearOldConversations" &&
    action !== "clearAllConversations" &&
    action !== "vacuumDatabase"
  ) {
    return false;
  }
  if (record.options === undefined) {
    return action !== "clearOldConversations";
  }
  if (!record.options || typeof record.options !== "object") {
    return false;
  }
  const options = record.options as Record<string, unknown>;
  if (
    options.olderThanDays !== undefined &&
    (typeof options.olderThanDays !== "number" || !Number.isFinite(options.olderThanDays))
  ) {
    return false;
  }
  if (options.olderThanValue !== undefined) {
    if (typeof options.olderThanValue !== "number" || !Number.isFinite(options.olderThanValue)) {
      return false;
    }
  }
  if (options.olderThanUnit !== undefined) {
    if (options.olderThanUnit !== "hours" && options.olderThanUnit !== "days") {
      return false;
    }
  }
  if (options.orphansOnly !== undefined && typeof options.orphansOnly !== "boolean") {
    return false;
  }
  if (action === "clearOldConversations") {
    const valueOk =
      typeof options.olderThanValue === "number" &&
      Number.isFinite(options.olderThanValue) &&
      options.olderThanValue > 0;
    const unitOk = options.olderThanUnit === "hours" || options.olderThanUnit === "days";
    if (!valueOk || !unitOk) {
      return false;
    }
  }
  return true;
}

export type { BrowserSetViewportRequest } from "./browser-viewport";
