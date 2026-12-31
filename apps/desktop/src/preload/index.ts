import { FIRST_RUN_CHANNELS, type FirstRunKind, type FirstRunOutcome, type FirstRunState } from "../shared/first-run";
import type { MoriQueueControl, MoriQueueEdit, MoriQueueReorder } from "../shared/mori-queue-control";
import type { QuotaPoolsState, QuotaPoolProvider } from "../shared/quota-pool";
import type { MoriSubagentRole, MoriSubagentRoleInput } from "../shared/mori-subagent-roles";
import type { ProjectSubagentSettingsRequest, ProjectSubagentSettingsUpdate, ProjectSubagentSettingsView } from "../shared/project-subagent-settings";
import type { TailscaleAction, TailscaleSnapshot } from "../shared/tailscale-control";
import type { ConversationFeedWindow, ConversationFeedWindowRequest, ConversationSubagentPage, ConversationSubagentTextChunk } from "../shared/conversation-feed-window";
import type {
  ThreadHarnessSwitchRequest,
  ThreadHarnessSwitchResult,
} from "../shared/thread-context-handoff";
import type { VisionModelTestRequest, VisionModelTestResult } from "../shared/vision-model-test";
import type { ImageLibraryQuery, ImageLibraryPage, LibraryImage, ImageLibraryReadResult, ImageLibraryBatchResult } from "../shared/image-library";
import type { KeyboardShortcutsSnapshot, ShortcutBindings } from "../shared/keyboard-shortcuts";
import type { AccountUsageHistory, AccountUsageQuery, UsageOverview, UsageOverviewQuery } from "../shared/account-usage";
import { MORI_ASSISTANT_CHANNELS as MORI } from "../shared/mori-assistant";
import type { MoriAssistantNotice, MoriAssistantSettings, MoriAssistantSnapshot } from "../shared/mori-assistant";
import { MORI_ASSISTANTS_CHANNELS as MORI_ASSISTANTS } from "../shared/mori-assistants";
import type {
  AssistantChangedEvent,
  AssistantProfileSummary,
  CreateWorkAssistantInput,
  DeleteWorkAssistantInput,
  UpdateAssistantProfileInput,
} from "../shared/mori-assistants";
import { MORI_OPERATOR_CHANNELS as MORI_OPERATOR } from "../shared/im-operator";
import { MORI_TRAY_CHANNELS as MORI_TRAY } from "../shared/mori-tray";
import type { MoriTrayState } from "../shared/mori-tray";
import type {
  AssistantWorkItemDetail,
  AssistantWorkItemLogRecord,
  AssistantWorkItemRecord,
  IMChannelPublicRecord,
  KnowledgeDocDetail,
  KnowledgePage,
  KnowledgeCitation,
  KnowledgeConfig,
  KnowledgeDocRecord,
  MemoryProposalStatus,
  MessageBatchRecord,
  OperatorAppendWorkItemLogInput,
  OperatorBatchTraceDetail,
  OperatorBindOwnerIdentityInput,
  OperatorDeleteWorkItemInput,
  OperatorIngestKnowledgeUrlInput,
  OperatorListChatsInput,
  OperatorListChatsResult,
  OperatorListWorkItemsInput,
  OperatorMemberSyncResponse,
  OperatorMemoryProposalRecord,
  OperatorMemoryRecord,
  OperatorMergeMemoriesInput,
  OperatorPolicyRevisionRecord,
  OperatorPolicyState,
  OperatorProjectView,
  OperatorResolveDraftReplyInput,
  OperatorResolveMemoryProposalInput,
  OperatorResolveRequestCardInput,
  OperatorSaveFeishuChannelInput,
  OperatorSaveLocalKnowledgeInput,
  SaveMem0SettingsInput,
  OperatorSaveMemoryInput,
  OperatorSaveProjectProfileInput,
  OperatorSaveWorkItemInput,
  OperatorSearchKnowledgeInput,
  OperatorSearchMemoriesInput,
  OperatorSnapshot,
  OperatorTestChannelInput,
  OperatorTestChannelResult,
  OperatorToggleChannelInput,
  OperatorTriggerWorkFollowUpInput,
  OperatorTriggerWorkFollowUpResult,
  OperatorUnbindOwnerIdentityInput,
  OperatorUpdateKnowledgeMetaInput,
  OperatorUpdatePrincipalInput,
  PrincipalRecord,
  OperatorActivationState,
  OperatorSetActivationInput,
  RequestCardRecord,
  DispatchJobRecord,
  DocWriteRequestRecord,
  OperatorWriteKnowledgeFeishuInput,
  OperatorWriteKnowledgeFeishuResult,
  OperatorResolveDocWriteRequestInput,
} from "../shared/im-operator";
import type { VideoInput, VideoReview, VideoSettings, VideoSettingsSnapshot } from "../shared/video-generation";
import type { GenerationToolContext, GenerationToolRequest } from "../shared/generation-tools";
import type {
  ImageGenerationSettingsSaveInput,
  ImageGenerationSourceInput,
  ImageGenerationToolInput,
} from "../shared/image-generation";
import type { TtsToolInput } from "../shared/tts";
import type { ProjectTodo, ProjectTodoCompose, ProjectTodoSave, ProjectTodoTrash } from "../shared/project-todos";
import type { ReadAloudSettingsInput, ReadAloudSettingsSnapshot, ReadAloudStatus, ReadAloudStartInput, ReadAloudStartResult, ReadAloudSegmentInput, ReadAloudSegmentResult, ReadAloudReadInput, ReadAloudReadResult } from "../shared/tts";
import type { TtsArtifact, TtsArtifactReadRequest, TtsArtifactReadResult, TtsProfileSaveInput, TtsProfileSnapshot, TtsSettingsSnapshot } from "../shared/tts";
import type { ScheduleCreateInput, ScheduleUpdateInput, ScheduleTrigger, ScheduleDefinition, ScheduleOccurrence, SchedulingSnapshot } from "../shared/scheduling";
import type {
  ConversationBootstrap,
  ConversationCapabilities,
  ConversationDetailItem,
  ConversationDetailsPage,
  ConversationHead,
  ConversationMessage,
  ConversationMessagesPage,
  ConversationRun,
  ConversationSendMessageResult,
  ConversationSyncPage,
  ConversationToolsPage,
} from "@eco/shared";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { DesktopUpdateState } from "../shared/desktop-update";
import type {
  OpenAIAccount,
  OpenAIAccountAssistantAction,
  OpenAIAccountAssistantActionResult,
  OpenAIAccountAssistantState,
  OpenAIAccountAssistantTarget,
  OpenAIAccountCreateInput,
  OpenAIAccountDetails,
  OpenAIAccountImportResult,
  OpenAIAccountQuota,
  OpenAIAccountImageQuota,
  OpenAIAccountUpdateInput,
} from "../shared/openai-account";
import type { SupabaseDeploymentConnection, SupabaseDeploymentSnapshot } from "../shared/supabase-deployment";
import {
  type AddCodexCatalogModelRequest,
  type AgentTemplate,
  type AgentTemplateExportRequest,
  type AgentTemplateExportResult,
  type AgentTemplateImportResult,
  type AppMenuCommand,
  type AsrInputDeviceSaveInput,
  type AsrProfileActivateRequest,
  type AsrProfileDeleteRequest,
  type AsrProfileSaveInput,
  type AsrProfileSnapshot,
  type AsrProfilesSnapshot,
  type AsrSettingsInput,
  type AsrSettingsSnapshot,
  type AsrTranscribeRequest,
  type AsrTranscribeResult,
  type BackgroundTerminalListRequest,
  type BackgroundTerminalOpenRequest,
  type BackgroundTerminalStartRequest,
  type BackgroundTerminalStopRequest,
  type BackgroundTerminalStopResult,
  type BackgroundTerminalTask,
  type StartupScript,
  type StartupScriptChooseDirectoryRequest,
  type StartupScriptIdRequest,
  type StartupScriptSaveInput,
  type BashApprovalRequest,
  type BashApprovalResolvePayload,
  type BrowserAgentPresenceEvent,
  type BrowserCloseRequest,
  type BrowserFocusRequest,
  type BrowserNavigateRequest,
  type BrowserOpenRequest,
  type BrowserRegisterGuestRequest,
  type BrowserSettingsSnapshot,
  type BrowserSetUiScopeRequest,
  type BrowserSetVisibleRequest,
  type BrowserSetViewportRequest,
  type BrowserViewState,
  type CandidateModelInput,
  type CandidateModelView,
  type CenterServerAccountAuthResult,
  type CenterServerApproveVaultClaimResult,
  type CenterServerCreatePairingResult,
  type CenterServerDeviceBindingView,
  type CenterServerDevicePresenceView,
  type CenterServerRegisterDesktopRequest,
  type CenterServerRegisterDesktopResult,
  type CenterServerRemoveConnectionOptions,
  type CenterServerRemoveConnectionResult,
  type CenterServerRequestVaultClaimResult,
  type CenterServerSettingsInput,
  type CenterServerSettingsSnapshot,
  type CenterServerSignInRequest,
  type CenterServerSignUpRequest,
  type CenterServerSubmitVaultClaimCodeResult,
  type CenterServerSyncConfigResult,
  type CenterServerSyncDomain,
  type CenterServerSyncDomainResult,
  type CenterServerSyncStatusSnapshot,
  type CenterServerTestConnectionRequest,
  type CenterServerTestConnectionResult,
  type CenterServerVaultClaimView,
  type CenterServerVaultStatus,
  type ClarificationDismissPayload,
  type ClarificationRequest,
  type ClarificationSubmitPayload,
  type ClarificationSubmitResult,
  type ClipboardReadImageResult,
  type ClipboardWriteImageRequest,
  type CodexBackgroundTerminal,
  type CodexBackgroundTerminalTerminateRequest,
  type CodexBackgroundTerminalTerminateResult,
  type AcpProcessView,
  type CodexAppServerProcessView,
  type PiBashTask,
  type PiBashTaskStopRequest,
  type PiBashTaskStopResult,
  type ClaudeBackgroundTask,
  type ClaudeBackgroundTaskStopRequest,
  type ClaudeBackgroundTaskStopResult,
  type CodexModelCatalogSnapshot,
  type ComposerDraftDeleteRequest,
  type ComposerDraftDeleteResult,
  type ComposerDraftRecord,
  type ComposerDraftSaveRequest,
  type LandingComposerDraftSummary,
  type ConversationV2ProjectionExtras,
  type CoreAvailabilitySnapshot,
  type GrokAgentsListResult,
  type GrokApiKeyImportResult,
  type GrokApiKeyInput,
  type GrokApiKeyView,
  type GrokAccountQuotaResult,
  type GrokModelOption,
  type GitCheckoutBranchRequest,
  type GitCommitRequest,
  type GitCommitResult,
  type GitCreateBranchRequest,
  type GitDiscardWorkspaceChangesRequest,
  type GitDiscardWorkspaceChangesResult,
  type GitFetchRequest,
  type GitFetchResult,
  type GitGenerateCommitMessageDeltaPayload,
  type GitGenerateCommitMessageRequest,
  type GitGenerateCommitMessageReply,
  type GitGetWorkspaceFileDiffRequest,
  type GitListCommitModelOptionsRequest,
  type GitListCommitModelOptionsResult,
  type GitCommitDetailResult,
  type GitGetCommitDetailRequest,
  type GitListCommitsRequest,
  type GitListCommitsResult,
  type GitPullRequest,
  type GitPullResult,
  type GitPushRequest,
  type GitPushResult,
  type GitSettingsSnapshot,
  type GitWorkingTreeStatus,
  type ImageDisplayArtifact,
  type ImageDisplayArtifactDeleted,
  type ImageDisplayArtifactReadRequest,
  type ImageDisplayReadResult,
  type ImageGenerationArtifact,
  type ImageGenerationArtifactReadRequest,
  type ImageGenerationArtifactReadResult,
  type ImageGenerationProfileSaveInput,
  type ImageGenerationProfileSnapshot,
  type ImageGenerationSettingsSnapshot,
  type ChatGptWebImageModelCatalogSnapshot,
  type ImageRevealInFolderRequest,
  type ImageViewReadRequest,
  type ImageViewReadResult,
  type IntegratedWebSearchSettingsSaveInput,
  type IntegratedWebSearchSettingsSnapshot,
  type IntegratedWebSearchTestInput,
  type IntegratedWebSearchTestResult,
  type IntegrationAvailabilitySnapshot,
  IPC_CHANNELS,
  type IpcChannel,
  type LinkAgentsSkillsRequest,
  type LinkAgentsSkillsResult,
  type ListUpstreamModelsRequest,
  type ListUpstreamModelsResult,
  type MainAgentPromptResource,
  type McpServerCheckProgress,
  type McpServerCheckResult,
  type McpServerConfigInput,
  type McpServerConfigView,
  type McpSettingsSnapshot,
  type ModelSettingsSnapshot,
  type ModelsDevModelOption,
  type PackageScriptsListResult,
  type PackageScriptTerminalLaunchPayload,
  type PersonalizationSettingsSnapshot,
  type ProjectIntegrationsSettingsSnapshot,
  type ProjectMcpSettingsSnapshot,
  type ProjectOrchestrationSettingsSnapshot,
  type ProjectOrchestrationSettingsUpdate,
  type ProjectSkillsSettingsSnapshot,
  type ProjectTerminalSettingsSnapshot,
  type PromptImageAttachment,
  type PromptImageReadChunkResult,
  type PromptImageReleaseRequest,
  type PromptImageStageRequest,
  type PromptImageStageResult,
  type ProviderConfigInput,
  type ProviderConfigView,
  type ProviderDeleteResult,
  type RouteCapabilityHint,
  type RoutePricingHint,
  type RunPackageScriptRequest,
  type RuntimeRoleRouteConfig,
  type SavePackageScriptArgsRequest,
  type SavePackageScriptArgsResult,
  type SkillCatalogInstallRequest,
  type SkillCatalogInstallResult,
  type SkillCatalogSearchRequest,
  type SkillCatalogSearchResult,
  type SkillsListResult,
  type SkillUninstallRequest,
  type SkillUninstallResult,
  type StartPackageScriptResult,
  type StorageCleanupRequest,
  type StorageCleanupResult,
  type StorageCleanupProgress,
  type StorageUsageSnapshot,
  type TerminalInputRequest,
  type TerminalListRequest,
  type TerminalResizeRequest,
  type TerminalSessionView,
  type TerminalSpawnRequest,
  type TerminalSpawnResult,
  type TerminalStreamEvent,
  type TestProviderConnectionRequest,
  type TestProviderConnectionResult,
  type ThreadAppliedDiffResult,
  type ThreadApprovalNotificationRequest,
  type ThreadApprovalNotificationResult,
  type ThreadApprovePlanRequest,
  type ThreadCancelRequest,
  type ThreadClarificationNotificationRequest,
  type ThreadClarificationNotificationResult,
  type ThreadCompletionNotificationRequest,
  type ThreadCompletionNotificationResult,
  type ThreadContinueResult,
  type ThreadDeleteRequest,
  type ThreadDeleteResult,
  type ThreadDismissPlanRequest,
  type ThreadFollowUpCancelRequest,
  type ThreadFollowUpToTodoRequest,
  type ThreadFollowUpToTodoResult,
  type ThreadFollowUpEditingRequest,
  type ThreadFollowUpEditingResult,
  type ThreadFollowUpEnqueueRequest,
  type ThreadFollowUpEscalateRequest,
  type ThreadFollowUpListResult,
  type ThreadFollowUpMutationResult,
  type ThreadFollowUpQueuePausedRequest,
  type ThreadFollowUpQueuePausedResult,
  type ThreadFollowUpMergeRequest,
  type ThreadFollowUpReorderRequest,
  type ThreadFollowUpSplitRequest,
  type ThreadFollowUpSplitResult,
  type ThreadFollowUpUpdateRequest,
  type ThreadPendingPlan,
  type ThreadRetryFromMessageRequest,
  type ThreadRevertAppliedDiffResult,
  type ThreadRewriteFromMessageRequest,
  type ThreadRollbackResult,
  type ThreadSessionBootstrapResult,
  type ThreadStartRequest,
  type ThreadStartResult,
  type ThreadSummary,
  type ThreadWechatFollowRequest,
  type ThreadUpdateRuntimeConfigRequest,
  type ThreadUserMessageEditGetRequest,
  type ThreadUserMessageEditGetResult,
  type ComposerPredictionUpdateEvent,
  type WorkflowSettingsSnapshot,
  type WorkspaceDeletePathRequest,
  type WorkspaceDiffResult,
  type WorkspaceDirectoryListing,
  type WorkspaceFileBrowserRequest,
  type WorkspaceFileDiffResult,
  type WorkspaceFileEntry,
  type WorkspacePathInfo,
  type WorkspaceFileReadRequest,
  type WorkspaceFileReadResult,
  type WorkspaceFileWriteRequest,
  type WorkspaceFileWriteResult,
  type WorkspaceInfo,
  type WorkspaceOpenResult,
  type WorktreeApplyResult,
  type WorktreeStatusResult,
} from "../shared/ipc";
import type { AppLocalePreference } from "../shared/locale";
import type { NotificationSettingsSnapshot } from "../shared/notification-settings";
import type { WebChatListSnapshot, WebChatListView } from "../shared/web-chat-list";

import type { ThreadForkFromMessageRequest, ThreadForkFromMessageResult } from "../shared/ipc";

type InvokePayload = Record<string, unknown> | undefined;

function resolveWindowsBackdropVersion(): "win10" | "win11" | undefined {
  const argument = process.argv.find((value) => value.startsWith("--eco-windows-backdrop="));
  const version = argument?.slice("--eco-windows-backdrop=".length);
  return version === "win10" || version === "win11" ? version : undefined;
}

import {
  mapTermProgramToScreenHost,
  PACKAGED_SCREEN_RECORDING_APP_LABEL,
} from "../shared/computer-use-screen-host";

/** Sandboxed preload cannot use `electron.app` — infer packaging from process. */
function resolvePreloadIsPackaged(): boolean {
  return process.defaultApp !== true;
}

const preloadIsPackaged = resolvePreloadIsPackaged();

function resolvePreloadScreenRecordingAppLabel(): string {
  try {
    const label = ipcRenderer.sendSync(IPC_CHANNELS.appScreenRecordingAppLabel);
    if (typeof label === "string" && label.trim()) {
      return label.trim();
    }
  } catch {
    // Main may not have registered yet in odd boot races; fall through.
  }
  if (preloadIsPackaged) {
    return PACKAGED_SCREEN_RECORDING_APP_LABEL;
  }
  return mapTermProgramToScreenHost(process.env.TERM_PROGRAM) ?? "Electron";
}

const api = {
  setKeyboardShortcutRecording(active: boolean): Promise<void> { return ipcRenderer.invoke(IPC_CHANNELS.keyboardShortcutsRecording, active); },
  getKeyboardShortcuts(): Promise<KeyboardShortcutsSnapshot> { return ipcRenderer.invoke(IPC_CHANNELS.keyboardShortcutsGet); },
  saveKeyboardShortcuts(bindings: ShortcutBindings): Promise<KeyboardShortcutsSnapshot> { return ipcRenderer.invoke(IPC_CHANNELS.keyboardShortcutsSave, bindings); },
  onKeyboardShortcutsChanged(callback: (snapshot: KeyboardShortcutsSnapshot) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: KeyboardShortcutsSnapshot) => callback(snapshot);
    ipcRenderer.on(IPC_CHANNELS.keyboardShortcutsChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.keyboardShortcutsChanged, listener);
  },
  moriFeishuRooms(id: string, selected?: string): Promise<import("../shared/feishu-rooms").FeishuRoomView> {
    return ipcRenderer.invoke(MORI_ASSISTANTS.groups, id, selected);
  },
  moriWorkGroupFeed(id: string, limit?:number): Promise<import("../shared/work-group-feed").WorkGroupFeed> {
    return ipcRenderer.invoke(MORI_ASSISTANTS.workGroupFeed,id,limit);
  },
  moriAssistantsList(): Promise<AssistantProfileSummary[]> { return ipcRenderer.invoke(MORI_ASSISTANTS.list); },
  moriAssistantsCreate(input: CreateWorkAssistantInput): Promise<AssistantProfileSummary> { return ipcRenderer.invoke(MORI_ASSISTANTS.create, input); },
  moriAssistantsUpdateMeta(input: UpdateAssistantProfileInput): Promise<AssistantProfileSummary> { return ipcRenderer.invoke(MORI_ASSISTANTS.updateMeta, input); },
  moriAssistantsDelete(input: DeleteWorkAssistantInput): Promise<{ deleted: boolean; activeAssistantId: string }> { return ipcRenderer.invoke(MORI_ASSISTANTS.delete, input); },
  moriAssistantsActiveGet(): Promise<string> { return ipcRenderer.invoke(MORI_ASSISTANTS.activeGet); },
  moriAssistantsActiveSet(assistantId: string): Promise<string> { return ipcRenderer.invoke(MORI_ASSISTANTS.activeSet, assistantId); },
  onMoriAssistantsChanged(callback: (event: AssistantChangedEvent) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: AssistantChangedEvent) => callback(payload ?? { reason: "registry" });
    ipcRenderer.on(MORI_ASSISTANTS.changed, listener);
    return () => ipcRenderer.off(MORI_ASSISTANTS.changed, listener);
  },
  moriAssistantSnapshot(cursor?: string, includeFeed?: boolean, assistantId?: string): Promise<MoriAssistantSnapshot> { return ipcRenderer.invoke(MORI.snapshot, cursor, includeFeed, assistantId); },
  moriAssistantSaveSettings(settings: MoriAssistantSettings, assistantId?: string): Promise<MoriAssistantSnapshot> { return ipcRenderer.invoke(MORI.saveSettings, settings, assistantId); },
  moriAssistantSend(text: string, commandId: string, attachments?: PromptImageAttachment[], deliveryMode?: import("../shared/ipc").FollowUpDeliveryMode, assistantId?: string): Promise<{ accepted: true; delivery?: "steered" | "queued" }> { return ipcRenderer.invoke(MORI.send, { text, commandId, attachments, deliveryMode, ...(assistantId ? { assistantId } : {}) }); },
  moriAssistantCancel(assistantId?: string): Promise<void> { return ipcRenderer.invoke(MORI.cancel, assistantId); },
  moriProjectTopicGoal(projectThreadId:string):Promise<import("../shared/assistant-topic-activity").BoundProjectGoal|null>{
    return ipcRenderer.invoke(MORI.projectTopicGoal,projectThreadId);
  },
  moriReviseProjectTopicGoal(projectThreadId:string,input:import("../shared/assistant-topic-activity").ProjectGoalRevision):Promise<void>{
    return ipcRenderer.invoke(MORI.reviseProjectTopicGoal,projectThreadId,input);
  },
  moriAssistantTopicSidebar(assistantId:string):Promise<import("../shared/assistant-topic-activity").TopicSidebarView>{
    return ipcRenderer.invoke(MORI.topicSidebar,assistantId);
  },
  moriAssistantReadTopicSidebarHistory(assistantId:string,threadId:string,kind:"conversation"|"project",cursor?:string):Promise<import("../shared/assistant-topic-activity").TopicSidebarHistory>{
    return ipcRenderer.invoke(MORI.readTopicSidebarHistory,assistantId,threadId,kind,cursor);
  },
  moriAssistantOpenTopicSidebarSession(assistantId:string,threadId:string,kind:"project"):Promise<void>{
    return ipcRenderer.invoke(MORI.openTopicSidebarSession,assistantId,threadId,kind);
  },
  moriAssistantFollowUps(assistantId:string):Promise<import("../shared/mori-follow-ups").MoriFollowUpRow[]>{
    return ipcRenderer.invoke(MORI.followUps,assistantId);
  },
  moriAssistantActOnFollowUp(assistantId:string,input:import("../shared/mori-follow-ups").MoriFollowUpCommand):Promise<void>{
    return ipcRenderer.invoke(MORI.actOnFollowUp,assistantId,input);
  },
  moriAssistantSidebarTopicActivity(assistantId:string,threadId:string,topicId:string,itemId:string):Promise<import("../shared/assistant-topic-activity").TopicActivityView>{
    return ipcRenderer.invoke(MORI.sidebarTopicActivity,assistantId,threadId,topicId,itemId);
  },
  moriAssistantActOnSidebarTopicItem(assistantId:string,input:import("../shared/assistant-topic-activity").TopicActivityCommand):Promise<void>{
    return ipcRenderer.invoke(MORI.actOnSidebarTopicItem,assistantId,input);
  },
  onMoriPendingActivityChanged(callback:(event:import("../shared/mori-activity-pending").PendingActivityChanged)=>void):()=>void {
    const listener=(_event:Electron.IpcRendererEvent,event:import("../shared/mori-activity-pending").PendingActivityChanged)=>callback(event);
    ipcRenderer.on(MORI.pendingActivityChanged,listener);
    return ()=>ipcRenderer.off(MORI.pendingActivityChanged,listener);
  },
  moriAssistantPendingActivityApprovals(assistantId:string):Promise<import("../shared/mori-activity-pending").PendingActivityApprovalSnapshot>{
    return ipcRenderer.invoke(MORI.pendingActivityApprovals,assistantId);
  },
  moriAssistantResolvePendingActivityApproval(assistantId:string,input:import("../shared/mori-activity-pending").PendingActivityApprovalCommand):Promise<import("../shared/mori-activity-pending").PendingActivityApprovalResult>{
    return ipcRenderer.invoke(MORI.resolvePendingActivityApproval,assistantId,input);
  },
  moriAssistantTopicActivity(assistantId: string, threadId: string): Promise<import("../shared/assistant-topic-activity").TopicActivityView> {
    return ipcRenderer.invoke(MORI.topicActivity, assistantId, threadId);
  },
  moriAssistantActOnTopicItem(assistantId: string, input: import("../shared/assistant-topic-activity").TopicActivityCommand): Promise<void> {
    return ipcRenderer.invoke(MORI.actOnTopicItem, assistantId, input);
  },
  moriAssistantFollowUpCancel(request: MoriQueueControl): Promise<void> { return ipcRenderer.invoke(MORI.followUpCancel, request); },
  moriAssistantFollowUpEdit(request: MoriQueueEdit): Promise<void> { return ipcRenderer.invoke(MORI.followUpEdit, request); },
  moriAssistantFollowUpReorder(request: MoriQueueReorder): Promise<void> { return ipcRenderer.invoke(MORI.followUpReorder, request); },
  moriAssistantFollowUpPause(paused: boolean, assistantId?: string): Promise<void> { return ipcRenderer.invoke(MORI.followUpPause, paused, assistantId); },
  moriAssistantFollowUpEscalate(request: MoriQueueControl): Promise<void> { return ipcRenderer.invoke(MORI.followUpEscalate, request); },
  moriAssistantSetDraft(text: string, assistantId?: string): Promise<void> { return ipcRenderer.invoke(MORI.draft, text, assistantId); },
  moriAssistantOpenMainConversation(assistantId?: string): Promise<void> { return ipcRenderer.invoke(MORI.openMainConversation, assistantId); },
  moriAssistantRespond(id: string, answer: string, assistantId?: string): Promise<void> { return ipcRenderer.invoke(MORI.respond, { id, answer, ...(assistantId ? { assistantId } : {}) }); },
  moriAssistantVaultList(assistantId?: string): Promise<import("../shared/mori-vault").MoriVaultEntryPublic[]> { return ipcRenderer.invoke(MORI.vaultList, assistantId); },
  moriAssistantVaultReveal(id: string, assistantId?: string): Promise<{ id: string; value: string }> { return ipcRenderer.invoke(MORI.vaultReveal, id, assistantId); },
  moriAssistantVaultSave(input: import("../shared/mori-vault").MoriVaultSaveInput, assistantId?: string): Promise<import("../shared/mori-vault").MoriVaultEntryPublic> { return ipcRenderer.invoke(MORI.vaultSave, input, assistantId); },
  moriAssistantVaultDelete(id: string, assistantId?: string): Promise<boolean> { return ipcRenderer.invoke(MORI.vaultDelete, id, assistantId); },
  moriAssistantVaultSaveRespond(input: import("../shared/mori-vault").MoriVaultSaveRespondInput, assistantId?: string): Promise<{ saved: boolean; entry?: import("../shared/mori-vault").MoriVaultEntryPublic }> { return ipcRenderer.invoke(MORI.vaultSaveRespond, input, assistantId); },
  moriAssistantFloating(visible: boolean): Promise<void> { return ipcRenderer.invoke(MORI.floating, visible); },
  moriAssistantToggleFloating(): Promise<void> { return ipcRenderer.invoke(MORI.toggleFloating); },
  moriAssistantShowMain(): Promise<void> { return ipcRenderer.invoke(MORI.show); },
  moriAssistantOpenTask(id: string): Promise<void> { return ipcRenderer.invoke(MORI.openTask, id); },
  moriAssistantBindWechat(): Promise<void> { return ipcRenderer.invoke(MORI.wechatBind); },
  moriAssistantDisconnectWechat(): Promise<void> { return ipcRenderer.invoke(MORI.wechatDisconnect); },
  moriOperatorSnapshot(assistantId?: string): Promise<OperatorSnapshot> { return ipcRenderer.invoke(MORI_OPERATOR.snapshot, assistantId); },
  moriOperatorSetActivation(input: OperatorSetActivationInput, assistantId?: string): Promise<OperatorActivationState> { return ipcRenderer.invoke(MORI_OPERATOR.setActivation, input, assistantId); },
  moriOperatorSaveChannel(input: OperatorSaveFeishuChannelInput, assistantId?: string): Promise<IMChannelPublicRecord> { return ipcRenderer.invoke(MORI_OPERATOR.saveChannel, input, assistantId); },
  moriOperatorTestChannel(input?: OperatorTestChannelInput, assistantId?: string): Promise<OperatorTestChannelResult> { return ipcRenderer.invoke(MORI_OPERATOR.testChannel, input, assistantId); },
  moriOperatorToggleChannel(input: OperatorToggleChannelInput, assistantId?: string): Promise<IMChannelPublicRecord> { return ipcRenderer.invoke(MORI_OPERATOR.toggleChannel, input, assistantId); },
  moriOperatorListChats(input?: OperatorListChatsInput, assistantId?: string): Promise<OperatorListChatsResult> { return ipcRenderer.invoke(MORI_OPERATOR.listChats, input, assistantId); },
  moriOperatorListMembers(assistantId?: string): Promise<PrincipalRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.listMembers, assistantId); },
  moriOperatorSyncMembers(channelId?: string, assistantId?: string): Promise<OperatorMemberSyncResponse> { return ipcRenderer.invoke(MORI_OPERATOR.syncMembers, channelId, assistantId); },
  moriOperatorUpdatePrincipal(input: OperatorUpdatePrincipalInput, assistantId?: string): Promise<PrincipalRecord> { return ipcRenderer.invoke(MORI_OPERATOR.updatePrincipal, input, assistantId); },
  moriOperatorBindOwnerIdentity(input: OperatorBindOwnerIdentityInput, assistantId?: string): Promise<PrincipalRecord> { return ipcRenderer.invoke(MORI_OPERATOR.bindOwnerIdentity, input, assistantId); },
  moriOperatorUnbindOwnerIdentity(input: OperatorUnbindOwnerIdentityInput, assistantId?: string): Promise<PrincipalRecord> { return ipcRenderer.invoke(MORI_OPERATOR.unbindOwnerIdentity, input, assistantId); },
  moriOperatorListProjects(assistantId?: string): Promise<OperatorProjectView[]> { return ipcRenderer.invoke(MORI_OPERATOR.listProjects, assistantId); },
  moriOperatorSaveProjectProfile(input: OperatorSaveProjectProfileInput, assistantId?: string): Promise<OperatorProjectView> { return ipcRenderer.invoke(MORI_OPERATOR.saveProjectProfile, input, assistantId); },
  moriOperatorListBatches(limit?: number, assistantId?: string): Promise<MessageBatchRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.listBatches, limit, assistantId); },
  moriOperatorGetTraceDetail(batchId: string, assistantId?: string): Promise<OperatorBatchTraceDetail | null> { return ipcRenderer.invoke(MORI_OPERATOR.getTraceDetail, batchId, assistantId); },
  moriOperatorGetPolicyState(assistantId?: string): Promise<OperatorPolicyState> { return ipcRenderer.invoke(MORI_OPERATOR.getPolicyState, assistantId); },
  moriOperatorSavePolicyDraft(bundle: unknown, changeNote?: string, assistantId?: string): Promise<OperatorPolicyRevisionRecord> { return ipcRenderer.invoke(MORI_OPERATOR.savePolicyDraft, { bundle, changeNote }, assistantId); },
  moriOperatorPublishPolicy(options?: { bundle?: unknown; requireTriageModel?: boolean; changeNote?: string }, assistantId?: string): Promise<OperatorPolicyRevisionRecord> { return ipcRenderer.invoke(MORI_OPERATOR.publishPolicy, options, assistantId); },
  moriOperatorRollbackPolicy(targetRevision: number, assistantId?: string): Promise<OperatorPolicyRevisionRecord> { return ipcRenderer.invoke(MORI_OPERATOR.rollbackPolicy, targetRevision, assistantId); },
  moriOperatorClassifyMessage(text: string, assistantId?: string): Promise<import("../shared/assistant-topic-activity").JevClassification> {
    return ipcRenderer.invoke(MORI_OPERATOR.classifyMessage, text, assistantId);
  },
  moriOperatorListTopicShareApprovals(assistantId: string):Promise<import("../shared/assistant-topic-activity").TopicShareCandidate[]> {
    return ipcRenderer.invoke(MORI_OPERATOR.listTopicShareApprovals,assistantId);
  },
  moriOperatorApproveAndSendTopicShare(candidateId:string,assistantId:string):Promise<import("../shared/assistant-topic-activity").TopicShareSendResult> {
    return ipcRenderer.invoke(MORI_OPERATOR.approveAndSendTopicShare,candidateId,assistantId);
  },
  moriOperatorListRequestCards(limit?: number, assistantId?: string): Promise<RequestCardRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.listRequestCards, limit, assistantId); },
  moriOperatorResolveRequestCard(input: OperatorResolveRequestCardInput, assistantId?: string): Promise<RequestCardRecord> { return ipcRenderer.invoke(MORI_OPERATOR.resolveRequestCard, input, assistantId); },
  moriOperatorResolveDraftReply(input: OperatorResolveDraftReplyInput, assistantId?: string): Promise<DispatchJobRecord> { return ipcRenderer.invoke(MORI_OPERATOR.resolveDraftReply, input, assistantId); },
  moriOperatorSaveMem0Settings(input: SaveMem0SettingsInput, assistantId?: string): Promise<void> {
    return ipcRenderer.invoke(MORI_OPERATOR.saveMem0Settings, input, assistantId);
  },
  moriOperatorListMemories(assistantId?: string): Promise<OperatorMemoryRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.listMemories, assistantId); },
  moriOperatorSaveMemory(input: OperatorSaveMemoryInput, assistantId?: string): Promise<{ record: OperatorMemoryRecord }> { return ipcRenderer.invoke(MORI_OPERATOR.saveMemory, input, assistantId); },
  moriOperatorDeleteMemory(id: string, assistantId?: string): Promise<boolean> { return ipcRenderer.invoke(MORI_OPERATOR.deleteMemory, id, assistantId); },
  moriOperatorMergeMemories(input: OperatorMergeMemoriesInput, assistantId?: string): Promise<{ record: OperatorMemoryRecord; removedIds: string[] }> { return ipcRenderer.invoke(MORI_OPERATOR.mergeMemories, input, assistantId); },
  moriOperatorSearchMemories(input: OperatorSearchMemoriesInput, assistantId?: string): Promise<OperatorMemoryRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.searchMemories, input, assistantId); },
  moriOperatorListMemoryProposals(status?: MemoryProposalStatus, assistantId?: string): Promise<OperatorMemoryProposalRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.listMemoryProposals, status, assistantId); },
  moriOperatorResolveMemoryProposal(input: OperatorResolveMemoryProposalInput, assistantId?: string): Promise<{ proposal: OperatorMemoryProposalRecord; savedMemory?: OperatorMemoryRecord }> { return ipcRenderer.invoke(MORI_OPERATOR.resolveMemoryProposal, input, assistantId); },
  moriOperatorListKnowledgeDocs(limit?: number, assistantId?: string): Promise<KnowledgeDocRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.listKnowledgeDocs, limit, assistantId); },
  moriOperatorReadKnowledgeDoc(docId: string, assistantId?: string): Promise<KnowledgeDocDetail> { return ipcRenderer.invoke(MORI_OPERATOR.readKnowledgeDoc, docId, assistantId); },
  moriOperatorSaveLocalKnowledgeDoc(input: OperatorSaveLocalKnowledgeInput, assistantId?: string): Promise<KnowledgeDocDetail> { return ipcRenderer.invoke(MORI_OPERATOR.saveLocalKnowledgeDoc, input, assistantId); },
  moriOperatorIngestKnowledgeUrl(input: OperatorIngestKnowledgeUrlInput, assistantId?: string): Promise<{ doc: KnowledgeDocDetail; alreadyExisted: boolean; fetchedRemote: boolean }> { return ipcRenderer.invoke(MORI_OPERATOR.ingestKnowledgeUrl, input, assistantId); },
  moriOperatorRefreshKnowledgeDoc(id: string, channelId?: string, assistantId?: string): Promise<{ doc: KnowledgeDocDetail; alreadyExisted: boolean; fetchedRemote: boolean }> { return ipcRenderer.invoke(MORI_OPERATOR.refreshKnowledgeDoc, { id, ...(channelId ? { channelId } : {}) }, assistantId); },
  moriOperatorUpdateKnowledgeDocMeta(input: OperatorUpdateKnowledgeMetaInput, assistantId?: string): Promise<KnowledgeDocDetail> { return ipcRenderer.invoke(MORI_OPERATOR.updateKnowledgeDocMeta, input, assistantId); },
  moriOperatorDeleteKnowledgeDoc(docId: string, assistantId?: string): Promise<{ deleted: boolean }> { return ipcRenderer.invoke(MORI_OPERATOR.deleteKnowledgeDoc, docId, assistantId); },
  moriKnowledgePage(input: OperatorSearchKnowledgeInput, id?: string): Promise<KnowledgePage> {
    return ipcRenderer.invoke(MORI_OPERATOR.knowledgePage, input, id);
  },
  moriKnowledgeCitation(messageId: string, reference: string, id: string): Promise<KnowledgeCitation> {
    return ipcRenderer.invoke(MORI_OPERATOR.knowledgeCitation, messageId, reference, id);
  },
  moriConfigureKnowledge(input: KnowledgeConfig, id?: string): Promise<void> {
    return ipcRenderer.invoke(MORI_OPERATOR.configureKnowledge, input, id);
  },
  moriOperatorSearchKnowledgeDocs(input: OperatorSearchKnowledgeInput, assistantId?: string): Promise<KnowledgeDocRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.searchKnowledgeDocs, input, assistantId); },
  moriOperatorWriteKnowledgeFeishu(input: OperatorWriteKnowledgeFeishuInput, assistantId?: string): Promise<OperatorWriteKnowledgeFeishuResult> { return ipcRenderer.invoke(MORI_OPERATOR.writeKnowledgeFeishu, input, assistantId); },
  moriOperatorResolveDocWriteRequest(input: OperatorResolveDocWriteRequestInput, assistantId?: string): Promise<{ request: DocWriteRequestRecord; writeResult?: OperatorWriteKnowledgeFeishuResult }> { return ipcRenderer.invoke(MORI_OPERATOR.resolveDocWriteRequest, input, assistantId); },
  moriOperatorSetWorkRule(assistantId: string, event: import("../shared/work-automation").WorkEvent, action: import("../shared/work-automation").WorkAction): Promise<void> {
    return ipcRenderer.invoke(MORI_OPERATOR.setWorkRule, assistantId, event, action);
  },
  moriOperatorListWorkItems(input?: OperatorListWorkItemsInput, assistantId?: string): Promise<AssistantWorkItemRecord[]> { return ipcRenderer.invoke(MORI_OPERATOR.listWorkItems, input, assistantId); },
  moriOperatorGetWorkItem(id: string, assistantId?: string): Promise<AssistantWorkItemDetail> { return ipcRenderer.invoke(MORI_OPERATOR.getWorkItem, id, assistantId); },
  moriOperatorSaveWorkItem(input: OperatorSaveWorkItemInput, assistantId?: string): Promise<AssistantWorkItemRecord> { return ipcRenderer.invoke(MORI_OPERATOR.saveWorkItem, input, assistantId); },
  moriOperatorAppendWorkItemLog(input: OperatorAppendWorkItemLogInput, assistantId?: string): Promise<{ item: AssistantWorkItemRecord; log: AssistantWorkItemLogRecord }> { return ipcRenderer.invoke(MORI_OPERATOR.appendWorkItemLog, input, assistantId); },
  moriOperatorDeleteWorkItem(input: OperatorDeleteWorkItemInput, assistantId?: string): Promise<{ deleted: boolean }> { return ipcRenderer.invoke(MORI_OPERATOR.deleteWorkItem, input, assistantId); },
  moriOperatorTriggerWorkFollowUp(input?: OperatorTriggerWorkFollowUpInput, assistantId?: string): Promise<OperatorTriggerWorkFollowUpResult> { return ipcRenderer.invoke(MORI_OPERATOR.triggerWorkFollowUp, input, assistantId); },
  onMoriOperatorChanged(callback: (assistantId?: string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, assistantId?: string) => callback(assistantId);
    ipcRenderer.on(MORI_OPERATOR.changed, listener);
    return () => ipcRenderer.off(MORI_OPERATOR.changed, listener);
  },
  moriAssistantMoveBall(x: number, y: number): Promise<void> { return ipcRenderer.invoke(MORI.ballMove, { x, y }); },
  moriAssistantPetHitMap(map: import("../shared/mori-pet").MoriPetHitMap): Promise<void> { return ipcRenderer.invoke(MORI.petHitMap, map); },
  moriAssistantPetDragging(active: boolean): Promise<void> { return ipcRenderer.invoke(MORI.petDragging, active); },
  moriAssistantNotice(): Promise<MoriAssistantNotice | undefined> { return ipcRenderer.invoke(MORI.noticeGet); },
  moriAssistantOpenNotice(id: number, dismiss = false): Promise<void> { return ipcRenderer.invoke(MORI.noticeOpen, id, dismiss); },
  moriPetsList(): Promise<import("../shared/mori-pet").MoriPetList> { return ipcRenderer.invoke(MORI.petList); },
  moriPetsImport(): Promise<import("../shared/mori-pet").MoriPetInfo | undefined> { return ipcRenderer.invoke(MORI.petImport); },
  moriPetAsset(key: string): Promise<import("../shared/mori-pet").MoriPetAsset> { return ipcRenderer.invoke(MORI.petAsset, key); },
  onMoriPetPaused(callback: (paused: boolean) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, paused: boolean) => callback(paused);
    ipcRenderer.on(MORI.petPaused, listener);
    return () => ipcRenderer.off(MORI.petPaused, listener);
  },
  onMoriPetLook(callback: (direction: number | null) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, direction: number | null) => callback(direction);
    ipcRenderer.on(MORI.petLook, listener);
    return () => ipcRenderer.off(MORI.petLook, listener);
  },
  onMoriPetReaction(callback: (kind: "completion" | "failed" | "approval" | "question") => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, kind: "completion" | "failed" | "approval" | "question") => callback(kind);
    ipcRenderer.on(MORI.petReaction, listener);
    return () => ipcRenderer.off(MORI.petReaction, listener);
  },
  onMoriPetReactionClear(callback: (kind: "completion" | "failed" | "approval" | "question") => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, kind: "completion" | "failed" | "approval" | "question") => callback(kind);
    ipcRenderer.on(MORI.petReactionClear, listener);
    return () => ipcRenderer.off(MORI.petReactionClear, listener);
  },
  onMoriAssistantChanged(callback: () => void): () => void {
    const listener = () => callback();
    ipcRenderer.on(MORI.changed, listener);
    return () => ipcRenderer.off(MORI.changed, listener);
  },
  onMoriAssistantProjectOpenRequested(callback: (projectPath: string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => { if (typeof value === "string") callback(value); };
    ipcRenderer.on(MORI.projectOpenRequested, listener);
    return () => ipcRenderer.off(MORI.projectOpenRequested, listener);
  },
  onMoriAssistantOpenRequested(callback: (historyThreadId?:string) => void): () => void {
    const listener = (_event:Electron.IpcRendererEvent,id:unknown) => callback(typeof id==="string"?id:undefined);
    ipcRenderer.on(MORI.openRequested, listener);
    return () => ipcRenderer.off(MORI.openRequested, listener);
  },
  moriTrayState(): Promise<MoriTrayState> { return ipcRenderer.invoke(MORI_TRAY.state); },
  moriTraySetEnabled(enabled: boolean): Promise<void> { return ipcRenderer.invoke(MORI_TRAY.setEnabled, enabled); },
  onMoriTrayChanged(callback: () => void): () => void {
    const listener = () => callback();
    ipcRenderer.on(MORI_TRAY.changed, listener);
    return () => ipcRenderer.off(MORI_TRAY.changed, listener);
  },
  moriTrayWorkGroupFeed(assistantId:string,limit?:number):Promise<import("../shared/work-group-feed").WorkGroupFeed>{
    return ipcRenderer.invoke(MORI_TRAY.workGroupFeed,assistantId,limit);
  },
  moriTraySnapshot(assistantId: string, threadId?: string, cursor?: string): Promise<MoriAssistantSnapshot> {
    return ipcRenderer.invoke(MORI_TRAY.snapshot, assistantId, threadId, cursor);
  },
  moriTraySend(assistantId: string, threadId: string | undefined, text: string, commandId: string, attachments: PromptImageAttachment[]): Promise<{ threadId: string }> {
    return ipcRenderer.invoke(MORI_TRAY.send, assistantId, threadId, text, commandId, attachments);
  },
  moriTrayMarkRead(assistantId: string, threadId: string): Promise<void> { return ipcRenderer.invoke(MORI_TRAY.markRead, assistantId, threadId); },
  moriTrayHide(): Promise<void> { return ipcRenderer.invoke(MORI_TRAY.hide); },
  moriTraySetExpanded(expanded: boolean): Promise<void> { return ipcRenderer.invoke(MORI_TRAY.setExpanded, expanded); },
  moriTrayOpenMain(assistantId: string, threadId?: string): Promise<void> { return ipcRenderer.invoke(MORI_TRAY.openMain, assistantId, threadId); },
  onMoriTrayOpenChat(callback: (assistantId: string,historyThreadId?:string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, assistantId: unknown,historyThreadId:unknown) => {
      if (typeof assistantId === "string" && assistantId.trim()) callback(assistantId,typeof historyThreadId==="string"?historyThreadId:undefined);
    };
    ipcRenderer.on(MORI_TRAY.openChat, listener);
    return () => ipcRenderer.off(MORI_TRAY.openChat, listener);
  },
  platform: process.platform,
  getDisplayControlState(): Promise<import("../shared/display-control").DisplayControlState> {
    return ipcRenderer.invoke(IPC_CHANNELS.displayControlGet);
  },
  setDisplayControl(input: import("../shared/display-control").DisplayControlChange): Promise<import("../shared/display-control").DisplayControlState> {
    return ipcRenderer.invoke(IPC_CHANNELS.displayControlSet, input);
  },
  isPackaged: preloadIsPackaged,
  /** System Settings → Screen Recording toggle target for this process. */
  screenRecordingAppLabel: resolvePreloadScreenRecordingAppLabel(),
  windowsBackdropVersion: resolveWindowsBackdropVersion(),
  channels: IPC_CHANNELS,
  invoke(channel: IpcChannel, payload?: InvokePayload): Promise<unknown> {
    return ipcRenderer.invoke(channel, payload);
  },
  setAppThemeSource(
    themeSource: "dark" | "light" | "system",
  ): Promise<{ themeSource: "dark" | "light" | "system" }> {
    return ipcRenderer.invoke(IPC_CHANNELS.appSetThemeSource, themeSource);
  },
  setWindowTitlebarMode(mode: "landing" | "conversation"): Promise<{ mode: "landing" | "conversation" }> {
    return ipcRenderer.invoke(IPC_CHANNELS.appSetWindowTitlebarMode, mode);
  },
  markRendererReady(): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.appRendererReady);
  },
  getFirstRunState(): Promise<FirstRunState> {
    return ipcRenderer.invoke(FIRST_RUN_CHANNELS.get);
  },
  finishFirstRun(kind: FirstRunKind, outcome: FirstRunOutcome): Promise<FirstRunState> {
    return ipcRenderer.invoke(FIRST_RUN_CHANNELS.finish, kind, outcome);
  },
  setLocalePreference(
    localePreference: AppLocalePreference,
  ): Promise<{ localePreference: AppLocalePreference }> {
    return ipcRenderer.invoke(IPC_CHANNELS.appSetLocale, localePreference);
  },
  getDesktopUpdateState(): Promise<DesktopUpdateState> {
    return ipcRenderer.invoke(IPC_CHANNELS.appUpdateGetState);
  },
  checkDesktopForUpdates(): Promise<DesktopUpdateState> {
    return ipcRenderer.invoke(IPC_CHANNELS.appUpdateCheck);
  },
  downloadDesktopUpdate(): Promise<DesktopUpdateState> {
    return ipcRenderer.invoke(IPC_CHANNELS.appUpdateDownload);
  },
  installDesktopUpdate(): Promise<DesktopUpdateState> {
    return ipcRenderer.invoke(IPC_CHANNELS.appUpdateInstall);
  },
  openDesktopReleasePage(): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.appUpdateOpenRelease);
  },
  onDesktopUpdateStateChanged(callback: (state: DesktopUpdateState) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: DesktopUpdateState) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.appUpdateStateChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.appUpdateStateChanged, listener);
  },
  showThreadCompletionNotification(
    request: ThreadCompletionNotificationRequest,
  ): Promise<ThreadCompletionNotificationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.appShowThreadCompletionNotification, request);
  },
  showThreadApprovalNotification(
    request: ThreadApprovalNotificationRequest,
  ): Promise<ThreadApprovalNotificationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.appShowThreadApprovalNotification, request);
  },
  showThreadClarificationNotification(
    request: ThreadClarificationNotificationRequest,
  ): Promise<ThreadClarificationNotificationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.appShowThreadClarificationNotification, request);
  },
  consumePendingThreadOpen(): Promise<string | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.appConsumePendingThreadOpen);
  },
  onThreadOpenRequested(callback: (threadId?: string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, threadId?: unknown) => {
      callback(typeof threadId === "string" && threadId.trim() ? threadId.trim() : undefined);
    };
    ipcRenderer.on(IPC_CHANNELS.appThreadOpenRequested, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.appThreadOpenRequested, listener);
  },
  reportThreadViewChanged(
    payload: import("../shared/ipc").ThreadViewChangedPayload,
  ): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.appThreadViewChanged, payload);
  },
  dismissThreadNotifications(
    payload: import("../shared/ipc").ThreadNotificationsDismissPayload,
  ): Promise<{ ok: boolean; dismissed?: number }> {
    return ipcRenderer.invoke(IPC_CHANNELS.appThreadNotificationsDismiss, payload);
  },
  onThreadNotificationDismissed(
    callback: (event: import("../shared/ipc").ThreadNotificationDismissedEvent) => void,
  ): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: import("../shared/ipc").ThreadNotificationDismissedEvent,
    ) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.appThreadNotificationDismissed, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.appThreadNotificationDismissed, listener);
  },
  onAppMenuCommand(callback: (command: AppMenuCommand) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, command: AppMenuCommand) => callback(command);
    ipcRenderer.on(IPC_CHANNELS.appMenuCommand, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.appMenuCommand, listener);
  },
  getCoreAvailability(): Promise<CoreAvailabilitySnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.coreAvailabilityGet);
  },
  listAntigravityAccounts(): Promise<import("../shared/ipc").AntigravityAccountView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsList);
  },
  listAntigravityModels(id: string, modelId?: string, force?: boolean): Promise<import("../shared/ipc").AntigravityModelCatalog> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityModelsList, id, modelId, force);
  },
  getCachedAntigravityModels(id: string, loginGeneration?: string): Promise<import("../shared/ipc").AntigravityModelCatalog | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityModelsList, id, undefined, false, { cacheOnly: true, loginGeneration });
  },
  onAntigravityModelsRefreshed(callback: (event: { accountId: string }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: { accountId: string }) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.antigravityModelsRefreshed, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.antigravityModelsRefreshed, listener);
  },
  getAntigravityManagedAgents(request: import("../shared/antigravity-agent-management").AntigravityAgentsViewRequest): Promise<import("../shared/antigravity-agent-management").AntigravityAgentsManagedView> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityManagedAgentsGet, request);
  },
  manageAntigravityAgent(request: import("../shared/antigravity-agent-management").AntigravityAgentManagementRequest): Promise<import("../shared/antigravity-agent-management").AntigravityAgentManagementResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityManagedAgentApply, request);
  },
  listAntigravityAgents(accountId?: string, workspacePath?: string): Promise<import("../shared/ipc").AntigravityAgentsListResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAgentsList, accountId, workspacePath);
  },
  queryAntigravityAccountQuota(id: string, force: boolean | "dispatch" = true, loginGeneration?: string): Promise<import("../shared/ipc").AntigravityAccountQuota> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityQuotaQuery, id, force, loginGeneration);
  },
  onAntigravityQuotaChanged(callback: (event: import("../shared/ipc").AntigravityQuotaChange) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: import("../shared/ipc").AntigravityQuotaChange) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.antigravityQuotaChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.antigravityQuotaChanged, listener);
  },
  antigravityAccountsWake(accountId: string): Promise<import("../shared/account-wake-batch").AccountWakeResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsWake, { accountId });
  },
  antigravityAccountsWakeBatchesList(): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsWakeBatchesList);
  },
  antigravityAccountsWakeBatchesSave(input: import("../shared/account-wake-batch").AccountWakeBatchInput): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsWakeBatchesSave, input);
  },
  antigravityAccountsWakeBatchesRemove(id: string, expectedRevision: number): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsWakeBatchesRemove, { id, expectedRevision });
  },
  antigravityAccountsWakeBatchesRun(id: string, retry = false): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsWakeBatchesRun, { id, retry });
  },
  antigravityAccountsGetWakeModel(): Promise<string | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsGetWakeModel);
  },
  antigravityAccountsSetWakeModel(modelId: string | null): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountsSetWakeModel, { modelId });
  },
  listCachedAntigravityWakeModels(): Promise<{
    id: string;
    displayName: string;
    apiPricing?: import("../shared/antigravity-api-pricing").AntigravityApiPricing;
  }[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityCachedWakeModelsList);
  },
  saveAntigravityAccount(input: import("../shared/ipc").AntigravityAccountInput): Promise<import("../shared/ipc").AntigravityAccount> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountSave, input);
  },
  getAntigravityAccountDetails(id: string): Promise<import("../shared/ipc").AntigravityAccountDetails> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountDetails, id);
  },
  deleteAntigravityAccount(id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityAccountDelete, id);
  },
  openAntigravityWeb(id: string, engine?: import("../shared/ipc").AccountWebBrowserEngine): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityOpenWeb, id, engine);
  },
  refreshAntigravityWebSession(id: string): Promise<boolean> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityRefreshWebSession, id);
  },
  onAntigravityWebSessionChanged(callback: (event: { accountId: string; webHasSession: boolean }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: { accountId: string; webHasSession: boolean }) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.antigravityWebSessionChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.antigravityWebSessionChanged, listener);
  },
  clearAntigravityWeb(id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityClearWeb, id);
  },
  startAntigravityLogin(id: string, mode: import("../shared/ipc").AntigravityLoginMode, refreshToken?: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityLoginStart, id, mode, refreshToken);
  },
  getAntigravityLoginStatus(id: string): Promise<import("../shared/ipc").AntigravityLoginStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityLoginStatus, id);
  },
  submitAntigravityLoginCode(id: string, code: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityLoginSubmit, id, code);
  },
  cancelAntigravityLogin(id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityLoginCancel, id);
  },
  logoutAntigravity(id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityLogout, id);
  },
  listExternalTerminals(): Promise<import("../shared/ipc").ExternalTerminalApp[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityTerminalsList);
  },
  openAntigravityTerminal(
    request: import("../shared/ipc").AccountTerminalLaunchRequest,
  ): Promise<import("../shared/ipc").AntigravityTerminalLaunchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityOpenTerminal, request);
  },
  buildAntigravityTerminalCommand(
    accountId: string,
    workspacePath: string,
  ): Promise<import("../shared/ipc").AntigravityTerminalCommandResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.antigravityBuildTerminalCommand, accountId, workspacePath);
  },
  openCodexTerminal(request: import("../shared/ipc").AccountTerminalLaunchRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexOpenTerminal, request);
  },
  buildCodexTerminalCommand(accountId: string, workspacePath: string): Promise<string> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexBuildTerminalCommand, accountId, workspacePath);
  },
  openGrokTerminal(
    request: import("../shared/ipc").AccountTerminalLaunchRequest,
  ): Promise<import("../shared/ipc").GrokTerminalLaunchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokOpenTerminal, request);
  },
  buildGrokTerminalCommand(
    accountId: string,
    workspacePath: string,
  ): Promise<import("../shared/ipc").GrokTerminalCommandResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokBuildTerminalCommand, accountId, workspacePath);
  },
  listGrokModels(accountId?: string, threadId?: string): Promise<GrokModelOption[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokModelsList, accountId, threadId);
  },
  listGrokApiKeys(): Promise<GrokApiKeyView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokApiKeysList);
  },
  queryGrokAccountQuota(id: string, reason: "manual" | "dispatch" = "manual"): Promise<GrokAccountQuotaResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokAccountQueryQuota, id, reason);
  },
  onGrokQuotaChanged(
    callback: (event: { accountId: string; quota: import("../shared/ipc").GrokAccountQuota }) => void,
  ): () => void {
    const listener = (
      _event: unknown,
      payload: { accountId: string; quota: import("../shared/ipc").GrokAccountQuota },
    ) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.grokQuotaChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.grokQuotaChanged, listener);
  },
  openGrokAccountWeb(id: string, engine?: import("../shared/ipc").AccountWebBrowserEngine): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokAccountOpenWeb, id, engine);
  },
  clearAccountBrowserCache(provider: import("../shared/ipc").AccountBrowserProvider, id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountBrowserClearCache, provider, id);
  },
  startGrokExternalLogin(id: string): Promise<string> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokExternalLoginStart, id);
  },
  getGrokExternalLoginStatus(id: string, attemptId: string): Promise<import("../shared/ipc").GrokExternalLoginStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokExternalLoginStatus, id, attemptId);
  },
  cancelGrokExternalLogin(id: string, attemptId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokExternalLoginCancel, id, attemptId);
  },
  loginGrokOAuth(id: string): Promise<GrokApiKeyView> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokOAuthLogin, id);
  },
  saveGrokApiKey(input: GrokApiKeyInput): Promise<GrokApiKeyView> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokApiKeySave, input);
  },
  deleteGrokApiKey(id: string): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokApiKeyDelete, id);
  },
  setGrokApiKeyEnabled(id: string, enabled: boolean): Promise<GrokApiKeyView> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokApiKeySetEnabled, { id, enabled });
  },
  importGrokApiKeys(text: string): Promise<GrokApiKeyImportResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokApiKeysImport, text);
  },
  openWorkspace(): Promise<WorkspaceOpenResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceOpen);
  },
  openWorkspacePath(workspacePath: string): Promise<WorkspaceInfo> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceOpenPath, workspacePath);
  },
  syncWorkspaceProjectList(projects: { path: string; name: string }[]): void {
    ipcRenderer.send(IPC_CHANNELS.workspaceSyncProjectList, projects);
  },
  getPathForFile(file: File): string {
    return webUtils.getPathForFile(file);
  },
  getCurrentWorkspace(): Promise<WorkspaceInfo | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceGetCurrent);
  },
  getHomeProjectPath(): Promise<string> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceGetHomePath);
  },
  getUserHomePath(): Promise<string> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceGetUserHomePath);
  },
  listWorkspaceDirectories(directoryPath: string): Promise<WorkspaceDirectoryListing> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceListDirectories, directoryPath);
  },
  listWorkspaceEntries(request: WorkspaceFileBrowserRequest): Promise<WorkspaceFileEntry[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceListEntries, request);
  },
  inspectWorkspacePath(request: { path: string; allowMissing?: boolean }): Promise<WorkspacePathInfo> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceInspectPath, request);
  },
  readWorkspaceFile(request: WorkspaceFileReadRequest): Promise<WorkspaceFileReadResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceReadFile, request);
  },
  writeWorkspaceFile(request: WorkspaceFileWriteRequest): Promise<WorkspaceFileWriteResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceWriteFile, request);
  },
  inspectWorkspace(workspacePath: string): Promise<WorkspaceInfo> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceInspect, workspacePath);
  },
  openWorkspaceInFileManager(workspacePath: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceOpenInFileManager, workspacePath);
  },
  openFileExternally(filePath: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceOpenFileExternally, filePath);
  },
  openContainingFolder(filePath: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceOpenContainingFolder, filePath);
  },
  deleteWorkspacePath(request: WorkspaceDeletePathRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceDeletePath, request);
  },
  getAssociatedApps(
    filePath: string,
  ): Promise<Array<{ name: string; bundleId: string; iconBase64?: string }>> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceGetAssociatedApps, filePath);
  },
  openFileWithApp(filePath: string, bundleId: string): Promise<void> {
    console.log("[Preload] openFileWithApp:", JSON.stringify({ filePath, bundleId }));
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceOpenFileWithApp, { filePath, bundleId });
  },
  prepareWorkspaceGit(workspacePath: string): Promise<WorkspaceInfo> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspacePrepareGit, { workspacePath });
  },
  listPackageScripts(workspacePath: string): Promise<PackageScriptsListResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceListPackageScripts, workspacePath);
  },
  savePackageScriptArgs(request: SavePackageScriptArgsRequest): Promise<SavePackageScriptArgsResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceSavePackageScriptArgs, request);
  },
  watchPackageJson(workspacePath: string): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceWatchPackageJson, workspacePath);
  },
  onPackageJsonChanged(callback: (workspacePath: string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (typeof payload === "string") {
        callback(payload);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.workspacePackageJsonChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.workspacePackageJsonChanged, listener);
  },
  onGitRemoteFetched(callback: (workspacePath: string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (typeof payload === "string") {
        callback(payload);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.gitRemoteFetched, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.gitRemoteFetched, listener);
  },
  onGitDiffChanged(callback: (event: import("../shared/ipc").WorkspaceDiffChangedEvent) => void): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: import("../shared/ipc").WorkspaceDiffChangedEvent,
    ) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.gitDiffChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.gitDiffChanged, listener);
  },
  onGitStatusChanged(
    callback: (event: import("../shared/event-center").EventCenterGitStatusChangedPayload) => void,
  ): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: import("../shared/event-center").EventCenterGitStatusChangedPayload,
    ) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.gitStatusChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.gitStatusChanged, listener);
  },
  startPackageScript(request: RunPackageScriptRequest): Promise<StartPackageScriptResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceStartPackageScript, request);
  },
  onPackageScriptTerminalLaunch(callback: (payload: PackageScriptTerminalLaunchPayload) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (
        payload &&
        typeof payload === "object" &&
        typeof (payload as PackageScriptTerminalLaunchPayload).sessionId === "string"
      ) {
        callback(payload as PackageScriptTerminalLaunchPayload);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.workspacePackageScriptTerminal, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.workspacePackageScriptTerminal, listener);
  },
  listBackgroundTerminalTasks(request?: BackgroundTerminalListRequest): Promise<BackgroundTerminalTask[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.backgroundTerminalList, request ?? {});
  },
  startBackgroundTerminalTask(request: BackgroundTerminalStartRequest): Promise<BackgroundTerminalTask> {
    return ipcRenderer.invoke(IPC_CHANNELS.backgroundTerminalStart, request);
  },
  openBackgroundTerminalTask(request: BackgroundTerminalOpenRequest): Promise<BackgroundTerminalTask> {
    return ipcRenderer.invoke(IPC_CHANNELS.backgroundTerminalOpen, request);
  },
  stopBackgroundTerminalTask(request: BackgroundTerminalStopRequest): Promise<BackgroundTerminalStopResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.backgroundTerminalStop, request);
  },
  listStartupScripts(): Promise<StartupScript[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.startupScriptList);
  },
  saveStartupScript(input: StartupScriptSaveInput): Promise<StartupScript> {
    return ipcRenderer.invoke(IPC_CHANNELS.startupScriptSave, input);
  },
  deleteStartupScript(request: StartupScriptIdRequest): Promise<{ deleted: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.startupScriptDelete, request);
  },
  startStartupScript(request: StartupScriptIdRequest): Promise<BackgroundTerminalTask> {
    return ipcRenderer.invoke(IPC_CHANNELS.startupScriptStart, request);
  },
  chooseStartupScriptDirectory(request?: StartupScriptChooseDirectoryRequest): Promise<string | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.startupScriptChooseDirectory, request);
  },
  listCodexBackgroundTerminals(): Promise<CodexBackgroundTerminal[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexBackgroundTerminalList);
  },
  listCodexAppServerProcesses(): Promise<CodexAppServerProcessView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexAppServerProcessList);
  },
  stopCodexAppServerProcess(pid: number): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexAppServerProcessStop, { pid });
  },
  listAcpProcesses(): Promise<AcpProcessView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.acpProcessList);
  },
  listCancellableAcpSubagents(threadId: string): Promise<string[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.acpObservedSubagentsList, { threadId });
  },
  cancelAcpObservedSubagent(threadId: string, agentId: string): Promise<boolean> {
    return ipcRenderer.invoke(IPC_CHANNELS.acpObservedSubagentCancel, { threadId, agentId });
  },
  stopAcpProcess(pid: number): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.acpProcessStop, { pid });
  },
  terminateCodexBackgroundTerminal(
    request: CodexBackgroundTerminalTerminateRequest,
  ): Promise<CodexBackgroundTerminalTerminateResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexBackgroundTerminalTerminate, request);
  },
  listPiBashTasks(): Promise<PiBashTask[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.piBashTaskList);
  },
  stopPiBashTask(request: PiBashTaskStopRequest): Promise<PiBashTaskStopResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.piBashTaskStop, request);
  },
  listClaudeBackgroundTasks(): Promise<ClaudeBackgroundTask[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.claudeBackgroundTaskList);
  },
  stopClaudeBackgroundTask(
    request: ClaudeBackgroundTaskStopRequest,
  ): Promise<ClaudeBackgroundTaskStopResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.claudeBackgroundTaskStop, request);
  },
  listTerminalSessions(request?: TerminalListRequest): Promise<TerminalSessionView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.terminalList, request ?? {});
  },
  spawnTerminal(request: TerminalSpawnRequest): Promise<TerminalSpawnResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.terminalSpawn, request);
  },
  getProjectTerminalSettings(workspacePath: string): Promise<ProjectTerminalSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectTerminalSettingsGet, workspacePath);
  },
  saveProjectTerminalSettings(
    snapshot: ProjectTerminalSettingsSnapshot,
  ): Promise<ProjectTerminalSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectTerminalSettingsSave, snapshot);
  },
  writeTerminalInput(request: TerminalInputRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.terminalInput, request);
  },
  resizeTerminal(request: TerminalResizeRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.terminalResize, request);
  },
  killTerminal(sessionId: string): Promise<{ killed: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.terminalKill, { sessionId });
  },
  /** Plain-text system clipboard contents, read in the main process (the renderer has no clipboard-read). */
  readClipboardText(): Promise<string> {
    return ipcRenderer.invoke(IPC_CHANNELS.clipboardReadText);
  },
  /**
   * PNG system-clipboard image, read in the main process for the same reason. `null` when the
   * clipboard holds no image, which is how the Composer's right-click Paste picks text instead.
   */
  readClipboardImage(): Promise<ClipboardReadImageResult | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.clipboardReadImage);
  },
  /**
   * Image system-clipboard write, performed in the main process. The renderer's own write
   * needs a focused document; this one does not, so it is the image viewer's fallback.
   */
  writeImageToClipboard(request: ClipboardWriteImageRequest): Promise<boolean> {
    return ipcRenderer.invoke(IPC_CHANNELS.clipboardWriteImage, request);
  },
  onTerminalEvent(callback: (event: TerminalStreamEvent) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      callback(payload as TerminalStreamEvent);
    };
    ipcRenderer.on(IPC_CHANNELS.terminalEvent, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.terminalEvent, listener);
  },
  getModelSettings(): Promise<ModelSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.modelSettingsGet);
  },
  getSettingsDigest(): Promise<{ digest: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.settingsDigest);
  },
  saveProvider(provider: ProviderConfigInput): Promise<ProviderConfigView> {
    return ipcRenderer.invoke(IPC_CHANNELS.modelProviderSave, provider);
  },
  deleteProvider(providerId: string): Promise<ProviderDeleteResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.modelProviderDelete, providerId);
  },
  listProviderModels(request: ListUpstreamModelsRequest): Promise<ListUpstreamModelsResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.modelProviderListModels, request);
  },
  testProviderConnection(request: TestProviderConnectionRequest): Promise<TestProviderConnectionResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.modelProviderTest, request);
  },
  testVisionModel(request: VisionModelTestRequest): Promise<VisionModelTestResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.visionModelTest, request);
  },
  cancelVisionModelTest(requestId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.visionModelTestCancel, requestId);
  },
  chatGptSubscriptionAccountsList(): Promise<Array<{
    accountId: string;
    displayName: string;
    email?: string;
    proxyUrl?: string;
    usesMigratedProxy?: boolean;
    loginPending?: boolean;
    status: string;
    enabled: boolean;
    hasCredentials: boolean;
    lastErrorCode?: string;
    cooldownUntil?: number;
    lastSuccessAt?: number;
    createdAt: number;
    updatedAt: number;
  }>> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountsList);
  },
  chatGptSubscriptionAccountModelsList(accountId: string, force?: boolean): Promise<Array<{ id: string; displayName?: string }>> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountModelsList, accountId, force);
  },
  accountUsageHistory(query: AccountUsageQuery): Promise<AccountUsageHistory> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountUsageHistory, query);
  },
  usageOverview(query: UsageOverviewQuery): Promise<UsageOverview> {
    return ipcRenderer.invoke(IPC_CHANNELS.usageOverview, query);
  },
  chatGptSubscriptionAccountCreate(displayName?: string, proxyUrl?: string): Promise<unknown> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountCreate, { displayName, proxyUrl });
  },
  chatGptSubscriptionAccountDelete(accountId: string): Promise<{ success: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountDelete, { accountId });
  },
  chatGptSubscriptionAccountSetEnabled(accountId: string, enabled: boolean): Promise<unknown> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountSetEnabled, { accountId, enabled });
  },
  chatGptSubscriptionAccountResetAvailability(accountId: string): Promise<unknown> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountResetAvailability, { accountId });
  },
  chatGptSubscriptionAccountSetProxy(accountId: string, proxyUrl?: string): Promise<unknown> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountSetProxy, { accountId, proxyUrl });
  },
  chatGptSubscriptionAccountTest(accountId: string, modelId: string): Promise<{ success: boolean; message: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountTest, { accountId, modelId });
  },
  chatGptSubscriptionAccountLogin(accountId: string): Promise<{ success: boolean; message: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountLogin, { accountId });
  },
  chatGptSubscriptionAccountCancelLogin(accountId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountCancelLogin, { accountId });
  },
  chatGptSubscriptionAccountAuthorizationUrl(accountId: string): Promise<{ success: boolean; message: string; authorizationUrl?: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptSubscriptionAccountAuthorizationUrl, { accountId });
  },
  onChatGptSubscriptionLoginResult(callback: (result: { success: boolean; message?: string; account?: unknown }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, result: { success: boolean; message?: string; account?: unknown }) => callback(result);
    ipcRenderer.on("chatgpt-subscription:login-result", listener);
    return () => ipcRenderer.off("chatgpt-subscription:login-result", listener);
  },


  // ─── OpenAI Account Management ─────────────────────────────────────────────
  openAIAccountsSharingGet(): Promise<import("../shared/codex-account-sharing").CodexSharingSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsSharingGet);
  },
  openAIAccountsSharingConnect(accountId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsSharingConnect, { accountId });
  },
  openAIAccountsSharingSave(accountId: string, deviceIds: string[]): Promise<import("../shared/codex-account-sharing").CodexSharingSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsSharingSave, { accountId, deviceIds });
  },
  claudeLoginList(): Promise<import("../shared/claude-login").ClaudeLoginAccount[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.claudeLoginList);
  },

  claudeLoginDetails(accountId: string): Promise<import("../shared/claude-login").ClaudeLoginProfileInput> {
    return ipcRenderer.invoke(IPC_CHANNELS.claudeLoginDetails, accountId);
  },

  onClaudeLoginResult(callback: (result: import("../shared/claude-login").ClaudeLoginResult) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, result: import("../shared/claude-login").ClaudeLoginResult) => callback(result);
    ipcRenderer.on(IPC_CHANNELS.claudeLoginResult, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.claudeLoginResult, listener);
  },

  claudeLoginAction(action: import("../shared/claude-login").ClaudeLoginAction): Promise<string | void> {
    return ipcRenderer.invoke(IPC_CHANNELS.claudeLoginAction, action);
  },

  openAIAccountsList(): Promise<
    OpenAIAccount[]
  > {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsList);
  },

  openAIAccountsCreate(input: OpenAIAccountCreateInput): Promise<OpenAIAccount> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsCreate, input);
  },

  openAIAccountsDelete(accountId: string): Promise<{ success: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsDelete, { accountId });
  },

  openAIAccountsStartLogin(accountId: string, mode?: "codex" | "external" | "web", engine?: import("../shared/cloakbrowser").AccountWebBrowserEngine, showLoginAssistant?: boolean): Promise<{ success: boolean; message: string; authUrl?: string; loginId?: string; expiresAt?: number }> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsStartLogin, { accountId, mode, engine, showLoginAssistant });
  },

  openAIAccountsSubmitLoginCallback(accountId: string, loginId: string, callbackUrl: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsSubmitLoginCallback, { accountId, loginId, callbackUrl });
  },

  openAIAccountsCancelLogin(accountId: string, loginId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsCancelLogin, { accountId, loginId });
  },

  openAIAccountsOpenChatGPT(
    accountId: string,
    engine?: import("../shared/ipc").AccountWebBrowserEngine,
  ): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsOpenChatGPT, {
      accountId,
      ...(engine ? { engine } : {}),
    });
  },

  openAIAccountsOpenAssistant(accountId: string, target: OpenAIAccountAssistantTarget): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsOpenAssistant, { accountId, target });
  },

  openAIAccountsAssistantState(accountId: string, target: OpenAIAccountAssistantTarget): Promise<OpenAIAccountAssistantState> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsAssistantState, { accountId, target });
  },

  openAIAccountsAssistantAction(accountId: string, target: OpenAIAccountAssistantTarget, action: OpenAIAccountAssistantAction): Promise<OpenAIAccountAssistantActionResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsAssistantAction, { accountId, target, action });
  },



  openAIAccountsSetAuthJson(accountId: string, content: string): Promise<{ success: boolean; message: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsSetAuthJson, { accountId, content });
  },

  openAIAccountsUltrafastModels(accountId: string): Promise<string[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsUltrafastModels, { accountId });
  },
  openAIAccountsQueryQuota(accountId: string, reason: "manual" | "view" | "switch" | "reset" | "dispatch" = "manual"): Promise<OpenAIAccountQuota> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsQueryQuota, { accountId, reason });
  },

  openAIAccountsRefreshMetadata(accountId: string, kind: "resetCredits" | "subscription"): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsRefreshMetadata, { accountId, kind });
  },

  openAIAccountsWakeBatchesList(): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsWakeBatchesList);
  },
  openAIAccountsWakeBatchesSave(input: import("../shared/account-wake-batch").AccountWakeBatchInput): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsWakeBatchesSave, input);
  },
  openAIAccountsWakeBatchesRemove(id: string, expectedRevision: number): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsWakeBatchesRemove, { id, expectedRevision });
  },
  openAIAccountsWakeBatchesRun(id: string, retry = false): Promise<import("../shared/account-wake-batch").AccountWakeBatchState> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsWakeBatchesRun, { id, retry });
  },
  openAIAccountsWake(accountId: string): Promise<import("../shared/openai-account").OpenAIAccountWakeResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsWake, { accountId });
  },

  openAIAccountsGetWakeModel(): Promise<string | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsGetWakeModel);
  },

  openAIAccountsSetWakeModel(modelId: string | null): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsSetWakeModel, { modelId });
  },

  openAIAccountsGetCodexDesktopSync(): Promise<import("../shared/openai-account").CodexDesktopAccountSyncState> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsGetCodexDesktopSync);
  },

  openAIAccountsSetCodexDesktopAccount(accountId: string | null): Promise<import("../shared/openai-account").CodexDesktopAccountSyncResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsSetCodexDesktopAccount, { accountId });
  },

  openAIAccountsRestoreCodexDesktopBackup(): Promise<import("../shared/openai-account").CodexDesktopAccountSyncResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsRestoreCodexDesktopBackup);
  },

  openAIAccountsRestartCodexDesktop(): Promise<import("../shared/openai-account").CodexDesktopRestartResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsRestartCodexDesktop);
  },

  openAIAccountsResetQuota(accountId: string, idempotencyKey: string): Promise<{
    outcome: import("../shared/openai-account").CodexQuotaResetOutcome;
  }> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsResetQuota, { accountId, idempotencyKey });
  },

  openAIAccountsSetImageEnabled(accountId: string, enabled: boolean): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsImageEnabled, { accountId, enabled });
  },
  openAIAccountsQueryImageQuota(accountId: string): Promise<OpenAIAccountImageQuota> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsImageQuota, { accountId });
  },

  openAIAccountsUpdate(input: OpenAIAccountUpdateInput): Promise<{ success: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsUpdate, input);
  },

  openAIAccountsGetAuthJson(accountId: string): Promise<string | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsGetAuthJson, { accountId });
  },

  openAIAccountsGetDetails(accountId: string): Promise<OpenAIAccountDetails> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsGetDetails, { accountId });
  },

  openAIAccountsImport(text: string): Promise<OpenAIAccountImportResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.openAIAccountsImport, { text });
  },

  onOpenAIAccountsChanged(callback: (event: Record<string, never>) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, state: Record<string, never>) => callback(state);
    ipcRenderer.on(IPC_CHANNELS.openAIAccountsChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.openAIAccountsChanged, listener);
  },
  onCodexOauthLoginResult(callback: (result: { success: boolean; message: string; accountId?: string; loginId?: string }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, result: { success: boolean; message: string; accountId?: string; loginId?: string }) => callback(result);
    ipcRenderer.on("codex-oauth:login-result", listener);
    return () => ipcRenderer.off("codex-oauth:login-result", listener);
  },
  onOpenAIAccountsWebLoginResult(callback: (result: { success: boolean; message: string; accountId: string }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, result: Parameters<typeof callback>[0]) => callback(result);
    ipcRenderer.on(IPC_CHANNELS.openAIAccountsWebLoginResult, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.openAIAccountsWebLoginResult, listener);
  },
  listMediaCandidates(
    capability: import("../shared/media-candidates").MediaCapability,
  ): Promise<import("../shared/media-candidates").MediaCandidateOption[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.mediaCandidatesList, capability);
  },
  listCandidateReferences(candidateModelId: string): Promise<string[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.candidateModelReferences, candidateModelId);
  },
  testCandidateConnection(candidateModelId: string, confirmedBillable = false): Promise<TestProviderConnectionResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.candidateModelTest, candidateModelId, confirmedBillable);
  },
  listCandidateModels(providerId: string): Promise<CandidateModelView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.candidateModelList, providerId);
  },
  saveCandidateModel(input: CandidateModelInput): Promise<CandidateModelView> {
    return ipcRenderer.invoke(IPC_CHANNELS.candidateModelSave, input);
  },
  deleteCandidateModel(id: string, confirmedInUse = false): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.candidateModelDelete, id, confirmedInUse);
  },
  reorderCandidateModels(providerId: string, orderedIds: string[]): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.candidateModelReorder, providerId, orderedIds);
  },
  bulkImportCandidateModels(providerId: string, modelIds: string[], endpointId?: string): Promise<CandidateModelView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.candidateModelBulkImport, providerId, modelIds, endpointId);
  },
  readQuotaPools(legacy?: QuotaPoolsState): Promise<QuotaPoolsState> {
    return ipcRenderer.invoke(IPC_CHANNELS.quotaPoolsRead, legacy);
  },
  setQuotaPoolMember(provider: QuotaPoolProvider, id: string, enabled: boolean): Promise<QuotaPoolsState> {
    return ipcRenderer.invoke(IPC_CHANNELS.quotaPoolsSetMember, provider, id, enabled);
  },
  onQuotaPoolsChanged(listener: (pools: QuotaPoolsState) => void) {
    const handler = (_event: Electron.IpcRendererEvent, pools: QuotaPoolsState) => listener(pools);
    ipcRenderer.on(IPC_CHANNELS.quotaPoolsChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.quotaPoolsChanged, handler);
  },
  getCodexModelCatalog(): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexModelCatalogGet);
  },
  getChatGptModelCatalog(): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptModelCatalogGet);
  },
  refreshChatGptModelCatalog(accountId?: string): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptModelCatalogRefresh, accountId);
  },
  addChatGptModelCatalogModel(request: AddCodexCatalogModelRequest): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptModelCatalogAdd, request);
  },
  removeChatGptModelCatalogModel(modelId: string): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.chatGptModelCatalogRemove, modelId);
  },
  refreshCodexModelCatalog(): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexModelCatalogRefresh);
  },
  addCodexModelCatalogModel(request: AddCodexCatalogModelRequest): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexModelCatalogAdd, request);
  },
  removeCodexModelCatalogModel(modelId: string): Promise<CodexModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.codexModelCatalogRemove, modelId);
  },
  listAgentTemplates(): Promise<AgentTemplate[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.agentTemplateList);
  },
  saveAgentTemplate(template: AgentTemplate): Promise<AgentTemplate> {
    return ipcRenderer.invoke(IPC_CHANNELS.agentTemplateSave, template);
  },
  deleteAgentTemplate(templateId: string): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.agentTemplateDelete, templateId);
  },
  exportAgentTemplates(request?: AgentTemplateExportRequest): Promise<AgentTemplateExportResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.agentTemplateExport, request);
  },
  importAgentTemplates(): Promise<AgentTemplateImportResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.agentTemplateImport);
  },
  saveMainAgentPrompt(prompt: MainAgentPromptResource): Promise<MainAgentPromptResource> {
    return ipcRenderer.invoke(IPC_CHANNELS.mainAgentPromptSave, prompt);
  },
  deleteMainAgentPrompt(promptId: string): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.mainAgentPromptDelete, promptId);
  },
  updateThreadRuntimeConfig(request: ThreadUpdateRuntimeConfigRequest): Promise<{ thread: ThreadSummary }> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadUpdateRuntimeConfig, request);
  },
  switchThreadHarness(request: ThreadHarnessSwitchRequest): Promise<ThreadHarnessSwitchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadSwitchHarness, request);
  },
  getRoutePricing(routes?: RuntimeRoleRouteConfig[]): Promise<RoutePricingHint[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.billingRoutePricing, routes);
  },
  getRouteCapabilities(routes?: RuntimeRoleRouteConfig[]): Promise<RouteCapabilityHint[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.billingRouteCapabilities, routes);
  },
  listModelsDevModels(): Promise<ModelsDevModelOption[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.billingModelsDevList);
  },
  refreshPricingCatalog(): Promise<{ ok: true; cachedAt: number }> {
    return ipcRenderer.invoke(IPC_CHANNELS.billingRefreshPricing);
  },
  getMcpSettings(): Promise<McpSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.mcpSettingsGet);
  },
  saveMcpServer(server: McpServerConfigInput): Promise<McpServerConfigView> {
    return ipcRenderer.invoke(IPC_CHANNELS.mcpServerSave, server);
  },
  deleteMcpServer(serverId: string): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.mcpServerDelete, serverId);
  },
  checkMcpServer(server: McpServerConfigInput, checkId?: string): Promise<McpServerCheckResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.mcpServerCheck, server, checkId);
  },
  cancelMcpServerCheck(checkId: string): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.mcpServerCheckCancel, checkId);
  },
  onMcpServerCheckProgress(callback: (progress: McpServerCheckProgress) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, progress: McpServerCheckProgress) => {
      callback(progress);
    };
    ipcRenderer.on(IPC_CHANNELS.mcpServerCheckProgress, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.mcpServerCheckProgress, listener);
  },
  listSkills(workspacePath?: string): Promise<SkillsListResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.skillsList, workspacePath);
  },
  listGrokAgents(workspacePath?: string): Promise<GrokAgentsListResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.grokAgentsList, workspacePath);
  },
  linkAgentsSkills(request: LinkAgentsSkillsRequest): Promise<LinkAgentsSkillsResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.skillsLinkAgents, request);
  },
  uninstallSkill(request: SkillUninstallRequest): Promise<SkillUninstallResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.skillsUninstall, request);
  },
  listSkillsCatalogLeaderboard(limit = 12): Promise<SkillCatalogSearchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.skillsCatalogLeaderboard, limit);
  },
  searchSkillsCatalog(request: SkillCatalogSearchRequest): Promise<SkillCatalogSearchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.skillsCatalogSearch, request);
  },
  installCatalogSkill(request: SkillCatalogInstallRequest): Promise<SkillCatalogInstallResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.skillsCatalogInstall, request);
  },
  getProjectSkillsSettings(workspacePath: string): Promise<ProjectSkillsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectSkillsSettingsGet, workspacePath);
  },
  saveProjectSkillsSettings(snapshot: ProjectSkillsSettingsSnapshot): Promise<ProjectSkillsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectSkillsSettingsSave, snapshot);
  },
  getProjectMcpSettings(workspacePath: string): Promise<ProjectMcpSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectMcpSettingsGet, workspacePath);
  },
  saveProjectMcpSettings(snapshot: ProjectMcpSettingsSnapshot): Promise<ProjectMcpSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectMcpSettingsSave, snapshot);
  },
  getProjectIntegrationsSettings(workspacePath: string): Promise<ProjectIntegrationsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectIntegrationsSettingsGet, workspacePath);
  },
  saveProjectIntegrationsSettings(
    snapshot: ProjectIntegrationsSettingsSnapshot,
  ): Promise<ProjectIntegrationsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectIntegrationsSettingsSave, snapshot);
  },
  getProjectOrchestrationSettings(workspacePath: string): Promise<ProjectOrchestrationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectOrchestrationSettingsGet, workspacePath);
  },
  saveProjectOrchestrationSettings(
    snapshot: ProjectOrchestrationSettingsUpdate,
  ): Promise<ProjectOrchestrationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectOrchestrationSettingsSave, snapshot);
  },
  listMoriSubagentRoles(): Promise<MoriSubagentRole[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.moriSubagentRoleList);
  },
  saveMoriSubagentRole(input: MoriSubagentRoleInput): Promise<MoriSubagentRole> {
    return ipcRenderer.invoke(IPC_CHANNELS.moriSubagentRoleSave, input);
  },
  deleteMoriSubagentRole(id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.moriSubagentRoleDelete, id);
  },
  getProjectSubagentSettings(input: ProjectSubagentSettingsRequest): Promise<ProjectSubagentSettingsView> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectSubagentSettingsGet, input);
  },
  saveProjectSubagentSettings(input: ProjectSubagentSettingsUpdate): Promise<ProjectSubagentSettingsView> {
    return ipcRenderer.invoke(IPC_CHANNELS.projectSubagentSettingsSave, input);
  },
  getWorkflowSettings(): Promise<WorkflowSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.workflowSettingsGet);
  },
  saveWorkflowSettings(settings: WorkflowSettingsSnapshot): Promise<WorkflowSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.workflowSettingsSave, settings);
  },
  cancelComposerPrediction(threadId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.composerPredictionCancel, threadId);
  },
  onComposerPredictionUpdated(
    callback: (event: ComposerPredictionUpdateEvent) => void,
  ): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: ComposerPredictionUpdateEvent) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.composerPredictionUpdated, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.composerPredictionUpdated, listener);
  },
  getGitSettings(): Promise<GitSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitSettingsGet);
  },
  saveGitSettings(settings: GitSettingsSnapshot): Promise<GitSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitSettingsSave, settings);
  },
  getPersonalizationSettings(): Promise<PersonalizationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.personalizationSettingsGet);
  },
  savePersonalizationSettings(
    settings: PersonalizationSettingsSnapshot,
  ): Promise<PersonalizationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.personalizationSettingsSave, settings);
  },
  getBrowserSettings(): Promise<BrowserSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserSettingsGet);
  },
  saveBrowserSettings(settings: BrowserSettingsSnapshot): Promise<BrowserSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserSettingsSave, settings);
  },
  getCloakBrowserStatus(forceReprobe?: boolean): Promise<import("../shared/ipc").CloakBrowserStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.cloakBrowserGetStatus, forceReprobe);
  },
  onCloakBrowserStatusChanged(
    callback: (status: import("../shared/ipc").CloakBrowserStatus) => void,
  ): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      status: import("../shared/ipc").CloakBrowserStatus,
    ) => callback(status);
    ipcRenderer.on(IPC_CHANNELS.cloakBrowserStatusChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.cloakBrowserStatusChanged, listener);
  },
  installCloakBrowser(context?: {
    provider: import("../shared/ipc").AccountBrowserProvider;
    accountId: string;
  }): Promise<import("../shared/ipc").CloakBrowserStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.cloakBrowserInstall, context);
  },
  cancelCloakBrowserInstall(): Promise<import("../shared/ipc").CloakBrowserStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.cloakBrowserCancelInstall);
  },
  uninstallCloakBrowser(): Promise<import("../shared/ipc").CloakBrowserStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.cloakBrowserUninstall);
  },
  setCloakBrowserGlobalLicenseKey(licenseKey: string): Promise<import("../shared/ipc").CloakBrowserStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.cloakBrowserSetGlobalLicenseKey, licenseKey);
  },
  setCloakBrowserCustomBinaryPath(binaryPath?: string): Promise<import("../shared/ipc").CloakBrowserStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.cloakBrowserSetCustomBinaryPath, binaryPath);
  },
  getAccountWebBrowserPreferences(): Promise<import("../shared/ipc").AccountWebBrowserPreferencesMap> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountWebBrowserGetPreferences);
  },
  setAccountWebBrowserPreference(
    provider: import("../shared/ipc").AccountBrowserProvider,
    accountId: string,
    engine: import("../shared/ipc").AccountWebBrowserEngine,
  ): Promise<import("../shared/ipc").AccountWebBrowserPreference> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountWebBrowserSetPreference, provider, accountId, engine);
  },
  setAccountCloakBrowserLicenseKey(
    provider: import("../shared/ipc").AccountBrowserProvider,
    accountId: string,
    licenseKey: string,
  ): Promise<import("../shared/ipc").AccountWebBrowserPreference> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountWebBrowserSetAccountLicenseKey, provider, accountId, licenseKey);
  },
  setAccountCloakBrowserBuild(
    provider: import("../shared/ipc").AccountBrowserProvider,
    accountId: string,
    build: import("../shared/ipc").CloakBrowserBuildSelection,
  ): Promise<import("../shared/ipc").AccountWebBrowserPreference> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountWebBrowserSetAccountBuild, provider, accountId, build);
  },
  getAccountCloakBrowserProfileVersion(
    provider: import("../shared/ipc").AccountBrowserProvider,
    accountId: string,
  ): Promise<import("../shared/ipc").CloakBrowserProfileVersionInfo> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountWebBrowserGetProfileVersion, provider, accountId);
  },
  backupAndResetAccountCloakBrowserProfile(
    provider: import("../shared/ipc").AccountBrowserProvider,
    accountId: string,
  ): Promise<{ backupPath?: string | undefined }> {
    return ipcRenderer.invoke(IPC_CHANNELS.accountWebBrowserBackupAndResetProfile, provider, accountId);
  },
  getComputerUseSettings(): Promise<import("../shared/computer-use").ComputerUseSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUseSettingsGet);
  },
  saveComputerUseSettings(
    settings: import("../shared/computer-use").ComputerUseSettingsSnapshot,
  ): Promise<import("../shared/computer-use").ComputerUseSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUseSettingsSave, settings);
  },
  runComputerUseDoctor(engine?: import("../shared/computer-use").ComputerUseEngine): Promise<{
    ok: boolean;
    onboardingLaunched: boolean;
    screenPromptOpened?: boolean;
    screenRecordingAppLabel?: string;
    reason?: string;
    output?: string;
    onboardingError?: string;
    missing?: string[];
  }> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUseDoctor, engine);
  },
  checkComputerUsePermissionStatus(
    engine?: import("../shared/computer-use").ComputerUseEngine,
  ): Promise<{ ok: boolean; missing: string[] }> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUsePermissionStatus, engine);
  },
  getComputerUseCuaStatus(): Promise<import("../shared/computer-use").CuaDriverInstallStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUseCuaStatus);
  },
  downloadComputerUseCua(): Promise<import("../shared/computer-use").CuaDriverInstallStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUseCuaDownload);
  },
  revealComputerUseCuaApp(): Promise<{ revealed: boolean; path?: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUseCuaReveal);
  },
  openComputerUseCuaFloatingHelper(): Promise<{ opened: boolean; appBundlePath?: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.computerUseCuaFloatingOpen);
  },
  startComputerUseCuaDrag(): void {
    ipcRenderer.send(IPC_CHANNELS.computerUseCuaDragStart);
  },
  onComputerUseCuaDownloadProgress(
    callback: (progress: import("../shared/computer-use").CuaDriverDownloadProgress) => void,
  ): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      progress: import("../shared/computer-use").CuaDriverDownloadProgress,
    ) => {
      callback(progress);
    };
    ipcRenderer.on(IPC_CHANNELS.computerUseCuaDownloadProgress, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.computerUseCuaDownloadProgress, listener);
    };
  },
  getIntegrationAvailability(): Promise<IntegrationAvailabilitySnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.integrationAvailabilityGet);
  },
  getImageGenerationSettings(): Promise<ImageGenerationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationSettingsGet);
  },
  getImageGenerationWebModels(): Promise<ChatGptWebImageModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationWebModelsGet);
  },
  refreshImageGenerationWebModels(): Promise<ChatGptWebImageModelCatalogSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationWebModelsRefresh);
  },
  saveImageGenerationEnabled(enabled: boolean): Promise<ImageGenerationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationSettingsSave, { enabled });
  },
  saveImageGenerationSettings(
    input: ImageGenerationSettingsSaveInput,
  ): Promise<ImageGenerationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationSettingsSave, input);
  },
  selectImageGenerationSource(input: ImageGenerationSourceInput): Promise<ImageGenerationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationSourceSelect, input);
  },
  saveImageGenerationProfile(
    profile: ImageGenerationProfileSaveInput,
  ): Promise<ImageGenerationProfileSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationProfileSave, profile);
  },
  deleteImageGenerationProfile(id: string): Promise<ImageGenerationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationProfileDelete, { id });
  },
  activateImageGenerationProfile(id: string): Promise<ImageGenerationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationProfileActivate, { id });
  },
  createImageGeneration(input: GenerationToolRequest<ImageGenerationToolInput>): Promise<ImageGenerationArtifact> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationCreate, input);
  },
  pickImageGenerationInputs(): Promise<string[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationPickInputs);
  },
  listImageLibrary(query: ImageLibraryQuery): Promise<ImageLibraryPage> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageLibraryList, query);
  },
  getImageLibraryImage(id: string): Promise<LibraryImage> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageLibraryGet, { id });
  },
  readImageLibraryImage(id: string, thumbnail = false): Promise<ImageLibraryReadResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageLibraryRead, { id, thumbnail });
  },
  changeImageLibraryState(ids: string[], action: "trash" | "restore" | "purge"): Promise<ImageLibraryBatchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageLibraryChangeState, { ids, action });
  },
  exportImageLibraryImages(ids: string[]): Promise<ImageLibraryBatchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageLibraryExport, { ids });
  },
  onImageLibraryChanged(callback: () => void): () => void {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.imageLibraryChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.imageLibraryChanged, listener);
  },
  listImageGenerationArtifacts(threadId: string): Promise<ImageGenerationArtifact[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationArtifactsList, { threadId });
  },
  readImageGenerationArtifact(
    request: ImageGenerationArtifactReadRequest,
  ): Promise<ImageGenerationArtifactReadResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationArtifactRead, request);
  },
  revealImageGenerationArtifact(request: ImageGenerationArtifactReadRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageGenerationArtifactReveal, request);
  },
  getReadAloudStatus(): Promise<ReadAloudStatus> { return ipcRenderer.invoke(IPC_CHANNELS.ttsReadAloudStatus); },
  getReadAloudSettings(): Promise<ReadAloudSettingsSnapshot> { return ipcRenderer.invoke(IPC_CHANNELS.ttsReadAloudSettingsGet); },
  saveReadAloudSettings(input: ReadAloudSettingsInput): Promise<ReadAloudSettingsSnapshot> { return ipcRenderer.invoke(IPC_CHANNELS.ttsReadAloudSettingsSave, input); },
  startReadAloud(input: ReadAloudStartInput): Promise<ReadAloudStartResult> { return ipcRenderer.invoke(IPC_CHANNELS.ttsReadAloudStart, input); },
  synthesizeReadAloudSegment(input: ReadAloudSegmentInput): Promise<ReadAloudSegmentResult> { return ipcRenderer.invoke(IPC_CHANNELS.ttsReadAloudSegment, input); },
  readReadAloudChunk(input: ReadAloudReadInput): Promise<ReadAloudReadResult> { return ipcRenderer.invoke(IPC_CHANNELS.ttsReadAloudRead, input); },
  cancelReadAloud(requestId: string): Promise<void> { return ipcRenderer.invoke(IPC_CHANNELS.ttsReadAloudCancel, { requestId }); },
  getVideoSettings(): Promise<VideoSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoSettingsGet);
  },
  saveVideoSettings(settings: VideoSettings): Promise<VideoSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoSettingsSave, settings);
  },
  readVideoApprovalImage(id: string, index: number): Promise<{ dataBase64: string; mimeType: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoApprovalImage, id, index);
  },
  reviewVideo(context: GenerationToolContext, input: VideoInput, candidateId: string, hashes: string[]): Promise<VideoReview> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoReview, context, input, candidateId, hashes);
  },
  discardVideoReview(context: GenerationToolContext, reviewId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoReviewDiscard, context, reviewId);
  },
  createVideo(context: GenerationToolContext, reviewId: string): Promise<ImageDisplayArtifact> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoCreate, context, reviewId);
  },
  resumeVideo(context: GenerationToolContext, id: string): Promise<ImageDisplayArtifact> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoResume, context, id);
  },
  pendingVideos(context: GenerationToolContext): Promise<string[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.videoPending, context);
  },
  getTtsSettings(): Promise<TtsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsSettingsGet);
  },
  saveTtsEnabled(enabled: boolean): Promise<TtsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsSettingsSave, { enabled });
  },
  saveTtsProfile(
    profile: TtsProfileSaveInput,
  ): Promise<TtsProfileSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsProfileSave, profile);
  },
  deleteTtsProfile(id: string): Promise<TtsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsProfileDelete, { id });
  },
  activateTtsProfile(id: string): Promise<TtsSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsProfileActivate, { id });
  },
  createTts(input: GenerationToolRequest<TtsToolInput>): Promise<TtsArtifact> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsCreate, input);
  },
  listTtsArtifacts(threadId: string): Promise<TtsArtifact[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsArtifactsList, { threadId });
  },
  readTtsArtifact(
    request: TtsArtifactReadRequest,
  ): Promise<TtsArtifactReadResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsArtifactRead, request);
  },
  revealTtsArtifact(request: TtsArtifactReadRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.ttsArtifactReveal, request);
  },
  readImageView(request: ImageViewReadRequest): Promise<ImageViewReadResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageViewRead, request);
  },
  revealImageInFolder(request: ImageRevealInFolderRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageRevealInFolder, request);
  },
  listImageDisplayArtifacts(threadId: string): Promise<ImageDisplayArtifact[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageDisplayArtifactsList, { threadId });
  },
  deleteImageDisplayArtifact(artifactId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageDisplayArtifactDelete, { artifactId });
  },
  onImageDisplayArtifactDeleted(callback: (event: ImageDisplayArtifactDeleted) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: ImageDisplayArtifactDeleted) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.imageDisplayArtifactDeleted, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.imageDisplayArtifactDeleted, listener);
  },
  readImageDisplay(request: ImageDisplayArtifactReadRequest): Promise<ImageDisplayReadResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.imageDisplayRead, request);
  },
  onImageDisplayArtifactChanged(callback: (artifact: ImageDisplayArtifact) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (payload && typeof payload === "object") callback(payload as ImageDisplayArtifact);
    };
    ipcRenderer.on(IPC_CHANNELS.imageDisplayArtifactChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.imageDisplayArtifactChanged, listener);
  },
  listHtmlHostArtifacts(threadId: string): Promise<import("../shared/html-host").HtmlHostArtifact[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.htmlHostArtifactsList, { threadId });
  },
  onFileShareChanged(callback:(id?:string)=>void) {
    const listener=(_:Electron.IpcRendererEvent,id?:string)=>callback(id);
    ipcRenderer.on(IPC_CHANNELS.fileShareChanged,listener);
    return ()=>{ipcRenderer.off(IPC_CHANNELS.fileShareChanged,listener);};
  },
  fileShare<T extends import("../shared/file-share").FileShareRequest>(request:T): Promise<import("../shared/file-share").FileShareResponse<T>> {
    return ipcRenderer.invoke(IPC_CHANNELS.fileShare,request);
  },
  sessionMessaging: {
    getControl(threadId: string): Promise<import("../shared/session-messaging").SessionMessageControlState> {
      return ipcRenderer.invoke(IPC_CHANNELS.sessionMessagingGetControl, { threadId });
    },
    setMuted(
      threadId: string,
      muted: boolean,
    ): Promise<import("../shared/session-messaging").SessionMessageControlState> {
      return ipcRenderer.invoke(IPC_CHANNELS.sessionMessagingSetMuted, { threadId, muted });
    },
    resetCircuit(threadId: string): Promise<import("../shared/session-messaging").SessionMessageControlState> {
      return ipcRenderer.invoke(IPC_CHANNELS.sessionMessagingResetCircuit, { threadId });
    },
    listForThread(input: {
      threadId: string;
      direction?: "inbox" | "outbox" | "all";
      peerConversationId?: string;
      messageId?: string;
      beforeCursor?: string;
      limit?: number;
    }): Promise<{
      items: import("../shared/session-messaging").SessionMessageRecord[];
      hasMore: boolean;
      nextCursor?: string;
    }> {
      return ipcRenderer.invoke(IPC_CHANNELS.sessionMessagingListForThread, input);
    },
  },
  onSessionMessagingChanged(
    callback: (event: import("../shared/session-messaging").SessionMessagingChangedEvent) => void,
  ): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: import("../shared/session-messaging").SessionMessagingChangedEvent,
    ) => {
      if (payload && typeof payload === "object") callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.sessionMessagingChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.sessionMessagingChanged, listener);
  },
  shareConversation(threadId: string): Promise<import("../shared/conversation-share").ConversationShareResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationShare, { threadId });
  },
  onHtmlHostArtifactChanged(
    callback: (artifact: import("../shared/html-host").HtmlHostArtifact) => void,
  ): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (payload && typeof payload === "object") {
        callback(payload as import("../shared/html-host").HtmlHostArtifact);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.htmlHostArtifactChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.htmlHostArtifactChanged, listener);
  },
  refreshHtmlHostingCapability(): Promise<import("../shared/html-host").HtmlHostingCapability> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerHtmlHostingRefresh);
  },
  onImageGenerationArtifactChanged(callback: (artifact: ImageGenerationArtifact) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (payload && typeof payload === "object") callback(payload as ImageGenerationArtifact);
    };
    ipcRenderer.on(IPC_CHANNELS.imageGenerationArtifactChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.imageGenerationArtifactChanged, listener);
  },
  onTtsArtifactChanged(callback: (artifact: TtsArtifact) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (payload && typeof payload === "object") callback(payload as TtsArtifact);
    };
    ipcRenderer.on(IPC_CHANNELS.ttsArtifactChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.ttsArtifactChanged, listener);
  },
  getWebChatList(): Promise<WebChatListView> {
    return ipcRenderer.invoke(IPC_CHANNELS.webChatListGet);
  },
  saveWebChatList(snapshot: WebChatListSnapshot): Promise<WebChatListView> {
    return ipcRenderer.invoke(IPC_CHANNELS.webChatListSave, snapshot);
  },
  getSshBookmarks(): Promise<import("../shared/ssh-bookmarks").SshBookmarkView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.sshBookmarksGet);
  },
  saveSshBookmark(
    input: import("../shared/ssh-bookmarks").SshBookmarkSaveInput,
  ): Promise<import("../shared/ssh-bookmarks").SshBookmarkView> {
    return ipcRenderer.invoke(IPC_CHANNELS.sshBookmarksSave, input);
  },
  deleteSshBookmark(id: string): Promise<import("../shared/ssh-bookmarks").SshBookmarkView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.sshBookmarksDelete, { id });
  },
  connectSshBookmark(
    request: import("../shared/ipc").SshBookmarkConnectRequest,
  ): Promise<import("../shared/ssh-bookmarks").SshBookmarkConnectResult & { passwordAutoInject?: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.sshBookmarksConnect, request);
  },
  getDefaultSshKeyPath(): Promise<string> {
    return ipcRenderer.invoke(IPC_CHANNELS.sshBookmarksGetDefaultKeyPath);
  },
  getNotificationSettings(): Promise<NotificationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.notificationSettingsGet);
  },
  saveNotificationSettings(settings: NotificationSettingsSnapshot): Promise<NotificationSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.notificationSettingsSave, settings);
  },
  getBrowserState(): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserGetState);
  },
  listAgentBrowserProcesses(): Promise<import("../shared/browser").AgentBrowserProcessView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserAgentProcessesList);
  },
  stopAgentBrowserProcess(id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserAgentProcessStop, { id });
  },
  browserDevPrepareAgentCdp(threadId: string): Promise<{ cdpPort: number }> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserDevPrepareAgentCdp, { threadId });
  },
  browserSetVisible(request: BrowserSetVisibleRequest): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserSetVisible, request);
  },
  browserRegisterGuest(request: BrowserRegisterGuestRequest): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserRegisterGuest, request);
  },
  browserNavigate(request: BrowserNavigateRequest): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserNavigate, request);
  },
  browserOpen(request?: BrowserOpenRequest | string): Promise<BrowserViewState> {
    if (typeof request === "string") {
      return ipcRenderer.invoke(IPC_CHANNELS.browserOpen, { url: request, reveal: true });
    }
    return ipcRenderer.invoke(IPC_CHANNELS.browserOpen, request ?? {});
  },
  browserFocus(request: BrowserFocusRequest): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserFocus, request);
  },
  browserCloseInstance(request: BrowserCloseRequest): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserClose, request);
  },
  browserSetWindowed(browserId: string, windowed: boolean): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserSetWindowed, { browserId, windowed });
  },
  browserWindowAction(action: import("../shared/browser-window").BrowserWindowAction): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserWindowAction, action);
  },
  onBrowserWindowAction(listener: (action: import("../shared/browser-window").BrowserWindowAction) => void): () => void {
    const handler = (_event: Electron.IpcRendererEvent, action: import("../shared/browser-window").BrowserWindowAction) => listener(action);
    ipcRenderer.on(IPC_CHANNELS.browserWindowAction, handler);
    return () => { ipcRenderer.removeListener(IPC_CHANNELS.browserWindowAction, handler); };
  },
  browserSetUiScope(request: BrowserSetUiScopeRequest): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserSetUiScope, request);
  },
  browserGoBack(browserId?: string): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserGoBack, browserId ? { browserId } : undefined);
  },
  browserGoForward(browserId?: string): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserGoForward, browserId ? { browserId } : undefined);
  },
  browserSetViewport(request: BrowserSetViewportRequest): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserSetViewport, request);
  },
  browserReload(browserId?: string): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserReload, browserId ? { browserId } : undefined);
  },
  browserOpenExternal(browserId?: string): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserOpenExternal, browserId ? { browserId } : undefined);
  },
  browserCaptureScreenshot(browserId: string): Promise<ImageDisplayArtifact> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserCaptureScreenshot, { browserId });
  },
  browserDownloadAction(request: import("../shared/browser-downloads").BrowserDownloadActionRequest): Promise<{ cancelled: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserDownloadAction, request);
  },
  browserCaptureSelection(request: import("../shared/browser-selection").BrowserSelectionRequest): Promise<import("../shared/browser-selection").BrowserSelection | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserCaptureSelection, request);
  },
  browserCancelSelection(browserId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserCancelSelection, { browserId });
  },
  browserReadSelection(id: string): Promise<import("../shared/browser-selection").BrowserSelectionPreview> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserReadSelection, { id });
  },
  browserRevealSelection(id: string): Promise<BrowserViewState> {
    return ipcRenderer.invoke(IPC_CHANNELS.browserRevealSelection, { id });
  },
  onBrowserStateChanged(callback: (state: BrowserViewState) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (payload && typeof payload === "object") {
        callback(payload as BrowserViewState);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.browserStateChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.browserStateChanged, listener);
  },
  onBrowserAgentPresence(callback: (event: BrowserAgentPresenceEvent) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      if (payload && typeof payload === "object" && "type" in payload) {
        callback(payload as BrowserAgentPresenceEvent);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.browserAgentPresence, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.browserAgentPresence, listener);
  },
  getAsrSettings(): Promise<AsrSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrSettingsGet);
  },
  saveAsrSettings(settings: AsrSettingsInput): Promise<AsrSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrSettingsSave, settings);
  },
  listAsrProfiles(): Promise<AsrProfilesSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrProfilesList);
  },
  saveAsrProfile(profile: AsrProfileSaveInput): Promise<AsrProfileSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrProfileSave, profile);
  },
  deleteAsrProfile(request: AsrProfileDeleteRequest): Promise<AsrProfilesSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrProfileDelete, request);
  },
  activateAsrProfile(request: AsrProfileActivateRequest): Promise<AsrSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrProfileActivate, request);
  },
  saveAsrInputDevice(settings: AsrInputDeviceSaveInput): Promise<AsrProfilesSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrInputDeviceSave, settings);
  },
  cancelAsrTranscription(requestId: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrTranscribeCancel, requestId);
  },
  transcribeAsr(request: AsrTranscribeRequest): Promise<AsrTranscribeResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.asrTranscribe, request);
  },
  getGitStatus(workspacePath: string): Promise<GitWorkingTreeStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitGetStatus, workspacePath);
  },
  getWorkspaceDiff(workspacePath: string, options?: { refresh?: boolean }): Promise<WorkspaceDiffResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitGetWorkspaceDiff, workspacePath, options);
  },
  getWorkspaceFileDiff(request: GitGetWorkspaceFileDiffRequest): Promise<WorkspaceFileDiffResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitGetWorkspaceFileDiff, request);
  },
  discardWorkspaceChanges(
    request: GitDiscardWorkspaceChangesRequest,
  ): Promise<GitDiscardWorkspaceChangesResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitDiscardWorkspaceChanges, request);
  },
  listGitCommits(request: GitListCommitsRequest): Promise<GitListCommitsResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitListCommits, request);
  },
  getGitCommitDetail(request: GitGetCommitDetailRequest): Promise<GitCommitDetailResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitGetCommitDetail, request);
  },
  checkoutGitBranch(request: GitCheckoutBranchRequest): Promise<GitWorkingTreeStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitCheckoutBranch, request);
  },
  createGitBranch(request: GitCreateBranchRequest): Promise<GitWorkingTreeStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitCreateBranch, request);
  },
  generateGitCommitMessage(
    request: GitGenerateCommitMessageRequest,
    options?: { onDelta?: (text: string) => void },
  ): Promise<GitGenerateCommitMessageReply> {
    const requestId = request.requestId ?? globalThis.crypto.randomUUID();
    const listener = (_event: Electron.IpcRendererEvent, payload: GitGenerateCommitMessageDeltaPayload) => {
      if (payload.requestId === requestId) {
        options?.onDelta?.(payload.text);
      }
    };
    if (options?.onDelta) {
      ipcRenderer.on(IPC_CHANNELS.gitGenerateCommitMessageDelta, listener);
    }
    return ipcRenderer
      .invoke(IPC_CHANNELS.gitGenerateCommitMessage, { ...request, requestId })
      .finally(() => {
        if (options?.onDelta) {
          ipcRenderer.off(IPC_CHANNELS.gitGenerateCommitMessageDelta, listener);
        }
      });
  },
  cancelGitCommitMessage(request: { requestId: string }): Promise<boolean> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitCancelCommitMessage, request);
  },
  listGitCommitModelOptions(
    request: GitListCommitModelOptionsRequest,
  ): Promise<GitListCommitModelOptionsResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitListCommitModelOptions, request);
  },
  listApprovalModelOptions(
    request: GitListCommitModelOptionsRequest,
  ): Promise<GitListCommitModelOptionsResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.approvalListModelOptions, request);
  },
  commitGitChanges(request: GitCommitRequest): Promise<GitCommitResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitCommit, request);
  },
  pushGitChanges(request: GitPushRequest): Promise<GitPushResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitPush, request);
  },
  fetchGitChanges(request: GitFetchRequest): Promise<GitFetchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitFetch, request);
  },
  pullGitChanges(request: GitPullRequest): Promise<GitPullResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.gitPull, request);
  },
  getIntegratedWebSearchSettings(): Promise<IntegratedWebSearchSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.integratedWebSearchSettingsGet);
  },
  saveIntegratedWebSearchSettings(
    settings: IntegratedWebSearchSettingsSaveInput,
  ): Promise<IntegratedWebSearchSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.integratedWebSearchSettingsSave, settings);
  },
  testIntegratedWebSearch(input: IntegratedWebSearchTestInput): Promise<IntegratedWebSearchTestResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.integratedWebSearchTest, input);
  },
  getSupabaseSelfHostDeploymentContext(): Promise<import("../shared/supabase-deployment").SupabaseSelfHostDeploymentContext> {
    return ipcRenderer.invoke(IPC_CHANNELS.supabaseSelfHostContext);
  },
  getSupabaseDeployment(): Promise<SupabaseDeploymentSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.supabaseDeploymentGet);
  },
  authorizeSupabaseDeployment(token: string): Promise<SupabaseDeploymentSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.supabaseDeploymentAuthorize, token);
  },
  forgetSupabaseDeployment(): Promise<SupabaseDeploymentSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.supabaseDeploymentForget);
  },
  inspectSupabaseDeployment(projectRef: string): Promise<SupabaseDeploymentSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.supabaseDeploymentInspect, projectRef);
  },
  runSupabaseDeployment(projectRef: string): Promise<SupabaseDeploymentSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.supabaseDeploymentRun, projectRef);
  },
  getSupabaseDeploymentConnection(projectRef: string): Promise<SupabaseDeploymentConnection> {
    return ipcRenderer.invoke(IPC_CHANNELS.supabaseDeploymentConnection, projectRef);
  },
  onSupabaseDeploymentChanged(callback: (snapshot: SupabaseDeploymentSnapshot) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: SupabaseDeploymentSnapshot) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.supabaseDeploymentChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.supabaseDeploymentChanged, listener);
  },
  tailscaleControl(action: TailscaleAction, id?: string): Promise<TailscaleSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.tailscaleControl, action, id);
  },
  getCenterServerSettings(): Promise<CenterServerSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerSettingsGet);
  },
  saveCenterServerSettings(input: CenterServerSettingsInput): Promise<CenterServerSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerSettingsSave, input);
  },
  registerCenterServerDesktop(
    request: CenterServerRegisterDesktopRequest,
  ): Promise<CenterServerRegisterDesktopResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerRegisterDesktop, request);
  },
  signUpCenterServer(request: CenterServerSignUpRequest): Promise<CenterServerAccountAuthResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerSignUp, request);
  },
  signInCenterServer(request: CenterServerSignInRequest): Promise<CenterServerAccountAuthResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerSignIn, request);
  },
  createCenterServerPairing(): Promise<CenterServerCreatePairingResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerCreatePairing);
  },
  buildCenterServerConnectQr(): Promise<{ qrPayload: string }> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerBuildConnectQr);
  },
  listCenterServerBindings(): Promise<CenterServerDeviceBindingView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerListBindings);
  },
  listCenterServerPresence(): Promise<CenterServerDevicePresenceView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerListPresence);
  },
  revokeCenterServerBinding(bindingId: string): Promise<CenterServerDeviceBindingView> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerRevokeBinding, bindingId);
  },
  connectCenterServer(): Promise<CenterServerSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerConnect);
  },
  disconnectCenterServer(): Promise<CenterServerSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerDisconnect);
  },
  removeCenterServerConnection(
    options?: CenterServerRemoveConnectionOptions,
  ): Promise<CenterServerRemoveConnectionResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerRemoveConnection, options);
  },
  testCenterServerConnection(
    request: CenterServerTestConnectionRequest,
  ): Promise<CenterServerTestConnectionResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerTestConnection, request);
  },
  getCenterServerVaultStatus(): Promise<CenterServerVaultStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerVaultStatusGet);
  },
  syncCenterServerConfig(mode?: "pull" | "push" | "reconcile"): Promise<CenterServerSyncConfigResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerSyncConfig, mode);
  },
  syncCenterServerConfigDomain(
    domain: CenterServerSyncDomain,
    mode: "pull" | "push",
  ): Promise<CenterServerSyncDomainResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerSyncConfigDomain, domain, mode);
  },
  getCenterServerSyncStatus(): Promise<CenterServerSyncStatusSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerGetSyncStatus);
  },
  diagnoseCenterServerVaultCredentials(): Promise<import("../shared/center-server").VaultCredentialCheckResult[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerDiagnoseVaultCredentials);
  },
  unlockCenterServerVaultWithPassword(password: string): Promise<import("../shared/center-server").CenterServerUnlockVaultResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerUnlockVaultWithPassword, password);
  },
  wrapCenterServerVaultWithPassword(password: string): Promise<{
    vaultStatus: CenterServerVaultStatus;
  }> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerWrapVaultWithPassword, password);
  },
  requestCenterServerVaultClaim(): Promise<CenterServerRequestVaultClaimResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerRequestVaultClaim);
  },
  listCenterServerPendingVaultClaims(): Promise<CenterServerVaultClaimView[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerListPendingVaultClaims);
  },
  approveCenterServerVaultClaim(claimId: string): Promise<CenterServerApproveVaultClaimResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerApproveVaultClaim, claimId);
  },
  submitCenterServerVaultClaimCode(code: string): Promise<CenterServerSubmitVaultClaimCodeResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerSubmitVaultClaimCode, code);
  },
  cancelCenterServerVaultClaim(): Promise<CenterServerVaultStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.centerServerCancelVaultClaim);
  },
  onCenterServerStatusChange(callback: (snapshot: CenterServerSettingsSnapshot) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: CenterServerSettingsSnapshot) =>
      callback(payload);
    ipcRenderer.on(IPC_CHANNELS.centerServerStatusChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.centerServerStatusChanged, listener);
  },
  onEcoDeepLinkOpen(callback: (url: string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: string) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.appEcoDeepLinkOpen, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.appEcoDeepLinkOpen, listener);
  },
  listSchedules(): Promise<SchedulingSnapshot> { return ipcRenderer.invoke(IPC_CHANNELS.schedulingList); },
  createSchedule(input: ScheduleCreateInput): Promise<ScheduleDefinition> { return ipcRenderer.invoke(IPC_CHANNELS.schedulingCreate, input); },
  updateSchedule(input: ScheduleUpdateInput): Promise<ScheduleDefinition> { return ipcRenderer.invoke(IPC_CHANNELS.schedulingUpdate, input); },
  deleteSchedule(id: string, expectedRevision?: number): Promise<void> { return ipcRenderer.invoke(IPC_CHANNELS.schedulingDelete, id, expectedRevision); },
  runScheduleNow(input: { id: string; requestId: string }): Promise<ScheduleOccurrence> { return ipcRenderer.invoke(IPC_CHANNELS.schedulingRunNow, input); },
  previewSchedule(trigger: ScheduleTrigger): Promise<string[]> { return ipcRenderer.invoke(IPC_CHANNELS.schedulingPreview, trigger); },
  retryScheduleNotification(occurrenceId: string): Promise<void> { return ipcRenderer.invoke(IPC_CHANNELS.schedulingRetryNotification, occurrenceId); },
  onSchedulesChanged(callback: () => void): () => void {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.schedulingChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.schedulingChanged, listener);
  },
  startThread(request: ThreadStartRequest): Promise<ThreadStartResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadStart, request);
  },
  enqueueThreadFollowUp(request: ThreadFollowUpEnqueueRequest): Promise<ThreadFollowUpMutationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpEnqueue, request);
  },
  escalateThreadFollowUp(request: ThreadFollowUpEscalateRequest): Promise<ThreadFollowUpMutationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpEscalate, request);
  },
  setThreadFollowUpEditing(request: ThreadFollowUpEditingRequest): Promise<ThreadFollowUpEditingResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpEditing, request);
  },
  setThreadFollowUpQueuePaused(
    request: ThreadFollowUpQueuePausedRequest,
  ): Promise<ThreadFollowUpQueuePausedResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpQueuePaused, request);
  },
  listThreadFollowUps(threadId: string): Promise<ThreadFollowUpListResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpList, threadId);
  },
  moveThreadFollowUpToTodo(request: ThreadFollowUpToTodoRequest): Promise<ThreadFollowUpToTodoResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpToTodo, request);
  },
  cancelThreadFollowUp(request: ThreadFollowUpCancelRequest): Promise<ThreadFollowUpMutationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpCancel, request);
  },
  updateThreadFollowUp(request: ThreadFollowUpUpdateRequest): Promise<ThreadFollowUpMutationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpUpdate, request);
  },
  reorderThreadFollowUps(request: ThreadFollowUpReorderRequest): Promise<ThreadFollowUpListResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpReorder, request);
  },
  mergeQueuedThreadFollowUps(request: ThreadFollowUpMergeRequest): Promise<ThreadFollowUpMutationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpMerge, request);
  },
  splitQueuedThreadFollowUp(request: ThreadFollowUpSplitRequest): Promise<ThreadFollowUpSplitResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadFollowUpSplit, request);
  },
  cancelThread(request: ThreadCancelRequest): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadCancel, request);
  },
  rollbackToThread(threadId: string): Promise<ThreadRollbackResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadRollbackTo, threadId);
  },
  getThreadAppliedDiff(threadId: string): Promise<ThreadAppliedDiffResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadGetAppliedDiff, threadId);
  },
  revertThreadAppliedDiff(threadId: string): Promise<ThreadRevertAppliedDiffResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadRevertAppliedDiff, threadId);
  },
  getPendingPlan(threadId: string): Promise<ThreadPendingPlan | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadGetPendingPlan, threadId);
  },
  listPlanExecutions(threadId: string): Promise<import("../shared/plan-execution").PlanExecutionLink[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadPlanExecutions, threadId);
  },
  getApprovedPlan(threadId: string): Promise<ThreadPendingPlan | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadGetApprovedPlan, threadId);
  },
  getPendingClarification(threadId: string): Promise<ClarificationRequest | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.clarificationGetPending, threadId);
  },
  submitClarification(payload: ClarificationSubmitPayload): Promise<ClarificationSubmitResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.clarificationSubmit, payload);
  },
  dismissClarification(payload: ClarificationDismissPayload): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.clarificationDismiss, payload);
  },
  getPendingBashApproval(threadId: string): Promise<BashApprovalRequest | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.bashApprovalGetPending, threadId);
  },
  listPendingBashApprovals(threadId: string): Promise<BashApprovalRequest[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.bashApprovalListPending, threadId);
  },
  resolveBashApproval(payload: BashApprovalResolvePayload): Promise<{
    ok: true;
    alreadyResolved?: boolean;
  }> {
    return ipcRenderer.invoke(IPC_CHANNELS.bashApprovalResolve, payload);
  },
  approvePlan(request: ThreadApprovePlanRequest): Promise<{ thread?: ThreadSummary }> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadApprovePlan, request);
  },
  getMultiAgentsSnapshot(): Promise<import("../shared/multi-agents").MultiAgentsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.multiAgentsSnapshot);
  },
  saveMultiAgentsConfig(config: import("../shared/multi-agents").MultiAgentsConfig): Promise<import("../shared/multi-agents").MultiAgentsConfig> {
    return ipcRenderer.invoke(IPC_CHANNELS.multiAgentsSave, config);
  },
  deleteMultiAgentsConfig(id: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.multiAgentsDelete, id);
  },
  controlMultiAgentsRun(id: string, action: "pause" | "resume" | "stop"): Promise<import("../shared/multi-agents").MultiAgentsRun> {
    return ipcRenderer.invoke(IPC_CHANNELS.multiAgentsControl, { id, action });
  },
  dismissPlan(request: ThreadDismissPlanRequest): Promise<{ thread?: ThreadSummary }> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadDismissPlan, request);
  },
  getWorktreeStatus(threadId: string): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeGetStatus, threadId);
  },
  initializeThreadSidebar(pinned: string[]): Promise<import("../shared/thread-worktree").ThreadSidebarState> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadSidebarInitialize, pinned);
  },
  setThreadSidebarFlag(threadId: string, key: "pinned" | "archived", enabled: boolean): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadSidebarSet, { threadId, key, enabled });
  },
  onThreadSidebarChanged(callback: (update: import("../shared/thread-worktree").SidebarUpdate) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, update: import("../shared/thread-worktree").SidebarUpdate) => callback(update);
    ipcRenderer.on(IPC_CHANNELS.threadSidebarChanged, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.threadSidebarChanged, listener);
  },
  createManagedWorktreeBranch(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest, branch: string): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeBranchCreate, { ...request, branch });
  },
  getWorktreeSettings(): Promise<import("../shared/thread-worktree").WorktreeSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeSettingsGet);
  },
  saveWorktreeSettings(settings: import("../shared/thread-worktree").WorktreeSettings): Promise<import("../shared/thread-worktree").WorktreeSettingsSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeSettingsSave, settings);
  },
  listManagedWorktrees(): Promise<import("../shared/thread-worktree").ManagedWorktree[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedList);
  },
  forgetManagedWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedForget, request);
  },
  discardMissingManagedWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedDiscardMissing, request);
  },
  prepareManagedWorktreeForceDelete(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<import("../shared/thread-worktree").ManagedWorktreeForceReview> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedForceReview, request);
  },
  forceDeleteManagedWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedForceDelete, request);
  },
  archiveManagedWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedArchive, request);
  },
  restoreManagedWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedRestore, request);
  },
  deleteArchivedManagedWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedDeleteArchived, request);
  },
  cleanManagedWorktreeArtifacts(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedCleanArtifacts, request);
  },
  cleanupManagedWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedCleanup, request);
  },
  confirmManagedWorktreeMerged(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeManagedConfirmMerged, request);
  },
  applyWorktree(threadId: string): Promise<WorktreeApplyResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeApply, threadId);
  },
  confirmWorktreeMerged(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeConfirmMerged, request);
  },
  cleanupWorktree(request: import("../shared/thread-worktree").ThreadWorktreeActionRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeCleanup, request);
  },
  selectThreadWorkLocation(request: import("../shared/thread-worktree").ThreadWorkLocationRequest): Promise<WorktreeStatusResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.worktreeSelectLocation, request);
  },
  searchComposerReferences(request: import("../shared/composer-references").ComposerReferenceSearchRequest): Promise<import("../shared/composer-references").ComposerReferenceSearchResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.composerReferencesSearch, request);
  },
  listThreads(): Promise<ThreadSummary[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadList);
  },
  getThread(threadId: string): Promise<ThreadSummary | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadGet, threadId);
  },
  setThreadWechatFollow(request: ThreadWechatFollowRequest): Promise<ThreadSummary | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadWechatFollow, request);
  },
  listProjectTodos(): Promise<ProjectTodo[]> { return ipcRenderer.invoke(IPC_CHANNELS.projectTodoList); },
  onProjectTodosChanged(callback: () => void): () => void {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.projectTodoChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.projectTodoChanged, listener);
  },
  getProjectTodo(id: string, includeImageData = true): Promise<ProjectTodo> { return ipcRenderer.invoke(IPC_CHANNELS.projectTodoGet, id, includeImageData); },
  saveProjectTodo(input: ProjectTodoSave): Promise<ProjectTodo> { return ipcRenderer.invoke(IPC_CHANNELS.projectTodoSave, input); },
  markProjectTodoComposed(input: ProjectTodoCompose): Promise<ProjectTodo> { return ipcRenderer.invoke(IPC_CHANNELS.projectTodoCompose, input); },
  trashProjectTodo(input: ProjectTodoTrash): Promise<number> { return ipcRenderer.invoke(IPC_CHANNELS.projectTodoTrash, input); },
  getComposerDraft(contextKey: string): Promise<ComposerDraftRecord | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.composerDraftGet, contextKey);
  },
  listLandingComposerDrafts(): Promise<LandingComposerDraftSummary[]> {
    return ipcRenderer.invoke(IPC_CHANNELS.composerDraftListLanding);
  },
  saveComposerDraft(request: ComposerDraftSaveRequest): Promise<ComposerDraftRecord | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.composerDraftSave, request);
  },
  deleteComposerDraft(request: string | ComposerDraftDeleteRequest): Promise<ComposerDraftDeleteResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.composerDraftDelete, request);
  },
  stagePromptImage(request: PromptImageStageRequest): Promise<PromptImageStageResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.promptImageStage, request);
  },
  releasePromptImages(request: PromptImageReleaseRequest): Promise<{ ok: true }> {
    return ipcRenderer.invoke(IPC_CHANNELS.promptImageRelease, request);
  },
  readPromptImageChunk(request: {
    contextKey: string;
    contentRef: string;
    mediaType: PromptImageAttachment["mediaType"];
    offset: number;
    maxBytes?: number;
  }): Promise<PromptImageReadChunkResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.promptImageReadChunk, request);
  },
  sessionBootstrap(threadId: string): Promise<ThreadSessionBootstrapResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadSessionBootstrap, threadId);
  },
  conversationV2FeedWindow(request: ConversationFeedWindowRequest): Promise<ConversationFeedWindow> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationFeedWindow, request);
  },
  conversationV2FeedSubscribe(conversationId?: string): void {
    ipcRenderer.send(IPC_CHANNELS.conversationFeedSubscribe, conversationId);
  },
  conversationV2Capabilities(): Promise<ConversationCapabilities> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationCapabilities);
  },
  conversationV2Bootstrap(
    conversationId: string,
    options?: { pageSize?: number; maxBytes?: number },
  ): Promise<ConversationBootstrap> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationBootstrap, {
      conversationId,
      ...options,
    });
  },
  conversationV2Projection(conversationId: string, requestIds?: string[]): Promise<ConversationV2ProjectionExtras> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationProjection, { conversationId, requestIds });
  },
  conversationV2MessagesPage(
    conversationId: string,
    options?: { beforeCursor?: string; limit?: number; maxBytes?: number },
  ): Promise<ConversationMessagesPage> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationMessagesPage, {
      conversationId,
      ...options,
    });
  },
  conversationV2SubagentPage(conversationId: string, agentInstanceId: string, beforeCursor?: string): Promise<ConversationSubagentPage> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationSubagentPage, { conversationId, agentInstanceId, beforeCursor });
  },
  conversationV2SubagentTextChunk(conversationId: string, agentInstanceId: string, textCursor: string): Promise<ConversationSubagentTextChunk> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationSubagentTextChunk, { conversationId, agentInstanceId, textCursor });
  },
  conversationV2DetailsPage(
    conversationId: string,
    runId: string,
    options?: {
      cursor?: string;
      limit?: number;
      maxBytes?: number;
      toolCallId?: string;
      agentInstanceId?: string;
    },
  ): Promise<ConversationDetailsPage> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationDetailsPage, {
      conversationId,
      runId,
      ...options,
    });
  },
  conversationV2ToolsPage(
    conversationId: string,
    runId: string,
    options?: {
      cursor?: string;
      limit?: number;
      maxBytes?: number;
      toolCallId?: string;
      agentInstanceId?: string;
    },
  ): Promise<ConversationToolsPage> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationToolsPage, {
      conversationId,
      runId,
      ...options,
    });
  },
  conversationV2Sync(request: {
    conversationId: string;
    storeEpoch: string;
    afterSeq: number;
    throughSeq?: number;
    maxEvents?: number;
    maxBytes?: number;
  }): Promise<ConversationSyncPage> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationSync, request);
  },
  conversationV2Head(conversationId: string): Promise<ConversationHead> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationHead, conversationId);
  },
  conversationV2MessageGet(
    conversationId: string,
    messageId: string,
  ): Promise<ConversationMessage | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationMessageGet, { conversationId, messageId });
  },
  conversationV2RunGet(conversationId: string, runId: string): Promise<ConversationRun | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationRunGet, { conversationId, runId });
  },
  conversationV2DetailGet(
    conversationId: string,
    itemId: string,
  ): Promise<ConversationDetailItem | undefined> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationDetailGet, { conversationId, itemId });
  },
  conversationV2SendMessage(request: {
    principalId: string;
    conversationId: string;
    clientCommandId: string;
    text: string;
    turnId?: string;
    messageId?: string;
    attachments?: PromptImageAttachment[];
    projectSubagentSelectionRevision?: number;
    projectSubagentPickedRoleId?: string;
    projectSubagentPickedRoleIds?: string[];
  }): Promise<ConversationSendMessageResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.conversationSendMessage, request);
  },
  deleteThread(request: ThreadDeleteRequest): Promise<ThreadDeleteResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadDelete, request);
  },
  regenerateThreadTitle(threadId: string): Promise<{ ok: true; regenerated: boolean }> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadRegenerateTitle, threadId);
  },
  getUserMessageEdit(request: ThreadUserMessageEditGetRequest): Promise<ThreadUserMessageEditGetResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadUserMessageEditGet, request);
  },
  rewriteThreadFromMessage(request: ThreadRewriteFromMessageRequest): Promise<ThreadContinueResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadRewriteFromMessage, request);
  },
  forkThreadFromMessage(request: ThreadForkFromMessageRequest): Promise<ThreadForkFromMessageResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadForkFromMessage, request);
  },
  retryThreadFromMessage(request: ThreadRetryFromMessageRequest): Promise<ThreadContinueResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadRetryFromMessage, request);
  },
  continueCodexThread(request: ThreadRetryFromMessageRequest): Promise<ThreadContinueResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.threadRetryFromMessage, { ...request, continueInterrupted: true });
  },
  getStorageUsage(): Promise<StorageUsageSnapshot> {
    return ipcRenderer.invoke(IPC_CHANNELS.storageGetUsage);
  },
  getStorageCleanupProgress(): Promise<StorageCleanupProgress | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.storageGetCleanupProgress);
  },
  onStorageCleanupProgress(callback: (progress: StorageCleanupProgress) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, progress: StorageCleanupProgress) =>
      callback(progress);
    ipcRenderer.on(IPC_CHANNELS.storageCleanupProgress, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.storageCleanupProgress, listener);
  },
  cleanupStorage(request: StorageCleanupRequest): Promise<StorageCleanupResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.storageCleanup, request);
  },
  onThreadEvent(callback: (event: unknown) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.threadEventsSubscribe, listener);
    return () => ipcRenderer.off(IPC_CHANNELS.threadEventsSubscribe, listener);
  },
};

contextBridge.exposeInMainWorld("eco", api);

export type EcoDesktopApi = typeof api;
