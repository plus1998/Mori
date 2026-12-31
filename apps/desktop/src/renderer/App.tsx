import { formatUserFacingError } from "./user-facing-error";
import { MoriFirstRun } from "./MoriFirstRun";
import { QuickModelConnectionDialog } from "./QuickModelConnectionDialog";
import type { ChatApiCompat } from "../shared/api-compat";
import { validateFirstRunRoute,type FirstRunRoute } from "./FirstRunModelChoice";
import type { FirstRunState,FirstRunOutcome } from "../shared/first-run";
import { useQuotaPools } from "./useQuotaPools";
import type { AntigravityAgentsViewRequest, AntigravityAgentsManagedView } from "../shared/antigravity-agent-management";
import type { AntigravityRosterAction } from "./AntigravityAgentsRosterCardBody";
import { ComposerAntigravityAgents } from "./ComposerAntigravityAgents";
import { FileShareHost, ThreadShares, showShares } from "./FileSharePanel";
import { ProjectTopicGoal } from "./ProjectTopicGoal";
import { ConversationWorkspaceLayout } from "./ConversationWorkspaceLayout";
import type { ConversationFeedWindowRequest } from "../shared/conversation-feed-window";
import { boundConversationFeedState } from "./conversation-v2-feed-window-state";
import { mergeTimelineFeedWindow } from "./conversation-v2-feed-scroll-state";
import { captureFeedReadingAnchor, captureFeedVisibleEntityKeys, restoreFeedReadingAnchor, type FeedReadingAnchor } from "./feed-scroll-anchor";
import "./feed-history-scroll.css";
import { appendFeedEffect } from "./feed-effect-buffer";
import { WORKSPACE_FILE_DRAG_MIME, readWorkspaceFileDrag } from "./workspace-file-drag";
import { ThreadWorktreeControl } from "./ThreadWorktreeControl";
import type { ThreadDevelopmentMode, ThreadWorkLocation, ThreadWorktreeRecord, ThreadSidebarState } from "../shared/thread-worktree";
import { formatAccelerator } from "../shared/keyboard-shortcuts";
import { useKeyboardShortcuts, shortcutMatches } from "./keyboard-shortcuts";
import { MoriAssistantAvatar } from "./MoriAvatar";
import { SettingsSidebarNavigation, type SettingsNavGroup } from "./SettingsSidebarNavigation";
import {
  aboutMoriLocationForHash,
  aboutMoriLocationForSearch,
  aboutMoriNavSection,
  isRetiredGatewayProxyHash,
  type AboutMoriLocation,
} from "./settings-about-mori";
import { MoriAssistantPanel, MoriAssistantSurface } from "./MoriAssistant";
import { MoriTrayChat } from "./MoriTrayChat";
import {
  loadSidebarTools,
  sidebarPinnedToolCount,
  sidebarTools,
  SidebarToolsSettingsPanel,
  sidebarToolsStorageKey,
  type SidebarToolId,
} from "./SidebarToolsSettingsPanel";
import { appendProjectTodoReference, type ProjectTodo, type ProjectTodoHandoff } from "../shared/project-todos";
import type { TodoEditorDraft } from "./ProjectTodoPanel";
import { ThreadNotificationControls, ReadAloudThreadContext } from "./ReadAloud";
import { buildComposerCapabilityReferences } from "../shared/composer-capability-references";
import { ComposerReferencesMenu } from "./ComposerReferencesMenu";
import { useComposerReferences } from "./use-composer-references";
import { useComposerInputOverlaysHeight } from "./use-composer-input-overlays-height";
import { useRevealSelectedThread } from "./use-reveal-selected-thread";
import { composerReferences, composerReferenceToken } from "../shared/composer-references";
import { CONVERSATION_REFERENCE_DRAG_MIME, readConversationReferenceDrag } from "./conversation-reference-drag";
import { browserSelectionReference, type BrowserSelection } from "../shared/browser-selection";
import { BrowserSelectionPreview } from "./BrowserSelectionPreview";
import { FollowUpQueuePanel } from "./FollowUpQueuePanel";
import { committedComposerPromptCacheConfig, ComposerPromptCacheBaseline } from "./composer-prompt-cache-baseline";
import { startTaskPanelResizeSession } from "./task-panel-resize-session";
import { BROWSER_SELECTION_INSERT_EVENT, BROWSER_SELECTION_REVEAL_EVENT, MORI_BROWSER_ATTACH_EVENT } from "./browser-selection-events";
import { CodexQuotaReminder } from "./CodexQuotaReminder";
import { AntigravityQuotaControl } from "./AntigravityQuotaControl";
import { GrokQuotaControl } from "./GrokQuotaControl";
import { isCodexAuthThread, codexAccountIdForThread, withCodexLoginAccount } from "../shared/codex-auth-thread";
import {
  type QuotaPoolBlockReason,
  type QuotaPoolProvider,
  quotaPoolProviderLabel,
  resolveQuotaPoolSwitchPolicy,
} from "./quota-pool";
import {
  latestCodexCapacityRetryNotice as readLatestCodexCapacityRetryNotice,
} from "../shared/codex-capacity-retry";
import { CodexCapacityAutoRetry } from "./codex-capacity-auto-retry";
import {
  isOrchestrationHarness,
  resolveHarnessOrchestrationSelection,
  type OrchestrationHarness,
  type ProjectHarnessSelection,
} from "../shared/project-orchestration-settings";
import { assertCodexLoginSubagentPolicy, isCodexLoginProvider, supportsMainModelProvider } from "../shared/codex-login-subagent-policy";
import { findAcpWireModelId } from "@eco/runtime/acp-session-config";
import type { AcpAgentId, CoreKind } from "@eco/runtime/core-runtime";
import {
  listPlanDelegationAgents,
  type PlanDelegationAgentOption,
  type PlanExecutionTarget,
} from "@eco/runtime/forced-plan-delegation";
import { defaultSubagentAvailability } from "@eco/runtime/subagent-availability";
import { isRetiredSubagentPreset, projectRetiredSubagentPreset, withoutRetiredSubagentSelection } from "../shared/retired-subagent-preset";
import {
  CONVERSATION_V2_DEFAULT_MAX_BYTES,
  CONVERSATION_V2_ERROR,
  CONVERSATION_V2_MAX_ALLOWED_BYTES,
  type ConversationSyncEffect,
  type ConversationTodo,
  stableHash,
} from "@eco/shared";
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "framer-motion";
import {
  Activity,
  UsersRound,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cloud,
  CornerDownRight,
  Cpu,
  Ellipsis,
  Gauge,
  GitBranch,
  Globe,
  HardDrive,
  ImagePlus,
  Keyboard,
  KeyRound,
  LoaderCircle,
  Maximize2,
  MessageCirclePlus,
  MessageSquare,
  Minimize2,
  Monitor,
  Palette,
  Video,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Unplug,
  Volume2,
  Workflow,
  X,
} from "lucide-react";
import {
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { I18nextProvider, useTranslation } from "react-i18next";
import { isAcpSubagentAgentId } from "../shared/acp-subagent";
import { type BashReviewMode, normalizeBashReviewMode } from "../shared/bash-review-ui";
import { enrichBillingDisplaySource } from "../shared/billing-display-source";
import type { BrowserInstanceView, BrowserSettingsSnapshot, BrowserViewState } from "../shared/browser";
import {
  browserPersonalScopeId,
  browserTaskTabId,
  defaultBrowserSettings,
  isBrowserTaskTabId,
  parseBrowserTaskTabId,
  MORI_BROWSER_SCOPE_ID,
  moriBrowserScopeId,
} from "../shared/browser";
import {
  deriveSkillsEnabled,
  setAllSkillsEnabled,
  type ProjectSkillsSettingsSnapshot,
  type SkillsEnabledSettings,
} from "../shared/composer-skills-settings";
import type { ComputerUseEngine, ComputerUseSettingsSnapshot } from "../shared/computer-use";
import type { DesktopUpdateState } from "../shared/desktop-update";
import { DesktopUpdateNotice } from "./DesktopUpdateNotice";
import {
  HOME_PROJECT_DISPLAY_NAME,
  HOME_PROJECT_IMPORTED_AT,
  isCustomProjectName,
  isHomeProjectPath,
  normalizeProjectPath,
  pathToName,
  resolveProjectName,
} from "../shared/home-project";
import type { HtmlHostArtifact } from "../shared/html-host";
import { ConversationShareDialog } from "./ConversationShareButton";
import { imageDisplayTaskTabId, parseImageDisplayTaskTabId } from "../shared/image-display";
import { imageGenerationTaskTabId, parseImageGenerationTaskTabId } from "../shared/image-generation";
import { type IntegrationId, withDefaultBrowserIntegration } from "../shared/integrations";
import {
  type AppMenuCommand,
  type ApprovalModelSelection,
  type AsrProfileSaveInput,
  type AsrProfileSnapshot,
  type AsrProfilesSnapshot,
  type AuxiliaryModelSelection,
  type BackgroundTerminalTask,
  type BashApprovalRequest,
  buildThreadRuntimeConfigFromDefaults,
  type CenterServerConnectionState,
  type CenterServerSettingsInput,
  type CenterServerSettingsSnapshot,
  type CenterServerSignInRequest,
  type CenterServerSignUpRequest,
  type CenterServerSyncDomain,
  type ClarificationAnswers,
  type ClarificationRequest,
  type CoderTodoItem,
  type PiBashTask,
  type ClaudeBackgroundTask,
  type CodexBackgroundTerminal,
  type CoreAvailabilitySnapshot,
  type GrokAgentsListResult,
  type GrokApiKeyView,
  type GrokModelOption,
  deriveMcpServersEnabled,
  deriveSubagentEnabledFromSnapshot,
  type EcoConnectDeepLink,
  type FollowUpDeliveryMode,
  type GitSettingsSnapshot,
  type GitWorkingTreeStatus,
  hasCompleteOrchestrationSelection,
  type ImageDisplayArtifact,
  type ImageGenerationArtifact,
  type ImageGenerationSettingsSnapshot,
  type IntegratedWebSearchSettingsSaveInput,
  type IntegratedWebSearchSettingsSnapshot,
  type IntegrationAvailabilitySnapshot,
  type ThreadToolToggle,
  type LinkAgentsSkillsResult,
  listEnabledGlobalMcpServerKeys,
  type MainAgentPromptSelection,
  type McpServerCheckProgress,
  type McpServerCheckResult,
  type McpServerConfigInput,
  type McpSettingsSnapshot,
  type ModelSettingsSnapshot,
  type ModelRef,
  type OrchestrationSelection,
  type PackageScriptsListResult,
  type PersonalizationSettingsSnapshot,
  type ProjectIntegrationsSettingsSnapshot,
  type ProjectMcpSettingsSnapshot,
  type ProjectOrchestrationSettingsSnapshot,
  type PromptImageAttachment,
  parseEcoConnectDeepLink,
  type ResolvedOrchestrationSnapshot,
  type RouteCapabilityHint,
  type RoutePricingHint,
  type LandingComposerDraftSummary,
  resolveMainAgentModelOverrideForProvider,
  resolveThreadOrchestrationSnapshot,
  runtimeRoleRoutesFromOrchestrationSnapshot,
  type SkillsListResult,
  type SubagentRole,
  type SubagentSelection,
  type TerminalSessionView,
  type ThreadActivityRewindTarget,
  type ThreadLiveEvent,
  type ThreadPendingFollowUp,
  type ThreadPendingPlan,
  type ThreadRuntimeConfig,
  type ThreadStatus,
  type ThreadSubagentMetricsSummary,
  type ThreadSubagentSessionTiming,
  type ThreadSummary,
  type VisionModelSelection,
  type WorkflowSettingsSnapshot,
  type WorkspaceDiffResult,
  type WorkspaceInfo,
} from "../shared/ipc";
import type { AppLocalePreference } from "../shared/locale";
import {
  defaultNotificationSettings,
  type NotificationSettingsSnapshot,
} from "../shared/notification-settings";
import { type SessionMode, withSessionMode } from "../shared/plan-mode-ui";
import {
  loadProjectPinyin,
  planProjectSearchTermIndex,
  projectSearchTermPlanChanged,
  type ProjectSearchTermIndex,
} from "../shared/project-pinyin-search";
import {
  formatPromptCacheConfigDriftHint,
  resolvePromptCacheConfigDrift,
  resolvePromptCacheOrchestrationLabel,
} from "../shared/prompt-cache-config";
import { resolveDraftCoreKindWhenAcpHidden } from "../shared/resolve-draft-core-kind-when-acp-hidden";
import { DEFAULT_CORE_KIND } from "../shared/default-core-kind";
import type { ScheduleDefinition, ScheduledMessageNewThread, ScheduledPlanApproval } from "../shared/scheduling";
import {
  dedupeSkillsByName,
  isSkillAvailableForCore,
  listSdkReadyProjectSkills,
  parseExplicitSkillNames,
  promptIncludesSkillName,
  type SkillCatalogEntry,
  type SkillInfo,
  type SkillLayout,
} from "../shared/skills";
import { parseSessionMessageEnvelope, type SessionMessageControlState } from "../shared/session-messaging";
import { formatMergedFollowUpSummary, parseMergedFollowUpEnvelope } from "../shared/thread-follow-up-merge";
import type { SshBookmarkView } from "../shared/ssh-bookmarks";
import { appendSupabaseSelfHostDraft } from "./supabase-self-host-draft";
import { isContinuableThreadStatus } from "../shared/thread-continuation";
import {
  extractPlanFailureMessage,
  persistThreadSummaryMessage,
  resolveThreadMessageFromLiveEvent,
  shouldUpdateThreadSummaryFromLiveEvent,
} from "../shared/thread-failure-message";
import {
  coreSupportsFollowUpEscalate,
  coreSupportsMidTurnFollowUp,
  resolveFollowUpDeliveryModeForCore,
} from "../shared/thread-follow-up-core";
import { usesRewindOnRequestRetry } from "../shared/thread-request-retry";
import {
  buildAcpThreadRuntimeConfig,
  materializeThreadOrchestrationSnapshot,
  resolveAcpGrokModelIdForSend,
  threadRuntimeConfigsEquivalent,
} from "../shared/thread-runtime-config";
import { pruneThreadRuntimeConfigReferences } from "../shared/thread-runtime-config-references";
import { canRegenerateThreadTitle } from "../shared/thread-title-pending";
import { CODEX_TITLE_LAST_STEP, usesChatGptLogin } from "../shared/codex-native-capabilities";
import { buildThreadUsageSummary } from "../shared/thread-usage-summary";
import { parseMultiAgentsHostNotification } from "../shared/multi-agents-host-notification";
import { parseMultiAgentsTaskPrompt } from "../shared/multi-agents-task-prompt";
import { parseTtsTaskTabId, type TtsArtifact, type TtsSettingsSnapshot, ttsTaskTabId } from "../shared/tts";
import type { WebChatItem, WebChatListView } from "../shared/web-chat-list";
import { defaultWebChatListSnapshot, mergeWebChatList } from "../shared/web-chat-list";
import { ActivityHeaderProjectInfo } from "./ActivityHeaderProjectInfo";
import {
  buildConversationV2OnlyProjection,
  isSessionMessageCircuitActive,
  SessionMessageCircuitBanner,
} from "./ActivityLogView";
import { AppMessage, useAppMessage } from "./AppMessage";
import { AsrMicButton, AsrVoiceComposer, isAsrComposerConfigured, useAsrRecorder } from "./AsrRecorder";
import { resolveActivityUserMessageActiveAnchorId } from "./activity-user-message-nav";
import {
  type ActivityWorkspaceLayoutMode,
  activityUserMessageNavListMaxHeightPx,
  activityUserMessageNavShellMaxHeightPx,
  clampTaskPanelWidth,
  computeActivityUserMessageNavDensity,
  MAIN_SHELL_MEDIA_QUERIES,
  measureFeedColumnLeftGutterPx,
  panelChromeCssVariables,
  resolveActivityWorkspaceLayoutMode,
  resolveTaskPanelLayoutPhase,
  shouldAutoOpenWorkspacePanel,
  shouldResetTaskPanelFullscreenOnBrowserOpen,
  shouldShowActivityMessageNav,
  shouldShowPanelChromeGroupB,
  shouldShowWorkspaceActionGroupA,
  TASK_PANEL_GEOMETRY,
  taskPanelGeometryCssVariables,
  taskPanelMaxWidthForPane,
  workspacePanelLayoutForMode,
} from "./activity-workspace-layout";
import {
  activePendingBashApproval,
  activePendingBashApprovalsMap,
  enqueuePendingBashApproval,
  isPerItemBashApprovalClearingEvent,
  isStalePendingBashApprovalError,
  type PendingBashApprovalsByThread,
  pendingBashApprovalCount,
  removePendingBashApproval,
  replacePendingBashApprovals,
  shouldClearPendingBashApproval,
  shouldClearPendingPlanApproval,
} from "./approval-ui-state";
import { mergeAsrTextAtSelection } from "./asr-composer";
import { BashApprovalPanel, type BashApprovalResolutionInput } from "./BashApprovalPanel";
import { BROWSER_HTML_OPEN_EVENT, BROWSER_LINK_OPEN_EVENT, openPublishedHtmlInBrowser } from "./browser-link";
import {
  browserStateStore,
  useBrowserInstanceIds,
  useBrowserStateSelector,
  useBrowserTaskInstances,
} from "./browser-state-store";
import { moriSidebarBrowserTabs } from "./mori-browser-sidebar";
import { ClarificationPanel } from "./ClarificationPanel";
import { ComposerClarification } from "./ComposerClarification";
import { useClarificationComposer } from "./use-clarification-composer";
import { ComposerAcpModelTrigger } from "./ComposerAcpModelTrigger";
import { formatAcpModelLabel } from "./acp-model-display";
import type { AntigravityModelCatalog } from "../shared/ipc";
import { ComposerSubagentsPanel, ComposerSubagentsTrigger, useSubagentRosterStatus } from "./ComposerAgentModels";
import { projectSubagentReferences, useProjectSubagentControls } from "./project-subagent-controls";
import {
  insertPickedSubagentDraft,
  matchExplicitProjectSubagents,
  readPickedSubagentDraft,
  readPickedSubagentsDraft,
} from "../shared/mori-subagent-mention";
import { MoriSubagentsRoleSettings } from "./MoriSubagentsRoleSettings";
import { ComposerBashReviewToggle } from "./ComposerBashReviewToggle";
import { ComposerFloatingSettings } from "./ComposerFloatingSettings";
import { FloatingConversation } from "./FloatingConversation";
import { ComposerDockMorph } from "./ComposerDockMorph";
import { ComposerFloatingLoading } from "./ComposerFloatingLoading";
import { useComposerIconOnlyToolbar } from "./ComposerHoverTooltip";
import { ComposerIntegrations } from "./ComposerIntegrations";
import { ComposerMcpServers } from "./ComposerMcpServers";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import type { ComposerHarnessControl } from "./ComposerHarnessPicker";
import { buildComposerHarnessChoices, composerHarnessId, type ComposerHarnessId } from "./composer-harness-options";
import type { ComposerModelOption } from "./composer-model-availability";
import { ComposerPlusMenu, ComposerSessionModeTag } from "./ComposerPlusMenu";
import { ComposerRoutePopover } from "./ComposerRoutePopover";
import { ComposerSkillsBar } from "./ComposerSkillsBar";
import { ComposerSkillsControl } from "./ComposerSkillsControl";
import { ComposerSkillsInput, type ComposerSkillsInputHandle } from "./ComposerSkillsInput";
import { ComposerSkillsSlashMenu } from "./ComposerSkillsSlashMenu";
import { ComposerThreadUsagePills } from "./ComposerThreadUsagePills";
import { createClarificationNotifications } from "./clarification-notifications";
import { createClarificationQueueSync } from "./clarification-queue-sync";
import { buildComposerAgentModelLabels } from "./composer-agent-model-labels";
import {
  COMPOSER_MAX_IMAGES,
  COMPOSER_MAX_IMAGE_BYTES,
  isAllowedImageMediaType,
  type ComposerImageAttachment,
  fromPromptImageAttachments,
  hydrateComposerImageAttachments,
  revokeComposerAttachmentPreview,
  revokeComposerAttachmentPreviews,
  toPromptImageAttachments,
} from "./composer-attachments";
import { readDroppedWebImage, readDroppedWebImageSource } from "./composer-image-drop";
import { appendStagedComposerImage, composerImageDestination, ComposerDraftWrites, ComposerImageStaging, type ComposerImageScope } from "./composer-image-staging";
import {
  type ComposerFollowUpEditSnapshot,
  captureComposerBeforeFollowUpEdit,
  resolveComposerAfterFollowUpEdit,
} from "./composer-follow-up-edit-draft";
import { buildComposerGlobalRuntimeConfig } from "./composer-global-runtime-config";
import { buildEffectiveComposerRuntimeConfig } from "./composer-runtime-config";
import {
  canOpenComposerScheduledMessage,
  resolveComposerScheduledMessageEditor,
} from "./composer-scheduled-message";
import {
  composerRequiresOrchestration,
  composerShowsRouteConfig,
  isBuiltInOpenAiProvider,
  resolveComposerModelAvailability,
} from "./composer-model-availability";
import { appendPlanReference, planHandoffForSend } from "./composer-plan-handoff";
import {
  applySlashCommandSelection,
  applySlashSkillSelection,
  buildSkillMap,
  fileAttachmentToken,
  filterAcpCommandsForSlash,
  filterSkillsForSlash,
  parseSlashQuery,
} from "./composer-skills";
import { buildConversationV2CommandEnvelope } from "./conversation-v2-command-envelope";
import {
  buildThreadRunProjectionViewModel,
  isProjectionUserPromptItem,
  isThreadAutoCompactSuspended,
  isThreadContextCompactionInFlight,
  isThreadPromptCacheInvalidated,
  projectionItemToDetailBlock,
  type ThreadRunProjectionMainFeedEntry,
} from "./conversation-v2-projection-view";
import { isConversationV2InteractionEffect } from "./conversation-v2-render-priority";
import { loadConversationV2ProjectionUpdate } from "./conversation-v2-projection-update";
import {
  applyConversationV2Effects,
  type ConversationV2RendererState,
  catchUpConversationV2RendererState,
  installConversationV2Bootstrap,
  mergeConversationV2ToolPage,
} from "./conversation-v2-renderer-state";
import { FeedStatusDivider } from "./FeedStatusDivider";
import { FullAccessNotice } from "./FullAccessNotice";
import { dispatchFeedScrollToAnchor } from "./feed-virtual-sections";
import { applyLocalePreference, i18n, initialLocalePreference } from "./i18n";
import { COMPOSER_SEND_ICON_PX, ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import {
  advanceImageGalleryQueue,
  appendImageGalleryItems,
  type ImageGalleryQueueItem,
  imageGalleryDisplayItem,
  imageGalleryGenerationItem,
} from "./image-gallery-float-state";
import {
  BROWSER_SCREENSHOT_CAPTURED_EVENT,
  type BrowserScreenshotCaptured,
} from "./browser-screenshot-events";
import { ComposerSurface } from "./ComposerSurface";
import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";
import {
  LazyActivityLogView,
  LazyBrowserSettingsPanel,
  LazyBrowserWebviewLayer,
  LazyCodexQuotaPoolDialog,
  LazyComposerQuotaSuggestion,
  LazyCenterServerSettingsPanel,
  LazyComputerUseSettingsPanel,
  LazyContextWindowSettingsPanel,
  LazyDefaultAgentSettingsPanel,
  LazyGeneralSettingsPanel,
  LazyKeyboardShortcutsSettings,
  LazyGitSettingsPanel,
  LazyImageGalleryFloat,
  LazyImageGenerationSettingsPanel,
  LazyVideoSettingsPanel,
  LazyIntegratedWebSearchSettingsPanel,
  LazyMcpSettingsPanel,
  LazyModelsSettingsPanel,
  LazyNotificationPreferencesPanel,
  LazyOpenAIAccountsPanel,
  LazyPersonalizationSettingsPanel,
  LazyAboutMoriSettingsPanel,
  LazyScheduledMessageDialog,
  LazySchedulingPanel,
  LazyImageLibraryPanel,
  LazyProjectTodoPanel,
  LazySkillsSettingsPanel,
  LazyStorageSettingsPanel,
  LazyWorktreeSettingsPanel,
  LazyUsageSettingsPanel,
  LazySubagentTaskDrawer,
  LazyTerminalPanel,
  LazyVoiceSettingsPanel,
  SuspensePanel,
} from "./lazy-app-panels";
import type { ModelsSettingsTab } from "./ModelsSettingsPanel";
import {
  type VoiceSettingsDestination,
  type VoiceSettingsTab,
  voiceSettingsSearchKeywords,
  voiceSettingsTabForDestination,
  voiceSettingsTabForSearch,
} from "./voice-settings-navigation";
import {
  diagnoseOrchestrationSnapshotReadiness,
  invalidOrchestrationFieldsFromIssues,
  isOrchestrationSnapshotReady,
  orchestrationIssueDetailKey,
} from "./orchestration-readiness";
import { PackageScriptsDialog } from "./PackageScriptsDialog";
import { PlanApprovalPanel } from "./PlanApprovalPanel";
import { MultiAgentsSettingsPanel, useMultiAgentsSnapshot } from "./MultiAgentsPanel";
import { collectMultiAgentsMemberThreadIds } from "../shared/multi-agents";
import { PlanExecutionLinks } from "./PlanExecutionLinks";
import { ProjectSidebarTree } from "./ProjectSidebarTree";
import { ProjectTerminalSettingsDialog } from "./ProjectTerminalSettingsDialog";
import { waitForOverlayDismiss } from "./package-script-ui";
import {
  buildInitialProjectOrder,
  ensureHomeProjectFirst,
  PROJECT_DRAG_MIME,
  type ProjectReorderPosition,
  prependProjectOrder,
  reorderProjectPaths,
  sortProjectsByOrder,
  sortThreadsForSidebar,
} from "./project-sidebar-order";
import {
  isConversationV2ProjectionRefreshEffect,
  shouldRefreshConversationV2ProjectionExtras,
  TOOL_WRITING_REFRESH_LIVE_TYPES,
} from "./projection-extras-refresh";
import {
  type PromptCacheTipPreferences,
  persistPromptCacheTipPreferences,
  readStoredPromptCacheTipPreferences,
} from "./prompt-cache-tip-preferences";
import {
  type RequestFailureRetryTarget,
  readUserPromptRetryIdentity,
} from "./request-failure-retry";
import { buildRuntimeAgentDisplayNames } from "./runtime-agent-display";
import { buildRuntimeAgentThemes } from "./runtime-agent-theme";
import { SettingsSyncControl } from "./SettingsSyncControl";
import { SidebarCoreSelector } from "./SidebarCoreSelector";
import { SidebarSearchDialog, type SidebarSearchBrowserPage } from "./SidebarSearchDialog";
import { SidebarSettingsUpdateControl } from "./SidebarSettingsUpdateControl";
import { visibleSidebarAttentionItems } from "./sidebar-attention-dismissals";
import { buildSidebarAttentionItems } from "./sidebar-attention-items";
import { useSidebarAttentionDismissals } from "./use-sidebar-attention-dismissals";
import type { TerminalSessionPresentation } from "./TerminalPanel";
import { ThreadIdleCacheWarning } from "./ThreadIdleCacheWarning";
import { OpenTtsArtifactContext, TtsArtifactsContext } from "./TtsArtifactPlayer";
import { loadTaskPanelReviewDiff } from "./task-panel-review-loader";
import { normalizeBrowserSplitLayout, type BrowserSplitLayout } from "./browser-split-layout";
import {
  captureTaskPanelSessionUiState,
  emptyTaskPanelSessionUiState,
  normalizeTaskPanelSessionUiState,
  type TaskPanelSessionUiState,
} from "./task-panel-session-ui-state";
import {
  addOpenTaskPanelTab,
  moveOpenTaskPanelTab,
  removeOpenTaskPanelTab,
  removeOpenTaskPanelTabs,
  replaceOpenTaskPanelTab,
  resolveTaskPanelReopenTab,
} from "./task-panel-tab-state";
import {
  isNewTaskPanelTabId,
  newTaskPanelTabId,
  TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID,
  TASK_PANEL_FILE_VIEWER_TAB_ID,
  TASK_PANEL_FILES_TAB_ID,
  TASK_PANEL_HOME_TAB_ID,
  TASK_PANEL_IMAGE_GENERATION_TAB_ID,
  TASK_PANEL_SPEECH_GENERATION_TAB_ID,
  TASK_PANEL_VIDEO_GENERATION_TAB_ID,
  TASK_PANEL_PLAN_TAB_ID,
  TASK_PANEL_REVIEW_TAB_ID,
  TASK_PANEL_SSH_BOOKMARKS_TAB_ID,
  TASK_PANEL_STARTUP_SCRIPTS_TAB_ID,
  isTerminalTaskTabId,
  parseTerminalTaskTabId,
  terminalTaskTabId,
  type TaskPanelActiveTab,
  type TaskPanelHomeTool,
} from "./task-panel-tabs";
import {
  createProjectTerminalState,
  createTerminalTab,
  DEFAULT_TERMINAL_HEIGHT,
  ensureProjectTerminalOpen,
  ensureTerminalTabForSession,
  getProjectTerminalState,
  type InjectedTerminalSessionIdentity,
  nextTerminalTabLabel,
  type ProjectTerminalState,
  readTerminalWorkspaceState,
  resolveTerminalTabForInjectedSession,
  saveTerminalWorkspaceState,
  type TerminalTabRecord,
  terminalTabIdForSession,
  type TerminalWorkspaceState,
} from "./terminal-panel-storage";
import {
  persistTerminalPlacement,
  readStoredTerminalPlacement,
  type TerminalPlacement,
} from "./terminal-placement-preferences";
import {
  deleteTerminalSessionId,
  hasTerminalSessionsForProject,
  listTerminalSessionEntriesForProject,
  listTerminalSessionsForProject,
  replaceTerminalSessionsForProject,
  setTerminalSessionId,
  type TerminalSessionCacheEntry,
} from "./terminal-session-cache";
import { type AppTheme, persistAppTheme, readStoredAppTheme, resolveAppTheme, subscribeToSystemTheme } from "./theme";
import {
  persistThinkingDisplayPreferences,
  readStoredThinkingDisplayPreferences,
  type ThinkingDisplayPreferences,
} from "./thinking-display-preferences";
import {
  formatSessionMessageEnvelopePreview,
  mergeThreadFollowUp,
  mergeThreadFollowUps,
  isLiveFollowUpThreadStatus,
  queuedThreadFollowUps,
  shouldComposerUseFollowUpQueue,
} from "./thread-follow-up-ui";
import { resolveLatestThreadActivityAt } from "./thread-idle-cache-warning";
import {
  removeRecordKeys,
} from "./thread-projection-cache-policy";
import {
  persistTokenSpeedPreferences,
  readStoredTokenSpeedPreferences,
  type TokenSpeedPreferences,
} from "./token-speed-preferences";
import {
  persistTypographyPreferences,
  readStoredTypographyPreferences,
  type TypographyPreferences,
} from "./typography-preferences";
import { useSchedulingSnapshot } from "./use-scheduling-snapshot";
import { useStableCallback } from "./use-stable-callback";
import { installVitePreloadRecovery } from "./vite-preload-recovery";
import { WebChatListPopover } from "./WebChatListPopover";
import { RunningResourcesPopover } from "./RunningResourcesPopover";
import {
  selectPiBashTasksForThread,
  isOpenableRunningTerminal,
  resolveRunningPageOpenTarget,
  resolveRunningTerminalOpenTarget,
  selectClaudeBackgroundTasksForThread,
  selectCodexBackgroundTerminalsForThread,
  type RunningTerminal,
} from "./running-resources";
import { WorkspaceFloatingCards } from "./WorkspaceFloatingCards";
import { isThreadActivelyViewed, subscribeToWindowFocus } from "./window-focus";
import {
  isAbsoluteLocalFilePath,
  WORKSPACE_FILE_REFERENCE_EVENT,
  type WorkspaceFileReference,
} from "./workspace-file-reference";
import {
  cacheWorkspaceGitStatus,
  shouldRefreshWorkspaceGitStatus,
  type WorkspaceGitStatusCache,
} from "./workspace-git-status-cache";
import { resolveWorkspaceDiffSelection, type WorkspaceDiffSelection } from "./workspace-diff-paths";
import {
  cacheWorkspaceReviewSummary,
  invalidateWorkspaceReviewSummary,
  readWorkspaceReviewSummary,
} from "./workspace-review-cache";
import "./themes.css";
import "./styles.css";
import "./theme-overrides.css";
import "./tab-states.css";

const TASK_PANEL_WIDTH_STORAGE_KEY = "eco.task-panel.width";

function readTaskPanelWidth(): number {
  try {
    if (typeof localStorage === "undefined") {
      return TASK_PANEL_GEOMETRY.defaultWidth;
    }
    const raw = localStorage.getItem(TASK_PANEL_WIDTH_STORAGE_KEY);
    if (!raw) {
      return TASK_PANEL_GEOMETRY.defaultWidth;
    }
    return clampTaskPanelWidth(Number.parseInt(raw, 10));
  } catch {
    return TASK_PANEL_GEOMETRY.defaultWidth;
  }
}

function saveTaskPanelWidth(width: number): void {
  try {
    if (typeof localStorage === "undefined") {
      return;
    }
    localStorage.setItem(TASK_PANEL_WIDTH_STORAGE_KEY, String(clampTaskPanelWidth(width)));
  } catch {
    // ignore quota and private-mode storage errors
  }
}

const EXPECTED_NOTIFICATION_NOOP_REASONS = new Set([
  "unsupported",
  "preference_disabled",
  "thread_not_found",
  "thread_not_completed",
  "notification_content_unavailable",
  "approval_not_pending",
  "clarification_not_pending",
  "multi_agents_sub_thread",
]);

function reportDesktopNotification(
  request: Promise<{ shown: boolean; reason?: string }>,
  notificationLabel: string,
): void {
  void request.then(
    (result) => {
      if (!result.shown && (!result.reason || !EXPECTED_NOTIFICATION_NOOP_REASONS.has(result.reason))) {
        console.error(`[eco] ${notificationLabel} notification was not shown: ${result.reason}`);
      }
    },
    (notificationError) => {
      console.error(`[eco] ${notificationLabel} notification request failed`, notificationError);
    },
  );
}

const emptySettings: ModelSettingsSnapshot = {
  providers: [],
  routeProfiles: [],
  agentTemplates: [],
  mainAgentConfigs: [],
  mainAgentPrompts: [],
  subagentOrchestrations: [],
};

const recentProjectsStorageKey = "eco.recent-projects";
const projectOrderStorageKey = "eco.project-order";
const pinnedProjectsStorageKey = "eco.sidebar.pinned-projects";
const pinnedThreadsStorageKey = "eco.sidebar.pinned-threads";
const unreadThreadsStorageKey = "eco.sidebar.unread-threads";
const collapsedProjectsStorageKey = "eco.sidebar.collapsed-projects";
const hiddenProjectsStorageKey = "eco.sidebar.hidden-projects";
const customProjectNamesStorageKey = "eco.sidebar.custom-project-names";
const customProjectSearchTermsStorageKey = "eco.sidebar.custom-project-search-terms";
const compactSidebarMediaQuery = MAIN_SHELL_MEDIA_QUERIES.sidebarOverlay;
const taskPanelNarrowMediaQuery = MAIN_SHELL_MEDIA_QUERIES.taskOverlay;
const sidebarThreadsPageSize = 10;

interface RecentProject {
  path: string;
  name: string;
  /** Set once when the project is first opened in the app; used for stable sidebar order. */
  importedAt: string;
  /** Pinyin spellings of a Chinese display name, used to widen sidebar search. */
  searchTerms?: string[];
}

/** Pinyin index persisted for Chinese project names, keyed by project path. */
function readStoredProjectSearchTerms(): ProjectSearchTermIndex {
  const saved = window.localStorage.getItem(customProjectSearchTermsStorageKey);
  if (!saved) {
    return {};
  }
  try {
    const parsed = JSON.parse(saved) as unknown;
    if (!isRecordValue(parsed)) {
      return {};
    }
    const index: ProjectSearchTermIndex = {};
    for (const [projectPath, value] of Object.entries(parsed)) {
      if (!isRecordValue(value)) {
        continue;
      }
      const name = value.name;
      const terms = value.terms;
      if (typeof name === "string" && Array.isArray(terms) && terms.every((item) => typeof item === "string")) {
        index[projectPath] = { name, terms: terms as string[] };
      }
    }
    return index;
  } catch {
    window.localStorage.removeItem(customProjectSearchTermsStorageKey);
    return {};
  }
}

type SettingsSectionId =
  | "aboutMori"
  | "preferences"
  | "general"
  | "keyboardShortcuts"
  | "sidebarTools"
  | "personalization"
  | "storage"
  | "worktrees"
  | "browser"
  | "computerUse"
  | "imageGeneration"
  | "videoGeneration"
  | "voice"
  | "integratedWebSearch"
  | "providers"
  | "usage"
  | "mcp"
  | "centerServer"
  | "defaultAgent"
  | "contextWindow"
  | "projectSubagents"
  | "orchestrationComponents"
  | "multiAgents"
  | "skills"
  | "git";

const emptyCenterServerSettings: CenterServerSettingsSnapshot = {
  settings: {
    enabled: false,
    supabaseUrl: "",
    serverUrl: "",
    hasAnonKey: false,
    deviceName: "Mori Desktop",
    hasDeviceSecret: false,
    hasRefreshToken: false,
    hasVaultKey: false,
  },
  status: { state: "disabled" },
};

/** Sidebar presence: green online, yellow reconnecting, red offline. */
function sidebarCenterPresenceDotKind(state: CenterServerConnectionState): "online" | "pending" | "error" {
  if (state === "connected") {
    return "online";
  }
  if (state === "connecting") {
    return "pending";
  }
  return "error";
}

const emptyMcpSettings: McpSettingsSnapshot = { servers: [] };
const emptyGrokModels: GrokModelOption[] = [];
const CORE_AVAILABILITY_MAX_AGE_MS = 5 * 60_000;

const emptyImageGenerationSettings: ImageGenerationSettingsSnapshot = {
  enabled: false,
  approvalMode: "always_ask",
  activeProfileId: "",
  profiles: [],
  apiKeyEncryptionAvailable: false,
};

const emptyIntegrationAvailability: IntegrationAvailabilitySnapshot = {
  integrations: [
    { id: "browser", enabled: false, available: false },
    { id: "imageGeneration", enabled: false, available: false },
    { id: "videoGeneration", enabled: false, available: false },
    { id: "tts", enabled: false, available: false },
    { id: "asr", enabled: true, available: false },
    { id: "computerUse", enabled: false, available: false },
  ],
};

const emptyGitSettings: GitSettingsSnapshot = {
};

const emptyPersonalizationSettings: PersonalizationSettingsSnapshot = {};
const emptyAsrProfiles: AsrProfilesSnapshot = {
  profiles: [],
  activeProfileId: "",
  apiKeyEncryptionAvailable: false,
};

interface ComposerRewindTarget extends ThreadActivityRewindTarget {
  threadId: string;
}

interface ComposerDraft {
  prompt: string;
  attachments: ComposerImageAttachment[];
  rewindTarget?: ComposerRewindTarget;
}

interface TerminalProjectSyncResult {
  state?: ProjectTerminalState;
  cacheEntries: TerminalSessionCacheEntry[];
}

function cacheEntryForTab(tab: TerminalTabRecord, sessionId: string): TerminalSessionCacheEntry {
  return {
    tabId: tab.id,
    sessionId,
    kind: tab.kind,
    ...(tab.label ? { label: tab.label } : {}),
    ...(tab.endpoint ? { endpoint: tab.endpoint } : {}),
  };
}

function buildTerminalStateForLiveSessions(
  existing: ProjectTerminalState | undefined,
  workspacePath: string,
  workspaceLabel: string,
  sessions: readonly TerminalSessionView[],
): TerminalProjectSyncResult {
  if (sessions.length === 0) {
    return { cacheEntries: [] };
  }

  const cachedEntries = listTerminalSessionEntriesForProject(workspacePath);
  const tabsById = new Map((existing?.tabs ?? []).map((tab) => [tab.id, tab]));
  const tabIdBySessionId = new Map(cachedEntries.map((entry) => [entry.sessionId, entry.tabId]));
  const usedLabels = new Set<string>();
  const cacheEntries: TerminalSessionCacheEntry[] = [];

  const tabs = sessions.map((session, index): TerminalTabRecord => {
    const cachedTabId = tabIdBySessionId.get(session.sessionId);
    const restoredTabId = terminalTabIdForSession(session.sessionId);
    const existingTab = cachedTabId ? tabsById.get(cachedTabId) : tabsById.get(restoredTabId);
    if (existingTab) {
      // The live PTY owns the identity: a restored SSH tab keeps its bookmark name
      // even if it was persisted before the session was labelled.
      const sshEndpoint = session.kind === "ssh" ? session.endpoint?.trim() : "";
      const tab: TerminalTabRecord =
        session.kind === "ssh"
          ? {
              ...existingTab,
              kind: "ssh",
              label: session.label?.trim() || existingTab.label,
              ...(sshEndpoint ? { endpoint: sshEndpoint } : {}),
            }
          : existingTab;
      usedLabels.add(tab.label);
      cacheEntries.push(cacheEntryForTab(tab, session.sessionId));
      return tab;
    }

    // A live SSH PTY keeps its bookmark identity across a renderer reload; only
    // local shells fall back to the workspace name.
    const isSsh = session.kind === "ssh";
    const sshLabel = isSsh ? session.label?.trim() || session.endpoint?.trim() : "";
    const labelBase = sshLabel || workspaceLabel.trim() || i18n.t("app.terminalFallback");
    const baseLabel = index === 0 ? labelBase : `${labelBase} ${index + 1}`;
    let label = baseLabel;
    let suffix = 2;
    while (usedLabels.has(label)) {
      label = `${baseLabel} ${suffix}`;
      suffix += 1;
    }
    usedLabels.add(label);
    const sshEndpoint = isSsh ? session.endpoint?.trim() : "";
    const tab: TerminalTabRecord = {
      id: terminalTabIdForSession(session.sessionId),
      label,
      kind: isSsh ? "ssh" : "local",
      ...(sshEndpoint ? { endpoint: sshEndpoint } : {}),
    };
    cacheEntries.push(cacheEntryForTab(tab, session.sessionId));
    return tab;
  });

  const firstTab = tabs[0];
  if (!firstTab) {
    return { cacheEntries: [] };
  }
  const activeTabId =
    existing?.activeTabId && tabs.some((tab) => tab.id === existing.activeTabId)
      ? existing.activeTabId
      : firstTab.id;

  return {
    state: {
      open: existing?.open ?? false,
      height: existing?.height ?? DEFAULT_TERMINAL_HEIGHT,
      tabs,
      activeTabId,
    },
    cacheEntries,
  };
}

function composerContextKeyFromParts(threadId?: string, projectPath?: string): string | undefined {
  if (threadId) {
    return `thread:${threadId}`;
  }
  if (projectPath) {
    return `landing:${projectPath}`;
  }
  return undefined;
}

function measureTopbarFeedOverlap(scrollBody: HTMLElement, topbar: HTMLElement): boolean {
  const feed = scrollBody.querySelector(".codex-feed-stack");
  if (!feed) {
    return false;
  }
  const feedRect = feed.getBoundingClientRect();
  const zones = [
    topbar.querySelector(".activity-header"),
    topbar.querySelector(".codex-main-topbar-actions"),
  ].filter((node): node is Element => node instanceof Element);
  if (zones.length === 0) {
    return false;
  }
  return zones.some((zone) => {
    const zoneRect = zone.getBoundingClientRect();
    if (zoneRect.width <= 0 || zoneRect.height <= 0) {
      return false;
    }
    return feedRect.left < zoneRect.right - 1 && feedRect.right > zoneRect.left + 1;
  });
}

function threadIdFromComposerContextKey(key: string): string | undefined {
  return key.startsWith("thread:") ? key.slice("thread:".length) : undefined;
}

function landingProjectPathFromComposerContextKey(key: string): string | undefined {
  return key.startsWith("landing:") ? key.slice("landing:".length) || undefined : undefined;
}

function persistComposerDraftSnapshot(
  store: Record<string, ComposerDraft>,
  key: string,
  snapshot: {
    prompt: string;
    attachments: readonly ComposerImageAttachment[];
    rewindTarget?: ComposerRewindTarget;
  },
) {
  const threadId = threadIdFromComposerContextKey(key);
  const rewindTarget =
    snapshot.rewindTarget && (!threadId || snapshot.rewindTarget.threadId === threadId)
      ? snapshot.rewindTarget
      : undefined;
  if (!snapshot.prompt.trim() && snapshot.attachments.length === 0 && !rewindTarget) {
    delete store[key];
    return;
  }
  store[key] = {
    prompt: snapshot.prompt,
    attachments: [...snapshot.attachments],
    ...(rewindTarget && { rewindTarget }),
  };
}

function clearComposerDraft(store: Record<string, ComposerDraft>, key: string | undefined) {
  if (key) {
    delete store[key];
  }
}

const ACTIVITY_FEED_STICK_THRESHOLD_PX = 120;
const ACTIVITY_FEED_SCROLL_JUMP_THRESHOLD_PX = 200;
/**
 * Coalesce provider effects for a short frame-sized window. The Markdown
 * renderer paces the text between these commits, so this is an IPC/React
 * batching guard rather than the visible typing cadence.
 */
const CONVERSATION_V2_LIVE_FLUSH_TARGET_MS = 48;
const CONVERSATION_V2_LIVE_FLUSH_BACKPRESSURE_MS = 80;
const ACTIVITY_FEED_USER_SCROLL_DELTA_PX = 2;
const ACTIVITY_FEED_FORCE_SCROLL_MS = 800;
const ACTIVITY_FEED_LAYOUT_SCROLL_DEBOUNCE_MS = 80;
const ACTIVITY_FEED_BOOT_TIMEOUT_MS = 10_000;
const COMPOSER_DRAFT_SAVE_DEBOUNCE_MS = 250;
const WORKSPACE_CARDS_PANEL_WIDTH_PX = 300;

type ActivityFeedScrollJump = "bottom" | "top";
type ActivityFeedUserScrollDirection = "up" | "down";
interface ActivityUserMessageNavItem {
  id: string;
  userMessage: string;
  fileNames: string[];
  index: number;
  agentReply?: string;
}

interface ActivityUserMessageNavItemDraft {
  id: string;
  userMessage: string;
  index: number;
  fileNames: Set<string>;
  agentReply?: string;
}

function resolveActivityFeedScrollJump(
  scrollTop: number,
  distanceFromBottom: number,
  userScrollDirection: ActivityFeedUserScrollDirection | null,
): ActivityFeedScrollJump | null {
  if (!userScrollDirection) {
    return null;
  }
  if (distanceFromBottom <= ACTIVITY_FEED_SCROLL_JUMP_THRESHOLD_PX) {
    return null;
  }
  if (scrollTop <= ACTIVITY_FEED_SCROLL_JUMP_THRESHOLD_PX) {
    return null;
  }
  return userScrollDirection === "up" ? "top" : "bottom";
}

function normalizeActivityUserMessageText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clipActivityUserMessageText(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function buildActivityUserMessageNavItem(
  id: string,
  text: string,
  index: number,
): ActivityUserMessageNavItemDraft {
  const mergedFollowUp = parseMergedFollowUpEnvelope(text);
  const sessionEnvelope = mergedFollowUp ? undefined : parseSessionMessageEnvelope(text);
  const unwrappedText = sessionEnvelope ? sessionEnvelope.displayBody : text;
  const multiAgentsHost = mergedFollowUp ? undefined : parseMultiAgentsHostNotification(unwrappedText);
  const multiAgentsTask = mergedFollowUp || multiAgentsHost ? undefined : parseMultiAgentsTaskPrompt(unwrappedText);
  const summary = mergedFollowUp
    ? formatMergedFollowUpSummary(mergedFollowUp) ||
      i18n.t("thread.followUpMergeBubbleTitle", { count: mergedFollowUp.items.length })
    : multiAgentsHost
    ? `${i18n.t("activity.multiAgentsNotification.badge")} · ${i18n.t(
        multiAgentsHost.kind === "results"
          ? "activity.multiAgentsNotification.resultsTitle"
          : "activity.multiAgentsNotification.resumedTitle",
      )}`
    : multiAgentsTask
      ? `${i18n.t("activity.multiAgentsTask.title")} · ${multiAgentsTask.title}`
      : sessionEnvelope
        ? formatSessionMessageEnvelopePreview(sessionEnvelope)
        : normalizeActivityUserMessageText(text);
  return {
    id,
    userMessage: summary || i18n.t("app.userMessage", { count: index + 1 }),
    index,
    fileNames: new Set(),
  };
}

function finishActivityUserMessageNavItem(
  draft: ActivityUserMessageNavItemDraft,
): ActivityUserMessageNavItem {
  const agentReply = draft.agentReply ? normalizeActivityUserMessageText(draft.agentReply) : "";
  return {
    id: draft.id,
    userMessage: draft.userMessage,
    fileNames: [...draft.fileNames],
    index: draft.index,
    ...(agentReply && { agentReply }),
  };
}

function activityUserMessageAriaLabel(item: ActivityUserMessageNavItem): string {
  return i18n.t("app.jumpToMessage", {
    message: clipActivityUserMessageText(item.userMessage, 34),
  });
}

function formatActivityUserMessageFileList(fileNames: readonly string[]): string {
  return fileNames.join(" · ");
}

function collectActivityUserMessageRoundItem(
  draft: ActivityUserMessageNavItemDraft,
  item: Parameters<typeof projectionItemToDetailBlock>[0],
  options?: { collectReply?: boolean },
) {
  const block = projectionItemToDetailBlock(item);
  if (!block) {
    return;
  }
  if (options?.collectReply && block.kind === "narrative" && !block.streaming && block.text.trim()) {
    draft.agentReply = block.text;
    return;
  }
  if (block.kind !== "action") {
    return;
  }
  if (block.fileChange) {
    draft.fileNames.add(block.fileChange.fileName || block.fileChange.path);
  }
}

function collectActivityUserMessageRoundEntry(
  draft: ActivityUserMessageNavItemDraft,
  entry: ThreadRunProjectionMainFeedEntry,
) {
  if (entry.kind === "timeline") {
    collectActivityUserMessageRoundItem(draft, entry.item, { collectReply: true });
    return;
  }
  if (entry.kind === "tool-group") {
    for (const child of entry.entries) {
      collectActivityUserMessageRoundItem(draft, child.item);
    }
    return;
  }
  if (entry.kind === "agent-echo") {
    collectActivityUserMessageRoundItem(draft, entry.item);
    return;
  }
  for (const item of entry.card.agent.timeline) {
    collectActivityUserMessageRoundItem(draft, item);
  }
}

function ActivityUserMessageNavigator({
  items,
  activeId,
  hidden = false,
  onJump,
}: {
  items: ActivityUserMessageNavItem[];
  activeId?: string;
  hidden?: boolean;
  onJump: (id: string) => void;
}) {
  const [hoveredId, setHoveredId] = useState<string>();
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [cardTopPx, setCardTopPx] = useState<number>();
  const [shellMaxHeightPx, setShellMaxHeightPx] = useState(() =>
    activityUserMessageNavShellMaxHeightPx(window.innerHeight),
  );

  useLayoutEffect(() => {
    const syncShellMaxHeight = () => {
      setShellMaxHeightPx(activityUserMessageNavShellMaxHeightPx(window.innerHeight));
    };
    syncShellMaxHeight();
    window.addEventListener("resize", syncShellMaxHeight);
    return () => window.removeEventListener("resize", syncShellMaxHeight);
  }, []);

  const listMaxHeightPx = activityUserMessageNavListMaxHeightPx(shellMaxHeightPx);
  const density = useMemo(
    () => computeActivityUserMessageNavDensity(items.length, listMaxHeightPx),
    [items.length, listMaxHeightPx],
  );
  const resolvedActiveId = activeId && items.some((item) => item.id === activeId) ? activeId : items[0]?.id;

  useLayoutEffect(() => {
    if (hidden || items.length === 0 || !resolvedActiveId || !listRef.current) {
      return;
    }
    const activeButton = listRef.current.querySelector<HTMLElement>('button[aria-current="location"]');
    activeButton?.scrollIntoView({ block: "nearest" });
  }, [hidden, items.length, resolvedActiveId, density.buttonHeightPx, density.itemGapPx, density.scrollable]);

  useLayoutEffect(() => {
    if (!hoveredId || !listRef.current || !navRef.current) {
      setCardTopPx(undefined);
      return;
    }
    const hoveredIndex = items.findIndex((item) => item.id === hoveredId);
    if (hoveredIndex < 0) {
      setCardTopPx(undefined);
      return;
    }
    const button = listRef.current.querySelectorAll("button").item(hoveredIndex);
    if (!(button instanceof HTMLElement)) {
      setCardTopPx(undefined);
      return;
    }
    const navRect = navRef.current.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    setCardTopPx(buttonRect.top + buttonRect.height / 2 - navRect.top);
  }, [hoveredId, items, density.buttonHeightPx, density.itemGapPx, density.scrollable]);

  if (hidden || items.length === 0) {
    return null;
  }
  const hoveredIndex = hoveredId ? items.findIndex((item) => item.id === hoveredId) : -1;
  const hoveredItem = hoveredIndex >= 0 ? items[hoveredIndex] : undefined;
  const clearHoverIfLeaving = (nextTarget: EventTarget | null, currentTarget: EventTarget) => {
    if (nextTarget instanceof Node && currentTarget instanceof Node && currentTarget.contains(nextTarget)) {
      return;
    }
    setHoveredId(undefined);
  };

  return (
    <nav
      ref={navRef}
      className="activity-user-message-nav"
      aria-label={i18n.t("app.userMessageList")}
      style={
        {
          "--activity-user-message-nav-button-height": `${density.buttonHeightPx}px`,
          "--activity-user-message-nav-item-gap": `${density.itemGapPx}px`,
          ...(cardTopPx !== undefined && {
            "--activity-user-message-nav-card-top": `${cardTopPx}px`,
          }),
        } as CSSProperties
      }
      onPointerLeave={() => setHoveredId(undefined)}
      onBlur={(event) => clearHoverIfLeaving(event.relatedTarget, event.currentTarget)}
    >
      <ol
        ref={listRef}
        className={["activity-user-message-nav-list", density.scrollable ? "is-scrollable" : ""]
          .filter(Boolean)
          .join(" ")}
      >
        {items.map((item, index) => {
          const active = item.id === resolvedActiveId;
          const hoverDistance = hoveredIndex >= 0 ? Math.abs(index - hoveredIndex) : -1;
          const buttonClassName = [
            "activity-user-message-nav-button",
            active ? "is-active" : "",
            hoverDistance === 0 ? "is-hovered" : "",
            hoverDistance === 1 ? "is-neighbor-1" : "",
            hoverDistance === 2 ? "is-neighbor-2" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <li key={item.id} className="activity-user-message-nav-item">
              <button
                type="button"
                className={buttonClassName}
                onClick={() => onJump(item.id)}
                onFocus={() => setHoveredId(item.id)}
                onPointerEnter={() => setHoveredId(item.id)}
                aria-label={activityUserMessageAriaLabel(item)}
                aria-current={active ? "location" : undefined}
              >
                <span className="activity-user-message-nav-line" aria-hidden />
              </button>
            </li>
          );
        })}
      </ol>
      {hoveredItem ? (
        <span className="activity-user-message-nav-card" role="tooltip">
          <span className="activity-user-message-nav-card-user">
            {clipActivityUserMessageText(hoveredItem.userMessage, 132)}
          </span>
          {hoveredItem.agentReply ? (
            <span className="activity-user-message-nav-card-agent">
              {clipActivityUserMessageText(hoveredItem.agentReply, 150)}
            </span>
          ) : null}
          {hoveredItem.fileNames.length > 0 ? (
            <span
              className="activity-user-message-nav-card-files"
              title={formatActivityUserMessageFileList(hoveredItem.fileNames)}
            >
              {formatActivityUserMessageFileList(hoveredItem.fileNames)}
            </span>
          ) : null}
        </span>
      ) : null}
    </nav>
  );
}

function App() {
  const quotaPools = useQuotaPools(true);
  const [moriOpen, setMoriOpen] = useState(false);
  const [moriChatRequest, setMoriChatRequest] = useState<{ assistantId: string; nonce: number;historyThreadId?:string } | null>(null);
  // Monotonic nonce: never reset by clearing the request, so a second open
  // for the same assistant always carries a fresh nonce.
  const moriChatRequestNonceRef = useRef(0);
  // Do not treat the personal fallback used for workspace layout as a
  // verified active assistant. A late registry read cannot overwrite a
  // newer manual or tray selection.
  const [activeMoriAssistantChoice,setActiveMoriAssistantChoice]=useState<string>();
  const activeMoriAssistantId=activeMoriAssistantChoice??"personal";
  const [moriActiveLoading,setMoriActiveLoading]=useState(true);
  const moriSelectionEpoch=useRef(0);
  const setActiveMoriAssistantId=useCallback((id:string)=>{
    ++moriSelectionEpoch.current;setActiveMoriAssistantChoice(id);setMoriActiveLoading(false);
  },[]);
  const refreshMoriActive=useCallback(async()=>{
    const seq=++moriSelectionEpoch.current;setMoriActiveLoading(true);
    try{
      const id=await window.eco?.moriAssistantsActiveGet?.();
      if(seq===moriSelectionEpoch.current&&typeof id==="string"&&id.trim())setActiveMoriAssistantChoice(id);
    }catch{/* The assistant panel presents the real retryable registry load state. */}
    finally{if(seq===moriSelectionEpoch.current)setMoriActiveLoading(false);}
  },[]);
  const [moriCardsTarget, setMoriCardsTarget] = useState<HTMLDivElement | null>(null);
  const [moriWorkspace, setMoriWorkspace] = useState<{ id: string; path: string }>();
  const [moriBrowserEnabled, setMoriBrowserEnabled] = useState(false);
  useEffect(()=>{void refreshMoriActive();},[refreshMoriActive]);
  const moriOpenRef = useRef(false);
  useLayoutEffect(() => { moriOpenRef.current = moriOpen; }, [moriOpen]);
  const moriProjectOpenRef = useRef<(projectPath: string) => void>(() => {});
  moriProjectOpenRef.current = projectPath => {
    setMoriOpen(false);
    setSettingsOpen(false);
    void handleOpenProjectFromDrop(projectPath);
  };
  useEffect(() => {
    const offOpen = window.eco?.onMoriAssistantOpenRequested?.(() => {
      setMoriOpen(true);
      setSettingsOpen(false);
      setSchedulingOpen(false);
      void refreshMoriActive();
    });
    const offTask = window.eco?.onThreadOpenRequested?.(() => setMoriOpen(false));
    const offProject = window.eco?.onMoriAssistantProjectOpenRequested?.(path => moriProjectOpenRef.current(path));
    // Menu-bar tray: open the main window straight on that assistant's chat page.
    const offTrayChat = window.eco?.onMoriTrayOpenChat?.((assistantId,historyThreadId) => {
      setActiveMoriAssistantId(assistantId);
      setMoriChatRequest({ assistantId, nonce: ++moriChatRequestNonceRef.current,...(historyThreadId?{historyThreadId}:{}) });
      setMoriOpen(true);
      setSettingsOpen(false);
      setSchedulingOpen(false);
    });
    return () => { offOpen?.(); offTask?.(); offProject?.(); offTrayChat?.(); };
  }, []);
  const { t, i18n: uiI18n } = useTranslation();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [firstRunState,setFirstRunState]=useState<FirstRunState>();
  const [firstRunGuide,setFirstRunGuide]=useState(false);
  const [quickConnectionProtocol,setQuickConnectionProtocol] = useState<ChatApiCompat>();
  const [firstRunReadError,setFirstRunReadError]=useState(false);
  const readFirstRun=useCallback(async()=>{
    try{
      if(!window.eco?.getFirstRunState)return;
      const value=await window.eco.getFirstRunState();setFirstRunState(value);setFirstRunReadError(false);
      if(value.software==="pending")setFirstRunGuide(true);
    }catch{setFirstRunReadError(true);}
  },[]);
  const [modelPickerOpenRequest, setModelPickerOpenRequest] = useState(0);
  const [schedulingOpen, setSchedulingOpen] = useState(false);
  const [imageLibraryOpen, setImageLibraryOpen] = useState(false);
  const [projectTodosOpen, setProjectTodosOpen] = useState(false);
  const [todoMessageReveal, setTodoMessageReveal] = useState<{ threadId: string; messageId: string }>();
  const todoMessageRevealRef = useRef(todoMessageReveal);
  todoMessageRevealRef.current = todoMessageReveal;
  const projectTodoComposerFocusRef = useRef(false);
  const projectTodoDraftRef = useRef<TodoEditorDraft>({ projectPath: "", text: "", images: [], completed: false });
  const scheduling = useSchedulingSnapshot();
  const scheduledMessages = useMemo(
    () => scheduling.snapshot.schedules.filter((item) => item.kind === "session_message"),
    [scheduling.snapshot.schedules],
  );
  const [scheduledMessageEditor, setScheduledMessageEditor] = useState<{
    threadId: string;
    definition?: ScheduleDefinition;
    newThread?: ScheduledMessageNewThread;
    planApproval?: ScheduledPlanApproval;
    planPrompt?: string;
    draft?: { contextKey: string; prompt: string; attachments: ComposerImageAttachment[] };
  }>();
  const [scheduledMessagesReveal, setScheduledMessagesReveal] = useState<{
    threadId: string;
    requestId: number;
  }>();
  const [ecoConnectLink, setEcoConnectLink] = useState<EcoConnectDeepLink>();
  const [sidebarOpen, setSidebarOpen] = useState(() => !window.matchMedia(compactSidebarMediaQuery).matches);
  const menuCommandHandlerRef = useRef<(command: AppMenuCommand) => void>(() => {});
  const [desktopUpdateState, setDesktopUpdateState] = useState<DesktopUpdateState>();
  const [sidebarSearchOpen, setSidebarSearchOpen] = useState(false);
  const [codexQuotaPoolOpen, setCodexQuotaPoolOpen] = useState(false);
  const [sidebarToolPreferences, setSidebarToolPreferences] = useState(loadSidebarTools);
  const pinnedSidebarTools = sidebarToolPreferences.items.slice(0, sidebarPinnedToolCount);
  const moreSidebarTools = sidebarToolPreferences.items.slice(sidebarPinnedToolCount).filter((item) => item.visible);
  const [gitCommitDialogOpen, setGitCommitDialogOpen] = useState(false);
  const handleCommitDialogOpenChange = useCallback((open: boolean) => {
    setGitCommitDialogOpen(open);
  }, []);
  const [sidebarRevealTarget, setSidebarRevealTarget] = useState<{
    kind: "project" | "thread";
    id: string;
    requestId: number;
  }>();
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("preferences");
  const [cloakBrowserFocusNonce, setCloakBrowserFocusNonce] = useState(0);
  const [voiceSettingsTab, setVoiceSettingsTab] = useState<VoiceSettingsTab>("input");
  const multiAgents = useMultiAgentsSnapshot();
  const multiAgentsSubThreadIds = useMemo(
    () => collectMultiAgentsMemberThreadIds(multiAgents.snapshot.runs),
    [multiAgents.snapshot.runs],
  );
  const multiAgentsSubThreadIdsRef = useRef(multiAgentsSubThreadIds);
  multiAgentsSubThreadIdsRef.current = multiAgentsSubThreadIds;
  const [settingsSearch, setSettingsSearch] = useState("");
  const [aboutMoriLocation, setAboutMoriLocation] = useState<AboutMoriLocation>();
  const openAboutMori = useCallback((location?: AboutMoriLocation) => {
    setAboutMoriLocation(location ? { ...location } : undefined);
    setSettingsSection("aboutMori");
    setSettingsOpen(true);
  }, []);
  useEffect(() => {
    const openLinkedSection = () => {
      const hash = window.location.hash;
      const location = aboutMoriLocationForHash(hash);
      if (location) {
        setSettingsSearch("");
        openAboutMori(location);
      } else if (/^#(?:settings[-/])?(?:agent-?library|project-?subagents|subagents)$/i.test(hash)) {
        setSettingsSection("projectSubagents");
        setSettingsSearch("");
        setSettingsOpen(true);
      } else if (isRetiredGatewayProxyHash(hash)) {
        setModelsSettingsTab("providers");
        setSettingsSection("providers");
        setSettingsSearch("");
        setSettingsOpen(true);
      }
    };
    openLinkedSection();
    window.addEventListener("hashchange", openLinkedSection);
    const openSettingsEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ section?: unknown; anchor?: unknown }>).detail;
      const section = detail?.section;
      const anchor = detail?.anchor;
      if (section === "browser" || section === "cloakbrowser") {
        setSettingsSection("browser");
        setSettingsSearch("");
        setSettingsOpen(true);
        if (section === "cloakbrowser" || anchor === "cloakbrowser") {
          setCloakBrowserFocusNonce((count) => count + 1);
        }
      }
    };
    window.addEventListener("mori:open-settings-section", openSettingsEvent);
    return () => {
      window.removeEventListener("hashchange", openLinkedSection);
      window.removeEventListener("mori:open-settings-section", openSettingsEvent);
    };
  }, [openAboutMori]);
  const [appTheme, setAppTheme] = useState<AppTheme>(() => readStoredAppTheme());
  const [localePreference, setLocalePreference] = useState<AppLocalePreference>(initialLocalePreference);
  const [typographyPreferences, setTypographyPreferences] = useState<TypographyPreferences>(() =>
    readStoredTypographyPreferences(),
  );
  const [promptCacheTipPreferences, setPromptCacheTipPreferences] = useState<PromptCacheTipPreferences>(() =>
    readStoredPromptCacheTipPreferences(),
  );
  const [tokenSpeedPreferences, setTokenSpeedPreferences] = useState<TokenSpeedPreferences>(() =>
    readStoredTokenSpeedPreferences(),
  );
  const [thinkingDisplayPreferences, setThinkingDisplayPreferences] = useState<ThinkingDisplayPreferences>(
    () => readStoredThinkingDisplayPreferences(),
  );
  const [terminalPlacement, setTerminalPlacement] = useState<TerminalPlacement>(() =>
    readStoredTerminalPlacement(),
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia(compactSidebarMediaQuery);
    const collapseSidebar = () => {
      if (mediaQuery.matches) {
        setSidebarOpen(false);
      }
    };
    collapseSidebar();
    mediaQuery.addEventListener("change", collapseSidebar);
    return () => mediaQuery.removeEventListener("change", collapseSidebar);
  }, []);

  useEffect(() => {
    persistAppTheme(appTheme);
  }, [appTheme]);

  useEffect(() => {
    persistTypographyPreferences(typographyPreferences);
  }, [typographyPreferences]);

  useEffect(() => {
    persistTerminalPlacement(terminalPlacement);
  }, [terminalPlacement]);

  useEffect(() => {
    persistPromptCacheTipPreferences(promptCacheTipPreferences);
  }, [promptCacheTipPreferences]);

  useEffect(() => {
    persistTokenSpeedPreferences(tokenSpeedPreferences);
  }, [tokenSpeedPreferences]);

  useEffect(() => {
    persistThinkingDisplayPreferences(thinkingDisplayPreferences);
  }, [thinkingDisplayPreferences]);

  useEffect(() => {
    void applyLocalePreference(localePreference);
  }, [localePreference]);

  useEffect(() => {
    if (!window.eco) {
      return undefined;
    }
    return window.eco.onAppMenuCommand((command) => menuCommandHandlerRef.current(command));
  }, []);

  useEffect(() => {
    if (!window.eco?.getDesktopUpdateState || !window.eco.onDesktopUpdateStateChanged) {
      return undefined;
    }
    let active = true;
    const applyUpdateState = (state: DesktopUpdateState) => {
      if (!active) {
        return;
      }
      setDesktopUpdateState(state);
    };
    void window.eco.getDesktopUpdateState().then(applyUpdateState);
    const unsubscribe = window.eco.onDesktopUpdateStateChanged(applyUpdateState);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (localePreference !== "system") {
      return undefined;
    }
    const handleLanguageChange = () => {
      void applyLocalePreference("system");
    };
    window.addEventListener("languagechange", handleLanguageChange);
    return () => window.removeEventListener("languagechange", handleLanguageChange);
  }, [localePreference]);

  const settingsNavGroups = useMemo<SettingsNavGroup<SettingsSectionId>[]>(
    () => [
      {
        label: t("settings.group.general"),
        sections: [
          {
            id: "preferences",
            label: t("settings.preferences"),
            icon: Settings,
            keywords: [
              t("settings.preferences.general"),
              t("firstRun.reopen"),
              t("settings.language"),
              ...(window.eco?.platform === "darwin" ? ["菜单栏聊天", "状态栏", "Menu bar chat", "Mori"] : []),
              t("settings.cacheBreakTips"),
              t("settings.showBilling"),
              t("settings.composerPredictions"),
              t("settings.followUpDelivery"),
              t("settings.followUpDelivery.queue"),
              t("settings.followUpDelivery.steer"),
              t("settings.defaultBashReviewMode"),
              t("bash.review.always"),
              t("bash.review.auto"),
              t("bash.review.allowAll"),
              t("settings.thinkingContentDefault"),
              t("settings.thinkingContentDefault.ephemeral"),
              t("settings.thinkingContentDefault.collapsed"),
              t("settings.thinkingContentDefault.expanded"),
              t("settings.notifications"),
              t("settings.notifications.turnCompletion"),
              t("settings.notifications.permission"),
              t("settings.notifications.question"),
              "notification",
              "通知",
              "语言",
              "language",
              "轮次",
              "cache break",
              "prompt cache",
              "cache",
              "billing",
              "计费",
            ],
          },
          {
            id: "general",
            label: t("settings.general"),
            icon: Monitor,
            keywords: [t("settings.theme"), t("settings.fonts"), "code"],
          },
          {
            id: "sidebarTools",
            label: t("settings.sidebarTools"),
            icon: PanelLeft,
            keywords: [t("nav.moreTools"), ...Object.values(sidebarTools).map((tool) => t(tool.label))],
          },
          {
            id: "personalization",
            label: t("settings.personalization"),
            icon: SlidersHorizontal,
            keywords: [t("settings.personalization.rules"), "rules", "prompt", "claude", "codex"],
          },
          {
            id: "storage",
            label: t("settings.storage"),
            icon: HardDrive,
            keywords: [
              t("settings.storage.usage"),
              t("settings.storage.cleanup"),
              t("settings.storage.clearOldConversations"),
              "disk",
              "logs",
              "sqlite",
              "存储",
              "清理",
              "retention",
              "old chats",
              "grok",
              "antigravity",
              "agy",
              "acp",
            ],
          },
          { id: "centerServer", label: t("settings.connection"), icon: Cloud },
          { id: "keyboardShortcuts", label: t("moriUi.keyboardShortcutsSettings.title"), icon: Keyboard, keywords: ["快捷键", "键盘", "keyboard", "shortcuts", "hotkeys"] },
        ],
      },
      {
        label: t("settings.group.models"),
        sections: [
          {
            id: "providers",
            label: t("settings.providers"),
            icon: Settings2,
            keywords: ["proxy", "provider proxy", "account proxy", "outbound proxy", "socks5", "代理", "服务商代理", "账号代理", "出站代理"],
          },
          { id: "usage", label: t("usageOverview.title"), icon: Gauge, keywords: ["usage", "tokens", "cost", "用量", "费用", "统计"] },
          {
            id: "orchestrationComponents",
            label: t("settings.orchestrationComponents"),
            icon: Workflow,
          },
          { id: "defaultAgent", label: t("settings.defaultAgent"), icon: Cpu },
          { id: "multiAgents", label: "Multi-Agents", icon: UsersRound, keywords: ["multi agents", "多代理", "多会话"] },
          { id: "projectSubagents", label: t("settings.subagents"), icon: UsersRound, keywords: ["子代理", "子 Agent", "子Agents", "Agent 库", "Agent库", "agent library", "agentLibrary", "subagent"] },
          {
            id: "contextWindow",
            label: t("settings.contextWindow"),
            icon: Gauge,
            keywords: ["context", "tokens", "compact", "上下文", "压缩"],
          },
        ],
      },
      {
        label: t("settings.group.capabilities"),
        sections: [
          { id: "mcp", label: t("settings.mcp.title"), icon: Unplug },
          {
            id: "browser",
            label: t("settings.browser"),
            icon: Globe,
            keywords: [
              t("settings.browser.agentIntegration"),
              "browser",
              "cdp",
              "agent-browser",
              "浏览器",
              "cloakbrowser",
              "cloak",
              "fingerprint",
              "stealth",
              "指纹浏览器",
              "本地版",
              "授权版",
            ],
          },
          {
            id: "computerUse",
            label: t("settings.computerUse"),
            icon: Monitor,
            keywords: [
              t("settings.computerUse.masterTitle"),
              "computer use",
              "open-computer-use",
              "电脑操控",
              "accessibility",
            ],
          },
          {
            id: "imageGeneration",
            label: t("settings.imageGeneration.title"),
            icon: Palette,
            keywords: [
              t("settings.imageGeneration.masterTitle"),
              "creative drawing",
              "OpenAI",
              "Gemini",
              "创意绘画",
            ],
          },
          {
            id: "videoGeneration",
            label: t("settings.video.title"),
            icon: Video,
            keywords: ["Gemini", "Omni", "Seedance", "火山方舟", "视频生成", "video generation"],
          },
          {
            id: "voice",
            label: t("settings.tts.settingsTitle"),
            icon: Volume2,
            keywords: voiceSettingsSearchKeywords(t),
          },
          {
            id: "integratedWebSearch",
            label: t("settings.integratedWebSearch.title"),
            icon: Search,
            keywords: ["web search", "tavily", "brave", "doubao", "deepseek", "网络搜索", "Integrated Web Search"],
          },
        ],
      },
      {
        label: t("settings.group.coding"),
        sections: [
          { id: "skills", label: t("settings.skills.store"), icon: Sparkles },
          { id: "git", label: "Git", icon: GitBranch },
          {
            id: "worktrees",
            label: t("worktrees.title"),
            icon: GitBranch,
            keywords: ["worktree", "工作树", "隔离开发", "branch", "分支", "清理"],
          },
        ],
      },
      { sections: [aboutMoriNavSection(t)] },
    ],
    [t],
  );

  useEffect(() => {
    if (appTheme !== "system") {
      return undefined;
    }
    return subscribeToSystemTheme(() => {
      persistAppTheme("system");
    });
  }, [appTheme]);

  const [workspace, setWorkspace] = useState<WorkspaceInfo>();
  const [projectWorkspace, setProjectWorkspace] = useState<WorkspaceInfo>();
  const [selectedProjectPath, setSelectedProjectPath] = useState<string>();
  const [collapsedProjectPaths, setCollapsedProjectPaths] = useState<Set<string>>(() => new Set());
  const [projectThreadVisibleCounts, setProjectThreadVisibleCounts] = useState<Map<string, number>>(
    () => new Map(),
  );
  const [hiddenProjectPaths, setHiddenProjectPaths] = useState<Set<string>>(() => new Set());
  const [pinnedProjectPaths, setPinnedProjectPaths] = useState<Set<string>>(() => new Set());
  const [archivedThreadIds, setArchivedThreadIds] = useState<Set<string>>(() => new Set());
  const [pinnedThreadIds, setPinnedThreadIds] = useState<Set<string>>(() => new Set());
  const [unreadThreadIds, setUnreadThreadIds] = useState<Set<string>>(() => new Set());
  const sidebarAttentionDismissals = useSidebarAttentionDismissals();
  const revealSidebarAttention = sidebarAttentionDismissals.reveal;
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [customProjectNames, setCustomProjectNames] = useState<Record<string, string>>({});
  const [customProjectSearchTerms, setCustomProjectSearchTerms] =
    useState<ProjectSearchTermIndex>(readStoredProjectSearchTerms);
  const [homeProjectPath, setHomeProjectPath] = useState<string>();
  const [projectOrder, setProjectOrder] = useState<string[]>([]);
  const projectOrderInitializedRef = useRef(false);
  const prevThreadStatusByIdRef = useRef(new Map<string, ThreadStatus>());
  const [selectedThreadId, setSelectedThreadId] = useState<string>();
  const selectedThreadIdRef = useRef<string | undefined>(undefined);
  const [feedThreadId, setFeedThreadId] = useState<string | undefined>(undefined);
  const feedThreadIdRef = useRef<string | undefined>(undefined);
  const pendingFeedThreadSwitchFrameRef = useRef<number | undefined>(undefined);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [shareThreadId, setShareThreadId] = useState<string>();
  const closeShareDialog = useCallback(() => setShareThreadId(undefined), []);
  const [titleGeneratingThreadIds, setTitleGeneratingThreadIds] = useState<Set<string>>(() => new Set());
  const [settings, setSettings] = useState<ModelSettingsSnapshot>(emptySettings);
  const [mcpSettings, setMcpSettings] = useState<McpSettingsSnapshot>(emptyMcpSettings);
  const [globalModelHarness, setGlobalModelHarness] = useState<OrchestrationHarness>();
  const [workflowSettings, setWorkflowSettings] = useState<WorkflowSettingsSnapshot>({
    sessionMode: "agent",
    defaultCoreKind: DEFAULT_CORE_KIND,
    showBilling: true,
    composerPredictionsEnabled: true,
    defaultBashReviewMode: "always",
    contextWindowLimitTokens: 262_144,
    maxOutputLimitTokens: "dynamic",
    followUpDeliveryMode: "steer",
  });
  const [composerPredictionsByThread, setComposerPredictionsByThread] = useState<
    Record<string, { sourceTurnId: string; suggestion: string }>
  >({});
  useEffect(() => {
    const subscribe = window.eco?.onComposerPredictionUpdated;
    if (!subscribe) return;
    return subscribe((event) => {
      setComposerPredictionsByThread((current) => {
        if (!event.suggestion) {
          if (!(event.threadId in current)) return current;
          const next = { ...current };
          delete next[event.threadId];
          return next;
        }
        return {
          ...current,
          [event.threadId]: {
            sourceTurnId: event.sourceTurnId,
            suggestion: event.suggestion,
          },
        };
      });
    });
  }, []);
  const acceptingComposerPredictionRef = useRef(false);
  const dismissComposerPrediction = useCallback(
    (threadId?: string, options?: { cancelInFlight?: boolean }) => {
      if (!threadId) return;
      setComposerPredictionsByThread((current) => {
        if (!(threadId in current)) return current;
        const next = { ...current };
        delete next[threadId];
        return next;
      });
      if (options?.cancelInFlight !== false) {
        void window.eco?.cancelComposerPrediction?.(threadId)?.catch(() => undefined);
      }
    },
    [],
  );
  const [centerServerSettings, setCenterServerSettings] =
    useState<CenterServerSettingsSnapshot>(emptyCenterServerSettings);
  const centerServerSyncVisible = useMemo(() => {
    const settings = centerServerSettings.settings;
    return (
      centerServerSettings.status.state === "connected" &&
      (settings.hasDeviceSecret || settings.hasRefreshToken)
    );
  }, [centerServerSettings]);
  const centerServerRegistered =
    centerServerSettings.settings.hasDeviceSecret || centerServerSettings.settings.hasRefreshToken;
  const sidebarCenterDeviceName =
    centerServerSettings.settings.deviceName.trim() || t("settings.center.remoteService");
  const sidebarCenterPresenceDot = sidebarCenterPresenceDotKind(centerServerSettings.status.state);
  const sidebarCenterPresenceLabel =
    centerServerSettings.status.state === "connected"
      ? t("settings.center.online")
      : centerServerSettings.status.state === "connecting"
        ? t("settings.center.reconnecting")
        : t("settings.center.offline");
  const [asrProfiles, setAsrProfiles] = useState<AsrProfilesSnapshot>(emptyAsrProfiles);
  const [asrSettingsLoadError, setAsrSettingsLoadError] = useState<string>();
  const [asrBusy, setAsrBusy] = useState(false);
  const asrBusyRef = useRef(false);

  useEffect(() => {
    if (!window.eco?.onCenterServerStatusChange) {
      return undefined;
    }
    return window.eco.onCenterServerStatusChange((snapshot) => {
      setCenterServerSettings(snapshot);
    });
  }, []);

  // Import a Supabase project from an mori://connect deep link
  // (mori://connect?url=...&token=...). Opens the connection panel where a
  // confirmation dialog is shown.
  useEffect(() => {
    if (!window.eco?.onEcoDeepLinkOpen) {
      return undefined;
    }
    return window.eco.onEcoDeepLinkOpen((rawUrl) => {
      const link = parseEcoConnectDeepLink(rawUrl);
      if (!link) {
        return;
      }
      setEcoConnectLink(link);
      setSettingsSection("centerServer");
      setSettingsOpen(true);
    });
  }, []);
  const [skillsSnapshot, setSkillsSnapshot] = useState<SkillsListResult>();
  const [grokAgentsSnapshot, setGrokAgentsSnapshot] = useState<GrokAgentsListResult>();
  const antigravityAgentsRequestEpoch = useRef(0);
  const [antigravityAgentsRevision, setAntigravityAgentsRevision] = useState(0);
  const [antigravityAgentsSnapshot, setAntigravityAgentsSnapshot] = useState<{ scope: string; view: AntigravityAgentsManagedView }>();
  const [antigravityAgentsOpenAt, setAntigravityAgentsOpenAt] = useState<string>();
  const [antigravityAgentsFailure, setAntigravityAgentsFailure] = useState<{ scope: string; message: string }>();
  const [projectMcpSettings, setProjectMcpSettings] = useState<ProjectMcpSettingsSnapshot>();
  const [projectIntegrationsSettings, setProjectIntegrationsSettings] =
    useState<ProjectIntegrationsSettingsSnapshot>();
  const [projectOrchestrationSettings, setProjectOrchestrationSettings] =
    useState<ProjectOrchestrationSettingsSnapshot>();
  const [projectSkillsSettings, setProjectSkillsSettings] = useState<ProjectSkillsSettingsSnapshot>();
  const [integratedWebSearchSettings, setIntegratedWebSearchSettings] =
    useState<IntegratedWebSearchSettingsSnapshot | null>(null);
  const [isSavingIntegratedWebSearchSettings, setIsSavingIntegratedWebSearchSettings] = useState(false);
  const [composerPlusMenuOpen, setComposerPlusMenuOpen] = useState(false);
  const [composerRoutePopoverOpen, setComposerRoutePopoverOpen] = useState(false);
  const [composerSubagentsOrigin, setComposerSubagentsOrigin] = useState<"plus" | "toolbar">();
  const [composerPlusReturnToSubagents, setComposerPlusReturnToSubagents] = useState(false);
  const composerSubagentsButtonRef = useRef<HTMLButtonElement>(null);
  const [modelsSettingsTab, setModelsSettingsTab] = useState<ModelsSettingsTab>("subagents");
  const [modelsSettingsChatGptAccountId, setModelsSettingsChatGptAccountId] = useState<string>();
  const [modelsSettingsProviderId, setModelsSettingsProviderId] = useState<string>();
  const composerPlusButtonRef = useRef<HTMLButtonElement>(null);
  const composerImageInputRef = useRef<HTMLInputElement>(null);
  const composerAnchorRef = useRef<HTMLDivElement>(null);
  const planModelAnchorRef = useRef<HTMLDivElement>(null);
  const { ref: composerInputOverlaysRef, height: composerInputOverlaysHeight } =
    useComposerInputOverlaysHeight();
  const [composerCursor, setComposerCursor] = useState(0);
  const [composerSkillActiveIndex, setComposerSkillActiveIndex] = useState(0);
  const [acpAvailableCommandsByThread, setAcpAvailableCommandsByThread] = useState<
    Record<string, import("@eco/shared").AcpAvailableCommand[]>
  >({});
  const [isLoadingSkills, setIsLoadingSkills] = useState(false);
  const [skillsLinking, setSkillsLinking] = useState(false);
  const [skillsLinkResult, setSkillsLinkResult] = useState<LinkAgentsSkillsResult>();
  const [prompt, setPrompt] = useState("");
  const [composerRewindTarget, setComposerRewindTarget] = useState<ComposerRewindTarget>();
  const [composerAttachments, setComposerAttachmentsState] = useState<ComposerImageAttachment[]>([]);
  // Staging completion, removal, and context switching can all happen before React
  // commits another render. The visible draft's attachment snapshot is synchronous.
  const composerAttachmentsRef = useRef(composerAttachments);
  const setComposerAttachments = useCallback((value: ComposerImageAttachment[] |
    ((current: ComposerImageAttachment[]) => ComposerImageAttachment[])) => {
    const next = typeof value === "function" ? value(composerAttachmentsRef.current) : value;
    composerAttachmentsRef.current = next;
    setComposerAttachmentsState(next);
  }, []);
  const [plannerCapability, setPlannerCapability] = useState<RouteCapabilityHint>();
  const [composerImageNotice, setComposerImageNotice] = useState<string>();
  const [subagentSendProblem, setSubagentSendProblem] = useState<{ contextKey?: string | undefined; message: string }>();
  const [isOpening, setIsOpening] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const composerWorktreeCheckPendingRef = useRef(false);
  const [planActionBusy, setPlanActionBusy] = useState(false);
  const [deletingThreadId, setDeletingThreadId] = useState<string>();
  const threadDeleteCommandsRef = useRef(
    new Map<string, { clientCommandId: string; expectedHistoryRevision: number }>(),
  );
  const [pendingPlansByThread, setPendingPlansByThread] = useState<Record<string, ThreadPendingPlan>>({});
  const pendingPlansByThreadRef = useRef<Record<string, ThreadPendingPlan>>({});
  const [planDelegationMessagesByThread, setPlanDelegationMessagesByThread] = useState<
    Record<string, string>
  >({});
  const [approvedPlansByThread, setApprovedPlansByThread] = useState<Record<string, ThreadPendingPlan>>({});
  const [pendingClarificationsByThread, setPendingClarificationsByThread] = useState<
    Record<string, ClarificationRequest>
  >({});
  const [refreshPendingClarificationForThread] = useState(() =>
    createClarificationQueueSync({
      getPending: (threadId) => {
        if (!window.eco) throw new Error("Desktop clarification bridge is unavailable.");
        return window.eco.getPendingClarification(threadId);
      },
      apply: (threadId, request) =>
        setPendingClarificationsByThread((current) => {
          if (current[threadId]?.toolUseId === request?.toolUseId) return current;
          return request ? { ...current, [threadId]: request } : removeRecordKey(current, threadId);
        }),
    }),
  );
  const [clarificationBusy, setClarificationBusy] = useState(false);
  const clarificationBusyRef = useRef(false);
  const [pendingBashApprovalsByThread, setPendingBashApprovalsByThread] =
    useState<PendingBashApprovalsByThread>({});
  const [bashApprovalBusy, setBashApprovalBusy] = useState(false);
  const [followUpsByThread, setFollowUpsByThread] = useState<Record<string, ThreadPendingFollowUp[]>>({});
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [followUpCancelBusyId, setFollowUpCancelBusyId] = useState<string>();
  const [followUpToTodoBusyId, setFollowUpToTodoBusyId] = useState<string>();
  const [followUpMergeBusy, setFollowUpMergeBusy] = useState(false);
  const [followUpSplitBusyId, setFollowUpSplitBusyId] = useState<string>();
  const [followUpEscalateBusyId, setFollowUpEscalateBusyId] = useState<string>();
  const [followUpQueuePauseBusy, setFollowUpQueuePauseBusy] = useState(false);
  const followUpQueuePauseRevisionRef = useRef<Record<string, number>>({});
  const [editingFollowUpId, setEditingFollowUpId] = useState<string>();
  const editingFollowUpIdRef = useRef<string | undefined>(undefined);
  const editingFollowUpThreadIdRef = useRef<string | undefined>(undefined);
  const savedComposerBeforeFollowUpEditRef = useRef<ComposerFollowUpEditSnapshot | undefined>(undefined);
  const stagedFollowUpImagePathsRef = useRef(new Map<string, Set<string>>());
  const transferringFollowUpImagesRef = useRef(new Set<string>());
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const {
    showError: showAppMessageError,
    showSuccess: showAppMessageSuccess,
    dismiss: dismissAppMessage,
    state: appMessageState,
  } = useAppMessage();
  const showAppMessageErrorRef = useRef(showAppMessageError);
  showAppMessageErrorRef.current = showAppMessageError;
  // Errors are surfaced only through the app message banner, never inline in the composer.
  const setError = useCallback((message?: string) => {
    if (message) showAppMessageErrorRef.current(message);
  }, []);
  const showAppMessageSuccessRef = useRef(showAppMessageSuccess);
  showAppMessageSuccessRef.current = showAppMessageSuccess;
  const [conversationV2ByThread, setConversationV2ByThread] = useState<
    Record<string, ConversationV2RendererState>
  >({});
  const conversationV2ByThreadRef = useRef(conversationV2ByThread);
  // A stream effect can advance the imperative ref between React renders. Do
  // not let an unrelated render publish an older snapshot back into that ref.
  const renderedConversationV2ByThread = { ...conversationV2ByThread };
  for (const [threadId, state] of Object.entries(conversationV2ByThreadRef.current)) {
    const rendered = renderedConversationV2ByThread[threadId];
    if (rendered && rendered.storeEpoch === state.storeEpoch && rendered.appliedSeq < state.appliedSeq) {
      renderedConversationV2ByThread[threadId] = state;
    }
  }
  conversationV2ByThreadRef.current = renderedConversationV2ByThread;
  const conversationV2PendingEventsRef = useRef(new Map<string, ConversationSyncEffect[]>());
  const conversationV2PendingOverflowRef = useRef(new Set<string>());
  const conversationV2LoadingThreadsRef = useRef(new Set<string>());
  const conversationV2LoadGenerationRef = useRef(new Map<string, number>());
  const conversationV2RecoveryRequestsRef = useRef(new Set<string>());
  const conversationV2RecoveryInFlightRef = useRef(new Set<string>());
  const conversationV2RenderPendingRef = useRef(new Map<string, ConversationV2RendererState>());
  const conversationV2RenderFramesRef = useRef(new Map<string, number>());
  const conversationV2RenderUrgentRef = useRef(new Set<string>());
  // Live streams can deliver hundreds of sync effects per second. Keep the
  // durable cursor in the imperative ref, but apply short bounded batches. The
  // streaming Markdown pacer fills the gaps between these commits, so users
  // see a continuous reveal without making React parse every provider delta.
  const conversationV2LiveEffectsRef = useRef(new Map<string, ConversationSyncEffect[]>());
  const conversationV2LiveFlushTimersRef = useRef(new Map<string, number>());
  const scheduleConversationV2Render = useCallback(
    (threadId: string, state: ConversationV2RendererState, urgent = false) => {
      const generation = conversationV2LoadGenerationRef.current.get(threadId);
      conversationV2RenderPendingRef.current.set(threadId, state);
      if (urgent) conversationV2RenderUrgentRef.current.add(threadId);
      if (conversationV2RenderFramesRef.current.has(threadId)) {
        return;
      }
      const frame = window.requestAnimationFrame(() => {
        conversationV2RenderFramesRef.current.delete(threadId);
        const pending = conversationV2RenderPendingRef.current.get(threadId);
        if (!pending) {
          return;
        }
        conversationV2RenderPendingRef.current.delete(threadId);
        const publish = () => {
          if (selectedThreadIdRef.current !== threadId) return;
          setConversationV2ByThread((current) => {
            if (selectedThreadIdRef.current !== threadId || conversationV2LoadGenerationRef.current.get(threadId) !== generation) return current;
            const latest = current[threadId];
            if (
              !latest ||
              latest.storeEpoch !== pending.storeEpoch ||
              latest.appliedSeq >= pending.appliedSeq
            ) {
              return current;
            }
            return { ...current, [threadId]: pending };
          });
        };
        if (conversationV2RenderUrgentRef.current.delete(threadId)) publish();
        else startTransition(publish);
      });
      conversationV2RenderFramesRef.current.set(threadId, frame);
    },
    [],
  );
  const scheduleConversationV2LiveFlush = useCallback(
    (threadId: string, immediate = false) => {
      const pendingTimer = conversationV2LiveFlushTimersRef.current.get(threadId);
      if (pendingTimer !== undefined) {
        if (!immediate) return;
        // A user message can arrive while a stream batch is waiting. Do not
        // let that older timer delay the prompt acknowledgement.
        window.clearTimeout(pendingTimer);
        conversationV2LiveFlushTimersRef.current.delete(threadId);
      }
      const pendingEffects = conversationV2LiveEffectsRef.current.get(threadId)?.length ?? 0;
      const delayMs = immediate
        ? 0
        : pendingEffects >= 96
          ? CONVERSATION_V2_LIVE_FLUSH_BACKPRESSURE_MS
          : CONVERSATION_V2_LIVE_FLUSH_TARGET_MS;
      const timer = window.setTimeout(() => {
        conversationV2LiveFlushTimersRef.current.delete(threadId);
        const effects = conversationV2LiveEffectsRef.current.get(threadId);
        if (!effects || effects.length === 0) return;
        conversationV2LiveEffectsRef.current.delete(threadId);
        const existing = conversationV2ByThreadRef.current[threadId];
        if (!existing) {
          if (threadId === selectedThreadIdRef.current) {
            for (const effect of effects) bufferConversationV2Event(threadId, effect);
          }
          return;
        }
        try {
          const appliedState = applyConversationV2Effects(existing, effects);
          conversationV2ByThreadRef.current = {
            ...conversationV2ByThreadRef.current,
            [threadId]: appliedState,
          };
          scheduleConversationV2Render(
            threadId,
            appliedState,
            effects.some((entry) => isConversationV2InteractionEffect(entry.effect)),
          );
          refreshConversationV2ProjectionExtras(threadId, {
            force: effects.some((entry) => isConversationV2ProjectionRefreshEffect(entry.effect)),
          });
        } catch (error) {
          console.warn("[eco] conversation V2 live batch deferred:", error);
          if (threadId === selectedThreadIdRef.current) {
            for (const effect of effects) bufferConversationV2Event(threadId, effect);
          }
        }
      }, delayMs);
      conversationV2LiveFlushTimersRef.current.set(threadId, timer);
    },
    [scheduleConversationV2Render],
  );
  const conversationV2DuplicateVerificationInFlightRef = useRef(new Set<string>());
  const conversationV2ProjectionExtrasInFlightRef = useRef(new Set<string>());
  const conversationV2ProjectionExtrasPendingRef = useRef(new Set<string>());
  const conversationV2ProjectionExtrasNextAllowedRef = useRef(new Map<string, number>());
  const conversationV2ProjectionDetailInFlightRef = useRef(new Set<string>());
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const readSnapshot = () =>
      Object.fromEntries(
        Object.entries(conversationV2ByThreadRef.current).map(([threadId, state]) => [
          threadId,
          {
            storeEpoch: state.storeEpoch,
            appliedSeq: state.appliedSeq,
            historyRevision: state.historyRevision,
            messageCount: state.messages.size,
            runCount: state.runs.size,
            toolCount: state.tools.size,
            hasOlder:state.hasOlder,
            hasNewer:state.feedWindow?.hasNewer ?? false,
            feedMode:state.feedWindow?.mode,
            oldestEntrySeq:Math.min(...[...state.messages.values(),...state.tools.values()].map(row => row.createdSeq)),
            newestEntrySeq:Math.max(...[...state.messages.values(),...state.tools.values()].map(row => row.createdSeq)),
            effectHashCount: state.effectHashes.size,
            bufferedEffectSeqs: (conversationV2PendingEventsRef.current.get(threadId) ?? []).map(
              (effect) => effect.seq,
            ),
            loading: conversationV2LoadingThreadsRef.current.has(threadId),
            recoveryRequested: conversationV2RecoveryRequestsRef.current.has(threadId),
            recoveryInFlight: conversationV2RecoveryInFlightRef.current.has(threadId),
          },
        ]),
      );
    window.__ecoConversationV2RendererSnapshot = readSnapshot;
    return () => {
      if (window.__ecoConversationV2RendererSnapshot === readSnapshot) {
        delete window.__ecoConversationV2RendererSnapshot;
      }
    };
  }, []);
  const [conversationV2RecoveryVersion, setConversationV2RecoveryVersion] = useState(0);
  const queueConversationV2Recovery = useCallback((threadId: string) => {
    if (threadId !== selectedThreadIdRef.current || conversationV2ByThreadRef.current[threadId]?.feedWindow?.mode === "history") return;
    if (conversationV2RecoveryRequestsRef.current.has(threadId)) {
      return;
    }
    conversationV2RecoveryRequestsRef.current.add(threadId);
    setConversationV2RecoveryVersion((version) => version + 1);
  }, []);
  const bufferConversationV2Event = useCallback(
    (threadId: string, effect: ConversationSyncEffect) => {
      const pending = conversationV2PendingEventsRef.current.get(threadId) ?? [];
      if (appendFeedEffect(pending, effect)) {
        conversationV2PendingEventsRef.current.set(threadId, pending);
      } else {
        conversationV2PendingOverflowRef.current.add(threadId);
      }
      if (!conversationV2LoadingThreadsRef.current.has(threadId)) {
        queueConversationV2Recovery(threadId);
      }
    },
    [queueConversationV2Recovery],
  );
  const conversationV2GenerationCounterRef = useRef(0);
  const nextConversationV2LoadGeneration = useCallback((threadId: string) => {
    const next = ++conversationV2GenerationCounterRef.current;
    conversationV2LoadGenerationRef.current.set(threadId, next);
    return next;
  }, []);
  const mergeConversationV2LoadedState = useCallback(
    (threadId: string, recovered: ConversationV2RendererState): boolean => {
      if (threadId !== selectedThreadIdRef.current) return false;
      const generation = conversationV2LoadGenerationRef.current.get(threadId);
      const latest = conversationV2ByThreadRef.current[threadId];
      const base =
        latest && latest.storeEpoch === recovered.storeEpoch && latest.appliedSeq > recovered.appliedSeq
          ? latest
          : recovered;
      const pending = recovered.feedWindow?.mode === "history" ? [] : conversationV2PendingEventsRef.current.get(threadId) ?? [];
      let merged = base;
      try {
        merged = applyConversationV2Effects(
          merged,
          [...pending].sort((left, right) => left.seq - right.seq),
        );
      } catch (error) {
        console.warn("[eco] conversation V2 renderer buffered effect deferred:", error);
        queueConversationV2Recovery(threadId);
        return false;
      }
      setConversationV2ByThread((current) => {
        if (selectedThreadIdRef.current !== threadId || conversationV2LoadGenerationRef.current.get(threadId) !== generation) return current;
        const currentState = current[threadId];
        if (
          currentState &&
          currentState.storeEpoch === merged.storeEpoch &&
          currentState.appliedSeq > merged.appliedSeq
        ) {
          return current;
        }
        return { ...current, [threadId]: merged };
      });
      // IPC can deliver several committed effects in the same macrotask. React has not
      // rendered the first setState yet when the next notification arrives, so the ref
      // must advance synchronously or the second effect is folded against a stale seq
      // and is incorrectly reported as a gap.
      const currentRefState = conversationV2ByThreadRef.current[threadId];
      if (
        !currentRefState ||
        currentRefState.storeEpoch !== merged.storeEpoch ||
        currentRefState.appliedSeq <= merged.appliedSeq
      ) {
        conversationV2ByThreadRef.current = {
          ...conversationV2ByThreadRef.current,
          [threadId]: merged,
        };
      }
      const retained = pending.filter((effect) => effect.seq > merged.appliedSeq);
      if (retained.length > 0) {
        conversationV2PendingEventsRef.current.set(threadId, retained);
      } else {
        conversationV2PendingEventsRef.current.delete(threadId);
      }
      return conversationV2PendingOverflowRef.current.delete(threadId) || retained.length > 0;
    },
    [queueConversationV2Recovery],
  );
  const loadConversationV2ProjectionDetail = useCallback(
    async (kind: "agent" | "tool" | "main" | "turn", key: string): Promise<void> => {
      if (kind !== "turn") return;
      const candidateThreadIds = [
        feedThreadIdRef.current,
        selectedThreadIdRef.current,
        activeThreadIdRef.current,
        ...Object.keys(conversationV2ByThreadRef.current),
      ].filter((threadId): threadId is string => Boolean(threadId));
      const uniqueThreadIds = [...new Set(candidateThreadIds)];
      const threadId =
        uniqueThreadIds.find((candidate) => conversationV2ByThreadRef.current[candidate]?.runs.has(key)) ??
        uniqueThreadIds.find(
          (candidate) => conversationV2ByThreadRef.current[candidate]?.conversationId === candidate,
        );
      const api = window.eco;
      if (!threadId || !api?.conversationV2ToolsPage) return;
      const initial = conversationV2ByThreadRef.current[threadId];
      if (!initial || initial.conversationId !== threadId) {
        throw new Error(`Conversation V2 renderer state is unavailable for Feed detail: ${threadId}`);
      }
      const requestKey = `${threadId}:${key}`;
      if (conversationV2ProjectionDetailInFlightRef.current.has(requestKey)) return;
      conversationV2ProjectionDetailInFlightRef.current.add(requestKey);
      try {
        let state = initial;
        let cursor: string | undefined;
        const seenCursors = new Set<string>();
        while (true) {
          const page = await api.conversationV2ToolsPage(threadId, key, {
            ...(cursor ? { cursor } : {}),
            limit: 100,
            maxBytes: 512 * 1024,
          });
          state = mergeConversationV2ToolPage(state, page);
          if (!page.hasMore) break;
          const next = page.nextCursor?.trim();
          if (!next || seenCursors.has(next)) {
            throw new Error(`Conversation V2 tool detail cursor repeated for run ${key}.`);
          }
          seenCursors.add(next);
          cursor = next;
        }
        const generation = conversationV2LoadGenerationRef.current.get(threadId);
        const isCurrentThread = () =>
          feedThreadIdRef.current === threadId ||
          selectedThreadIdRef.current === threadId ||
          activeThreadIdRef.current === threadId;
        if (!isCurrentThread() || conversationV2LoadGenerationRef.current.get(threadId) !== generation) return;
        const next = await loadConversationV2ProjectionUpdate(
          state,
          api,
          () => {
            const latest = conversationV2ByThreadRef.current[threadId];
            if (!latest) return undefined;
            const tools = new Map(state.tools);
            for (const [toolId, tool] of latest.tools) {
              const loaded = tools.get(toolId);
              if (!loaded || tool.versionSeq >= loaded.versionSeq) {
                tools.set(toolId, tool);
              }
            }
            const details = new Map(state.details);
            for (const [detailId, detail] of latest.details) {
              const loaded = details.get(detailId);
              if (!loaded || detail.versionSeq >= loaded.versionSeq) {
                details.set(detailId, detail);
              }
            }
            const toolSummaryCounts = new Map(state.toolSummaryCounts ?? []);
            for (const [runId, total] of latest.toolSummaryCounts ?? []) {
              if (total > (toolSummaryCounts.get(runId) ?? 0)) {
                toolSummaryCounts.set(runId, total);
              }
            }
            return {
              ...latest,
              tools,
              details,
              toolSummaryCounts,
              ...(state.feedWindow ? { feedWindow: state.feedWindow } : {}),
            };
          },
          () => isCurrentThread() && conversationV2LoadGenerationRef.current.get(threadId) === generation,
        );
        if (!isCurrentThread() || conversationV2LoadGenerationRef.current.get(threadId) !== generation) return;
        conversationV2ByThreadRef.current = { ...conversationV2ByThreadRef.current, [threadId]: next };
        setConversationV2ByThread((current) => ({ ...current, [threadId]: next }));
      } finally {
        conversationV2ProjectionDetailInFlightRef.current.delete(requestKey);
      }
    },
    [],
  );
  /**
   * Refresh the mutable V2 panel facts. Normally effect-driven and throttled: they ride on the
   * event stream, and `getConversationV2ProjectionExtras` re-derives request spans on every call,
   * so paying for it per streamed token would be waste.
   *
   * `force` also carries thinking block starts and first content. Empty starts create no
   * message, so the dedicated V2 notice wakes this path and a busy fetch queues the update.
   * While the model writes a
   * tool call's arguments, *nothing* happens on the wire until the arguments are complete. Relying
   * on the next effect-driven refresh (up to a second away, and none at all if the throttle ate
   * the call the fact itself triggered) is what left the Feed showing a still timeline for the
   * whole write — measured at 12–17s on this endpoint.
   */
  const refreshConversationV2ProjectionExtras = useCallback(
    (threadId: string, options?: { force?: boolean }): void => {
      const api = window.eco;
      const current = conversationV2ByThreadRef.current[threadId];
      if (threadId !== selectedThreadIdRef.current || current?.feedWindow?.mode === "history") return;
      const generation = conversationV2LoadGenerationRef.current.get(threadId);
      const isCurrent = () => selectedThreadIdRef.current === threadId &&
        conversationV2LoadGenerationRef.current.get(threadId) === generation;
      const now = Date.now();
      if (options?.force && conversationV2ProjectionExtrasInFlightRef.current.has(threadId)) {
        conversationV2ProjectionExtrasPendingRef.current.add(threadId);
        return;
      }
      if (
        !current ||
        !api ||
        !shouldRefreshConversationV2ProjectionExtras({
          hasThreadState: true,
          hasProjectionApi: typeof api.conversationV2Projection === "function",
          inFlight: conversationV2ProjectionExtrasInFlightRef.current.has(threadId),
          now,
          nextAllowed: conversationV2ProjectionExtrasNextAllowedRef.current.get(threadId) ?? 0,
          ...(options?.force !== undefined ? { force: options.force } : {}),
        })
      ) {
        return;
      }
      conversationV2ProjectionExtrasNextAllowedRef.current.set(threadId, now + 1000);
      conversationV2ProjectionExtrasInFlightRef.current.add(threadId);
      void loadConversationV2ProjectionUpdate(current, api, () => isCurrent() ? conversationV2ByThreadRef.current[threadId] : undefined, isCurrent)
        .then((next) => {
          const latest = conversationV2ByThreadRef.current[threadId];
          if (!isCurrent() || !latest || latest.storeEpoch !== current.storeEpoch) {
            return;
          }
          // Tool/message rows and the status replacing the old tail commit
          // together; publishing newer extras over an older live batch leaves
          // a blank frame between argument completion and the tool row.
          startTransition(() => {
            if (mergeConversationV2LoadedState(threadId, next)) queueConversationV2Recovery(threadId);
          });
        })
        .catch((error: unknown) => {
          console.warn("[eco] conversation V2 projection extras refresh failed:", error);
        })
        .finally(() => {
          if (!isCurrent()) return;
          conversationV2ProjectionExtrasInFlightRef.current.delete(threadId);
          if (conversationV2ProjectionExtrasPendingRef.current.delete(threadId)) {
            refreshConversationV2ProjectionExtras(threadId, { force: true });
          }
        });
    },
    [mergeConversationV2LoadedState, queueConversationV2Recovery],
  );
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const syncActivityFeedBootRef = useRef<() => void>(() => {});
  const tryAdvanceActivityFeedBootRef = useRef<() => void>(() => {});
  const [feedProjectionSettledByThread, setFeedProjectionSettledByThread] = useState<Record<string, boolean>>(
    {},
  );
  const feedProjectionSettledByThreadRef = useRef(feedProjectionSettledByThread);
  feedProjectionSettledByThreadRef.current = feedProjectionSettledByThread;
  const [activityFeedBootReady, setActivityFeedBootReady] = useState(true);
  const activityFeedBootReadyRef = useRef(true);
  const activityFeedBootThreadIdRef = useRef<string | undefined>(undefined);
  const activityFeedRevealedThreadIdsRef = useRef(new Set<string>());

  const cancelPendingFeedThreadSwitch = useCallback(() => {
    if (pendingFeedThreadSwitchFrameRef.current !== undefined) {
      window.cancelAnimationFrame(pendingFeedThreadSwitchFrameRef.current);
      pendingFeedThreadSwitchFrameRef.current = undefined;
    }
  }, []);

  const syncActivityFeedBootForThread = useCallback((threadId: string | undefined) => {
    activityFeedBootThreadIdRef.current = threadId;
    const nextReady = !threadId || activityFeedRevealedThreadIdsRef.current.has(threadId);
    if (activityFeedBootReadyRef.current === nextReady) {
      return;
    }
    activityFeedBootReadyRef.current = nextReady;
    setActivityFeedBootReady(nextReady);
  }, []);

  const beginActivityFeedBoot = useCallback((threadId: string) => {
    activityFeedBootThreadIdRef.current = threadId;
    if (activityFeedBootReadyRef.current) {
      activityFeedBootReadyRef.current = false;
      setActivityFeedBootReady(false);
    }
  }, []);

  const finishActivityFeedBoot = useCallback((threadId: string) => {
    if (activityFeedBootThreadIdRef.current !== threadId || activityFeedBootReadyRef.current) {
      return;
    }
    activityFeedRevealedThreadIdsRef.current.add(threadId);
    activityFeedBootReadyRef.current = true;
    startTransition(() => {
      setActivityFeedBootReady(true);
    });
  }, []);

  const applyFeedThreadSelection = useCallback(
    (nextThreadId: string | undefined, options?: { immediate?: boolean }) => {
      cancelPendingFeedThreadSwitch();
      const previousFeedThreadId = feedThreadIdRef.current;
      if (nextThreadId === previousFeedThreadId) {
        syncActivityFeedBootForThread(nextThreadId);
        return;
      }

      const needsBoot = Boolean(nextThreadId && !options?.immediate);
      if (!needsBoot || !nextThreadId) {
        feedThreadIdRef.current = nextThreadId;
        setFeedThreadId(nextThreadId);
        syncActivityFeedBootForThread(nextThreadId);
        return;
      }

      const bootThreadId = nextThreadId;
      beginActivityFeedBoot(bootThreadId);
      pendingFeedThreadSwitchFrameRef.current = window.requestAnimationFrame(() => {
        pendingFeedThreadSwitchFrameRef.current = undefined;
        if (selectedThreadIdRef.current !== bootThreadId) {
          return;
        }
        feedThreadIdRef.current = bootThreadId;
        setFeedThreadId(bootThreadId);
        tryAdvanceActivityFeedBootRef.current();
      });
    },
    [beginActivityFeedBoot, cancelPendingFeedThreadSwitch, syncActivityFeedBootForThread],
  );

  const commitSidebarThreadSelection = useCallback(
    (nextThreadId: string | undefined, options?: { immediate?: boolean }) => {
      const needsBoot = Boolean(
        nextThreadId && nextThreadId !== feedThreadIdRef.current && !options?.immediate,
      );
      if (needsBoot && nextThreadId) {
        const bootThreadId = nextThreadId;
        flushSync(() => {
          selectedThreadIdRef.current = bootThreadId;
          setSelectedThreadId(bootThreadId);
          beginActivityFeedBoot(bootThreadId);
        });
        return;
      }
      selectedThreadIdRef.current = nextThreadId;
      setSelectedThreadId(nextThreadId);
    },
    [beginActivityFeedBoot],
  );

  /** Landing → new thread: keep the same window (no boot splash / feed gate). */
  const adoptLandingThreadSelection = useCallback(
    (threadId: string) => {
      activityFeedRevealedThreadIdsRef.current.add(threadId);
      commitSidebarThreadSelection(threadId, { immediate: true });
      applyFeedThreadSelection(threadId, { immediate: true });
    },
    [applyFeedThreadSelection, commitSidebarThreadSelection],
  );
  const [cancelBusy, setCancelBusy] = useState(false);
  const [composerRuntimeConfig, setComposerRuntimeConfig] = useState<ThreadRuntimeConfig | null>(null);
  const [antigravityAccounts, setAntigravityAccounts] = useState<import("../shared/ipc").AntigravityAccount[]>([]);
  const [antigravityAccountsLoaded, setAntigravityAccountsLoaded] = useState(false);
  const [draftAntigravityAccountId, setDraftAntigravityAccountId] = useState<string>();
  const antigravitySwitchRequestRef = useRef(0);
  const openCenterServerSettings = useCallback(() => setSettingsSection("centerServer"), []);
  const [draftAntigravityModels, setDraftAntigravityModels] = useState<Record<string, {
    modelId: string;
    thinkingLevel?: string;
  }>>({});
  const antigravityCatalogsRef = useRef(new Map<string, {
    catalog?: AntigravityModelCatalog;
    loading: boolean;
    error?: string;
  }>());
  const [antigravityCatalogs, setAntigravityCatalogs] = useState(antigravityCatalogsRef.current);
  const antigravityCacheReadsRef = useRef(new Set<string>());
  const [antigravityPickerLookupKey, setAntigravityPickerLookupKey] = useState<string>();
  const [newThreadCoreKind, setNewThreadCoreKind] = useState<CoreKind>(DEFAULT_CORE_KIND);
  const applyDefaultHarnessToDraft = useCallback((workflow: WorkflowSettingsSnapshot) => {
    setDraftAntigravityAccountId(workflow.defaultCoreKind === "acp" && workflow.defaultAcpAgentId === "antigravity"
      ? workflow.defaultAntigravityAccountId
      : undefined);
    setNewThreadCoreKind(workflow.defaultCoreKind ?? DEFAULT_CORE_KIND);
  }, []);
  const [newThreadDevelopmentMode, setNewThreadDevelopmentMode] = useState<ThreadDevelopmentMode>("direct");
  const [newThreadWorktree, setNewThreadWorktree] = useState<ThreadWorktreeRecord>();
  const [coreAvailability, setCoreAvailability] = useState<CoreAvailabilitySnapshot>();
  const coreAvailabilityProbe = useRef<{
    cached?: { snapshot: CoreAvailabilitySnapshot; checkedAt: number };
    pending?: Promise<CoreAvailabilitySnapshot>;
  }>({});
  const [grokProbeLoading, setGrokProbeLoading] = useState(false);
  const [acpEnableInFlight, setAcpEnableInFlight] = useState(false);
  const grokModelsRef = useRef(new Map<string, {
    models: GrokModelOption[];
    loading: boolean;
    error?: string;
  }>());
  const [grokModelCatalogs, setGrokModelCatalogs] = useState(grokModelsRef.current);
  const [grokApiKeys, setGrokApiKeys] = useState<GrokApiKeyView[]>([]);
  const grokAccountRevision = useMemo(() => JSON.stringify(grokApiKeys.map(account => [
    account.id, account.enabled, account.updatedAt, account.oauthExpiresAt,
  ])), [grokApiKeys]);
  const grokCatalogKey = useCallback((accountId?: string, threadId?: string) =>
    JSON.stringify([accountId, accountId ? null : threadId, grokAccountRevision]),
  [grokAccountRevision]);
  const [gitStatusByWorkspace, setGitStatusByWorkspace] = useState<WorkspaceGitStatusCache>({});
  const gitStatusByWorkspaceRef = useRef<WorkspaceGitStatusCache>({});
  const [gitStatusBusy, setGitStatusBusy] = useState(false);
  const [gitStatusLoadingByWorkspace, setGitStatusLoadingByWorkspace] = useState<Record<string, boolean>>({});
  const gitStatusRequestRef = useRef(new Map<string, number>());
  const [gitSettings, setGitSettings] = useState<GitSettingsSnapshot>(emptyGitSettings);
  const [personalizationSettings, setPersonalizationSettings] = useState<PersonalizationSettingsSnapshot>(
    emptyPersonalizationSettings,
  );
  const [browserSettings, setBrowserSettings] = useState(defaultBrowserSettings);
  const [computerUseSettings, setComputerUseSettings] = useState<ComputerUseSettingsSnapshot>({
    agentIntegrationEnabled: false,
    engine: "open_computer_use",
    actionApprovalMode: "always_ask",
  });
  const [ttsSettings, setTtsSettings] = useState<TtsSettingsSnapshot>({
    enabled: false,
    activeProfileId: "",
    profiles: [],
    apiKeyEncryptionAvailable: false,
  });
  const [ttsArtifactsByThread, setTtsArtifactsByThread] = useState<Record<string, TtsArtifact[]>>({});
  const [imageGenerationSettings, setImageGenerationSettings] = useState<ImageGenerationSettingsSnapshot>(
    emptyImageGenerationSettings,
  );
  const [integrationAvailability, setIntegrationAvailability] = useState<IntegrationAvailabilitySnapshot>(
    emptyIntegrationAvailability,
  );
  const [webChatList, setWebChatList] = useState<WebChatListView>(() =>
    mergeWebChatList(defaultWebChatListSnapshot()),
  );
  const [webChatListOpen, setWebChatListOpen] = useState(false);
  const webChatListAnchorRef = useRef<HTMLButtonElement>(null);
  const [runningResourcesOpen, setRunningResourcesOpen] = useState(false);
  const runningResourcesAnchorRef = useRef<HTMLButtonElement>(null);
  const [sshBookmarks, setSshBookmarks] = useState<SshBookmarkView[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettingsSnapshot>(
    defaultNotificationSettings(),
  );
  const [scriptsDialogOpen, setScriptsDialogOpen] = useState(false);
  const [terminalSettingsProject, setTerminalSettingsProject] = useState<{ path: string; name: string }>();
  const [packageScriptArgsRevision, setPackageScriptArgsRevision] = useState(0);
  const [packageScripts, setPackageScripts] = useState<PackageScriptsListResult>();
  const [storedTerminalByProject] = useState<TerminalWorkspaceState>(() => readTerminalWorkspaceState());
  const [terminalByProject, setTerminalByProject] = useState<TerminalWorkspaceState>({});
  const terminalByProjectRef = useRef(terminalByProject);
  terminalByProjectRef.current = terminalByProject;
  const [workspacePanelOpenByScope, setWorkspacePanelOpenByScope] = useState<Record<string, boolean>>({});
  const handledScheduledMessagesRevealRef = useRef<typeof scheduledMessagesReveal>(undefined);
  const [backgroundTerminalTasks, setBackgroundTerminalTasks] = useState<BackgroundTerminalTask[]>([]);
  const [codexBackgroundTerminals, setCodexBackgroundTerminals] = useState<CodexBackgroundTerminal[]>([]);
  const [codexBackgroundTerminalError, setCodexBackgroundTerminalError] = useState<string>();
  const codexTerminalListSequence = useRef({ requested: 0, applied: 0 });
  const [piBashTasks, setPiBashTasks] = useState<PiBashTask[]>([]);
  const [piBashTaskError, setPiBashTaskError] = useState<string>();
  const [claudeBackgroundTasks, setClaudeBackgroundTasks] = useState<ClaudeBackgroundTask[]>([]);
  const [claudeBackgroundTaskError, setClaudeBackgroundTaskError] = useState<string>();
  const [imageArtifactsByThread, setImageArtifactsByThread] = useState<
    Record<string, ImageGenerationArtifact[]>
  >({});
  const [imageArtifactFocusNonce, setImageArtifactFocusNonce] = useState(0);
  const [imageDisplayArtifactsByThread, setImageDisplayArtifactsByThread] = useState<
    Record<string, ImageDisplayArtifact[]>
  >({});
  const [imageDisplayArtifactFocusNonce, setImageDisplayArtifactFocusNonce] = useState(0);
  const imageArtifactsByThreadRef = useRef(imageArtifactsByThread);
  imageArtifactsByThreadRef.current = imageArtifactsByThread;
  const imageDisplayArtifactsByThreadRef = useRef(imageDisplayArtifactsByThread);
  imageDisplayArtifactsByThreadRef.current = imageDisplayArtifactsByThread;
  const deletedImageDisplayArtifactIdsRef = useRef(new Set<string>());
  const [imageGalleryQueue, setImageGalleryQueue] = useState<ImageGalleryQueueItem[]>([]);
  const [imageGalleryOpen, setImageGalleryOpen] = useState(false);
  const [imageGalleryFocusKey, setImageGalleryFocusKey] = useState<string>();
  /** 已入队过的画廊项（按 key 去重，保证每次工具调用只触发一次悬浮窗）。 */
  const imageGalleryEnqueuedRef = useRef<Set<string>>(new Set());
  const activeThreadIdRef = useRef<string | undefined>(undefined);
  const [sessionMessageControl, setSessionMessageControl] = useState<SessionMessageControlState | null>(null);
  const [sessionMessageControlBusy, setSessionMessageControlBusy] = useState(false);
  const [dismissedSessionCircuitKey, setDismissedSessionCircuitKey] = useState<string | null>(null);

  const enqueueImageGalleryItems = useCallback((items: ImageGalleryQueueItem[]) => {
    const fresh = items.filter((item) =>
      !imageGalleryEnqueuedRef.current.has(item.key) &&
      (item.kind !== "display" || !deletedImageDisplayArtifactIdsRef.current.has(item.artifactId)),
    );
    if (fresh.length === 0) {
      return;
    }
    for (const item of fresh) {
      imageGalleryEnqueuedRef.current.add(item.key);
    }
    setImageGalleryQueue((current) => appendImageGalleryItems(current, fresh));
    setImageGalleryOpen(true);
  }, []);

  const advanceImageGallery = useCallback((item: ImageGalleryQueueItem) => {
    setImageGalleryQueue((current) => advanceImageGalleryQueue(current, item.key));
  }, []);

  const closeImageGallery = useCallback(() => {
    setImageGalleryOpen(false);
    setImageGalleryQueue([]);
  }, []);
  const [htmlHostArtifactsByThread, setHtmlHostArtifactsByThread] = useState<
    Record<string, HtmlHostArtifact[]>
  >({});
  const htmlHostArtifactsByThreadRef = useRef(htmlHostArtifactsByThread);
  htmlHostArtifactsByThreadRef.current = htmlHostArtifactsByThread;
  const [selectedSubagentAgentId, setSelectedSubagentAgentId] = useState<string>();
  const [taskPanelActiveTab, setTaskPanelActiveTab] = useState<TaskPanelActiveTab>(TASK_PANEL_HOME_TAB_ID);
  const [openTaskPanelTabIds, setOpenTaskPanelTabIds] = useState<TaskPanelActiveTab[]>([]);
  const [browserSplit, setBrowserSplit] = useState<BrowserSplitLayout>();
  const [browserSplitBusy, setBrowserSplitBusy] = useState(false);
  const browserSplitRequestRef = useRef(0);
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false);
  const [taskPanelLayoutPresent, setTaskPanelLayoutPresent] = useState(false);
  const [taskPanelExiting, setTaskPanelExiting] = useState(false);
  const [taskPanelFullscreen, setTaskPanelFullscreen] = useState(false);
  const [taskPanelWidth, setTaskPanelWidth] = useState(readTaskPanelWidth);
  const [activityWorkspaceLayoutMode, setActivityWorkspaceLayoutMode] =
    useState<ActivityWorkspaceLayoutMode>("feed-only");
  /** Measured left gutter beside the feed stack — drives message-nav, not program mode. */
  const [feedLeftGutterPx, setFeedLeftGutterPx] = useState(0);
  const [activityMessageNavSpaceVisible, setActivityMessageNavSpaceVisible] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const taskPanelAnimationControls = useAnimationControls();
  const taskPanelResizeCleanupRef = useRef<(() => void) | undefined>(undefined);
  const mainPaneRef = useRef<HTMLDivElement>(null);
  const pendingTaskPanelTabsCloseRef = useRef<readonly TaskPanelActiveTab[] | undefined>(undefined);
  const taskPanelCloseRequestRef = useRef(0);
  const taskPanelClosingRef = useRef(false);
  const taskDrawerOpenRef = useRef(false);
  taskDrawerOpenRef.current = taskDrawerOpen;
  const taskPanelActiveTabRef = useRef(taskPanelActiveTab);
  taskPanelActiveTabRef.current = taskPanelActiveTab;
  /** Last `activateBrowserId` already turned into a tab switch — main keeps the field set. */
  const handledActivateBrowserIdRef = useRef<string | undefined>(undefined);
  /**
   * Last `revealBrowserId` main advertised. Main keeps it set for the whole life of that
   * page, so every later emit repeats the same value; only a new or changed id is a fresh
   * "show this page" request.
   */
  const lastRevealBrowserIdRef = useRef<string | undefined>(undefined);
  /** Home tools replace their blank tab immediately while its guest closes asynchronously. */
  const replacingBrowserHomeIdsRef = useRef(new Set<string>());
  const pendingNewTabNavigationsRef = useRef(new Set<string>());
  const taskPanelUiByThreadRef = useRef<Record<string, TaskPanelSessionUiState>>({});
  const taskPanelUiThreadIdRef = useRef<string | undefined>(undefined);
  /** After startThread from landing, keep live panel tabs (browsers opened before first send). */
  const adoptLandingTaskPanelUiRef = useRef(false);
  /**
   * A side-placed terminal tab id requested while a project/thread switch
   * re-scopes the task panel; consumed by the scope-restore effect so the
   * tab survives the restored tab list overwriting this click's updates.
   */
  const pendingTerminalTabIdRef = useRef<string | undefined>(undefined);
  const liveTaskPanelUiRef = useRef<TaskPanelSessionUiState>(emptyTaskPanelSessionUiState());
  const refreshReviewDiffRef = useRef<() => Promise<void>>(async () => undefined);
  const [reviewDiff, setReviewDiff] = useState<WorkspaceDiffResult>();
  const [reviewDiffLoading, setReviewDiffLoading] = useState(false);
  const [reviewDiffError, setReviewDiffError] = useState<string>();
  const [reviewSelection, setReviewSelection] = useState<WorkspaceDiffSelection>();
  const [reviewDiffRevision, setReviewDiffRevision] = useState(0);
  const [reviewDiscardBusy, setReviewDiscardBusy] = useState(false);
  const reviewDiffRequestRef = useRef(0);
  const reviewDiffRef = useRef<WorkspaceDiffResult | undefined>(undefined);
  /** Set by a manual refresh; the next successful load drops cached per-file diffs. */
  const reviewDiffManualRefreshRef = useRef(false);
  reviewDiffRef.current = reviewDiff;
  const [fileTarget, setFileTarget] = useState<
    (WorkspaceFileReference & { requestId: number }) | undefined
  >();
  const [fileBrowserTarget, setFileBrowserTarget] = useState<{
    scopeId: string;
    workspacePath: string;
    path: string;
    requestId: number;
  }>();
  liveTaskPanelUiRef.current = captureTaskPanelSessionUiState({
    open: taskDrawerOpen && !taskPanelExiting && !taskPanelClosingRef.current,
    activeTab: taskPanelActiveTab,
    openTabIds: openTaskPanelTabIds,
    fullscreen: taskPanelFullscreen,
    ...(browserSplit ? { browserSplit } : {}),
    ...(selectedSubagentAgentId ? { selectedSubagentAgentId } : {}),
    ...(fileTarget ? { fileTarget } : {}),
  });
  const fileReferenceRequestIdRef = useRef(0);
  const [scriptsBusy, setScriptsBusy] = useState(false);
  const [injectedTerminalSessionId, setInjectedTerminalSessionId] = useState<string | null>(null);
  const packageScriptByTerminalSessionRef = useRef(
    new Map<string, { command: string; projectName: string }>(),
  );
  const packageScriptTaskByTerminalSessionRef = useRef(new Map<string, string>());
  const settledPackageScriptTerminalSessionRef = useRef(new Map<string, boolean>());
  const [terminalSessionPresentations, setTerminalSessionPresentations] = useState<
    Record<string, TerminalSessionPresentation>
  >({});
  const [terminalLifecycleEpoch, setTerminalLifecycleEpoch] = useState(0);
  const [routePricingHints, setRoutePricingHints] = useState<RoutePricingHint[]>([]);

  const refreshCoreAvailability = useCallback(async (options?: { reportError?: boolean; useCache?: boolean }) => {
    const api = window.eco;
    if (!api?.getCoreAvailability) {
      return undefined;
    }
    const probe = coreAvailabilityProbe.current;
    if (options?.useCache && probe.cached && Date.now() - probe.cached.checkedAt < CORE_AVAILABILITY_MAX_AGE_MS) {
      return probe.cached.snapshot;
    }
    if (!options?.useCache || !probe.cached) setGrokProbeLoading(true);
    probe.pending ??= (async () => {
      const availability = await api.getCoreAvailability();
      probe.cached = { snapshot: availability, checkedAt: Date.now() };
      setCoreAvailability(availability);
      return availability;
    })().finally(() => {
      delete probe.pending;
      setGrokProbeLoading(false);
    });
    try {
      return await probe.pending;
    } catch (error) {
      console.error("Failed to probe Core availability", error);
      if (options?.reportError) {
        setError(errorMessage(error));
      }
      return undefined;
    }
  }, []);

  useEffect(() => {
    void refreshCoreAvailability();
  }, [refreshCoreAvailability]);

  useEffect(() => {
    if (!window.eco?.listGrokApiKeys) return;
    let cancelled = false;
    void window.eco.listGrokApiKeys().then((keys) => {
      if (!cancelled) setGrokApiKeys(keys);
    }).catch((caught) => {
      if (!cancelled) setError(errorMessage(caught));
    });
    return () => { cancelled = true; };
  }, [settingsOpen, settingsSection]);

  const refreshGrokModels = useCallback((accountId?: string, threadId?: string, force = false) => {
    if (!window.eco?.listGrokModels) return;
    const key = grokCatalogKey(accountId, threadId);
    const cached = grokModelsRef.current.get(key);
    if (cached && (cached.loading || !force)) return;

    const publish = (catalog: NonNullable<typeof cached>) => {
      const next = new Map(grokModelsRef.current).set(key, catalog);
      grokModelsRef.current = next;
      setGrokModelCatalogs(next);
    };
    publish({ models: emptyGrokModels, loading: true });
    void window.eco
      .listGrokModels(accountId, threadId)
      .then(models => publish({ models, loading: false }))
      .catch(error => publish({ models: emptyGrokModels, loading: false, error: errorMessage(error) }));
  }, [grokCatalogKey]);

  const refreshAntigravityModels = useCallback((accountId: string, loginGeneration?: string, modelId?: string, force = false) => {
    if (!window.eco?.listAntigravityModels) return;
    const key = JSON.stringify([accountId, loginGeneration, modelId]);
    const cached = antigravityCatalogsRef.current.get(key);
    if (cached?.loading || (!force && cached)) return;

    const publish = (catalog: NonNullable<typeof cached>) => {
      const next = new Map(antigravityCatalogsRef.current).set(key, catalog);
      antigravityCatalogsRef.current = next;
      setAntigravityCatalogs(next);
    };
    const pending = { ...(cached?.catalog ? { catalog: cached.catalog } : {}), loading: true };
    publish(pending);
    void window.eco.listAntigravityModels(accountId, modelId, force)
      .then(catalog => {
        if (antigravityCatalogsRef.current.get(key) !== pending) return;
        publish({ catalog, loading: false });
      })
      .catch(error => {
        if (antigravityCatalogsRef.current.get(key) !== pending) return;
        publish({
          ...(cached?.catalog ? { catalog: cached.catalog } : {}),
          loading: false,
          error: errorMessage(error),
        });
      });
  }, []);

  useEffect(() => window.eco?.onAntigravityModelsRefreshed?.(({ accountId }) => {
    const current = antigravityCatalogsRef.current;
    const next = new Map([...current].filter(([key]) => JSON.parse(key)[0] !== accountId));
    if (next.size === current.size) return;
    antigravityCatalogsRef.current = next;
    setAntigravityCatalogs(next);
  }), []);

  useLayoutEffect(() => {
    selectedThreadIdRef.current = selectedThreadId;
  }, [selectedThreadId]);

  useEffect(() => {
    return () => {
      if (pendingFeedThreadSwitchFrameRef.current !== undefined) {
        window.cancelAnimationFrame(pendingFeedThreadSwitchFrameRef.current);
      }
    };
  }, []);

  useEffect(
    () =>
      subscribeToWindowFocus((focused) => {
        if (!focused || moriOpenRef.current) {
          return;
        }
        const activeThreadId = selectedThreadIdRef.current;
        if (!activeThreadId) {
          return;
        }
        setUnreadThreadIds((current) => {
          if (!current.has(activeThreadId)) {
            return current;
          }
          const next = new Set(current);
          next.delete(activeThreadId);
          window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
          return next;
        });
      }),
    [],
  );

  useEffect(() => {
    void window.eco?.reportThreadViewChanged?.({
      ...(selectedThreadId ? { selectedThreadId } : {}),
      moriOpen,
      ...(moriOpen ? { activeMoriAssistantId } : {}),
      overlayOpen: settingsOpen || schedulingOpen,
    });
  }, [selectedThreadId, moriOpen, activeMoriAssistantId, settingsOpen, schedulingOpen]);

  useEffect(() => {
    const offDismissed = window.eco?.onThreadNotificationDismissed?.((event) => {
      if (event.kind === "completion") {
        setUnreadThreadIds((current) => {
          if (!current.has(event.threadId)) return current;
          const next = new Set(current);
          next.delete(event.threadId);
          window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
          return next;
        });
        return;
      }
      if ((event.kind === "approval" || event.kind === "question") && event.attentionId) {
        sidebarAttentionDismissals.dismissEntry(event.attentionId, event.revision ?? "");
      }
    });
    return () => {
      offDismissed?.();
    };
  }, [sidebarAttentionDismissals.dismissEntry]);

  useEffect(() => {
    if (multiAgentsSubThreadIds.size === 0) return;
    setUnreadThreadIds((current) => {
      let hasSubThread = false;
      for (const threadId of current) {
        if (multiAgentsSubThreadIds.has(threadId)) {
          hasSubThread = true;
          break;
        }
      }
      if (!hasSubThread) return current;
      const next = new Set(current);
      for (const threadId of multiAgentsSubThreadIds) {
        next.delete(threadId);
      }
      window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
      return next;
    });
  }, [multiAgentsSubThreadIds]);

  useEffect(() => {
    if (moriOpen || !document.hasFocus()) return;
    const id = selectedThreadIdRef.current;
    if (!id) return;
    setUnreadThreadIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
      return next;
    });
  }, [moriOpen]);

  useEffect(() => {
    if (!window.eco) {
      setError("Electron preload API is unavailable. Run the desktop app with bun run dev:electron.");
      return undefined;
    }
    const eco = window.eco;

    const initializationPromise = Promise.all([
      eco.getCurrentWorkspace(),
      eco.getHomeProjectPath(),
      eco.listThreads(),
      eco.getModelSettings(),
      eco.getMcpSettings(),
      eco.getWorkflowSettings(),
      eco.getCenterServerSettings(),
      eco.getIntegratedWebSearchSettings(),
      readFirstRun(),
    ]).then(
      ([
        currentWorkspace,
        resolvedHomeProjectPath,
        currentThreads,
        modelSettings,
        mcp,
        workflow,
        centerServer,
        integratedWebSearch,
      ]) => {
        setHomeProjectPath(resolvedHomeProjectPath);
        setWorkspace(currentWorkspace);
        if (currentWorkspace) {
          setSelectedProjectPath(currentWorkspace.path);
          registerImportedProject(currentWorkspace.path, resolvedHomeProjectPath);
        }
        setThreads(currentThreads);
        setSettings(modelSettings);
        setMcpSettings(mcp);
        setWorkflowSettings(workflow);
        applyDefaultHarnessToDraft(workflow);
        setCenterServerSettings(centerServer);
        setIntegratedWebSearchSettings(integratedWebSearch);
      },
    );

    let rendererReadyFrame: number | undefined;
    let rendererReadySecondFrame: number | undefined;
    const notifyRendererReady = () => {
      rendererReadyFrame = window.requestAnimationFrame(() => {
        rendererReadySecondFrame = window.requestAnimationFrame(() => {
          void eco.markRendererReady().catch((error: unknown) => {
            console.error("[eco] failed to reveal native window controls:", error);
          });
        });
      });
    };
    const initializationResult = initializationPromise.then(
      () => true,
      (caught: unknown) => {
        setError(errorMessage(caught));
        console.error("[eco] renderer initialization failed:", caught);
        return false;
      },
    );
    void initializationResult.then(() => notifyRendererReady());

    let threadListRefreshTimer: number | undefined;
    const ensureThreadListed = (threadId: string) => {
      setThreads((current) => {
        if (current.some((thread) => thread.id === threadId)) {
          return current;
        }
        if (threadListRefreshTimer !== undefined) {
          window.clearTimeout(threadListRefreshTimer);
        }
        threadListRefreshTimer = window.setTimeout(() => {
          threadListRefreshTimer = undefined;
          void window.eco!.listThreads().then(setThreads);
        }, 120);
        return current;
      });
    };
    const openPendingNotificationThread = async (requestedThreadId?: string) => {
      const pendingThreadId = await eco.consumePendingThreadOpen();
      const threadId = requestedThreadId?.trim() || pendingThreadId;
      if (!threadId) {
        return;
      }
      const thread = await eco.getThread(threadId);
      if (!thread) {
        return;
      }
      setThreads((current) => {
        const existingIndex = current.findIndex((item) => item.id === thread.id);
        if (existingIndex < 0) {
          return [thread, ...current];
        }
        const next = [...current];
        next[existingIndex] = thread;
        return next;
      });
      setUnreadThreadIds((current) => {
        if (!current.has(thread.id)) {
          return current;
        }
        const next = new Set(current);
        next.delete(thread.id);
        window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
        return next;
      });
      commitSidebarThreadSelection(thread.id);
      applyFeedThreadSelection(thread.id);
      setSelectedProjectPath(thread.workspacePath);
      setSettingsOpen(false);
      setComposerRewindTarget(undefined);
      setCollapsedProjectPaths((current) => {
        if (!current.has(thread.workspacePath)) {
          return current;
        }
        const next = new Set(current);
        next.delete(thread.workspacePath);
        window.localStorage.setItem(collapsedProjectsStorageKey, JSON.stringify([...next]));
        return next;
      });
      setSidebarRevealTarget((current) => ({
        kind: "thread",
        id: thread.id,
        requestId: (current?.requestId ?? 0) + 1,
      }));
    };
    const unsubscribeThreadOpen = window.eco.onThreadOpenRequested((requestedThreadId) => {
      void initializationResult.then((initialized) => {
        if (initialized) {
          openPendingNotificationThread(requestedThreadId);
        }
      });
    });
    void initializationResult.then((initialized) => {
      if (initialized) {
        openPendingNotificationThread();
      }
    });

    const refreshSyncedSettingsFromMain = () => {
      void Promise.all([
        eco.listThreads(),
        eco.getModelSettings(),
        eco.getMcpSettings(),
        eco.getWorkflowSettings(),
        eco.getIntegratedWebSearchSettings?.() ?? Promise.resolve(undefined),
        eco.getImageGenerationSettings?.() ?? Promise.resolve(undefined),
        eco.listAsrProfiles(),
      ])
        .then(([threads, modelSettings, mcp, workflow, integratedWebSearch, imageGeneration, asrSnapshot]) => {
          setThreads(threads);
          setSettings(modelSettings);
          setMcpSettings(mcp);
          setWorkflowSettings(workflow);
          if (integratedWebSearch) setIntegratedWebSearchSettings(integratedWebSearch);
          if (imageGeneration) {
            setImageGenerationSettings(imageGeneration);
          }
          setAsrProfiles(asrSnapshot);
          setAsrSettingsLoadError(undefined);
        })
        .catch((caught: unknown) => {
          console.error("[eco] failed to refresh settings after sync:", caught);
        });
    };

    const clarificationNotifications = createClarificationNotifications({
      refreshPending: refreshPendingClarificationForThread,
      notify: (threadId, toolUseId) => {
        ensureThreadListed(threadId);
        if (multiAgentsSubThreadIdsRef.current.has(threadId)) return;
        reportDesktopNotification(
          eco.showThreadClarificationNotification({
            threadId,
            toolUseId,
            threadSelected: !moriOpenRef.current && selectedThreadIdRef.current === threadId,
          }),
          "clarification",
        );
      },
      onError: (error) => setError(errorMessage(error)),
    });

    const handleThreadEvent: Parameters<typeof eco.onThreadEvent>[0] = (event) => {
      const conversationEvent = readConversationV2SyncEvent(event);
      if (conversationEvent) {
        const threadId = conversationEvent.conversationId;
        clarificationNotifications.handleSyncEffect(threadId, conversationEvent.effect.effect);
        if (threadId !== selectedThreadIdRef.current) return;
        const existing = conversationV2ByThreadRef.current[threadId];
        if (!existing || existing.storeEpoch !== conversationEvent.storeEpoch) {
          if (threadId === selectedThreadIdRef.current) {
            bufferConversationV2Event(threadId, conversationEvent.effect);
          }
          return;
        }
        if (conversationV2LoadingThreadsRef.current.has(threadId)) {
          bufferConversationV2Event(threadId, conversationEvent.effect);
          return;
        }
        if (existing.feedWindow?.mode === "history") return;
        if (
          conversationEvent.effect.seq <= existing.appliedSeq &&
          !existing.effectHashes.has(conversationEvent.effect.seq)
        ) {
          const verificationKey = `${threadId}:${conversationEvent.storeEpoch}:${conversationEvent.effect.seq}`;
          if (!conversationV2DuplicateVerificationInFlightRef.current.has(verificationKey)) {
            conversationV2DuplicateVerificationInFlightRef.current.add(verificationKey);
            void verifyConversationV2DuplicateEffect(threadId, existing, conversationEvent.effect)
              .catch((error: unknown) => {
                console.warn("[eco] conversation V2 duplicate effect verification failed:", error);
                queueConversationV2Recovery(threadId);
              })
              .finally(() => {
                conversationV2DuplicateVerificationInFlightRef.current.delete(verificationKey);
              });
          }
          return;
        }
        const pending = conversationV2LiveEffectsRef.current.get(threadId) ?? [];
        const duplicatePending = pending.find((effect) => effect.seq === conversationEvent.effect.seq);
        if (duplicatePending) {
          // React is intentionally behind the imperative cursor while the
          // 200ms batch is waiting. Treat a repeated IPC notification for a
          // queued sequence as idempotent instead of misclassifying it as a
          // gap and starting recovery.
          if (duplicatePending.effectHash === conversationEvent.effect.effectHash) {
            return;
          }
          console.warn("[eco] conversation V2 pending effect conflict:", conversationEvent.effect.seq);
          if (threadId === selectedThreadIdRef.current) {
            bufferConversationV2Event(threadId, conversationEvent.effect);
          }
          return;
        }
        const lastSeq = pending.length > 0 ? pending[pending.length - 1]!.seq : existing.appliedSeq;
        if (conversationEvent.effect.seq !== lastSeq + 1) {
          // A gap/conflict is recoverable by an authoritative bootstrap and
          // range sync. Flush the already queued contiguous prefix first so
          // the recovery starts from the newest durable cursor we have.
          if (pending.length > 0) {
            conversationV2LiveEffectsRef.current.set(threadId, pending);
            scheduleConversationV2LiveFlush(threadId);
          }
          console.warn("[eco] conversation V2 live effect sequence deferred:", {
            expected: lastSeq + 1,
            received: conversationEvent.effect.seq,
          });
          if (threadId === selectedThreadIdRef.current) {
            bufferConversationV2Event(threadId, conversationEvent.effect);
          }
          return;
        }
        if (!appendFeedEffect(pending, conversationEvent.effect)) {
          bufferConversationV2Event(threadId, conversationEvent.effect);
          return;
        }
        conversationV2LiveEffectsRef.current.set(threadId, pending);
        scheduleConversationV2LiveFlush(
          threadId,
          isConversationV2InteractionEffect(conversationEvent.effect.effect),
        );
        return;
      }
      if (!isThreadLiveEvent(event)) {
        return;
      }
      clarificationNotifications.handleLiveEvent(event);
      // The tool-writing fact is the only thing that changes the Feed's request spans without
      // producing events of its own: the model is writing a call's arguments, and nothing else
      // happens on the wire until they are complete. Fetch the derived spans when *it* arrives
      // (and when the call's row lands, or the turn ends, which clear it again) instead of
      // waiting for the next event-driven refresh that this window never produces.
      if (TOOL_WRITING_REFRESH_LIVE_TYPES.has(event.type)) {
        refreshConversationV2ProjectionExtras(event.threadId, { force: true });
      }
      // Main emits settings.updated with threadId "settings" after config pull/push
      // and local settings saves. Ignoring it left the renderer on stale React state
      // while the toast said pull succeeded — disk was updated, UI was not.
      if (event.threadId === "settings" || event.type === "settings.updated") {
        refreshSyncedSettingsFromMain();
        return;
      }

      if (event.type === "thread.deleted") {
        clearThreadClientState(event.threadId);
        conversationV2PendingEventsRef.current.delete(event.threadId);
        conversationV2LiveEffectsRef.current.delete(event.threadId);
        conversationV2ProjectionExtrasNextAllowedRef.current.delete(event.threadId);
        conversationV2ProjectionExtrasPendingRef.current.delete(event.threadId);
        const liveTimer = conversationV2LiveFlushTimersRef.current.get(event.threadId);
        if (liveTimer !== undefined) {
          window.clearTimeout(liveTimer);
          conversationV2LiveFlushTimersRef.current.delete(event.threadId);
        }
        conversationV2PendingOverflowRef.current.delete(event.threadId);
        conversationV2LoadGenerationRef.current.delete(event.threadId);
        conversationV2RecoveryRequestsRef.current.delete(event.threadId);
        conversationV2RecoveryInFlightRef.current.delete(event.threadId);
        conversationV2LoadingThreadsRef.current.delete(event.threadId);
        setConversationV2ByThread((current) => removeRecordKey(current, event.threadId));
        setTitleGeneratingThreadIds((current) => {
          if (!current.has(event.threadId)) {
            return current;
          }
          const next = new Set(current);
          next.delete(event.threadId);
          return next;
        });
        return;
      }
      ensureThreadListed(event.threadId);

      if (
        event.type === "thread.failed" ||
        event.type === "thread.execution_failed" ||
        event.type === "thread.cancelled" ||
        event.type === "thread.idle" ||
        event.type === "thread.blocked" ||
        event.type === "thread.unstarted_turn_discarded"
      ) {
      }

      if (event.type === "thread.unstarted_turn_discarded") {
        if (event.threadId === selectedThreadIdRef.current && event.composerRestore) {
          updateComposerDraftSnapshot(`thread:${event.threadId}`, {
            prompt: event.composerRestore.prompt,
            attachments: fromPromptImageAttachments(event.composerRestore.attachments ?? []),
          });
          setPrompt(event.composerRestore.prompt);
          setComposerAttachments(fromPromptImageAttachments(event.composerRestore.attachments ?? []));
          setComposerRewindTarget(undefined);
          setError(event.message);
        } else if (event.composerRestore) {
          updateComposerDraftSnapshot(`thread:${event.threadId}`, {
            prompt: event.composerRestore.prompt,
            attachments: fromPromptImageAttachments(event.composerRestore.attachments ?? []),
          });
        }
      }

      if (event.pendingContextHandoff !== undefined) {
        const nextPending = event.pendingContextHandoff ?? undefined;
        setThreads((current) =>
          current.map((thread) => {
            if (thread.id !== event.threadId) {
              return thread;
            }
            if (!nextPending) {
              if (!thread.pendingContextHandoff) return thread;
              const { pendingContextHandoff: _cleared, ...rest } = thread;
              return rest;
            }
            return { ...thread, pendingContextHandoff: nextPending };
          }),
        );
      }

      if (event.threadPrompt !== undefined) {
        const threadPrompt = event.threadPrompt;
        setThreads((current) =>
          current.map((thread) =>
            thread.id === event.threadId
              ? { ...thread, prompt: threadPrompt, updatedAt: new Date().toISOString() }
              : thread,
          ),
        );
      }

      if (event.titleGenerating !== undefined) {
        const step = event.codexTitleStep;
        if (step !== undefined) {
          setThreads(current => current.map(thread => thread.id === event.threadId
            ? { ...thread, codexTitleStep: step } : thread));
        }
        setTitleGeneratingThreadIds((current) => {
          const already = current.has(event.threadId);
          if (Boolean(event.titleGenerating) === already) {
            return current;
          }
          const next = new Set(current);
          if (event.titleGenerating) {
            next.add(event.threadId);
          } else {
            next.delete(event.threadId);
          }
          return next;
        });
      }

      if (event.title) {
        setThreads((current) => {
          const target = current.find((thread) => thread.id === event.threadId);
          if (!target || target.title === event.title) {
            return current;
          }
          return current.map((thread) =>
            thread.id === event.threadId ? { ...thread, title: event.title ?? thread.title } : thread,
          );
        });
        if (event.type === "thread.title_updated" || event.type === "thread.title_delta") {
          return;
        }
      }

      if (event.type === "thread.title_failed" && event.threadId === selectedThreadIdRef.current) {
        showAppMessageErrorRef.current(t("thread.titleGenerationFailed"));
        return;
      }

      if (event.type === "thread.todos_updated") {
        return;
      }

      if (typeof event.followUpQueuePaused === "boolean") {
        followUpQueuePauseRevisionRef.current[event.threadId] =
          (followUpQueuePauseRevisionRef.current[event.threadId] ?? 0) + 1;
      }

      if (shouldUpdateThreadSummaryFromLiveEvent(event.type)) {
        setThreads((current) =>
          current.map((thread) => {
            if (thread.id !== event.threadId) {
              return thread;
            }
            const { cancelling: _previousCancelling, ...rest } = thread;
            const cancelling = nextThreadCancelling(event, thread);
            return {
              ...rest,
              message: resolveThreadMessageFromLiveEvent(event.type, event.message),
              status: statusFromLiveEvent(event.type, thread.status),
              updatedAt: new Date().toISOString(),
              ...(cancelling ? { cancelling: true } : {}),
              ...(typeof event.followUpQueuePaused === "boolean"
                ? { followUpQueuePaused: event.followUpQueuePaused }
                : {}),
            };
          }),
        );
      } else if (typeof event.followUpQueuePaused === "boolean") {
        const followUpQueuePaused = event.followUpQueuePaused;
        setThreads((current) =>
          current.map((thread) =>
            thread.id === event.threadId
              ? {
                  ...thread,
                  followUpQueuePaused,
                  updatedAt: new Date().toISOString(),
                }
              : thread,
          ),
        );
      }

      const isMultiAgentsSubThread = multiAgentsSubThreadIdsRef.current.has(event.threadId);
      if (
        !isMultiAgentsSubThread &&
        (event.type === "plan_approval.requested" || event.type === "thread.plan_cleared")
      ) {
        revealSidebarAttention(`plan:${event.threadId}`);
      }
      if (event.type === "thread.plan_cleared") {
        const promoted = promotePendingPlanForThread(event.threadId);
        clearPendingPlanForThread(event.threadId);
        if (!promoted) {
          void fetchApprovedPlanForThread(event.threadId);
        }
      } else if (event.type === "thread.completed") {
        clearPendingPlanForThread(event.threadId);
        if (!isMultiAgentsSubThread) {
          revealSidebarAttention(`completed:${event.threadId}`);
          const activelyViewed = isThreadActivelyViewed(
            moriOpenRef.current ? undefined : selectedThreadIdRef.current,
            event.threadId,
            document.hasFocus(),
          );
          if (!activelyViewed) {
            setUnreadThreadIds((current) => {
              if (current.has(event.threadId)) {
                return current;
              }
              const next = new Set(current);
              next.add(event.threadId);
              window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
              return next;
            });
          }
          // Main process re-checks app preferences + OS permission before calling Electron Notification.
          reportDesktopNotification(
            window.eco!.showThreadCompletionNotification({
              threadId: event.threadId,
              threadSelected: !moriOpenRef.current && selectedThreadIdRef.current === event.threadId,
            }),
            "task completion",
          );
        }
      }

      if (event.plan && event.threadId) {
        upsertPendingPlanForThread(event.threadId, {
          threadId: event.threadId,
          userPrompt: event.plan.userPrompt,
          analysis: event.plan.analysis,
          plan: event.plan.plan,
          workspacePath: "",
          worktreePath: "",
          ...(event.plan.planFilePath ? { planFilePath: event.plan.planFilePath } : {}),
        });
      }

      if (event.runtimeConfig) {
        const runtimeConfig = event.runtimeConfig;
        setThreads((current) =>
          current.map((thread) => (thread.id === event.threadId ? { ...thread, runtimeConfig } : thread)),
        );
      }

      if (event.type === "acp.available_commands" && Array.isArray(event.acpAvailableCommands)) {
        const commands = event.acpAvailableCommands;
        setAcpAvailableCommandsByThread((current) => ({
          ...current,
          [event.threadId]: commands,
        }));
      }

      if (event.externalSessionId) {
        const externalSessionId = event.externalSessionId;
        setThreads((current) => {
          const target = current.find((thread) => thread.id === event.threadId);
          if (!target || target.externalSessionId === externalSessionId) {
            return current;
          }
          return current.map((thread) =>
            thread.id === event.threadId ? { ...thread, externalSessionId } : thread,
          );
        });
      }

      if (event.type === "bash_approval.requested" && event.bashApproval) {
        enqueuePendingBashApprovalForThread(event.threadId, event.bashApproval);
      }

      if (event.type === "plan_approval.requested" && event.plan) {
        upsertPendingPlanForThread(event.threadId, {
          threadId: event.threadId,
          userPrompt: event.plan.userPrompt,
          analysis: event.plan.analysis,
          plan: event.plan.plan,
          workspacePath: "",
          worktreePath: "",
          ...(event.plan.planFilePath ? { planFilePath: event.plan.planFilePath } : {}),
        });
      }

      const approvalNotificationKind =
        event.type === "plan_approval.requested"
          ? "plan"
          : event.type === "bash_approval.requested"
            ? "bash"
            : undefined;
      if (approvalNotificationKind && !isMultiAgentsSubThread) {
        reportDesktopNotification(
          window.eco!.showThreadApprovalNotification({
            threadId: event.threadId,
            kind: approvalNotificationKind,
            threadSelected: !moriOpenRef.current && selectedThreadIdRef.current === event.threadId,
          }),
          `${approvalNotificationKind} approval`,
        );
      }

      if (event.followUp) {
        const hasQueuedFollowUps = event.hasQueuedFollowUps;
        if (typeof hasQueuedFollowUps === "boolean") {
          setThreads((current) =>
            current.map((thread) =>
              thread.id === event.threadId && Boolean(thread.hasQueuedFollowUps) !== hasQueuedFollowUps
                ? { ...thread, hasQueuedFollowUps }
                : thread,
            ),
          );
        }
        setFollowUpsByThread((current) => ({
          ...current,
          [event.threadId]: mergeThreadFollowUp(current[event.threadId] ?? [], event.followUp!),
        }));
        if (
          event.type === "thread.follow_up.escalated" &&
          typeof window.eco?.listThreadFollowUps === "function"
        ) {
          void window.eco.listThreadFollowUps(event.threadId).then((result) => {
            setFollowUpsByThread((current) => ({
              ...current,
              [event.threadId]: mergeThreadFollowUps(current[event.threadId] ?? [], result.followUps),
            }));
          });
        }
      }

      if (event.type.startsWith("bash_approval.")) {
        setThreads((current) =>
          current.map((thread) => {
            if (thread.id !== event.threadId) {
              return thread;
            }
            const status = event.type === "bash_approval.requested" ? "running" : thread.status;
            return {
              ...thread,
              message: persistThreadSummaryMessage(status, thread.message),
              status,
              updatedAt: new Date().toISOString(),
            };
          }),
        );
      }
      if (event.type.startsWith("plan_approval.")) {
        setThreads((current) =>
          current.map((thread) => {
            if (thread.id !== event.threadId) {
              return thread;
            }
            const status = event.type === "plan_approval.requested" ? "awaiting_plan" : thread.status;
            return {
              ...thread,
              message: persistThreadSummaryMessage(status, thread.message),
              status,
              updatedAt: new Date().toISOString(),
            };
          }),
        );
      }
      if (shouldClearPendingBashApproval(event.type)) {
        if (isPerItemBashApprovalClearingEvent(event.type)) {
          if (event.bashApproval?.toolUseId) {
            clearPendingBashApprovalForThread(event.threadId, event.bashApproval.toolUseId);
          } else {
            void fetchPendingBashApprovalsForThread(event.threadId);
          }
        } else {
          clearPendingBashApprovalForThread(event.threadId);
        }
      }
      if (shouldClearPendingPlanApproval(event.type)) {
        clearPendingPlanForThread(event.threadId);
      }
      if (event.type === "plan_approval.approved") {
        if (event.planApproval) {
          rememberPlanApprovalForThread(event.threadId, event.planApproval);
        }
      }

      if (
        (event.type === "thread.awaiting_plan" ||
          event.type === "thread.execution_failed" ||
          event.type === "plan_approval.requested") &&
        !event.plan &&
        window.eco
      ) {
        void window.eco.getPendingPlan(event.threadId).then((plan) => {
          if (plan) {
            upsertPendingPlanForThread(event.threadId, plan);
          }
        });
      }
    };
    const unsubscribe = window.eco.onThreadEvent((event) => {
      if (
        isThreadLiveEvent(event) &&
        [
          "thread.completed",
          "thread.failed",
          "thread.idle",
          "thread.stopped",
          "thread.cancelled",
          "thread.blocked",
        ].includes(event.type)
      ) {
        handleThreadEvent(event);
      } else {
        startTransition(() => handleThreadEvent(event));
      }
    });
    return () => {
      if (rendererReadyFrame !== undefined) {
        window.cancelAnimationFrame(rendererReadyFrame);
      }
      if (rendererReadySecondFrame !== undefined) {
        window.cancelAnimationFrame(rendererReadySecondFrame);
      }
      if (threadListRefreshTimer !== undefined) {
        window.clearTimeout(threadListRefreshTimer);
      }
      for (const frame of conversationV2RenderFramesRef.current.values()) {
        window.cancelAnimationFrame(frame);
      }
      conversationV2RenderFramesRef.current.clear();
      conversationV2RenderPendingRef.current.clear();
      conversationV2RenderUrgentRef.current.clear();
      for (const timer of conversationV2LiveFlushTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      conversationV2LiveFlushTimersRef.current.clear();
      conversationV2LiveEffectsRef.current.clear();
      conversationV2ProjectionExtrasNextAllowedRef.current.clear();
      conversationV2ProjectionExtrasPendingRef.current.clear();
      unsubscribe();
      unsubscribeThreadOpen();
    };
  }, [revealSidebarAttention]);

  useEffect(() => {
    if (conversationV2RecoveryVersion === 0) {
      return;
    }
    const requestedThreadIds = [...conversationV2RecoveryRequestsRef.current];
    conversationV2RecoveryRequestsRef.current.clear();
    for (const threadId of requestedThreadIds) {
      if (
        threadId !== selectedThreadIdRef.current ||
        conversationV2RecoveryInFlightRef.current.has(threadId) ||
        conversationV2LoadingThreadsRef.current.has(threadId)
      ) {
        continue;
      }
      conversationV2RecoveryInFlightRef.current.add(threadId);
      conversationV2LoadingThreadsRef.current.add(threadId);
      const loadGeneration = nextConversationV2LoadGeneration(threadId);
      let installed = false;
      let retryAfterLoad = false;
      const isCurrent = () => selectedThreadIdRef.current === threadId &&
        conversationV2LoadGenerationRef.current.get(threadId) === loadGeneration;
      void loadConversationV2RendererState(threadId, isCurrent)
        .then((recovered) => {
          if (
            !recovered ||
            selectedThreadIdRef.current !== threadId ||
            conversationV2LoadGenerationRef.current.get(threadId) !== loadGeneration
          ) {
            return;
          }
          installed = true;
          retryAfterLoad = mergeConversationV2LoadedState(threadId, recovered);
        })
        .catch((recoveryError) => {
          console.warn("[eco] conversation V2 renderer recovery failed:", recoveryError);
        })
        .finally(() => {
          if (!isCurrent()) return;
          conversationV2LoadingThreadsRef.current.delete(threadId);
          conversationV2RecoveryInFlightRef.current.delete(threadId);
          if (
            installed &&
            (retryAfterLoad ||
              (conversationV2PendingEventsRef.current.get(threadId)?.length ?? 0) > 0 ||
              conversationV2PendingOverflowRef.current.has(threadId))
          ) {
            queueConversationV2Recovery(threadId);
          }
        });
    }
  }, [conversationV2RecoveryVersion]);

  useEffect(() => {
    if (!selectedThreadId || !window.eco) {
      return;
    }

    let cancelled = false;

    if (
      typeof window.eco.conversationV2Bootstrap === "function" &&
      !conversationV2LoadingThreadsRef.current.has(selectedThreadId)
    ) {
      conversationV2LoadingThreadsRef.current.add(selectedThreadId);
      const loadGeneration = nextConversationV2LoadGeneration(selectedThreadId);
      let installed = false;
      let retryAfterLoad = false;
      const isCurrent = () => !cancelled && selectedThreadIdRef.current === selectedThreadId &&
        conversationV2LoadGenerationRef.current.get(selectedThreadId) === loadGeneration;
      void loadConversationV2RendererState(selectedThreadId, isCurrent)
        .then((state) => {
          if (
            cancelled ||
            !state ||
            conversationV2LoadGenerationRef.current.get(selectedThreadId) !== loadGeneration
          ) {
            return;
          }
          installed = true;
          retryAfterLoad = mergeConversationV2LoadedState(selectedThreadId, state);
          setFeedProjectionSettledByThread((current) =>
            current[selectedThreadId] === true ? current : { ...current, [selectedThreadId]: true },
          );
        })
        .catch((error) => {
          if (!isCurrent()) return;
          // V2 is the durable renderer boundary. A missing/incompatible stream is
          // surfaced as an explicit failure; it must not silently revive the legacy
          // projection as a page correctness source.
          setFeedProjectionSettledByThread((current) =>
            current[selectedThreadId] === true ? current : { ...current, [selectedThreadId]: true },
          );
          // A thread row can outlive its V2 stream after an interrupted
          // migration or an older cleanup run. It cannot be reopened, so
          // remove the stale sidebar entry instead of leaving the user stuck
          // on a permanently failing conversation.
          const message = errorMessage(error);
          const errorCode =
            typeof error === "object" && error !== null && "code" in error
              ? String((error as { code?: unknown }).code ?? "")
              : "";
          if (
            errorCode === "conversation_not_found" ||
            message.includes("Conversation V2 conversation was not found")
          ) {
            clearThreadClientState(selectedThreadId);
            setError(undefined);
          } else {
            setError(message);
          }
          console.error("[eco] conversation V2 renderer bootstrap unavailable:", error);
        })
        .finally(() => {
          if (!isCurrent()) return;
          conversationV2LoadingThreadsRef.current.delete(selectedThreadId);
          if (
            installed &&
            (retryAfterLoad ||
              (conversationV2PendingEventsRef.current.get(selectedThreadId)?.length ?? 0) > 0 ||
              conversationV2PendingOverflowRef.current.has(selectedThreadId))
          ) {
            queueConversationV2Recovery(selectedThreadId);
          }
        });
    }

    // Do not hydrate the V2 Feed from the legacy projection, subagent-session
    // snapshot, or metrics RPCs. Those values are either derived from the V2
    // state above or intentionally absent until their V2 read model lands.

    if (window.eco) {
      void Promise.all([
        window.eco.getPendingPlan(selectedThreadId),
        typeof window.eco.getApprovedPlan === "function"
          ? window.eco.getApprovedPlan(selectedThreadId)
          : Promise.resolve(undefined),
      ]).then(([plan, approvedPlan]) => {
        if (cancelled) {
          return;
        }
        if (plan) {
          upsertPendingPlanForThread(selectedThreadId, plan);
        } else {
          clearPendingPlanForThread(selectedThreadId);
          if (approvedPlan) {
            rememberApprovedPlanForThread(selectedThreadId, approvedPlan);
          } else {
            clearApprovedPlanForThread(selectedThreadId);
          }
        }
      });
      void window.eco.getPendingClarification(selectedThreadId).then((clarification) => {
        if (cancelled) {
          return;
        }
        if (clarification) {
          upsertPendingClarificationForThread(selectedThreadId, clarification);
        } else {
          clearPendingClarificationForThread(selectedThreadId);
        }
      });
      if (
        typeof window.eco.listPendingBashApprovals === "function" ||
        typeof window.eco.getPendingBashApproval === "function"
      ) {
        void loadPendingBashApprovalsForThread(selectedThreadId).then((approvals) => {
          if (cancelled) {
            return;
          }
          replacePendingBashApprovalsForThread(selectedThreadId, approvals);
        });
      }
      if (typeof window.eco.listThreadFollowUps === "function") {
        void window.eco.listThreadFollowUps(selectedThreadId).then((result) => {
          if (cancelled) {
            return;
          }
          setFollowUpsByThread((current) => {
            const existing = current[selectedThreadId];
            if (result.followUps.length === 0 && (!existing || existing.length === 0)) {
              return current;
            }
            return {
              ...current,
              [selectedThreadId]: mergeThreadFollowUps(existing ?? [], result.followUps),
            };
          });
        });
      }
    }

    return () => {
      cancelled = true;
    };
  }, [selectedThreadId]);

  useEffect(() => {
    const api = window.eco;
    if (!selectedThreadId || !api || typeof api.conversationV2Head !== "function") {
      return;
    }
    let cancelled = false;
    const checkHead = () => {
      const threadId = selectedThreadIdRef.current;
      if (cancelled || !threadId || conversationV2LoadingThreadsRef.current.has(threadId)) {
        return;
      }
      const local = conversationV2ByThreadRef.current[threadId];
      if (!local || local.feedWindow?.mode === "history") return;
      void api
        .conversationV2Head(threadId)
        .then((head) => {
          if (cancelled || selectedThreadIdRef.current !== threadId) return;
          if (
            head.conversationId !== threadId ||
            head.storeEpoch !== local.storeEpoch ||
            head.lastSeq < local.appliedSeq ||
            head.lastSeq > local.appliedSeq
          ) {
            queueConversationV2Recovery(threadId);
          }
        })
        .catch((error) => {
          console.debug("[eco] conversation V2 renderer head check failed:", error);
        });
    };
    const interval = window.setInterval(checkHead, 10_000);
    const unsubscribeFocus = subscribeToWindowFocus((focused) => {
      if (focused) checkHead();
    });
    checkHead();
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      unsubscribeFocus();
    };
  }, [selectedThreadId, queueConversationV2Recovery]);

  const evictInactiveThreadProjectionCaches = useCallback(
    (threadId: string) => {
      activityFeedRevealedThreadIdsRef.current.delete(threadId);
      conversationV2ByThreadRef.current = removeRecordKeys(conversationV2ByThreadRef.current, [threadId]);
      const frame = conversationV2RenderFramesRef.current.get(threadId);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      conversationV2RenderFramesRef.current.delete(threadId);
      conversationV2RenderPendingRef.current.delete(threadId);
      conversationV2RenderUrgentRef.current.delete(threadId);
      const timer = conversationV2LiveFlushTimersRef.current.get(threadId);
      if (timer !== undefined) window.clearTimeout(timer);
      conversationV2LiveFlushTimersRef.current.delete(threadId);
      conversationV2LiveEffectsRef.current.delete(threadId);
      conversationV2ProjectionExtrasInFlightRef.current.delete(threadId);
      conversationV2ProjectionExtrasPendingRef.current.delete(threadId);
      conversationV2ProjectionExtrasNextAllowedRef.current.delete(threadId);
      conversationV2PendingEventsRef.current.delete(threadId);
      conversationV2PendingOverflowRef.current.delete(threadId);
      conversationV2LoadGenerationRef.current.delete(threadId);
      conversationV2RecoveryRequestsRef.current.delete(threadId);
      conversationV2RecoveryInFlightRef.current.delete(threadId);
      conversationV2LoadingThreadsRef.current.delete(threadId);
      setConversationV2ByThread((current) => removeRecordKeys(current, [threadId]));
      setFeedProjectionSettledByThread((current) => removeRecordKeys(current, [threadId]));
      setTtsArtifactsByThread((current) => removeRecordKeys(current, [threadId]));
      setImageArtifactsByThread((current) => removeRecordKeys(current, [threadId]));
      setImageDisplayArtifactsByThread((current) => removeRecordKeys(current, [threadId]));
      setHtmlHostArtifactsByThread((current) => removeRecordKeys(current, [threadId]));
    },
    [],
  );

  const [feedWindowLoading, setFeedWindowLoading] = useState(false);
  const feedReadingAnchorRef = useRef<{threadId:string;anchor:FeedReadingAnchor} | undefined>(undefined);
  const feedPrefetchedPageRef = useRef<{direction:"older" | "newer";state:ConversationV2RendererState} | undefined>(undefined);
  const feedFollowLatestRef = useRef(false);
  const feedScrollIntentRef = useRef<"older" | "newer" | undefined>(undefined);
  const navigateFeedWindow = useCallback(async (request: ConversationFeedWindowRequest, direction: "older" | "newer" | "latest" = "latest") => {
    const threadId = request.conversationId;
    if (selectedThreadIdRef.current !== threadId || conversationV2LoadingThreadsRef.current.has(threadId)) return;
    if (direction !== "latest") {
      // Publish the detached state before the paged snapshot can render. The
      // virtualizer otherwise sees one commit with userDetached=false and its
      // end-anchor effect moves the reader to the newly expanded bottom.
      flushSync(() => {
        userDetachedFromBottomRef.current = true;
        forceActivityFeedScrollUntilRef.current = 0;
        setActivityFeedDetachedAnchor(true);
      });
    }
    if (feedPrefetchedPageRef.current?.direction !== direction) feedPrefetchedPageRef.current = undefined;
    const generation = nextConversationV2LoadGeneration(threadId);
    const isCurrent = () => selectedThreadIdRef.current === threadId &&
      conversationV2LoadGenerationRef.current.get(threadId) === generation;
    conversationV2LoadingThreadsRef.current.add(threadId);
    window.eco?.conversationV2FeedSubscribe(direction === "older" ? undefined : threadId);
    feedScrollIntentRef.current = undefined;
    const timer = conversationV2LiveFlushTimersRef.current.get(threadId);
    if (timer !== undefined) window.clearTimeout(timer);
    conversationV2LiveFlushTimersRef.current.delete(threadId);
    conversationV2LiveEffectsRef.current.delete(threadId);
    const frame = conversationV2RenderFramesRef.current.get(threadId);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    conversationV2RenderFramesRef.current.delete(threadId);
    conversationV2RenderPendingRef.current.delete(threadId);
    const loadingIndicator = window.setTimeout(() => { if (isCurrent()) setFeedWindowLoading(true); },250);
    try {
      const cached = feedPrefetchedPageRef.current;
      const currentBeforeLoad = conversationV2ByThreadRef.current[threadId];
      const reusable = direction !== "older" && cached && cached.direction === direction && cached.state.conversationId === threadId &&
        cached.state.storeEpoch === currentBeforeLoad?.storeEpoch && cached.state.historyRevision === currentBeforeLoad.historyRevision;
      const state = reusable
        ? cached.state.feedWindow?.mode === "latest"
          ? await loadConversationV2ProjectionUpdate(cached.state,window.eco!,()=>cached.state,isCurrent)
          : cached.state
        : await loadConversationV2RendererState(threadId, isCurrent, request);
      if (!isCurrent()) return;
      const effects = state.feedWindow?.mode === "latest"
        ? (conversationV2PendingEventsRef.current.get(threadId) ?? []).filter(effect => effect.seq > state.appliedSeq)
        : [];
      const page = effects.length ? applyConversationV2Effects(state, effects) : state;
      const current = conversationV2ByThreadRef.current[threadId];
      // While reading upward the bounded range must be allowed to move toward
      // the newly fetched page. Protecting a late-rendered row from a regrouped
      // turn can otherwise keep the resident range pinned to the same end and
      // make additional pages load invisibly. The reading anchor restores the
      // actual viewport after the merge; keep protection for reverse/downward
      // paging where the reader's old end must stay in place.
      const protectedKeys = direction !== "latest" && activityMessagesRef.current
        ? captureFeedVisibleEntityKeys(activityMessagesRef.current) : undefined;
      const next = direction !== "latest" && current ? mergeTimelineFeedWindow(current,page,direction,protectedKeys) : page;
      const pageConsumed = [...page.messages.keys()].every(id=>next.messages.has(id)) && [...page.tools.keys()].every(id=>next.tools.has(id));
      feedPrefetchedPageRef.current = direction === "newer" && !pageConsumed ? {direction,state:page} : undefined;
      if (direction !== "latest" && current && current.feedWindow?.olderFeedCursor === next.feedWindow?.olderFeedCursor &&
        current.feedWindow?.newerFeedCursor === next.feedWindow?.newerFeedCursor && current.appliedSeq === next.appliedSeq) {
        // A protected viewport can make a prefetched page contribute no resident
        // rows. Do not keep reusing that same page forever: discard the cache so
        // the next wheel requests the cursor beyond it.
        if (reusable) feedPrefetchedPageRef.current = undefined;
        window.eco?.conversationV2FeedSubscribe(current.feedWindow?.mode === "history" ? undefined : threadId);
        return;
      }
      const anchor = direction !== "latest" && activityMessagesRef.current ? captureFeedReadingAnchor(activityMessagesRef.current) : undefined;
      feedReadingAnchorRef.current = anchor ? {threadId,anchor} : undefined;
      feedFollowLatestRef.current = direction === "latest";
      userDetachedFromBottomRef.current = direction !== "latest";
      forceActivityFeedScrollUntilRef.current = 0;
      setActivityFeedDetachedAnchor(direction !== "latest");
      window.eco?.conversationV2FeedSubscribe(next.feedWindow?.mode === "history" ? undefined : threadId);
      conversationV2ByThreadRef.current = { [threadId]: next };
      setConversationV2ByThread({ [threadId]: next });
      conversationV2PendingEventsRef.current.delete(threadId);
      if (conversationV2PendingOverflowRef.current.delete(threadId)) queueConversationV2Recovery(threadId);
    } catch (error) {
      if (isCurrent()) {
        const previous = conversationV2ByThreadRef.current[threadId];
        window.eco?.conversationV2FeedSubscribe(previous?.feedWindow?.mode === "history" ? undefined : threadId);
        setError(errorMessage(error)); throw error;
      }
    } finally {
      window.clearTimeout(loadingIndicator);
      if (isCurrent()) {
        conversationV2LoadingThreadsRef.current.delete(threadId);
        setFeedWindowLoading(false);
      }
    }
  }, [nextConversationV2LoadGeneration]);

  useLayoutEffect(() => {
    setFeedWindowLoading(false);
    feedReadingAnchorRef.current = undefined;
    feedPrefetchedPageRef.current = undefined;
    feedFollowLatestRef.current = false;
    feedScrollIntentRef.current = undefined;
    window.eco?.conversationV2FeedSubscribe(selectedThreadId);
    return () => {
      feedPrefetchedPageRef.current = undefined;
      window.eco?.conversationV2FeedSubscribe(undefined);
      if (selectedThreadId) evictInactiveThreadProjectionCaches(selectedThreadId);
    };
  }, [selectedThreadId, evictInactiveThreadProjectionCaches]);

  useEffect(() => {
    const saved = window.localStorage.getItem(recentProjectsStorageKey);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved) as Array<RecentProject & { lastUsedAt?: string; importedAt?: string }>;
      if (Array.isArray(parsed)) {
        setRecentProjects(
          parsed.map((project) => ({
            path: project.path,
            name: project.name,
            importedAt: project.importedAt ?? project.lastUsedAt ?? new Date(0).toISOString(),
          })),
        );
      }
    } catch {
      window.localStorage.removeItem(recentProjectsStorageKey);
    }
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem(customProjectNamesStorageKey);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved) as unknown;
      if (isRecordValue(parsed)) {
        const next: Record<string, string> = {};
        for (const [path, name] of Object.entries(parsed)) {
          if (typeof name === "string") {
            next[path] = name;
          }
        }
        setCustomProjectNames(next);
      }
    } catch {
      window.localStorage.removeItem(customProjectNamesStorageKey);
    }
  }, []);

  function setCustomProjectName(projectPath: string, name: string | undefined) {
    const trimmed = name?.trim();
    setCustomProjectNames((current) => {
      const next = { ...current };
      if (!trimmed) {
        delete next[projectPath];
      } else {
        next[projectPath] = trimmed;
      }
      window.localStorage.setItem(customProjectNamesStorageKey, JSON.stringify(next));
      return next;
    });
    // A Chinese name is stored together with its pinyin spelling, so the project
    // stays searchable as "huihua" after the rename. Dropping the entry here lets
    // the search-term effect regenerate it for the new name.
    setCustomProjectSearchTerms((current) => {
      if (!current[projectPath]) {
        return current;
      }
      const next = { ...current };
      delete next[projectPath];
      window.localStorage.setItem(customProjectSearchTermsStorageKey, JSON.stringify(next));
      return next;
    });
  }

  useEffect(() => {
    const saved = window.localStorage.getItem(projectOrderStorageKey);
    if (!saved) {
      return;
    }
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        setProjectOrder(parsed);
        projectOrderInitializedRef.current = true;
      }
    } catch {
      window.localStorage.removeItem(projectOrderStorageKey);
    }
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem(pinnedProjectsStorageKey);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        setPinnedProjectPaths(new Set(parsed));
      }
    } catch {
      window.localStorage.removeItem(pinnedProjectsStorageKey);
    }
  }, []);

  useEffect(() => {
    const api = window.eco;
    if (!api) return;
    let disposed = false;
    const apply = (state: ThreadSidebarState) => {
      setPinnedThreadIds(new Set(state.pinned));
      setArchivedThreadIds(new Set(state.archived));
    };
    const unsubscribe = api.onThreadSidebarChanged(({ state, changedThreadId, location }) => {
      apply(state);
      if (changedThreadId && location) {
        setThreads(current => current.map(thread => thread.id === changedThreadId &&
          thread.workLocation?.worktree?.id === location.worktree?.id ? { ...thread, workLocation: location } : thread));
      }
    });
    void (async () => {
      const saved = window.localStorage.getItem(pinnedThreadsStorageKey);
      const pins = saved === null ? [] : JSON.parse(saved);
      if (!Array.isArray(pins) || !pins.every(id => typeof id === "string"))
        throw new Error(t("worktrees.invalidPins"));
      const state = await api.initializeThreadSidebar(pins);
      if (disposed) return;
      apply(state);
      window.localStorage.removeItem(pinnedThreadsStorageKey);
    })().catch(error => { if (!disposed) setError(errorMessage(error)); });
    return () => { disposed = true; unsubscribe(); };
  }, [t]);

  useEffect(() => {
    const saved = window.localStorage.getItem(unreadThreadsStorageKey);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        setUnreadThreadIds(new Set(parsed));
      }
    } catch {
      window.localStorage.removeItem(unreadThreadsStorageKey);
    }
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem(collapsedProjectsStorageKey);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        setCollapsedProjectPaths(new Set(parsed));
      }
    } catch {
      window.localStorage.removeItem(collapsedProjectsStorageKey);
    }
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem(hiddenProjectsStorageKey);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        setHiddenProjectPaths(new Set(parsed));
      }
    } catch {
      window.localStorage.removeItem(hiddenProjectsStorageKey);
    }
  }, []);

  const mergedProjects = useMemo(() => {
    const merged = new Map<string, RecentProject>();
    if (homeProjectPath) {
      merged.set(normalizeProjectPath(homeProjectPath), {
        path: homeProjectPath,
        name: HOME_PROJECT_DISPLAY_NAME,
        importedAt: HOME_PROJECT_IMPORTED_AT,
      });
    }
    for (const project of recentProjects) {
      if (homeProjectPath && isHomeProjectPath(project.path, homeProjectPath)) {
        continue;
      }
      // Explicit renames win. Retain older stored renames, but regenerate names
      // produced by the old slash-only basename logic on Windows.
      merged.set(normalizeProjectPath(project.path), {
        ...project,
        name: resolveProjectName(
          project.path,
          customProjectNames[project.path] ??
            (isCustomProjectName(project.name, project.path) ? project.name : undefined),
          homeProjectPath,
        ).name,
      });
    }
    if (workspace) {
      const workspacePathKey = normalizeProjectPath(workspace.path);
      const existing = merged.get(workspacePathKey);
      // Keep a custom name when one is set; only adopt the inspected name
      // (folder basename) when no explicit rename exists.
      if (existing && !isCustomProjectName(customProjectNames[workspace.path], workspace.path)) {
        merged.set(workspacePathKey, {
          ...existing,
          name: resolveProjectName(workspace.path, customProjectNames[workspace.path], homeProjectPath).name,
        });
      }
    }
    for (const thread of threads) {
      const workspacePathKey = normalizeProjectPath(thread.workspacePath);
      if (!merged.has(workspacePathKey)) {
        const workspaceThreads = threads.filter((item) => item.workspacePath === thread.workspacePath);
        const importedAt = workspaceThreads.reduce(
          (earliest, item) => (item.createdAt < earliest ? item.createdAt : earliest),
          workspaceThreads[0]!.createdAt,
        );
        merged.set(workspacePathKey, {
          path: thread.workspacePath,
          name: resolveProjectName(
            thread.workspacePath,
            customProjectNames[thread.workspacePath],
            homeProjectPath,
          ).name,
          importedAt,
        });
      }
    }
    return [...merged.values()]
      .filter(
        (project) =>
          !hiddenProjectPaths.has(project.path) ||
          (homeProjectPath !== undefined && isHomeProjectPath(project.path, homeProjectPath)),
      )
      .map((project) => ({
        ...project,
        searchTerms: customProjectSearchTerms[project.path]?.terms ?? [],
      }));
  }, [customProjectNames, customProjectSearchTerms, hiddenProjectPaths, homeProjectPath, recentProjects, threads, workspace]);

  const projects = useMemo(
    () => ensureHomeProjectFirst(sortProjectsByOrder(mergedProjects, projectOrder), homeProjectPath),
    [homeProjectPath, mergedProjects, projectOrder],
  );

  useEffect(() => {
    window.eco?.syncWorkspaceProjectList?.(projects.map(({ path, name }) => ({ path, name })));
  }, [projects]);

  // Chinese project names keep a pinyin spelling in storage ("会话存档" -> "huihua").
  // Renames and first-time backfills generate it off the startup path, because the
  // pinyin dictionary is a separate chunk.
  useEffect(() => {
    const plan = planProjectSearchTermIndex(projects, customProjectSearchTerms);
    if (!projectSearchTermPlanChanged(plan, customProjectSearchTerms)) {
      return;
    }
    const persist = (index: ProjectSearchTermIndex) => {
      setCustomProjectSearchTerms(index);
      window.localStorage.setItem(customProjectSearchTermsStorageKey, JSON.stringify(index));
    };
    if (plan.pending.length === 0) {
      persist(plan.kept);
      return;
    }
    let cancelled = false;
    void loadProjectPinyin().then(({ buildProjectSearchTerms }) => {
      if (cancelled) {
        return;
      }
      const index = { ...plan.kept };
      for (const project of plan.pending) {
        index[project.path] = { name: project.name, terms: buildProjectSearchTerms(project.name) };
      }
      persist(index);
    });
    return () => {
      cancelled = true;
    };
  }, [customProjectSearchTerms, projects]);

  useEffect(() => {
    if (projectOrderInitializedRef.current || mergedProjects.length === 0) {
      return;
    }
    const initial = buildInitialProjectOrder(mergedProjects);
    setProjectOrder(initial);
    window.localStorage.setItem(projectOrderStorageKey, JSON.stringify(initial));
    projectOrderInitializedRef.current = true;
  }, [mergedProjects]);

  const archivedThreads = useMemo(() => threads.filter(thread => archivedThreadIds.has(thread.id)),
    [threads, archivedThreadIds]);
  const threadsByProject = useMemo(() => {
    const grouped = new Map<string, ThreadSummary[]>();
    for (const thread of threads) {
      if (archivedThreadIds.has(thread.id)) continue;
      const projectPathKey = normalizeProjectPath(thread.workspacePath);
      const bucket = grouped.get(projectPathKey) ?? [];
      bucket.push(thread);
      grouped.set(projectPathKey, bucket);
    }
    for (const [path, projectThreads] of grouped) {
      grouped.set(path, sortThreadsForSidebar(projectThreads, pinnedThreadIds));
    }
    return grouped;
  }, [pinnedThreadIds, archivedThreadIds, threads]);

  useRevealSelectedThread(
    selectedThreadId,
    threadsByProject,
    projectThreadVisibleCounts,
    setProjectThreadVisibleCounts,
    sidebarThreadsPageSize,
  );

  const projectTree = useMemo(
    () =>
      projects.map((project) => {
        const projectThreads = threadsByProject.get(normalizeProjectPath(project.path)) ?? [];
        const visibleCount =
          projectThreadVisibleCounts.get(normalizeProjectPath(project.path)) ?? sidebarThreadsPageSize;
        return {
          project: {
            ...project,
            pinned: pinnedProjectPaths.has(project.path),
            isHome: homeProjectPath ? isHomeProjectPath(project.path, homeProjectPath) : false,
          },
          projectThreads,
          collapsed: collapsedProjectPaths.has(project.path),
          visibleThreads: projectThreads.slice(0, visibleCount),
          hasMore: projectThreads.length > visibleCount,
        };
      }),
    [
      collapsedProjectPaths,
      projectThreadVisibleCounts,
      homeProjectPath,
      pinnedProjectPaths,
      projects,
      threadsByProject,
    ],
  );
  const sidebarSearchThreads = useMemo(
    () => projectTree.flatMap((item) => item.projectThreads),
    [projectTree],
  );
  const pendingBashApprovalThreadIds = useMemo(
    () =>
      new Set(
        Object.entries(pendingBashApprovalsByThread)
          .filter(([, queue]) => queue.length > 0)
          .map(([threadId]) => threadId),
      ),
    [pendingBashApprovalsByThread],
  );
  const pendingPlanThreadIds = useMemo(
    () => new Set(Object.keys(pendingPlansByThread)),
    [pendingPlansByThread],
  );

  const currentProjectPath = useMemo(() => {
    if (selectedProjectPath && projects.some((project) => project.path === selectedProjectPath)) {
      return selectedProjectPath;
    }
    if (workspace && !hiddenProjectPaths.has(workspace.path)) {
      return workspace.path;
    }
    return projects[0]?.path;
  }, [hiddenProjectPaths, projects, selectedProjectPath, workspace]);
  const currentProjectName = useMemo(() => {
    if (!currentProjectPath) {
      return t("nav.projectFallback");
    }
    const project = projects.find((item) => item.path === currentProjectPath);
    return project?.name ?? pathToName(currentProjectPath);
  }, [currentProjectPath, projects, t]);
  const activeThread = useMemo(
    () => (feedThreadId ? threads.find((thread) => thread.id === feedThreadId) : undefined),
    [feedThreadId, threads],
  );
  const [codexAutoRetryEnabled, setCodexAutoRetryEnabled] = useState(false);
  useEffect(() => {
    setCodexAutoRetryEnabled(
      activeThread
        ? window.localStorage.getItem(`codex-capacity-auto-retry:${activeThread.id}`) === "true"
        : false,
    );
  }, [activeThread?.id]);
  const activeWorkspacePath = useMemo(() => {
    const worktree = activeThread?.workLocation;
    if (worktree?.mode === "isolated" && worktree.worktree?.worktreePath) {
      return worktree.worktree.worktreePath;
    }
    if (!activeThread && newThreadWorktree && newThreadWorktree.workspacePath === currentProjectPath) {
      return newThreadWorktree.worktreePath;
    }
    return currentProjectPath;
  }, [activeThread?.id, activeThread?.workLocation, currentProjectPath, newThreadWorktree]);
  const gitStatus = activeWorkspacePath ? gitStatusByWorkspace[activeWorkspacePath]?.status : undefined;
  const gitStatusLoading = activeWorkspacePath
    ? gitStatusLoadingByWorkspace[activeWorkspacePath] === true
    : false;
  const currentTerminalState = useMemo(() => {
    if (!activeWorkspacePath) {
      return undefined;
    }
    return getProjectTerminalState(terminalByProject, activeWorkspacePath);
  }, [activeWorkspacePath, terminalByProject]);
  const browserThreadId = moriOpen ? moriBrowserScopeId(activeMoriAssistantId) : activeThread?.id;
  const browserScopeId = browserThreadId ?? browserPersonalScopeId(currentProjectPath);
  const browserScopeIdRef = useRef(browserScopeId);
  browserScopeIdRef.current = browserScopeId;
  const browserInstanceIds = useBrowserInstanceIds(browserScopeId);
  const browserTaskInstances = useBrowserTaskInstances(browserScopeId);
  const browserScopeReady = useBrowserStateSelector((state) => state?.uiScopeId === browserScopeId);
  useEffect(() => {
    if (!window.eco?.getTtsSettings) return;
    void window.eco
      .getTtsSettings()
      .then(setTtsSettings)
      .catch((caught) => setError(errorMessage(caught)));
  }, []);
  useEffect(() => {
    if (!selectedThreadId || !window.eco?.listTtsArtifacts) return;
    let cancelled = false;
    void window.eco
      .listTtsArtifacts(selectedThreadId)
      .then((artifacts) => {
        if (cancelled) return;
        setTtsArtifactsByThread((current) => {
          const existing = current[selectedThreadId];
          if (artifacts.length === 0 && (!existing || existing.length === 0)) {
            return current;
          }
          const byId = new Map(artifacts.map((artifact) => [artifact.id, artifact]));
          for (const artifact of existing ?? []) {
            if (!byId.has(artifact.id) || artifact.updatedAt > byId.get(artifact.id)!.updatedAt)
              byId.set(artifact.id, artifact);
          }
          return {
            ...current,
            [selectedThreadId]: [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          };
        });
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedThreadId]);
  useEffect(
    () =>
      window.eco?.onTtsArtifactChanged?.((artifact) => {
        if (artifact.threadId !== selectedThreadIdRef.current) return;
        setTtsArtifactsByThread((current) => ({
          ...current,
          [artifact.threadId]: [
            artifact,
            ...(current[artifact.threadId] ?? []).filter((item) => item.id !== artifact.id),
          ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        }));
      }),
    [],
  );

  useEffect(() => {
    if (!selectedThreadId || !window.eco?.listImageGenerationArtifacts) return;
    let cancelled = false;
    void window.eco
      .listImageGenerationArtifacts(selectedThreadId)
      .then((artifacts) => {
        if (!cancelled) {
          setImageArtifactsByThread((current) => {
            const existing = current[selectedThreadId];
            if (artifacts.length === 0 && (!existing || existing.length === 0)) {
              return current;
            }
            return { ...current, [selectedThreadId]: artifacts };
          });
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedThreadId]);

  useEffect(() => {
    if (!selectedThreadId || !window.eco?.listImageDisplayArtifacts) return;
    let cancelled = false;
    void window.eco
      .listImageDisplayArtifacts(selectedThreadId)
      .then((artifacts) => {
        if (!cancelled) {
          setImageDisplayArtifactsByThread((current) => {
            const filtered = artifacts.filter(
              (artifact) => !deletedImageDisplayArtifactIdsRef.current.has(artifact.id),
            );
            const existing = current[selectedThreadId];
            if (filtered.length === 0 && (!existing || existing.length === 0)) {
              return current;
            }
            return {
              ...current,
              [selectedThreadId]: filtered,
            };
          });
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedThreadId]);

  useEffect(() => {
    if (!selectedThreadId || !window.eco?.listHtmlHostArtifacts) return;
    let cancelled = false;
    void window.eco
      .listHtmlHostArtifacts(selectedThreadId)
      .then((artifacts) => {
        if (!cancelled) {
          setHtmlHostArtifactsByThread((current) => {
            const existing = current[selectedThreadId];
            if (artifacts.length === 0 && (!existing || existing.length === 0)) {
              return current;
            }
            return {
              ...current,
              [selectedThreadId]: artifacts,
            };
          });
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedThreadId]);

  useEffect(() => {
    if (!window.eco?.onImageGenerationArtifactChanged) return;
    return window.eco.onImageGenerationArtifactChanged((artifact) => {
      if (artifact.threadId !== selectedThreadIdRef.current) return;
      setImageArtifactsByThread((current) => {
        const existing = current[artifact.threadId] ?? [];
        const next = [artifact, ...existing.filter((item) => item.id !== artifact.id)].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        );
        return { ...current, [artifact.threadId]: next };
      });
      // 创意绘画完成且有产出图片时排入右侧画廊队列（仅当前查看的会话触发）。
      if (
        artifact.threadId === activeThreadIdRef.current &&
        artifact.status === "completed" &&
        artifact.images.length > 0
      ) {
        enqueueImageGalleryItems(
          artifact.images.map((_image, imageIndex) => imageGalleryGenerationItem(artifact.id, imageIndex)),
        );
      }
    });
  }, [enqueueImageGalleryItems]);

  useEffect(() => {
    const threadId = activeThread?.id;
    const api = window.eco;
    if (!threadId || !api?.sessionMessaging) {
      setSessionMessageControl(null);
      return;
    }
    let cancelled = false;
    setSessionMessageControl((current) =>
      current?.conversationId === threadId ? current : null,
    );
    void api.sessionMessaging
      .getControl(threadId)
      .then((control) => {
        if (!cancelled && activeThreadIdRef.current === threadId) {
          setSessionMessageControl(control);
        }
      })
      .catch((caught) => {
        if (!cancelled && activeThreadIdRef.current === threadId) {
          showAppMessageError(errorMessage(caught));
        }
      });
    const unsubscribe =
      typeof api.onSessionMessagingChanged === "function"
        ? api.onSessionMessagingChanged((event) => {
            if (event.conversationId !== threadId) return;
            if (event.kind === "control" && event.control) {
              setSessionMessageControl(event.control);
            }
          })
        : undefined;
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [activeThread?.id, showAppMessageError]);

  const activeSessionMessageControl =
    activeThread && sessionMessageControl?.conversationId === activeThread.id
      ? sessionMessageControl
      : null;

  useEffect(() => {
    const threadId = activeSessionMessageControl?.conversationId;
    const until = activeSessionMessageControl?.circuitOpenUntil;
    const api = window.eco?.sessionMessaging;
    if (!threadId || !until || !api || !activeSessionMessageControl.circuitOpen) return;
    const untilMs = Date.parse(until);
    if (!Number.isFinite(untilMs)) return;
    const delayMs = Math.max(50, untilMs - Date.now() + 100);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .getControl(threadId)
        .then((next) => {
          if (!cancelled && activeThreadIdRef.current === threadId) {
            setSessionMessageControl(next);
          }
        })
        .catch(() => undefined);
    }, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeSessionMessageControl?.conversationId,
    activeSessionMessageControl?.circuitOpen,
    activeSessionMessageControl?.circuitOpenUntil,
  ]);

  const activeSessionCircuitKey =
    activeSessionMessageControl && activeSessionMessageControl.circuitOpen
      ? `${activeSessionMessageControl.conversationId}:${activeSessionMessageControl.circuitOpenUntil ?? "open"}`
      : null;

  const setActiveSessionMessageMuted = useCallback(
    async (muted: boolean, dismissCircuitBanner = false) => {
      const threadId = activeThread?.id;
      const api = window.eco?.sessionMessaging;
      if (!threadId || !api || sessionMessageControlBusy) return;
      setSessionMessageControlBusy(true);
      try {
        const next = await api.setMuted(threadId, muted);
        if (activeThreadIdRef.current === threadId) {
          setSessionMessageControl(next);
          if (dismissCircuitBanner && muted && next.circuitOpen) {
            setDismissedSessionCircuitKey(`${threadId}:${next.circuitOpenUntil ?? "open"}`);
          }
        }
      } catch (caught) {
        showAppMessageError(errorMessage(caught));
      } finally {
        setSessionMessageControlBusy(false);
      }
    },
    [activeThread?.id, sessionMessageControlBusy, showAppMessageError],
  );

  const updateActiveSessionMessageMuted = useCallback(
    async (muted: boolean) => {
      const threadId = activeThread?.id;
      const api = window.eco?.sessionMessaging;
      if (!threadId || !api || sessionMessageControlBusy) return;
      setSessionMessageControlBusy(true);
      try {
        const next = await api.setMuted(threadId, muted);
        if (activeThreadIdRef.current === threadId) {
          setSessionMessageControl(next);
        }
      } finally {
        setSessionMessageControlBusy(false);
      }
    },
    [activeThread?.id, sessionMessageControlBusy],
  );

  const resetActiveSessionMessageCircuit = useCallback(async () => {
    const threadId = activeThread?.id;
    const api = window.eco?.sessionMessaging;
    if (!threadId || !api || sessionMessageControlBusy) return;
    setSessionMessageControlBusy(true);
    try {
      const next = await api.resetCircuit(threadId);
      if (activeThreadIdRef.current === threadId) {
        setSessionMessageControl(next);
        setDismissedSessionCircuitKey(null);
      }
    } catch (caught) {
      showAppMessageError(errorMessage(caught));
    } finally {
      setSessionMessageControlBusy(false);
    }
  }, [activeThread?.id, sessionMessageControlBusy, showAppMessageError]);

  useEffect(() => {
    if (!window.eco?.onImageDisplayArtifactChanged) return;
    return window.eco.onImageDisplayArtifactChanged((artifact) => {
      if (artifact.threadId !== selectedThreadIdRef.current) return;
      if (deletedImageDisplayArtifactIdsRef.current.has(artifact.id)) return;
      setImageDisplayArtifactsByThread((current) => {
        const existing = current[artifact.threadId] ?? [];
        const next = [artifact, ...existing.filter((item) => item.id !== artifact.id)].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        );
        return { ...current, [artifact.threadId]: next };
      });
      // 展示图片成功时排入右侧画廊队列（仅当前查看的会话触发）。
      if (artifact.threadId === activeThreadIdRef.current && artifact.status === "completed") {
        enqueueImageGalleryItems([imageGalleryDisplayItem(artifact.id)]);
      }
    });
  }, [enqueueImageGalleryItems]);

  useEffect(() => {
    const handleScreenshot = (event: Event) => {
      const detail = (event as CustomEvent<BrowserScreenshotCaptured>).detail;
      if (!detail?.artifactId || detail.scopeId !== browserScopeIdRef.current) return;
      const item = imageGalleryDisplayItem(detail.artifactId);
      enqueueImageGalleryItems([item]);
      setImageGalleryFocusKey(item.key);
    };
    window.addEventListener(BROWSER_SCREENSHOT_CAPTURED_EVENT, handleScreenshot);
    return () => window.removeEventListener(BROWSER_SCREENSHOT_CAPTURED_EVENT, handleScreenshot);
  }, [enqueueImageGalleryItems]);

  useEffect(() => {
    if (!window.eco?.onHtmlHostArtifactChanged) return;
    return window.eco.onHtmlHostArtifactChanged((artifact) => {
      if (artifact.threadId !== selectedThreadIdRef.current) return;
      setHtmlHostArtifactsByThread((current) => {
        const existing = current[artifact.threadId] ?? [];
        const next = [artifact, ...existing.filter((item) => item.id !== artifact.id)].sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt),
        );
        return { ...current, [artifact.threadId]: next };
      });
    });
  }, []);
  useEffect(() => {
    activeThreadIdRef.current = activeThread?.id;
  }, [activeThread?.id]);
  // 切换浏览器作用域时清空画廊队列（会话图片仍保留在各自 cards）。
  useEffect(() => {
    setImageGalleryQueue([]);
    setImageGalleryOpen(false);
    setImageGalleryFocusKey(undefined);
  }, [browserScopeId]);
  // 队列清空后自动收起悬浮窗，图片回到 cards。
  useEffect(() => {
    if (imageGalleryOpen && imageGalleryQueue.length === 0) {
      setImageGalleryOpen(false);
    }
  }, [imageGalleryOpen, imageGalleryQueue.length]);
  const workspacePanelResponsiveDefaultOpen = Boolean(
    !moriOpen && activeThread && shouldAutoOpenWorkspacePanel(activityWorkspaceLayoutMode),
  );
  const workspacePanelResolvedOpen = workspacePanelOpenByScope[browserScopeId] ?? workspacePanelResponsiveDefaultOpen;
  useLayoutEffect(() => {
    if (
      !scheduledMessagesReveal ||
      scheduledMessagesReveal.threadId !== activeThread?.id ||
      handledScheduledMessagesRevealRef.current === scheduledMessagesReveal ||
      !currentProjectPath
    ) return;
    handledScheduledMessagesRevealRef.current = scheduledMessagesReveal;
    setWorkspacePanelOpenByScope((current) => ({ ...current, [browserScopeId]: true }));
    const panel = workspaceCardsPanelRef.current;
    const scroller = panel?.querySelector<HTMLElement>(".workspace-floating-cards-sections") ?? panel;
    if (!scroller) return;
    const section = scroller
      .querySelector<HTMLElement>("#workspace-scheduled-messages-body")
      ?.closest<HTMLElement>(".workspace-panel-section");
    if (section) {
      const delta = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTo({ top: scroller.scrollTop + delta });
    } else {
      scroller.scrollTo({ top: 0 });
    }
  }, [scheduledMessagesReveal, activeThread?.id, browserScopeId, currentProjectPath]);
  useEffect(() => {
    reviewDiffRequestRef.current += 1;
    reviewDiffManualRefreshRef.current = false;
    setReviewDiff(activeWorkspacePath ? readWorkspaceReviewSummary(activeWorkspacePath) : undefined);
    setReviewDiffLoading(false);
    setReviewDiffError(undefined);
    setReviewSelection(undefined);
  }, [activeWorkspacePath]);
  const updateProjectTerminal = useCallback((workspacePath: string, next: ProjectTerminalState) => {
    setTerminalByProject((current) => ({
      ...current,
      [workspacePath]: next,
    }));
  }, []);
  // Side-placed terminal tabs are toggled/opened by callbacks defined further
  // down (they need the task-panel reveal/dismiss machinery); refs bridge the
  // declaration order without churning these callbacks' dependencies.
  const toggleTerminalTabRef = useRef<(() => void) | undefined>(undefined);
  const openTerminalTabRef = useRef<((terminalTabId: string) => void) | undefined>(undefined);
  const toggleTerminalForCurrentProject = useCallback(() => {
    if (terminalPlacement === "side") {
      toggleTerminalTabRef.current?.();
      return;
    }
    if (!activeWorkspacePath) {
      return;
    }
    setTerminalByProject((current) => {
      const existing = current[activeWorkspacePath];
      if (existing?.open) {
        return {
          ...current,
          [activeWorkspacePath]: { ...existing, open: false },
        };
      }
      const stored = storedTerminalByProject[activeWorkspacePath];
      const hasLiveSessions = hasTerminalSessionsForProject(activeWorkspacePath);
      const label =
        activeWorkspacePath === currentProjectPath ? currentProjectName : pathToName(activeWorkspacePath);
      return {
        ...current,
        [activeWorkspacePath]: ensureProjectTerminalOpen({ existing, stored, hasLiveSessions, label }),
      };
    });
  }, [
    activeWorkspacePath,
    currentProjectName,
    currentProjectPath,
    storedTerminalByProject,
    terminalPlacement,
  ]);
  const toggleWorkspacePanelForCurrentProject = useCallback(() => {
    if (!moriOpen && !currentProjectPath) {
      return;
    }
    setWorkspacePanelOpenByScope((current) => ({
      ...current,
      [browserScopeId]: !(current[browserScopeId] ?? workspacePanelResponsiveDefaultOpen),
    }));
  }, [browserScopeId, currentProjectPath, moriOpen, workspacePanelResponsiveDefaultOpen]);
  const pendingPlan = activeThread ? pendingPlansByThread[activeThread.id] : undefined;
  const approvedPlan = activeThread ? approvedPlansByThread[activeThread.id] : undefined;
  const taskPanelPlan = pendingPlan ?? approvedPlan;
  const pendingClarification = activeThread ? pendingClarificationsByThread[activeThread.id] : undefined;
  const pendingBashApproval = activeThread
    ? activePendingBashApproval(pendingBashApprovalsByThread, activeThread.id)
    : undefined;
  const pendingBashApprovalQueueCount = activeThread
    ? pendingBashApprovalCount(pendingBashApprovalsByThread, activeThread.id)
    : 0;
  const activePendingBashApprovalsByThread = useMemo(
    () => activePendingBashApprovalsMap(pendingBashApprovalsByThread),
    [pendingBashApprovalsByThread],
  );
  // Forced delegation retains the plan for retry until the child finishes.
  // That retained record must not keep the approval dock open during execution.
  const showPlanApproval = Boolean(
    activeThread && pendingPlan && activeThread.status !== "running" && activeThread.status !== "queued",
  );
  const answerRequest = pendingClarification?.delivery === "async" && pendingClarification.questions.length &&
    !pendingBashApproval && !showPlanApproval ? pendingClarification : undefined;
  const clarificationComposer = useClarificationComposer(pendingClarificationsByThread, answerRequest);
  const composerEditorText = answerRequest ? clarificationComposer.text : prompt;
  const composerEditorImages = answerRequest ? clarificationComposer.images : composerAttachments;
  const composerEditorNotice = answerRequest ? clarificationComposer.notice : composerImageNotice;
  const composerEditorKey = answerRequest
    ? JSON.stringify([answerRequest.threadId, answerRequest.toolUseId, clarificationComposer.index])
    : undefined;
  const composerEditorKeyRef = useRef(composerEditorKey);
  composerEditorKeyRef.current = composerEditorKey;
  const composerEditorTextRef = useRef(composerEditorText);
  composerEditorTextRef.current = composerEditorText;
  const attentionItems = useMemo(
    () =>
      visibleSidebarAttentionItems(
        buildSidebarAttentionItems({
          threads,
          unreadThreadIds,
          pendingPlansByThread,
          pendingBashApprovalsByThread: activePendingBashApprovalsByThread,
          pendingClarificationsByThread,
          excludedThreadIds: multiAgentsSubThreadIds,
        }),
        sidebarAttentionDismissals.dismissed,
      ),
    [
      threads,
      unreadThreadIds,
      pendingPlansByThread,
      activePendingBashApprovalsByThread,
      pendingClarificationsByThread,
      multiAgentsSubThreadIds,
      sidebarAttentionDismissals.dismissed,
    ],
  );

  useEffect(() => {
    pendingPlansByThreadRef.current = pendingPlansByThread;
  }, [pendingPlansByThread]);

  function upsertPendingPlanForThread(threadId: string, plan: ThreadPendingPlan) {
    setPendingPlansByThread((current) => ({ ...current, [threadId]: plan }));
    clearApprovedPlanForThread(threadId);
  }

  function rememberApprovedPlanForThread(threadId: string, plan: ThreadPendingPlan) {
    setApprovedPlansByThread((current) => ({ ...current, [threadId]: plan }));
  }

  function clearApprovedPlanForThread(threadId: string) {
    setApprovedPlansByThread((current) => removeRecordKey(current, threadId));
  }

  async function fetchApprovedPlanForThread(threadId: string) {
    if (typeof window.eco?.getApprovedPlan !== "function") {
      return;
    }
    const plan = await window.eco.getApprovedPlan(threadId);
    if (plan) {
      rememberApprovedPlanForThread(threadId, plan);
    }
  }

  function rememberPlanApprovalForThread(
    threadId: string,
    plan: Pick<ThreadPendingPlan, "analysis" | "plan" | "userPrompt" | "planFilePath">,
  ) {
    rememberApprovedPlanForThread(threadId, {
      threadId,
      userPrompt: plan.userPrompt,
      analysis: plan.analysis,
      plan: plan.plan,
      workspacePath: "",
      worktreePath: "",
      ...(plan.planFilePath ? { planFilePath: plan.planFilePath } : {}),
    });
  }

  function promotePendingPlanForThread(threadId: string): boolean {
    const plan = pendingPlansByThreadRef.current[threadId];
    if (plan) {
      rememberApprovedPlanForThread(threadId, plan);
      return true;
    }
    return false;
  }

  function clearPendingPlanForThread(threadId: string) {
    setPendingPlansByThread((current) => removeRecordKey(current, threadId));
  }

  function upsertPendingClarificationForThread(threadId: string, clarification: ClarificationRequest) {
    setPendingClarificationsByThread((current) => ({ ...current, [threadId]: clarification }));
  }

  function clearPendingClarificationForThread(threadId: string) {
    setPendingClarificationsByThread((current) => removeRecordKey(current, threadId));
  }

  function enqueuePendingBashApprovalForThread(threadId: string, approval: BashApprovalRequest) {
    setPendingBashApprovalsByThread((current) => enqueuePendingBashApproval(current, threadId, approval));
  }

  function replacePendingBashApprovalsForThread(
    threadId: string,
    approvals: readonly BashApprovalRequest[],
  ) {
    setPendingBashApprovalsByThread((current) => replacePendingBashApprovals(current, threadId, approvals));
  }

  function clearPendingBashApprovalForThread(threadId: string, toolUseId?: string) {
    setPendingBashApprovalsByThread((current) => removePendingBashApproval(current, threadId, toolUseId));
  }

  async function loadPendingBashApprovalsForThread(threadId: string): Promise<BashApprovalRequest[]> {
    if (typeof window.eco?.listPendingBashApprovals === "function") {
      return window.eco.listPendingBashApprovals(threadId);
    }
    if (typeof window.eco?.getPendingBashApproval === "function") {
      const single = await window.eco.getPendingBashApproval(threadId);
      return single ? [single] : [];
    }
    return [];
  }

  async function fetchPendingBashApprovalsForThread(threadId: string) {
    const approvals = await loadPendingBashApprovalsForThread(threadId);
    replacePendingBashApprovalsForThread(threadId, approvals);
  }
  const composerContextKey = useMemo(
    () => composerContextKeyFromParts(activeThread?.id, activeThread ? undefined : currentProjectPath),
    [activeThread?.id, currentProjectPath],
  );
  const composerDraftsByKeyRef = useRef<Record<string, ComposerDraft>>({});
  const knownComposerDraftKeysRef = useRef(new Set<string>());
  const composerDraftWritesRef = useRef(new ComposerDraftWrites());
  const [, setComposerStageRevision] = useState(0);
  const composerImageStagingRef = useRef<ComposerImageStaging | undefined>(undefined);
  if (!composerImageStagingRef.current) {
    composerImageStagingRef.current = new ComposerImageStaging(
      () => setComposerStageRevision(revision => revision + 1),
    );
  }
  const composerImageStaging = composerImageStagingRef.current;
  const currentComposerImageScope = (): ComposerImageScope => ({
    contextKey: composerContextKeyRef.current,
    followUpId: editingFollowUpIdRef.current,
  });
  const draftWorktreeBindingsRef = useRef<Record<string, string | null>>({});
  const [draftWorktreeReadyKey, setDraftWorktreeReadyKey] = useState<string>();
  const [draftWorktreeError, setDraftWorktreeError] = useState<string>();
  const [composerDraftPresenceByThread, setComposerDraftPresenceByThread] = useState<Record<string, boolean>>(
    {},
  );
  const [persistedLandingComposerDrafts, setPersistedLandingComposerDrafts] = useState<
    readonly LandingComposerDraftSummary[]
  >([]);
  const [landingComposerDraftOverrides, setLandingComposerDraftOverrides] = useState<
    Record<string, LandingComposerDraftSummary | null>
  >({});
  const draftThreadIds = useMemo(
    () =>
      new Set(
        threads
          .filter((thread) => composerDraftPresenceByThread[thread.id] ?? thread.hasComposerDraft)
          .map((thread) => thread.id),
      ),
    [threads, composerDraftPresenceByThread],
  );
  const landingComposerDrafts = useMemo<LandingComposerDraftSummary[]>(() => {
    const byProject = new Map(
      persistedLandingComposerDrafts.map((draft) => [draft.projectPath, draft]),
    );
    for (const [projectPath, override] of Object.entries(landingComposerDraftOverrides)) {
      if (override === null) {
        byProject.delete(projectPath);
      } else {
        byProject.set(projectPath, override);
      }
    }
    return [...byProject.values()];
  }, [persistedLandingComposerDrafts, landingComposerDraftOverrides]);
  const prevComposerContextKeyRef = useRef<string | undefined>(undefined);
  const composerContextKeyRef = useRef(composerContextKey);
  const [pendingImageDrop, setPendingImageDrop] = useState<{
    contextKey: typeof composerContextKey;
    editorKey: typeof composerEditorKey;
  }>();
  const pendingImageDropRef = useRef(pendingImageDrop);
  const composerImageDropPending = (pendingImageDrop !== undefined &&
    pendingImageDrop.contextKey === composerContextKey && pendingImageDrop.editorKey === composerEditorKey) ||
    (!answerRequest && composerImageStaging.hasPending({ contextKey: composerContextKey, followUpId: editingFollowUpId }));
  const composerPromptRef = useRef(prompt);
  const composerRewindTargetRef = useRef(composerRewindTarget);
  const composerDraftLoadRequestRef = useRef(0);
  const composerDraftSaveTimerRef = useRef<{ key: string; timer: number } | undefined>(undefined);
  composerContextKeyRef.current = composerContextKey;
  composerPromptRef.current = prompt;
  composerRewindTargetRef.current = composerRewindTarget;
  const setAnswerText = clarificationComposer.setText;
  const setComposerEditorText = useCallback((value: string) => {
    composerEditorTextRef.current = value;
    if (composerEditorKey) {
      setAnswerText(value);
    } else {
      composerPromptRef.current = value;
      setPrompt(value);
    }
  }, [composerEditorKey, setAnswerText]);
  useEffect(() => {
    if (projectTodosOpen || settingsOpen || sidebarSearchOpen || !projectTodoComposerFocusRef.current) return;
    projectTodoComposerFocusRef.current = false;
    // Run after the closing panel restores its trigger focus.
    window.requestAnimationFrame(() => composerRef.current?.focus());
  }, [projectTodosOpen, settingsOpen, sidebarSearchOpen, composerContextKey]);
  useEffect(() => {
    saveTerminalWorkspaceState(terminalByProject);
  }, [terminalByProject]);
  useEffect(() => {
    saveTaskPanelWidth(taskPanelWidth);
  }, [taskPanelWidth]);
  useLayoutEffect(() => {
    if (!taskPanelLayoutPresent) {
      return undefined;
    }
    const pane = mainPaneRef.current;
    if (!pane) {
      return undefined;
    }
    const sync = () => {
      setTaskPanelWidth((current) => clampTaskPanelWidth(current, pane.clientWidth));
    };
    const observer = new ResizeObserver(sync);
    observer.observe(pane);
    sync();
    return () => observer.disconnect();
  }, [taskPanelLayoutPresent]);
  useEffect(() => {
    if (!activeWorkspacePath) {
      return undefined;
    }

    let cancelled = false;
    const workspacePath = activeWorkspacePath;
    const workspaceLabel = currentProjectName;
    const loadLiveSessions = async (): Promise<TerminalSessionView[]> => {
      if (!window.eco?.listTerminalSessions) {
        return listTerminalSessionEntriesForProject(workspacePath).map((entry) => ({
          sessionId: entry.sessionId,
          workspacePath,
          kind: entry.kind,
          ...(entry.label ? { label: entry.label } : {}),
          ...(entry.endpoint ? { endpoint: entry.endpoint } : {}),
        }));
      }
      try {
        return await window.eco.listTerminalSessions({ workspacePath });
      } catch {
        return [];
      }
    };

    void loadLiveSessions().then((sessions) => {
      if (cancelled) {
        return;
      }
      setTerminalByProject((current) => {
        const existing = current[workspacePath] ?? storedTerminalByProject[workspacePath];
        const syncResult = buildTerminalStateForLiveSessions(
          existing,
          workspacePath,
          workspaceLabel,
          sessions,
        );
        replaceTerminalSessionsForProject(workspacePath, syncResult.cacheEntries);
        if (!syncResult.state) {
          const currentState = current[workspacePath];
          if (currentState?.open && currentState.tabs.length > 0) {
            return current;
          }
          if (currentState === undefined) {
            return current;
          }
          const next = { ...current };
          delete next[workspacePath];
          return next;
        }
        return {
          ...current,
          [workspacePath]: syncResult.state,
        };
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    activeThread?.id,
    currentProjectName,
    activeWorkspacePath,
    storedTerminalByProject,
    terminalLifecycleEpoch,
  ]);
  const activeComposerRewindTarget =
    activeThread && composerRewindTarget?.threadId === activeThread.id ? composerRewindTarget : undefined;
  useEffect(() => {
    if (!currentProjectPath || !window.eco) {
      setProjectWorkspace(undefined);
      return undefined;
    }

    let cancelled = false;
    void window.eco.inspectWorkspace(currentProjectPath).then((info) => {
      if (!cancelled) {
        setProjectWorkspace(info);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [currentProjectPath]);

  const storeGitStatus = useCallback((workspacePath: string, status: GitWorkingTreeStatus) => {
    setGitStatusByWorkspace((current) => {
      const next = cacheWorkspaceGitStatus(current, workspacePath, status, Date.now());
      gitStatusByWorkspaceRef.current = next;
      return next;
    });
  }, []);

  const refreshGitStatus = useCallback(
    async (workspacePath?: string, options: { force?: boolean } = {}) => {
      const path = workspacePath ?? activeWorkspacePath;
      if (!path || !window.eco) {
        return;
      }
      if (
        !shouldRefreshWorkspaceGitStatus(gitStatusByWorkspaceRef.current, path, Date.now(), options.force)
      ) {
        return;
      }
      const requestId = (gitStatusRequestRef.current.get(path) ?? 0) + 1;
      gitStatusRequestRef.current.set(path, requestId);
      setGitStatusLoadingByWorkspace((current) => ({ ...current, [path]: true }));
      try {
        const status = await window.eco.getGitStatus(path);
        if (requestId === gitStatusRequestRef.current.get(path)) {
          storeGitStatus(path, status);
        }
      } catch {
      } finally {
        if (requestId === gitStatusRequestRef.current.get(path)) {
          setGitStatusLoadingByWorkspace((current) => ({ ...current, [path]: false }));
        }
      }
    },
    [activeWorkspacePath, storeGitStatus],
  );

  useEffect(() => {
    void refreshGitStatus();
  }, [activeWorkspacePath, activeThread?.id, refreshGitStatus]);

  const refreshPackageScripts = useCallback(async () => {
    if (!activeWorkspacePath || !window.eco) {
      setPackageScripts(undefined);
      return;
    }
    setScriptsBusy(true);
    try {
      const result = await window.eco.listPackageScripts(activeWorkspacePath);
      setPackageScripts(result);
    } catch {
      setPackageScripts(undefined);
    } finally {
      setScriptsBusy(false);
    }
  }, [activeWorkspacePath]);

  useEffect(() => {
    setPackageScripts(undefined);
    void refreshPackageScripts();
  }, [refreshPackageScripts]);

  useEffect(() => {
    if (!activeWorkspacePath || !window.eco?.watchPackageJson) {
      return undefined;
    }
    void window.eco.watchPackageJson(activeWorkspacePath);
    if (!window.eco.onPackageJsonChanged) {
      return undefined;
    }
    return window.eco.onPackageJsonChanged((workspacePath) => {
      if (workspacePath === activeWorkspacePath) {
        void refreshPackageScripts();
      }
    });
  }, [activeWorkspacePath, refreshPackageScripts]);

  useEffect(() => {
    const onFocus = () => {
      void refreshPackageScripts();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshPackageScripts]);

  useEffect(() => {
    if (!activeWorkspacePath) {
      return;
    }
    let shouldRefresh = false;
    for (const thread of threads) {
      if (thread.workspacePath !== currentProjectPath) {
        continue;
      }
      const previousStatus = prevThreadStatusByIdRef.current.get(thread.id);
      if (previousStatus === undefined) {
        prevThreadStatusByIdRef.current.set(thread.id, thread.status);
        continue;
      }
      if (isActiveThreadStatus(previousStatus) && !isActiveThreadStatus(thread.status)) {
        shouldRefresh = true;
      }
      prevThreadStatusByIdRef.current.set(thread.id, thread.status);
    }
    if (shouldRefresh) {
      void refreshPackageScripts();
      void refreshGitStatus(activeWorkspacePath, { force: true });
    }
  }, [threads, currentProjectPath, activeWorkspacePath, refreshGitStatus, refreshPackageScripts]);

  const showPackageScriptsEntry = Boolean(
    packageScripts?.hasPackageJson && packageScripts.scripts.length > 0,
  );

  const refreshBackgroundTerminalTasks = useCallback(async () => {
    if (!activeWorkspacePath || !window.eco?.listBackgroundTerminalTasks) {
      setBackgroundTerminalTasks([]);
      return;
    }
    try {
      const tasks = await window.eco.listBackgroundTerminalTasks({ workspacePath: activeWorkspacePath });
      setBackgroundTerminalTasks(tasks);
    } catch {
      setBackgroundTerminalTasks([]);
    }
  }, [activeWorkspacePath]);

  useEffect(() => {
    void refreshBackgroundTerminalTasks();
  }, [refreshBackgroundTerminalTasks]);

  const refreshCodexBackgroundTerminals = useCallback(async () => {
    if (!window.eco?.listCodexBackgroundTerminals) {
      setCodexBackgroundTerminals([]);
      setCodexBackgroundTerminalError(undefined);
      return;
    }
    const sequence = ++codexTerminalListSequence.current.requested;
    try {
      const terminals = await window.eco.listCodexBackgroundTerminals();
      if (sequence < codexTerminalListSequence.current.applied) return;
      codexTerminalListSequence.current.applied = sequence;
      setCodexBackgroundTerminals(terminals);
      setCodexBackgroundTerminalError(undefined);
    } catch (error) {
      if (sequence < codexTerminalListSequence.current.applied) return;
      codexTerminalListSequence.current.applied = sequence;
      setCodexBackgroundTerminalError(String(error));
    }
  }, []);

  const stopCodexBackgroundTerminal = useCallback(
    async (terminal: Pick<CodexBackgroundTerminal, "codexThreadId" | "processId">) => {
      if (!window.eco?.terminateCodexBackgroundTerminal) {
        throw new Error(t("app.running.terminateUnavailable"));
      }
      try {
        const result = await window.eco.terminateCodexBackgroundTerminal({
          codexThreadId: terminal.codexThreadId,
          processId: terminal.processId,
        });
        if (!result.terminated) {
          throw new Error(t("app.running.terminateUnavailable"));
        }
        // A poll started before the stop may still return the terminated process.
        codexTerminalListSequence.current.applied = ++codexTerminalListSequence.current.requested;
        setCodexBackgroundTerminals((current) =>
          current.filter((entry) =>
            entry.codexThreadId !== terminal.codexThreadId || entry.processId !== terminal.processId,
          ),
        );
      } finally {
        await refreshCodexBackgroundTerminals();
      }
    },
    [refreshCodexBackgroundTerminals, t],
  );

  const refreshClaudeBackgroundTasks = useCallback(async () => {
    if (!window.eco?.listClaudeBackgroundTasks) {
      setClaudeBackgroundTasks([]);
      setClaudeBackgroundTaskError(undefined);
      return;
    }
    try {
      setClaudeBackgroundTasks(await window.eco.listClaudeBackgroundTasks());
      setClaudeBackgroundTaskError(undefined);
    } catch (error) {
      setClaudeBackgroundTaskError(String(error));
    }
  }, []);

  const stopClaudeBackgroundTask = useCallback(
    async (task: Pick<ClaudeBackgroundTask, "threadId" | "taskId">) => {
      if (!window.eco?.stopClaudeBackgroundTask) {
        throw new Error(t("app.running.terminateUnavailable"));
      }
      const result = await window.eco.stopClaudeBackgroundTask({
        threadId: task.threadId,
        taskId: task.taskId,
      });
      if (!result.stopped) {
        throw new Error(t("app.running.terminateUnavailable"));
      }
      await refreshClaudeBackgroundTasks();
    },
    [refreshClaudeBackgroundTasks, t],
  );

  const refreshPiBashTasks = useCallback(async () => {
    if (!window.eco?.listPiBashTasks) {
      setPiBashTasks([]);
      setPiBashTaskError(undefined);
      return;
    }
    try {
      setPiBashTasks(await window.eco.listPiBashTasks());
      setPiBashTaskError(undefined);
    } catch (error) {
      setPiBashTaskError(String(error));
    }
  }, []);

  const stopPiBashTask = useCallback(
    async (task: Pick<PiBashTask, "threadId" | "taskId">) => {
      if (!window.eco?.stopPiBashTask) {
        throw new Error(t("app.running.terminateUnavailable"));
      }
      const result = await window.eco.stopPiBashTask({
        threadId: task.threadId,
        taskId: task.taskId,
      });
      if (!result.stopped) {
        throw new Error(t("app.running.terminateUnavailable"));
      }
      await refreshPiBashTasks();
    },
    [refreshPiBashTasks, t],
  );

  const handleRunningTerminalClosed = useCallback((terminal: RunningTerminal) => {
    const closedTabIds = new Set(
      listTerminalSessionEntriesForProject(terminal.workspacePath)
        .filter((entry) => entry.sessionId === terminal.sessionId)
        .map((entry) => entry.tabId),
    );
    for (const tabId of closedTabIds) deleteTerminalSessionId(terminal.workspacePath, tabId);
    setTerminalByProject((current) => {
      const state = current[terminal.workspacePath];
      if (!state || closedTabIds.size === 0) return current;
      const tabs = state.tabs.filter((tab) => !closedTabIds.has(tab.id));
      return {
        ...current,
        [terminal.workspacePath]: {
          ...state,
          tabs,
          activeTabId: closedTabIds.has(state.activeTabId) ? (tabs.at(-1)?.id ?? "") : state.activeTabId,
          open: state.open && tabs.length > 0,
        },
      };
    });
    setInjectedTerminalSessionId((current) => current === terminal.sessionId ? null : current);
    setTerminalLifecycleEpoch((epoch) => epoch + 1);
    void refreshBackgroundTerminalTasks();
  }, [refreshBackgroundTerminalTasks]);

  // Opening a running terminal from the resources popover: switch to the owning
  // project when needed, then point its terminal panel at the session's tab. The
  // tab id is the cached binding when known, otherwise the deterministic restored
  // id the live-session sync creates, so both paths land on the same tab.
  function handleOpenRunningTerminal(terminal: RunningTerminal) {
    if (!isOpenableRunningTerminal(terminal)) {
      return;
    }
    const workspacePath = terminal.workspacePath;
    const sessionId = terminal.sessionId;
    if (!workspacePath || !sessionId) {
      return;
    }
    const target = resolveRunningTerminalOpenTarget(terminal, {
      activeWorkspacePath,
      projectPaths: projects.map((item) => item.path),
      threads: threads.map((thread) => ({
        id: thread.id,
        worktreePath:
          thread.workLocation?.mode === "isolated"
            ? thread.workLocation.worktree?.worktreePath
            : undefined,
      })),
    });
    if (target.kind === "switch-project") {
      switchProject(target.projectPath);
    } else if (target.kind === "select-thread") {
      const thread = threads.find((item) => item.id === target.threadId);
      if (thread) {
        selectSearchThread(thread);
      }
    }
    const cachedTabId = listTerminalSessionEntriesForProject(workspacePath).find(
      (entry) => entry.sessionId === sessionId,
    )?.tabId;
    const tabId = cachedTabId ?? terminalTabIdForSession(sessionId);
    const identity = {
      ...(terminal.kind === "ssh" ? { kind: "ssh" as const } : {}),
      ...(terminal.label ? { label: terminal.label } : {}),
      ...(terminal.endpoint ? { endpoint: terminal.endpoint } : {}),
    };
    setTerminalSessionId(workspacePath, tabId, sessionId, identity);
    const workspaceLabel =
      projects.find((item) => item.path === workspacePath)?.name ?? pathToName(workspacePath);
    setTerminalByProject((current) => ({
      ...current,
      [workspacePath]: ensureTerminalTabForSession(
        current[workspacePath] ?? storedTerminalByProject[workspacePath],
        workspaceLabel,
        { sessionId, ...(cachedTabId ? { tabId: cachedTabId } : {}), ...identity },
      ),
    }));
    setRunningResourcesOpen(false);
    if (terminalPlacement === "side") {
      if (target.kind === "select-thread") {
        // Switching to a worktree conversation changes the UI scope; let the
        // scope-restore effect add and open the terminal tab.
        pendingTerminalTabIdRef.current = tabId;
      } else if (target.kind === "switch-project") {
        // The UI scope only re-runs the task-panel restore (which would rebuild
        // the tab list) when the thread selection or the personal project changes.
        const scopeWillChange = Boolean(browserThreadId) || workspacePath !== currentProjectPath;
        if (scopeWillChange) {
          pendingTerminalTabIdRef.current = tabId;
        } else {
          openTerminalTabRef.current?.(tabId);
        }
      } else if (target.kind === "current") {
        openTerminalTabRef.current?.(tabId);
      }
      // Otherwise the session's workspace cannot be surfaced by the side tab;
      // the state above still applies when that workspace becomes active.
    }
  }

  // Jumping to a listed browser page: focus a standalone window directly, or
  // re-scope the UI (thread / project switch) and defer the open until the new
  // scope's browser state is ready — main rejects browserFocus across scopes.
  function handleOpenRunningPage(page: BrowserInstanceView) {
    const target = resolveRunningPageOpenTarget(page, {
      browserScopeId,
      knownThreadIds: new Set(threads.map((thread) => thread.id)),
      projectPaths: projects.map((project) => project.path),
    });
    setRunningResourcesOpen(false);
    switch (target.kind) {
      case "focus-window":
        void window.eco
          ?.browserFocus?.({ browserId: target.browserId, reveal: true })
          .catch((error) => showAppMessageError(error instanceof Error ? error.message : String(error)));
        return;
      case "select-tab":
        openBrowserTaskPanel({ browserId: target.browserId });
        return;
      case "select-thread": {
        const thread = threads.find((item) => item.id === target.threadId);
        if (!thread) {
          return;
        }
        setPendingBrowserPage({ browserId: target.browserId, scopeId: target.threadId });
        selectSearchThread(thread);
        return;
      }
      case "switch-project":
        setPendingBrowserPage({
          browserId: target.browserId,
          scopeId: browserPersonalScopeId(target.projectPath),
        });
        switchProject(target.projectPath);
        return;
      case "leave-thread":
        if (browserThreadId && currentProjectPath) {
          setPendingBrowserPage({
            browserId: target.browserId,
            scopeId: browserPersonalScopeId(currentProjectPath),
          });
          switchProject(currentProjectPath);
        }
        return;
      case "unavailable":
        return;
    }
  }

  const trackPackageScriptTerminalSession = useCallback(
    (sessionId: string, meta: { command: string; projectName: string }, taskId?: string) => {
      if (!settledPackageScriptTerminalSessionRef.current.has(sessionId)) {
        packageScriptByTerminalSessionRef.current.set(sessionId, meta);
      }
      if (taskId) {
        packageScriptTaskByTerminalSessionRef.current.set(sessionId, taskId);
      }
    },
    [],
  );

  const settlePackageScriptTerminalSession = useCallback(
    (sessionId: string, exitCode?: number): boolean | undefined => {
      const settledResult = settledPackageScriptTerminalSessionRef.current.get(sessionId);
      if (settledResult !== undefined) {
        return settledResult;
      }
      const meta = packageScriptByTerminalSessionRef.current.get(sessionId);
      if (!meta) {
        return undefined;
      }
      packageScriptByTerminalSessionRef.current.delete(sessionId);
      const succeeded = exitCode === 0;
      settledPackageScriptTerminalSessionRef.current.set(sessionId, succeeded);
      if (settledPackageScriptTerminalSessionRef.current.size > 100) {
        const oldestSessionId = settledPackageScriptTerminalSessionRef.current.keys().next().value;
        if (oldestSessionId) {
          settledPackageScriptTerminalSessionRef.current.delete(oldestSessionId);
        }
      }
      if (succeeded) {
        showAppMessageSuccessRef.current(
          t("app.scriptSucceeded", { project: meta.projectName, command: meta.command }),
        );
      } else {
        const exitCodeDetail = exitCode === undefined ? "" : t("app.exitCode", { code: exitCode });
        showAppMessageErrorRef.current(
          t("app.scriptFailed", {
            project: meta.projectName,
            command: meta.command,
            detail: exitCodeDetail,
          }),
        );
      }
      return succeeded;
    },
    [],
  );

  const syncPackageScriptTerminalPresentation = useCallback(
    async (sessionId: string, taskId?: string) => {
      const resolvedTaskId = taskId ?? packageScriptTaskByTerminalSessionRef.current.get(sessionId);
      if (!resolvedTaskId || !window.eco?.openBackgroundTerminalTask) {
        return;
      }
      try {
        const task = await window.eco.openBackgroundTerminalTask({ taskId: resolvedTaskId });
        const isSettled = task.status === "exited" || task.status === "failed" || task.status === "stopped";
        setTerminalSessionPresentations((current) => ({
          ...current,
          [sessionId]: {
            ...(task.output !== undefined && { initialOutput: task.output }),
            ...(isSettled && { exitCode: task.exitCode ?? (task.status === "exited" ? 0 : 1) }),
          },
        }));
        if (isSettled) {
          settlePackageScriptTerminalSession(sessionId, task.exitCode ?? (task.status === "exited" ? 0 : 1));
        }
      } catch {
        // The live terminal event path still handles sessions whose task snapshot is unavailable.
      }
    },
    [settlePackageScriptTerminalSession],
  );

  useEffect(() => {
    if (!window.eco?.onTerminalEvent) {
      return undefined;
    }
    return window.eco.onTerminalEvent((event) => {
      if (event.type === "exit") {
        settlePackageScriptTerminalSession(event.sessionId, event.exitCode);
        void syncPackageScriptTerminalPresentation(event.sessionId);
      } else if (event.type === "error") {
        settlePackageScriptTerminalSession(event.sessionId);
        void syncPackageScriptTerminalPresentation(event.sessionId);
      }
      if (event.type === "started" || event.type === "exit" || event.type === "error") {
        void refreshBackgroundTerminalTasks();
      }
      if (event.type === "exit" || event.type === "error") {
        setTerminalLifecycleEpoch((epoch) => epoch + 1);
      }
    });
  }, [
    refreshBackgroundTerminalTasks,
    settlePackageScriptTerminalSession,
    syncPackageScriptTerminalPresentation,
  ]);

  const dismissPackageScriptRunOverlays = useCallback(() => {
    setScriptsDialogOpen(false);
  }, []);

  const openTerminalSessionTab = useCallback(
    (workspacePath: string, sessionId: string, identity?: InjectedTerminalSessionIdentity) => {
      const existing = getProjectTerminalState(terminalByProjectRef.current, workspacePath);
      const stored = storedTerminalByProject[workspacePath];
      const workspaceLabel =
        projects.find((item) => item.path === workspacePath)?.name ?? pathToName(workspacePath);
      // An SSH session always owns its own tab, so with nothing open yet the tab
      // list starts empty and the SSH tab becomes the first one — no stray shell.
      const baseState: ProjectTerminalState =
        existing && existing.tabs.length > 0
          ? { ...existing, open: true }
          : identity?.kind === "ssh"
            ? { open: true, height: DEFAULT_TERMINAL_HEIGHT, tabs: [], activeTabId: "" }
            : createProjectTerminalState(workspaceLabel, true);
      const sessionByTabId = listTerminalSessionsForProject(
        workspacePath,
        baseState.tabs.map((tab) => tab.id),
      );
      const assigned = resolveTerminalTabForInjectedSession({
        state: {
          ...baseState,
          height: existing?.height ?? stored?.height ?? baseState.height,
        },
        workspaceLabel,
        sessionId,
        sessionByTabId,
        ...identity,
      });
      setTerminalByProject((current) => ({
        ...current,
        [workspacePath]: assigned.state,
      }));
      setInjectedTerminalSessionId(sessionId);
      if (terminalPlacement === "side" && workspacePath === activeWorkspacePath) {
        // Surface the session as its own task-panel terminal tab.
        openTerminalTabRef.current?.(assigned.tabId);
      }
    },
    [activeWorkspacePath, projects, storedTerminalByProject, terminalPlacement],
  );

  const handleTerminalSessionExit = useCallback(
    (sessionId: string, exitCode: number) => {
      const isPackageScript =
        packageScriptByTerminalSessionRef.current.has(sessionId) ||
        settledPackageScriptTerminalSessionRef.current.has(sessionId) ||
        packageScriptTaskByTerminalSessionRef.current.has(sessionId);
      settlePackageScriptTerminalSession(sessionId, exitCode);
      void syncPackageScriptTerminalPresentation(sessionId);
      return !isPackageScript;
    },
    [settlePackageScriptTerminalSession, syncPackageScriptTerminalPresentation],
  );

  const openBackgroundTerminalTask = useCallback(
    async (task: BackgroundTerminalTask) => {
      if (!window.eco?.openBackgroundTerminalTask) {
        openTerminalSessionTab(task.workspacePath, task.sessionId);
        return;
      }
      try {
        const resolved = await window.eco.openBackgroundTerminalTask({ taskId: task.taskId });
        openTerminalSessionTab(resolved.workspacePath, resolved.sessionId);
      } catch {
        openTerminalSessionTab(task.workspacePath, task.sessionId);
      }
    },
    [openTerminalSessionTab],
  );

  const stopBackgroundTerminalTask = useCallback(
    async (task: BackgroundTerminalTask) => {
      if (!window.eco?.stopBackgroundTerminalTask) {
        return;
      }
      try {
        await window.eco.stopBackgroundTerminalTask({ taskId: task.taskId });
      } finally {
        void refreshBackgroundTerminalTasks();
      }
    },
    [refreshBackgroundTerminalTasks],
  );

  const presentPackageScriptTerminal = useCallback(
    async (
      workspacePath: string,
      sessionId: string,
      scriptMeta: { command: string; projectName: string },
      taskId?: string,
    ) => {
      trackPackageScriptTerminalSession(sessionId, scriptMeta, taskId);
      const dismissStartedAt = performance.now();
      dismissPackageScriptRunOverlays();
      void refreshBackgroundTerminalTasks();
      await waitForOverlayDismiss(dismissStartedAt);
      openTerminalSessionTab(workspacePath, sessionId);
      void syncPackageScriptTerminalPresentation(sessionId, taskId);
    },
    [
      dismissPackageScriptRunOverlays,
      openTerminalSessionTab,
      refreshBackgroundTerminalTasks,
      syncPackageScriptTerminalPresentation,
      trackPackageScriptTerminalSession,
    ],
  );

  useEffect(() => {
    if (!window.eco?.onPackageScriptTerminalLaunch) {
      return undefined;
    }
    return window.eco.onPackageScriptTerminalLaunch((payload) => {
      const projectName =
        projects.find((item) => item.path === payload.workspacePath)?.name ??
        pathToName(payload.workspacePath);
      const scriptMeta = {
        command:
          payload.commandLabel ?? (payload.command.length > 0 ? payload.command.join(" ") : payload.script),
        projectName,
      };
      trackPackageScriptTerminalSession(payload.sessionId, scriptMeta, payload.taskId);
      if (!activeWorkspacePath || payload.workspacePath !== activeWorkspacePath) {
        return;
      }
      void presentPackageScriptTerminal(payload.workspacePath, payload.sessionId, scriptMeta, payload.taskId);
    });
  }, [activeWorkspacePath, presentPackageScriptTerminal, projects, trackPackageScriptTerminalSession]);

  const startPackageScript = useCallback(
    async (scriptName: string, args?: string, prefix?: string) => {
      if (!activeWorkspacePath || !window.eco) {
        return;
      }
      const trimmedArgs = args?.trim();
      const trimmedPrefix = prefix?.trim();
      const dismissStartedAt = performance.now();
      dismissPackageScriptRunOverlays();
      setScriptsBusy(true);
      try {
        const result = await window.eco.startPackageScript({
          workspacePath: activeWorkspacePath,
          script: scriptName,
          ...(trimmedArgs && { args: trimmedArgs }),
          ...(trimmedPrefix && { prefix: trimmedPrefix }),
          ...(activeThread?.id && { threadId: activeThread.id }),
        });
        const scriptMeta = {
          command: result.commandLabel || result.command.join(" "),
          projectName: currentProjectName,
        };
        trackPackageScriptTerminalSession(result.sessionId, scriptMeta, result.taskId);
        void refreshBackgroundTerminalTasks();
        await waitForOverlayDismiss(dismissStartedAt);
        openTerminalSessionTab(activeWorkspacePath, result.sessionId);
        void syncPackageScriptTerminalPresentation(result.sessionId, result.taskId);
      } catch (error) {
        console.error(error);
      } finally {
        setScriptsBusy(false);
      }
    },
    [
      activeThread?.id,
      activeWorkspacePath,
      currentProjectName,
      dismissPackageScriptRunOverlays,
      openTerminalSessionTab,
      refreshBackgroundTerminalTasks,
      syncPackageScriptTerminalPresentation,
      trackPackageScriptTerminalSession,
    ],
  );

  useEffect(() => {
    const onFocus = () => {
      void refreshGitStatus();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshGitStatus]);

  useEffect(() => {
    if (!currentProjectPath || !window.eco?.onGitRemoteFetched) {
      return undefined;
    }
    return window.eco.onGitRemoteFetched((workspacePath) => {
      if (workspacePath === currentProjectPath) {
        void refreshGitStatus(workspacePath, { force: true });
      }
    });
  }, [currentProjectPath, refreshGitStatus]);

  useEffect(() => {
    if (!window.eco) {
      return;
    }
    void window.eco.getGitSettings().then(setGitSettings);
    void window.eco.getPersonalizationSettings().then(setPersonalizationSettings);
    void window.eco.getBrowserSettings?.().then(setBrowserSettings);
    void window.eco.getComputerUseSettings?.().then(setComputerUseSettings);
    void window.eco
      .getTtsSettings?.()
      .then(setTtsSettings)
      .catch((caught) => setError(errorMessage(caught)));
    void window.eco.getImageGenerationSettings?.().then(setImageGenerationSettings);
    void window.eco.getIntegrationAvailability?.().then(setIntegrationAvailability);
    void window.eco.getWebChatList?.().then(setWebChatList);
    void window.eco.getSshBookmarks?.().then(setSshBookmarks);
    void window.eco.getNotificationSettings?.().then(setNotificationSettings);
    void browserStateStore.hydrate();
    asrBusyRef.current = true;
    setAsrBusy(true);
    void window.eco
      .listAsrProfiles()
      .then((snapshot) => {
        setAsrProfiles(snapshot);
        setAsrSettingsLoadError(undefined);
      })
      .catch((caught: unknown) => {
        setAsrSettingsLoadError(caught instanceof Error ? caught.message : "");
      })
      .finally(() => {
        asrBusyRef.current = false;
        setAsrBusy(false);
      });
  }, []);

  // Provider edits, activation changes and sync all replace the catalog snapshot. Refresh
  // derived availability without selecting a different candidate or enabling a feature.
  useEffect(() => {
    const eco = window.eco;
    if (!eco || settings === emptySettings) return;
    let stale = false;
    window.dispatchEvent(new Event("mori:catalog-updated"));
    void eco.listAsrProfiles().then((snapshot) => {
      if (stale || asrBusyRef.current) return;
      setAsrProfiles(snapshot);
      setAsrSettingsLoadError(undefined);
    }).catch((error: unknown) => {
      if (!stale) setAsrSettingsLoadError(errorMessage(error));
    });
    void Promise.all([
      eco.getTtsSettings?.(),
      eco.getImageGenerationSettings?.(),
      eco.getIntegrationAvailability?.(),
    ]).then(([tts, image, availability]) => {
      if (stale) return;
      if (tts) setTtsSettings(tts);
      if (image) setImageGenerationSettings(image);
      if (availability) setIntegrationAvailability(availability);
    }).catch((error: unknown) => {
      if (!stale) setError(errorMessage(error));
    });
    return () => { stale = true; };
  }, [settings]);

  useEffect(() => {
    if (!settingsOpen || settingsSection !== "skills" || !window.eco) {
      return;
    }
    void refreshSkillsList();
  }, [settingsOpen, settingsSection]);

  useEffect(() => {
    const eco = window.eco;
    if (!eco?.onOpenAIAccountsChanged) return;
    let alive = true;
    let revision = 0;
    const unsubscribe = eco.onOpenAIAccountsChanged(() => {
      const requestedRevision = ++revision;
      void eco
        .getIntegrationAvailability()
        .then((snapshot) => {
          if (alive && requestedRevision === revision) setIntegrationAvailability(snapshot);
        })
        .catch((caught) => {
          if (alive && requestedRevision === revision) setError(errorMessage(caught));
        });
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!settingsOpen || settingsSection !== "defaultAgent") {
      return;
    }
    void refreshCoreAvailability({ useCache: true });
  }, [settingsOpen, settingsSection, refreshCoreAvailability]);

  useEffect(() => {
    if (!window.eco) {
      return;
    }
    void refreshSkillsList(currentProjectPath);
    void refreshGrokAgentsList(currentProjectPath);
  }, [currentProjectPath]);

  useEffect(() => {
    if (!window.eco || !currentProjectPath) {
      setProjectMcpSettings(undefined);
      setProjectIntegrationsSettings(undefined);
      setProjectOrchestrationSettings(undefined);
      setProjectSkillsSettings(undefined);
      return;
    }
    let cancelled = false;
    setProjectMcpSettings(undefined);
    setProjectIntegrationsSettings(undefined);
    setProjectOrchestrationSettings(undefined);
    void window.eco
      .getProjectMcpSettings(currentProjectPath)
      .then((snapshot) => {
        if (!cancelled) setProjectMcpSettings(snapshot);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    void window.eco
      .getProjectIntegrationsSettings(currentProjectPath)
      .then((snapshot) => {
        if (!cancelled) setProjectIntegrationsSettings(snapshot);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    void window.eco
      .getProjectOrchestrationSettings(currentProjectPath)
      .then((snapshot) => {
        if (!cancelled) setProjectOrchestrationSettings(snapshot);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    void window.eco
      .getProjectSkillsSettings(currentProjectPath)
      .then((snapshot) => {
        if (!cancelled) setProjectSkillsSettings(snapshot);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [currentProjectPath]);

  useEffect(() => {
    setComposerPlusMenuOpen(false);
    setComposerRoutePopoverOpen(false);
    setScheduledMessageEditor(undefined);
    setComposerSubagentsOrigin(undefined);
    setComposerPlusReturnToSubagents(false);
  }, [activeThread?.id, currentProjectPath]);

  // Grok ACP is available when CLI probe succeeds (legacy acpAgentsEnabled switch has no UI).
  const showAcpGrok = coreAvailability?.grok.available === true;

  useEffect(() => {
    const next = resolveDraftCoreKindWhenAcpHidden({
      draftCoreKind: newThreadCoreKind,
      coreAvailabilityResolved: coreAvailability !== undefined,
      showAcpGrok: showAcpGrok || Boolean(draftAntigravityAccountId),
      selectionInFlight: acpEnableInFlight || grokProbeLoading,
      ...(workflowSettings.defaultCoreKind !== undefined
        ? { defaultCoreKind: workflowSettings.defaultCoreKind }
        : {}),
    });
    if (next !== undefined) {
      setNewThreadCoreKind(next);
    }
  }, [
    newThreadCoreKind,
    showAcpGrok,
    draftAntigravityAccountId,
    coreAvailability,
    acpEnableInFlight,
    grokProbeLoading,
    workflowSettings.defaultCoreKind,
  ]);

  const composerCoreKind = activeThread?.coreKind ?? newThreadCoreKind;
  const composerAntigravity = composerCoreKind === "acp" &&
    (activeThread ? activeThread.acpAgentId === "antigravity" : Boolean(draftAntigravityAccountId));
  const composerAntigravityAccountId = activeThread ? activeThread.runtimeConfig?.antigravityAccountId : draftAntigravityAccountId;
  useEffect(() => {
    if (!window.eco?.listAntigravityAccounts) {
      setAntigravityAccountsLoaded(true);
      return;
    }
    let cancelled = false;
    void window.eco.listAntigravityAccounts().then(accounts => {
      if (!cancelled) {
        setAntigravityAccounts(accounts);
        setAntigravityAccountsLoaded(true);
      }
    }).catch(caught => {
      if (!cancelled) {
        setAntigravityAccountsLoaded(true);
        if (workflowSettings.defaultAntigravityAccountId) setError(errorMessage(caught));
      }
    });
    return () => { cancelled = true; };
  }, [workflowSettings.defaultAntigravityAccountId]);
  const antigravityLoginGeneration = antigravityAccounts.find(account => account.id === composerAntigravityAccountId)?.loginGeneration ??
    activeThread?.runtimeConfig?.antigravityLoginGeneration;
  const antigravityCatalog = antigravityCatalogs.get(JSON.stringify([composerAntigravityAccountId, antigravityLoginGeneration, undefined]));
  const draftAntigravityModel = composerAntigravityAccountId ? draftAntigravityModels[composerAntigravityAccountId] : undefined;
  const composerAntigravityModelId = activeThread
    ? activeThread.runtimeConfig?.antigravityModelId
    : draftAntigravityModel?.modelId;
  const composerAntigravityThinkingLevel = activeThread
    ? activeThread.runtimeConfig?.antigravityThinkingLevel
    : draftAntigravityModel?.thinkingLevel;
  const antigravityDefaultModelId = antigravityCatalog?.catalog?.modelId;
  const composerAntigravitySelectedModelId = composerAntigravityModelId ??
    (!activeThread ? antigravityDefaultModelId : undefined);
  const antigravityEffortModelId = composerAntigravityModelId && composerAntigravityModelId !== antigravityDefaultModelId
    ? composerAntigravityModelId : undefined;
  const antigravityThinkingCatalog = antigravityEffortModelId
    ? antigravityCatalogs.get(JSON.stringify([composerAntigravityAccountId, antigravityLoginGeneration, antigravityEffortModelId]))
    : antigravityCatalog;
  const antigravityReadyCatalog = antigravityCatalog?.loading ? undefined : antigravityCatalog?.catalog;
  const antigravityCatalogError = antigravityCatalog?.error ?? antigravityThinkingCatalog?.error;
  useEffect(() => {
    if (composerAntigravity && composerAntigravityAccountId) {
      refreshAntigravityModels(composerAntigravityAccountId, antigravityLoginGeneration);
    }
  }, [composerAntigravity, composerAntigravityAccountId, antigravityLoginGeneration, antigravityCatalog, refreshAntigravityModels]);
  useEffect(() => {
    if (composerAntigravity && composerAntigravityAccountId && antigravityReadyCatalog && antigravityEffortModelId) {
      refreshAntigravityModels(composerAntigravityAccountId, antigravityLoginGeneration, antigravityEffortModelId);
    }
  }, [composerAntigravity, composerAntigravityAccountId, antigravityLoginGeneration, antigravityReadyCatalog, antigravityEffortModelId, refreshAntigravityModels]);
  const antigravityAgentsThreadId = activeThread?.id;
  const antigravityAgentsProjectPath = activeThread?.workspacePath ?? currentProjectPath;
  const antigravityAgentsContext = useMemo((): AntigravityAgentsViewRequest => ({
    ...(antigravityAgentsThreadId ? { threadId: antigravityAgentsThreadId } : {}),
    ...(antigravityAgentsProjectPath ? { projectId: antigravityAgentsProjectPath, projectPath: antigravityAgentsProjectPath } : {}),
    ...(composerAntigravityAccountId ? { accountId: composerAntigravityAccountId } : {}),
  }), [antigravityAgentsThreadId, antigravityAgentsProjectPath, composerAntigravityAccountId]);
  const antigravityAgentsSurface = JSON.stringify([antigravityAgentsContext, activeWorkspacePath, activeThread?.workLocation?.worktree?.id]);
  const antigravityAgentsScope = JSON.stringify([antigravityAgentsSurface, activeThread?.status]);
  const canOpenAntigravityAgents = Boolean(!settingsOpen && composerAntigravity && antigravityAgentsProjectPath);
  const antigravityAgentsOpen = canOpenAntigravityAgents && antigravityAgentsOpenAt === antigravityAgentsSurface;
  useEffect(() => {
    setAntigravityAgentsOpenAt(current => (!canOpenAntigravityAgents || current !== antigravityAgentsSurface) ? undefined : current);
  }, [canOpenAntigravityAgents, antigravityAgentsSurface]);
  const refreshAntigravityAgentList = () => setAntigravityAgentsRevision(value => value + 1);
  useEffect(() => {
    if (!antigravityAgentsOpen) return;
    const read = window.eco?.getAntigravityManagedAgents;
    if (!read) {
      setAntigravityAgentsFailure({ scope: antigravityAgentsScope, message: t("composer.antigravityRolesUnavailable") });
      return;
    }
    const epoch = ++antigravityAgentsRequestEpoch.current;
    setAntigravityAgentsFailure(undefined);
    void read(antigravityAgentsContext)
      .then(view => {
        if (antigravityAgentsRequestEpoch.current === epoch) setAntigravityAgentsSnapshot({ scope: antigravityAgentsScope, view });
      })
      .catch(caught => {
        if (antigravityAgentsRequestEpoch.current === epoch) setAntigravityAgentsFailure({ scope: antigravityAgentsScope, message: errorMessage(caught) });
      });
    return () => { ++antigravityAgentsRequestEpoch.current; };
  }, [antigravityAgentsOpen, antigravityAgentsContext, antigravityAgentsScope, antigravityAgentsRevision, t]);
  const antigravityAgentReadError = antigravityAgentsFailure?.scope === antigravityAgentsScope
    ? antigravityAgentsFailure.message : undefined;
  const antigravityAgentsView = !antigravityAgentReadError && antigravityAgentsSnapshot?.scope === antigravityAgentsScope
    ? antigravityAgentsSnapshot.view : undefined;
  const manageAntigravityAgent = async (action: AntigravityRosterAction) => {
    const request = action.kind === "export"
      ? { context: antigravityAgentsContext, action: action.kind, roleId: action.roleId, scope: action.scope } as const
      : { context: antigravityAgentsContext, action: action.kind, ref: action.ref } as const;
    const bridge = window.eco;
    if (!bridge?.manageAntigravityAgent) return;
    const result = await bridge.manageAntigravityAgent(request);
    // List reads have their own epochs. A concurrent refresh may affect which
    // list is visible, but cannot turn a completed mutation into no result.
    refreshAntigravityAgentList();
    return result;
  };
  useEffect(() => window.eco?.onAntigravityQuotaChanged(event => {
    if (!("quota" in event)) return;
    setAntigravityAccounts(current => {
      let changed = false;
      const next = current.map(account => {
        if (account.id !== event.accountId) return account;
        if (account.loginGeneration && account.loginGeneration !== event.loginGeneration) return account;
        if (account.quota && account.quota.fetchedAt >= event.quota.fetchedAt) return account;
        changed = true;
        return { ...account, quota: event.quota };
      });
      return changed ? next : current;
    });
  }), []);
  const composerUsesGrok = composerCoreKind === "acp" && !composerAntigravity;
  const defaultUsableGrokAccountId = useMemo(() => {
    const now = Date.now();
    const usable = grokApiKeys.filter((account) => account.enabled && account.oauthExpiresAt !== 0);
    return (
      usable.find((account) => account.oauthExpiresAt == null || account.oauthExpiresAt > now)?.id ??
      usable[0]?.id
    );
  }, [grokApiKeys]);
  const grokAccountId = activeThread
    ? activeThread.runtimeConfig?.grokAccountId
    : (composerRuntimeConfig?.grokAccountId ?? defaultUsableGrokAccountId);
  const grokThreadId = activeThread?.id;
  const grokCatalog = grokModelCatalogs.get(grokCatalogKey(grokAccountId, grokThreadId));
  const grokModels = grokCatalog?.models ?? emptyGrokModels;
  const grokModelsLoading = grokCatalog?.loading ?? false;
  const grokModelsError = grokCatalog?.error;
  const knownGrokModels = useMemo(() => {
    const byId = new Map<string, GrokModelOption>();
    for (const catalog of grokModelCatalogs.values()) {
      for (const model of catalog.models) {
        if (!byId.has(model.id)) byId.set(model.id, model);
      }
    }
    return [...byId.values()];
  }, [grokModelCatalogs]);
  const configuredGrokModelId = resolveAcpGrokModelIdForSend({
    runtimeConfig: composerRuntimeConfig,
    ...(workflowSettings.acpGrokModelId !== undefined
      ? { workflowDefault: workflowSettings.acpGrokModelId }
      : {}),
  });
  const composerAcpSelectedModelId = useMemo(() => configuredGrokModelId
    ? findAcpWireModelId(configuredGrokModelId, grokModels.map(model => ({
        modelId: model.id, name: model.displayName,
      })))
    : undefined, [configuredGrokModelId, grokModels]);
  const grokModelHintIssue = composerUsesGrok && grokCatalog && configuredGrokModelId && !composerAcpSelectedModelId && !grokModelsLoading
    ? grokModelsError
      ? t("settings.acpModel.loadError", { error: formatUserFacingError(grokModelsError, { translate: t }) })
      : t("settings.acpModel.unavailableSelection", {
          model: formatAcpModelLabel(
            configuredGrokModelId,
            t,
            knownGrokModels.find(model => model.id === configuredGrokModelId),
          ),
        })
    : undefined;
  const grokModelSendIssue = composerUsesGrok && grokCatalog && configuredGrokModelId && !composerAcpSelectedModelId
    ? grokModelsLoading
      ? t("settings.acpModel.loading")
      : grokModelHintIssue
    : undefined;
  const defaultModelHarness = globalModelHarness ?? (isOrchestrationHarness(workflowSettings.defaultCoreKind)
    ? workflowSettings.defaultCoreKind
    : DEFAULT_CORE_KIND);
  const supportsComposerModel = useCallback((coreKind: CoreKind, providerId: string) =>
    supportsMainModelProvider(coreKind, providerId, (id) => isCodexLoginProvider(id, settings.providers)),
  [settings.providers]);
  const compatibleOrchestrationSelection = useCallback((
    coreKind: CoreKind,
    orchestrationSelection: OrchestrationSelection,
  ) => resolveHarnessOrchestrationSelection(coreKind, settings, { orchestrationSelection }), [settings]);
  const globalSelectionForHarness = useCallback((defaults: WorkflowSettingsSnapshot, coreKind: CoreKind) =>
    resolveHarnessOrchestrationSelection(coreKind, settings, {
      harnessSelections: defaults.harnessSelections,
      orchestrationSelection: defaults.defaultOrchestrationSelection,
    }), [settings]);
  const effectiveDefaultOrchestrationSelection = globalSelectionForHarness(workflowSettings, defaultModelHarness);
  const composerGlobalOrchestrationSelection = globalSelectionForHarness(workflowSettings, composerCoreKind);
  const projectModelSettings = projectOrchestrationSettings?.workspacePath === currentProjectPath
    ? projectOrchestrationSettings : undefined;
  const projectOrchestrationSelection = projectModelSettings
    ? resolveHarnessOrchestrationSelection(composerCoreKind, settings, projectModelSettings)
    : undefined;
  const composerProjectSelectionReady = Boolean(activeThread || !currentProjectPath || projectModelSettings);
  const draftGrokModelId = projectModelSettings?.grokModelId === undefined
    ? workflowSettings.acpGrokModelId
    : projectModelSettings.grokModelId ?? undefined;
  const composerAvailableSkills = useMemo(() => {
    if (composerAntigravity) return skillsSnapshot?.antigravitySkills ?? [];
    const projectSkills = skillsSnapshot?.projectSkills ?? [];
    const userSkills = skillsSnapshot?.userSkills ?? [];
    const candidates =
      composerCoreKind === "codex"
        ? [...projectSkills, ...userSkills].filter((skill) =>
            isSkillAvailableForCore(skill, composerCoreKind),
          )
        : [
            ...listSdkReadyProjectSkills(projectSkills),
            ...dedupeSkillsByName(
              userSkills.filter((skill) => isSkillAvailableForCore(skill, composerCoreKind)),
            ),
          ];
    return [
      ...new Map(candidates.map((skill) => [skill.settingsKey ?? skill.skillFilePath, skill])).values(),
    ];
  }, [composerAntigravity, composerCoreKind, skillsSnapshot?.antigravitySkills, skillsSnapshot?.projectSkills, skillsSnapshot?.userSkills]);
  const composerSkillsEnabled = useMemo(
    () =>
      deriveSkillsEnabled(composerAvailableSkills, {
        ...((activeThread || composerAntigravity) && composerRuntimeConfig?.skillsEnabled
          ? { existing: composerRuntimeConfig.skillsEnabled }
          : {}),
        ...(!composerAntigravity && projectSkillsSettings?.enabledByPath ? { remembered: projectSkillsSettings.enabledByPath } : {}),
      }),
    [
      activeThread?.id,
      composerAvailableSkills,
      composerAntigravity,
      composerRuntimeConfig?.skillsEnabled,
      projectSkillsSettings?.enabledByPath,
    ],
  );
  const slashPickerSkills = useMemo(
    () =>
      dedupeSkillsByName(
        composerAvailableSkills.filter(
          (skill) => composerSkillsEnabled[skill.settingsKey ?? skill.skillFilePath],
        ),
      ),
    [composerAvailableSkills, composerSkillsEnabled],
  );
  const composerSupportsSkills = true;
  const projectAgentsOnly = useMemo(
    () =>
      composerCoreKind === "claude"
        ? (skillsSnapshot?.agentsOnlySkills ?? []).filter((skill) => skill.source === "project")
        : [],
    [composerCoreKind, skillsSnapshot?.agentsOnlySkills],
  );
  const projectCoreSkills = useMemo(
    () => composerAvailableSkills.filter((skill) => skill.source === "project"),
    [composerAvailableSkills],
  );
  const showProjectSkillsPanel =
    Boolean(currentProjectPath) &&
    (isLoadingSkills || projectCoreSkills.length > 0 || projectAgentsOnly.length > 0);
  const activeAcpCommands = useMemo(() => {
    if (composerCoreKind !== "acp" || !activeThread?.id) {
      return [];
    }
    return acpAvailableCommandsByThread[activeThread.id] ?? [];
  }, [acpAvailableCommandsByThread, activeThread?.id, composerCoreKind]);
  const composerSkillSlash = useMemo(() => parseSlashQuery(prompt, composerCursor), [prompt, composerCursor]);
  const referencedSkillNames = useMemo(() => new Set(parseExplicitSkillNames(prompt)), [prompt]);
  const composerSkillMatches = useMemo(() => {
    if (!composerSkillSlash) {
      return [];
    }
    return filterSkillsForSlash(composerSkillSlash.query, slashPickerSkills, referencedSkillNames);
  }, [composerSkillSlash, slashPickerSkills, referencedSkillNames]);
  const composerAcpCommandMatches = useMemo(() => {
    if (!composerSkillSlash || activeAcpCommands.length === 0) {
      return [];
    }
    const matches = filterAcpCommandsForSlash(composerSkillSlash.query, activeAcpCommands);
    if (!composerAntigravity) return matches;
    const globalNames = new Set(slashPickerSkills.map(skill => skill.name));
    return matches.filter(command => !globalNames.has(command.name));
  }, [composerSkillSlash, activeAcpCommands, composerAntigravity, slashPickerSkills]);
  const composerSlashTotalMatches = composerSkillMatches.length + composerAcpCommandMatches.length;
  const composerSkillPopoverOpen =
    !answerRequest &&
    composerSupportsSkills &&
    Boolean(composerSkillSlash) &&
    (slashPickerSkills.length > 0 || activeAcpCommands.length > 0);

  useEffect(() => {
    setComposerSkillActiveIndex(Math.max(0, composerSlashTotalMatches - 1));
  }, [composerSkillSlash?.query, composerSkillSlash?.start, composerSlashTotalMatches]);

  const buildComposerDefaultConfig = useCallback(
    (options?: {
      planModeOverride?: boolean;
      workflowDefaults?: WorkflowSettingsSnapshot;
      orchestrationSelection?: OrchestrationSelection;
    }): ThreadRuntimeConfig | undefined => {
      try {
        const defaults = options?.workflowDefaults ?? workflowSettings;
        if (currentProjectPath && !projectModelSettings) return undefined;
        if (composerCoreKind === "acp") {
          return buildAcpThreadRuntimeConfig({
            ...(draftGrokModelId ? { grokModelId: draftGrokModelId } : {}),
            sessionMode: options?.planModeOverride ? "plan" : "agent",
            bashReviewMode: normalizeBashReviewMode(defaults.defaultBashReviewMode),
            ...(defaults.defaultAuxiliaryModel ? { auxiliaryModel: defaults.defaultAuxiliaryModel } : {}),
            ...(defaults.defaultApprovalModel ? { approvalModel: defaults.defaultApprovalModel } : {}),
            ...(defaults.defaultVisionModel ? { visionModel: defaults.defaultVisionModel } : {}),
          });
        }
        const projectMcpServersEnabled =
          projectMcpSettings?.workspacePath === currentProjectPath
            ? projectMcpSettings?.enabledByServer
            : undefined;
        const rememberedMcpServersEnabled =
          projectMcpServersEnabled && Object.keys(projectMcpServersEnabled).length > 0
            ? projectMcpServersEnabled
            : defaults.mcpServersEnabled;
        const rememberedIntegrationsEnabled =
          projectIntegrationsSettings && projectIntegrationsSettings.workspacePath === currentProjectPath
            ? projectIntegrationsSettings.enabled
            : defaults.integrationsEnabled;
        const orchestrationSelection =
          options?.orchestrationSelection ??
          projectOrchestrationSelection ??
          globalSelectionForHarness(defaults, composerCoreKind);
        if (!hasCompleteOrchestrationSelection(orchestrationSelection)) {
          return undefined;
        }
        const workflowDefaults = {
          ...defaults,
          sessionMode: options?.planModeOverride ? ("plan" as const) : ("agent" as const),
          ...(rememberedMcpServersEnabled ? { mcpServersEnabled: rememberedMcpServersEnabled } : {}),
          ...(rememberedIntegrationsEnabled ? { integrationsEnabled: rememberedIntegrationsEnabled } : {}),
        };
        return buildThreadRuntimeConfigFromDefaults({
          settings,
          workflowDefaults,
          mcpServers: mcpSettings.servers,
          orchestrationSelection,
        });
      } catch {
        return undefined;
      }
    },
    [
      settings,
      workflowSettings,
      mcpSettings.servers,
      currentProjectPath,
      projectMcpSettings,
      projectIntegrationsSettings,
      projectOrchestrationSelection,
      projectModelSettings,
      composerCoreKind,
      draftGrokModelId,
      globalSelectionForHarness,
    ],
  );

  const resetComposerDefaultConfig = useCallback(() => {
    setComposerRuntimeConfig(buildComposerDefaultConfig() ?? null);
  }, [buildComposerDefaultConfig]);

  const composerRuntimeScope = activeThread?.id ?? JSON.stringify([currentProjectPath, composerCoreKind]);
  const lastComposerRuntimeScope = useRef<string | undefined>(undefined);
  const pendingDraftRuntimeConfigRef = useRef<{ scope: string; config: ThreadRuntimeConfig } | undefined>(undefined);
  useLayoutEffect(() => {
    const scopeChanged = lastComposerRuntimeScope.current !== composerRuntimeScope;
    lastComposerRuntimeScope.current = composerRuntimeScope;
    if (activeThread?.runtimeConfig) {
      pendingDraftRuntimeConfigRef.current = undefined;
      setComposerRuntimeConfig((current) => {
        const next = activeThread.runtimeConfig!;
        return current && threadRuntimeConfigsEquivalent(current, next) ? current : next;
      });
      return;
    }
    if (scopeChanged) {
      const pending = pendingDraftRuntimeConfigRef.current;
      if (pending && pending.scope === composerRuntimeScope) {
        pendingDraftRuntimeConfigRef.current = undefined;
        setComposerRuntimeConfig(pending.config);
        return;
      }
      pendingDraftRuntimeConfigRef.current = undefined;
      setComposerRuntimeConfig(buildComposerDefaultConfig() ?? null);
      return;
    }
    if (composerCoreKind === "acp") {
      setComposerRuntimeConfig((current) => current ?? buildComposerDefaultConfig() ?? null);
      return;
    }
    setComposerRuntimeConfig((current) => {
      if (
        current?.orchestrationSelection &&
        hasCompleteOrchestrationSelection(current.orchestrationSelection)
      ) {
        try {
          if (!compatibleOrchestrationSelection(composerCoreKind, current.orchestrationSelection)) {
            return buildComposerDefaultConfig() ?? null;
          }
          const refreshed = materializeThreadOrchestrationSnapshot(settings, current.orchestrationSelection);
          const next: ThreadRuntimeConfig = {
            ...current,
            ...refreshed,
            subagentEnabled: deriveSubagentEnabledFromSnapshot(
              refreshed.resolvedOrchestrationSnapshot!,
              current.subagentEnabled,
            ),
          };
          return threadRuntimeConfigsEquivalent(current, next) ? current : next;
        } catch {
          return current;
        }
      }
      // A deliberately cleared main model is an editable draft, not a request
      // to import another model from the global defaults.
      if (current?.orchestrationSelection) return current;
      const defaults = buildComposerDefaultConfig();
      if (!defaults) {
        return current;
      }
      return current && threadRuntimeConfigsEquivalent(current, defaults) ? current : defaults;
    });
  }, [
    activeThread?.runtimeConfig,
    buildComposerDefaultConfig,
    compatibleOrchestrationSelection,
    composerRuntimeScope,
    composerCoreKind,
    settings.mainAgentConfigs,
    settings.mainAgentPrompts,
    workflowSettings.acpGrokModelId,
  ]);

  const selectedOrchestrationSnapshot = useMemo(
    () =>
      composerRuntimeConfig ? resolveThreadOrchestrationSnapshot(settings,
        pruneThreadRuntimeConfigReferences(settings, projectRetiredSubagentPreset(composerRuntimeConfig))) : undefined,
    [settings, composerRuntimeConfig],
  );
  // "指定子代理执行已批准计划": the delegation roster shown on the plan card comes from
  // the thread's locked orchestration snapshot (the host re-validates before arming).
  const planDelegationAgents = useMemo<readonly PlanDelegationAgentOption[]>(
    () => listPlanDelegationAgents(selectedOrchestrationSnapshot),
    [selectedOrchestrationSnapshot],
  );
  const composerMcpSettings = useMemo(() => {
    const availableServerKeys = listEnabledGlobalMcpServerKeys(mcpSettings.servers);
    if (availableServerKeys.length === 0) {
      return {};
    }
    const projectMcpServersEnabled =
      projectMcpSettings?.workspacePath === currentProjectPath
        ? projectMcpSettings?.enabledByServer
        : undefined;
    const projectRemembered =
      projectMcpServersEnabled && Object.keys(projectMcpServersEnabled).length > 0
        ? projectMcpServersEnabled
        : workflowSettings.mcpServersEnabled;
    return deriveMcpServersEnabled(availableServerKeys, {
      ...(composerRuntimeConfig?.mcpServersEnabled
        ? { existing: composerRuntimeConfig.mcpServersEnabled }
        : {}),
      ...(!activeThread?.id && projectRemembered ? { remembered: projectRemembered } : {}),
    });
  }, [
    activeThread?.id,
    composerRuntimeConfig?.mcpServersEnabled,
    currentProjectPath,
    mcpSettings.servers,
    projectMcpSettings,
    workflowSettings.mcpServersEnabled,
  ]);
  const composerIntegrationSettings = useMemo(
    () => {
      const remembered =
        projectIntegrationsSettings && projectIntegrationsSettings.workspacePath === currentProjectPath
          ? projectIntegrationsSettings.enabled
          : workflowSettings.integrationsEnabled;
      if (activeThread?.id) {
        return composerRuntimeConfig?.integrationsEnabled ?? { browser: false };
      }
      return withDefaultBrowserIntegration(
        composerRuntimeConfig?.integrationsEnabled ?? remembered,
        remembered?.browser,
      );
    },
    [
      activeThread?.id,
      composerRuntimeConfig?.integrationsEnabled,
      currentProjectPath,
      projectIntegrationsSettings,
      workflowSettings.integrationsEnabled,
    ],
  );
  const effectiveComposerRuntimeConfig = useMemo(
    () =>
      buildEffectiveComposerRuntimeConfig(composerRuntimeConfig, {
        hasThread: Boolean(activeThread),
        skillsEnabled: composerSkillsEnabled,
        mcpServersEnabled: composerMcpSettings,
        integrationsEnabled: composerIntegrationSettings,
      }),
    [
      activeThread?.id,
      composerRuntimeConfig,
      composerIntegrationSettings,
      composerMcpSettings,
      composerSkillsEnabled,
    ],
  );
  const resolveComposerRuntimeConfigForSend = useCallback((): ThreadRuntimeConfig | null => {
    if (!composerProjectSelectionReady) return null;
    const base = effectiveComposerRuntimeConfig ?? composerRuntimeConfig;
    if (composerCoreKind === "acp") {
      if (grokModelSendIssue) return null;
      if (composerAntigravity && !composerAntigravityAccountId) return null;
      const sendAntigravityModelId = composerAntigravityModelId ?? antigravityDefaultModelId;
      return buildAcpThreadRuntimeConfig({
        ...(composerAntigravity
          ? {
              antigravityAccountId: composerAntigravityAccountId!,
              ...(sendAntigravityModelId ? { antigravityModelId: sendAntigravityModelId } : {}),
              ...(sendAntigravityModelId && composerAntigravityThinkingLevel ? { antigravityThinkingLevel: composerAntigravityThinkingLevel } : {}),
            }
          : {
              ...(composerAcpSelectedModelId ? { grokModelId: composerAcpSelectedModelId } : {}),
              ...(grokAccountId ? { grokAccountId } : {}),
            }),
        sessionMode: composerAntigravity
          ? base?.sessionMode === "plan"
            ? "plan"
            : "agent"
          : base?.sessionMode ?? "agent",
        bashReviewMode:
          base?.bashReviewMode ?? normalizeBashReviewMode(workflowSettings.defaultBashReviewMode),
        ...(base?.subagentEnabled ? { subagentEnabled: base.subagentEnabled } : {}),
        ...((base ? base.auxiliaryModel : workflowSettings.defaultAuxiliaryModel)
          ? { auxiliaryModel: base ? base.auxiliaryModel : workflowSettings.defaultAuxiliaryModel }
          : {}),
        ...((base?.approvalModel ?? workflowSettings.defaultApprovalModel)
          ? { approvalModel: base?.approvalModel ?? workflowSettings.defaultApprovalModel }
          : {}),
        ...((base ? base.visionModel : workflowSettings.defaultVisionModel)
          ? { visionModel: base ? base.visionModel : workflowSettings.defaultVisionModel }
          : {}),
        ...(base?.mcpServersEnabled ? { mcpServersEnabled: base.mcpServersEnabled } : {}),
        ...(base?.integrationsEnabled ? { integrationsEnabled: base.integrationsEnabled } : {}),
        ...(base?.skillsEnabled ? { skillsEnabled: base.skillsEnabled } : {}),
      });
    }
    const sessionSelection =
      base?.orchestrationSelection && hasCompleteOrchestrationSelection(base.orchestrationSelection)
        ? base.orchestrationSelection
        : undefined;
    const selection = activeThread
      ? sessionSelection
      : (sessionSelection ??
        (hasCompleteOrchestrationSelection(projectOrchestrationSelection)
          ? projectOrchestrationSelection
          : undefined) ??
        composerGlobalOrchestrationSelection);
    if (!hasCompleteOrchestrationSelection(selection) ||
        !compatibleOrchestrationSelection(composerCoreKind, selection)) {
      return null;
    }
    try {
      const shell =
        base ??
        buildThreadRuntimeConfigFromDefaults({
          settings,
          workflowDefaults: { ...workflowSettings, sessionMode: "agent" },
          orchestrationSelection: selection,
          mcpServers: mcpSettings.servers,
        });
      const lockedSnapshot = activeThread ? base?.resolvedOrchestrationSnapshot : undefined;
      const materialized = lockedSnapshot
        ? {
            orchestrationSelection: selection,
            resolvedOrchestrationSnapshot: lockedSnapshot,
          }
        : materializeThreadOrchestrationSnapshot(settings, selection);
      if (!supportsComposerModel(composerCoreKind, materialized.resolvedOrchestrationSnapshot.mainAgent.modelRef.providerId)) {
        return null;
      }
      return {
        ...shell,
        ...materialized,
        ...(base?.mainAgentModelOverride ? { mainAgentModelOverride: base.mainAgentModelOverride } : {}),
        ...(base?.mainAgentSystemPromptPresetOverride
          ? { mainAgentSystemPromptPresetOverride: base.mainAgentSystemPromptPresetOverride }
          : {}),
        ...(effectiveComposerRuntimeConfig?.mcpServersEnabled
          ? { mcpServersEnabled: effectiveComposerRuntimeConfig.mcpServersEnabled }
          : {}),
        ...(effectiveComposerRuntimeConfig?.skillsEnabled
          ? { skillsEnabled: effectiveComposerRuntimeConfig.skillsEnabled }
          : {}),
        subagentEnabled: deriveSubagentEnabledFromSnapshot(
          materialized.resolvedOrchestrationSnapshot!,
          base?.subagentEnabled ?? shell.subagentEnabled,
        ),
        sessionMode: base?.sessionMode ?? shell.sessionMode,
        bashReviewMode: base?.bashReviewMode ?? shell.bashReviewMode,
      };
    } catch {
      return null;
    }
  }, [composerAntigravity, composerAntigravityAccountId, composerAntigravityModelId, antigravityDefaultModelId, composerAntigravityThinkingLevel, composerAcpSelectedModelId, grokAccountId, grokModelSendIssue,
    composerRuntimeConfig,
    composerCoreKind,
    composerGlobalOrchestrationSelection,
    composerProjectSelectionReady,
    compatibleOrchestrationSelection,
    supportsComposerModel,
    effectiveComposerRuntimeConfig,
    activeThread,
    mcpSettings.servers,
    settings,
    workflowSettings,
    projectOrchestrationSelection,
  ]);
  // Built-in OpenAI (auth.json) is Codex-exclusive; other kernels cannot call it via the gateway.
  const composerUsableProviders = useMemo(
    () =>
      composerCoreKind === "codex"
        ? settings.providers
        : settings.providers.filter((provider) => !isBuiltInOpenAiProvider(provider)),
    [composerCoreKind, settings.providers],
  );
  const templateMainModel = useMemo<ComposerModelOption | undefined>(() => {
    if (!selectedOrchestrationSnapshot) {
      return undefined;
    }
    const route = runtimeRoleRoutesFromOrchestrationSnapshot(selectedOrchestrationSnapshot).find(
      (candidate) => candidate.role === "main",
    );
    if (!route) {
      return undefined;
    }
    // Built-in OpenAI (auth.json) is only usable with the Codex kernel.
    const provider = composerUsableProviders.find((candidate) => candidate.id === route.providerId);
    if (!provider) {
      return undefined;
    }
    return {
      providerId: route.providerId,
      providerName: provider.name.trim() || route.providerId,
      modelId: route.modelId,
      ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
      ...(route.thinkingEffort ? { thinkingEffort: route.thinkingEffort } : {}),
      ...(route.serviceTier ? { serviceTier: route.serviceTier } : {}),
    };
  }, [composerUsableProviders, selectedOrchestrationSnapshot]);
  const composerMainAgentModelOverride = resolveMainAgentModelOverrideForProvider(
    templateMainModel?.providerId,
    composerRuntimeConfig?.mainAgentModelOverride,
  );
  const composerUsesCodexAccount = activeThread
    ? isCodexAuthThread(activeThread)
    : composerCoreKind === "codex" &&
      (composerMainAgentModelOverride?.providerId ?? templateMainModel?.providerId) === "openai";
  const activeRoutes = useMemo(() => {
    return selectedOrchestrationSnapshot
      ? runtimeRoleRoutesFromOrchestrationSnapshot(
          selectedOrchestrationSnapshot,
          composerMainAgentModelOverride,
        )
      : [];
  }, [composerMainAgentModelOverride, selectedOrchestrationSnapshot]);

  useEffect(() => {
    if (!window.eco || activeRoutes.length === 0) {
      setRoutePricingHints([]);
      return;
    }
    void window.eco.getRoutePricing(activeRoutes).then(setRoutePricingHints);
  }, [activeRoutes, settings.providers]);

  useEffect(() => {
    if (!window.eco?.getRouteCapabilities || activeRoutes.length === 0) {
      return;
    }
    void window.eco.getRouteCapabilities(activeRoutes).then((hints) => {
      setPlannerCapability(hints.find((hint) => hint.role === "main"));
    });
  }, [activeRoutes, settings.providers]);
  const providerById = useMemo(
    () => new Map(settings.providers.map((provider) => [provider.id, provider])),
    [settings.providers],
  );
  const routesReady = selectedOrchestrationSnapshot
    ? isOrchestrationSnapshotReady(
        selectedOrchestrationSnapshot,
        providerById,
        composerMainAgentModelOverride,
      )
    : false;
  const orchestrationIssues = useMemo(
    () =>
      selectedOrchestrationSnapshot
        ? diagnoseOrchestrationSnapshotReadiness(
            selectedOrchestrationSnapshot,
            providerById,
            composerMainAgentModelOverride,
          )
        : [],
    [composerMainAgentModelOverride, providerById, selectedOrchestrationSnapshot, t],
  );
  const invalidOrchestrationFields = useMemo(
    () => invalidOrchestrationFieldsFromIssues(orchestrationIssues),
    [orchestrationIssues],
  );
  const primaryOrchestrationIssue = orchestrationIssues[0];
  const composerModelAvailability = resolveComposerModelAvailability(
    composerUsableProviders,
    templateMainModel,
    composerCoreKind,
  );
  const composerNeedsOrchestration = composerRequiresOrchestration(composerCoreKind);
  const composerShowsRoute = composerShowsRouteConfig(composerCoreKind);
  const composerRoutesReady = composerProjectSelectionReady && (!composerNeedsOrchestration || routesReady);
  const threadAcceptsInput = !activeThread || isContinuableThreadStatus(activeThread.status);
  const showBashApproval = Boolean(pendingBashApproval);
  const composerHasContent = Boolean(prompt.trim() || composerAttachments.length > 0);
  const activeConversationV2 = activeThread ? conversationV2ByThread[activeThread.id] : undefined;
  // A verified sync cursor can advance without any Feed content changing.
  // Pass the projector's content fields so receipt-only batches reuse it.
  const v2RunProjection = useMemo(
    () =>
      activeConversationV2?.conversationId !== undefined
        ? buildConversationV2OnlyProjection(
            {
              conversationId: activeConversationV2.conversationId,
              messages: activeConversationV2.messages,
              runs: activeConversationV2.runs,
              agents: activeConversationV2.agents,
              tools: activeConversationV2.tools,
              details: activeConversationV2.details,
              historyRevision: activeConversationV2.historyRevision,
              ...(activeConversationV2.projectionExtras
                ? { projectionExtras: activeConversationV2.projectionExtras }
                : {}),
            },
            activeThread?.createdAt !== undefined
              ? { createdAt: activeThread.createdAt, status: activeThread.status }
              : undefined,
          )
        : undefined,
    [
      activeConversationV2?.conversationId,
      activeConversationV2?.messages,
      activeConversationV2?.runs,
      activeConversationV2?.agents,
      activeConversationV2?.tools,
      activeConversationV2?.details,
      activeConversationV2?.projectionExtras,
      activeConversationV2?.historyRevision,
      activeThread?.createdAt,
      activeThread?.status,
    ],
  );
  // V2 is the only renderer projection source. A missing V2 state is a visible
  // bootstrap/recovery condition; it never falls back to a legacy projection or
  // local stream overlay.
  const runProjection = v2RunProjection;
  const runProjectionRef = useRef(runProjection);
  runProjectionRef.current = runProjection;
  const displayProjection = runProjection;
  const contextCompactionInFlight = isThreadContextCompactionInFlight(runProjection);
  const composerFollowUpMode = Boolean(
    activeThread &&
      shouldComposerUseFollowUpQueue({
        status: activeThread.status,
        contextCompactionInFlight,
        ...(editingFollowUpId !== undefined ? { editingFollowUpId } : {}),
        ...(activeThread.followUpQueuePaused !== undefined
          ? { followUpQueuePaused: activeThread.followUpQueuePaused }
          : {}),
      }),
  );
  const autoCompactSuspended = isThreadAutoCompactSuspended(runProjection);
  const promptCacheInvalidated =
    promptCacheTipPreferences.enabled && isThreadPromptCacheInvalidated(runProjection);
  const promptCacheBaselineByThreadRef = useRef(new ComposerPromptCacheBaseline());
  const [promptCacheBaselineVersion, setPromptCacheBaselineVersion] = useState(0);
  const latestPromptCacheAttemptId = runProjection?.attempts.at(-1)?.attemptId;
  const promptCacheThreadId = activeThread?.id;
  // The composer owns a separate draft and may still be adopting the target
  // conversation when a desktop notification opens it. Compare only the
  // committed configuration for the selected thread and its matching Feed.
  const committedPromptCacheConfig = committedComposerPromptCacheConfig({
    selectedThreadId, threadId: promptCacheThreadId, current: activeThread?.runtimeConfig,
    projectedConversationId: activeConversationV2?.conversationId, timelineLength: runProjection?.timeline.length ?? 0,
  });

  useEffect(() => {
    if (!promptCacheThreadId || !committedPromptCacheConfig) return;
    if (promptCacheBaselineByThreadRef.current.observe(promptCacheThreadId, committedPromptCacheConfig,
      latestPromptCacheAttemptId)) setPromptCacheBaselineVersion(current => current + 1);
  }, [promptCacheThreadId, committedPromptCacheConfig, latestPromptCacheAttemptId]);

  const composerPromptCacheDrift = useMemo(() => {
    if (!promptCacheThreadId || !committedPromptCacheConfig) return null;
    const baseline = promptCacheBaselineByThreadRef.current.get(promptCacheThreadId);
    if (!baseline) return null;
    const drift = resolvePromptCacheConfigDrift({
      baseline,
      current: committedPromptCacheConfig,
      settings,
      mcpServers: mcpSettings.servers,
    });
    return drift.length > 0 ? drift : null;
  }, [promptCacheThreadId, committedPromptCacheConfig, mcpSettings.servers, promptCacheBaselineVersion, settings]);
  const composerPromptCacheOrchestrationLabel =
    composerPromptCacheDrift?.includes("orchestration") && committedPromptCacheConfig
      ? resolvePromptCacheOrchestrationLabel(settings, committedPromptCacheConfig)
      : undefined;
  const composerPromptCacheHint =
    !activeThread?.pendingContextHandoff &&
    promptCacheTipPreferences.enabled &&
    composerPromptCacheDrift
      ? formatPromptCacheConfigDriftHint(
          composerPromptCacheDrift,
          composerPromptCacheOrchestrationLabel
            ? { orchestrationLabel: composerPromptCacheOrchestrationLabel }
            : undefined,
        )
      : null;
  const threadIdleCacheWarningEligible = Boolean(
    !activeThread?.pendingContextHandoff &&
      promptCacheTipPreferences.enabled &&
      activeThread &&
      runProjection?.timeline.length &&
      isContinuableThreadStatus(activeThread.status),
  );
  const threadIdleCacheWarningActivityAt = runProjection
    ? resolveLatestThreadActivityAt(runProjection.timeline)
    : undefined;

  const hasLoadedLandingComposerDraftsRef = useRef(false);
  useEffect(() => {
    if (!sidebarSearchOpen && hasLoadedLandingComposerDraftsRef.current) return undefined;
    const api = window.eco;
    if (typeof api?.listLandingComposerDrafts !== "function") return undefined;
    hasLoadedLandingComposerDraftsRef.current = true;
    let cancelled = false;
    void api
      .listLandingComposerDrafts()
      .then((drafts) => {
        if (!cancelled) {
          setPersistedLandingComposerDrafts(drafts);
        }
      })
      .catch((caught) => {
        console.error("[eco] landing composer drafts load failed", caught);
      });
    return () => {
      cancelled = true;
    };
  }, [sidebarSearchOpen]);

  function updateComposerDraftPresence(
    contextKey: string,
    snapshot?: { prompt: string; hasAttachments: boolean; updatedAt?: string },
  ): void {
    const hasDraft = Boolean(snapshot && (snapshot.prompt.trim() || snapshot.hasAttachments));
    const threadId = threadIdFromComposerContextKey(contextKey);
    if (threadId) {
      setComposerDraftPresenceByThread((current) =>
        current[threadId] === hasDraft ? current : { ...current, [threadId]: hasDraft },
      );
      return;
    }
    const projectPath = landingProjectPathFromComposerContextKey(contextKey);
    if (!projectPath) return;
    setLandingComposerDraftOverrides((current) => {
      const existing = current[projectPath];
      if (!hasDraft) {
        return existing === null ? current : { ...current, [projectPath]: null };
      }
      if (
        existing &&
        existing.prompt === snapshot!.prompt &&
        existing.hasAttachments === snapshot!.hasAttachments
      ) {
        return current;
      }
      return {
        ...current,
        [projectPath]: {
          projectPath,
          prompt: snapshot!.prompt,
          hasAttachments: snapshot!.hasAttachments,
          updatedAt: snapshot!.updatedAt ?? new Date().toISOString(),
        },
      };
    });
  }

  function updateComposerDraftSnapshot(
    contextKey: string,
    snapshot: ComposerDraft,
    updatedAt?: string,
  ): void {
    knownComposerDraftKeysRef.current.add(contextKey);
    persistComposerDraftSnapshot(composerDraftsByKeyRef.current, contextKey, snapshot);
    updateComposerDraftPresence(contextKey, {
      prompt: snapshot.prompt,
      hasAttachments: snapshot.attachments.length > 0,
      ...(updatedAt ? { updatedAt } : {}),
    });
  }

  function saveComposerDraftInBackground(
    contextKey: string,
    value: string,
    attachments: readonly ComposerImageAttachment[],
    allowUnknownBinding = false,
  ): void {
    const api = window.eco;
    if (typeof api?.saveComposerDraft !== "function" ||
      (!allowUnknownBinding && contextKey.startsWith("landing:") && !(contextKey in draftWorktreeBindingsRef.current))) {
      return;
    }
    const payload = {
      contextKey,
      ...(contextKey.startsWith("landing:") && contextKey in draftWorktreeBindingsRef.current
        ? { managedWorktreeId: draftWorktreeBindingsRef.current[contextKey] } : {}),
      prompt: value,
      ...(attachments.length > 0 ? { attachments: toPromptImageAttachments(attachments) } : {}),
    };
    void composerDraftWritesRef.current.enqueue(contextKey, () => api.saveComposerDraft(payload))
      .catch((caught) => {
        console.error("[eco] composer draft save failed", caught);
      });
  }

  function releaseFollowUpEditImages(editId: string | undefined, accepted = false): void {
    if (!editId || (!accepted && transferringFollowUpImagesRef.current.has(editId))) return;
    const paths = [...(stagedFollowUpImagePathsRef.current.get(editId) ?? [])];
    stagedFollowUpImagePathsRef.current.delete(editId);
    if (!accepted && paths.length) void window.eco?.releasePromptImages({ paths }).catch(caught =>
      console.error("[eco] prompt image release failed", caught));
  }

  function removeComposerDraft(
    contextKey: string | undefined,
    options?: { releaseAttachments?: boolean },
  ): void {
    composerImageStaging.cancelContext(contextKey);
    if (contextKey) {
      knownComposerDraftKeysRef.current.add(contextKey);
      draftWorktreeBindingsRef.current[contextKey] = null;
      if (options?.releaseAttachments !== false) {
        window.localStorage.removeItem(`plan-handoff:${contextKey}`);
        window.localStorage.removeItem(`codex-login-pending-intent:${contextKey}`);
      }
    }
    const activeOwner = contextKey && prevComposerContextKeyRef.current === contextKey;
    const editId = activeOwner ? editingFollowUpIdRef.current : undefined;
    const saved = editId ? savedComposerBeforeFollowUpEditRef.current : undefined;
    const removedAttachments = activeOwner
      ? saved ? saved.attachments as ComposerImageAttachment[] : composerAttachmentsRef.current
      : contextKey ? composerDraftsByKeyRef.current[contextKey]?.attachments ?? [] : [];
    if (editId && options?.releaseAttachments !== false) {
      releaseFollowUpEditImages(editId);
      revokeComposerAttachmentPreviews(composerAttachmentsRef.current);
      savedComposerBeforeFollowUpEditRef.current = undefined;
    }
    clearComposerDraft(composerDraftsByKeyRef.current, contextKey);
    if (!contextKey) {
      return;
    }
    updateComposerDraftPresence(contextKey);
    if (prevComposerContextKeyRef.current === contextKey) {
      composerPromptRef.current = "";
      if (options?.releaseAttachments !== false) {
        setPrompt("");
        revokeComposerAttachmentPreviews(removedAttachments);
        setComposerAttachments([]);
        setComposerRewindTarget(undefined);
      }
    } else if (options?.releaseAttachments !== false) {
      revokeComposerAttachmentPreviews(removedAttachments);
    }
    const pending = composerDraftSaveTimerRef.current;
    if (pending?.key === contextKey) {
      window.clearTimeout(pending.timer);
      composerDraftSaveTimerRef.current = undefined;
    }
    if (typeof window.eco?.deleteComposerDraft !== "function") {
      return;
    }
    // Send handoff must keep spool files until main persists them into message storage.
    const releaseAttachments = options?.releaseAttachments !== false;
    const api = window.eco;
    if (!api) return;
    if (composerContextKeyRef.current === contextKey) ++composerDraftLoadRequestRef.current;
    void composerDraftWritesRef.current.enqueue(contextKey, async () => {
      // Main releases exactly the deleted draft's owned paths. Include local
      // attachments not yet persisted, without ever removing the whole spool.
      await api.deleteComposerDraft(releaseAttachments ? contextKey : { contextKey, releaseAttachments: false });
      if (releaseAttachments) {
        const paths = [...new Set(removedAttachments.flatMap(image => image.path ? [image.path] : []))];
        if (paths.length) await api.releasePromptImages?.({ paths });
      }
    }).catch((caught) => {
        console.error("[eco] composer draft delete failed", caught);
      });
  }

  const canSendFollowUp = Boolean(
    currentProjectPath &&
      activeThread &&
      composerFollowUpMode &&
      composerHasContent &&
      !followUpBusy &&
      !isStarting &&
      !planActionBusy,
  );
  const canSendThreadMessage = Boolean(
    currentProjectPath &&
      composerHasContent &&
      composerRoutesReady &&
      !grokModelSendIssue &&
      !isStarting &&
      !planActionBusy &&
      !clarificationBusy &&
      !bashApprovalBusy &&
      !pendingClarification &&
      !pendingBashApproval &&
      !contextCompactionInFlight &&
      threadAcceptsInput,
  );
  const draftWorkLocationReady = draftWorktreeReadyKey === composerContextKey && !draftWorktreeError &&
    (!composerContextKey || !draftWorktreeBindingsRef.current[composerContextKey] ||
      newThreadWorktree?.id === draftWorktreeBindingsRef.current[composerContextKey]);
  const canSend = !composerImageDropPending && (Boolean(activeThread) || draftWorkLocationReady) && activeThread?.workLocation?.mode !== "needs_choice" && (composerFollowUpMode ? canSendFollowUp : canSendThreadMessage);
  const showClarification = Boolean(pendingClarification);
  const showComposerDockApproval = showBashApproval || showPlanApproval || showClarification;
  const showBlockingComposerDockApproval = showBashApproval || showPlanApproval || (showClarification && !answerRequest);
  const composerDockSurfaceKey = showBashApproval
    ? `bash-${pendingBashApproval!.toolUseId}`
    : showPlanApproval
      ? `plan-${activeThread?.id ?? "unknown"}`
      : showClarification
        ? `clarification-${pendingClarification!.toolUseId}`
        : "composer";

  const planFailureMessage = activeThread ? extractPlanFailureMessage(activeThread.message) : undefined;

  const composerDraftInFlightRef = useRef(
    new Map<string, ReturnType<NonNullable<typeof window.eco>["getComposerDraft"]>>(),
  );
  const fetchComposerDraftDeduped = useCallback((contextKey: string) => {
    const api = window.eco;
    if (!api?.getComposerDraft) return Promise.resolve(undefined);
    const existing = composerDraftInFlightRef.current.get(contextKey);
    if (existing) return existing;
    const request = api.getComposerDraft(contextKey).finally(() => {
      if (composerDraftInFlightRef.current.get(contextKey) === request) {
        composerDraftInFlightRef.current.delete(contextKey);
      }
    });
    composerDraftInFlightRef.current.set(contextKey, request);
    return request;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setNewThreadWorktree((current) => (current === undefined ? current : undefined));
    setDraftWorktreeError((current) => (current === undefined ? current : undefined));
    if (!composerContextKey?.startsWith("landing:")) {
      setDraftWorktreeReadyKey((current) => (current === undefined ? current : undefined));
      return;
    }
    const key = composerContextKey;
    if (key in draftWorktreeBindingsRef.current && !draftWorktreeBindingsRef.current[key]) {
      setDraftWorktreeReadyKey((current) => (current === key ? current : key));
      return;
    }
    setDraftWorktreeReadyKey((current) => (current === undefined ? current : undefined));
    async function restoreWorktreeBinding() {
      const api = window.eco;
      if (!api) throw new Error(t("desktopGlobal.app.draftLocationApi"));
      if (!(key in draftWorktreeBindingsRef.current)) {
        const draft = await fetchComposerDraftDeduped(key);
        if (cancelled) return;
        // A selection made while loading takes precedence over the persisted draft.
        if (!(key in draftWorktreeBindingsRef.current))
          draftWorktreeBindingsRef.current[key] = draft?.managedWorktreeId ?? null;
      }
      const id = draftWorktreeBindingsRef.current[key];
      if (id) {
        const item = (await api.listManagedWorktrees()).find(candidate => candidate.record.id === id);
        if (cancelled || draftWorktreeBindingsRef.current[key] !== id) return;
        if (!item || !item.exists || item.error || item.record.state !== "active" ||
          item.record.workspacePath !== key.slice("landing:".length))
          throw new Error(t("desktopGlobal.app.draftWorktreeInvalid"));
        setNewThreadWorktree(item.record);
      }
      if (!cancelled) setDraftWorktreeReadyKey(key);
    }
    void restoreWorktreeBinding().catch(caught => {
      if (!cancelled) { setDraftWorktreeError(errorMessage(caught)); setDraftWorktreeReadyKey(key); }
    });
    return () => { cancelled = true; };
  }, [composerContextKey, fetchComposerDraftDeduped]);

  function selectDraftProjectMode(mode: typeof newThreadDevelopmentMode): void {
    const key = composerContextKeyRef.current;
    if (key) {
      draftWorktreeBindingsRef.current[key] = null;
      const api = window.eco;
      const payload = { contextKey: key, prompt: composerPromptRef.current,
        attachments: toPromptImageAttachments(composerAttachmentsRef.current), managedWorktreeId: null };
      if (api) void composerDraftWritesRef.current.enqueue(key, () => api.saveComposerDraft(payload))
        .catch(caught => setDraftWorktreeError(errorMessage(caught)));
      setDraftWorktreeReadyKey(key);
    }
    setDraftWorktreeError(undefined);
    setNewThreadWorktree(undefined);
    setNewThreadDevelopmentMode(mode);
  }

  useEffect(() => {
    const prevKey = prevComposerContextKeyRef.current;
    if (prevKey !== undefined && prevKey !== composerContextKey) {
      const editId = editingFollowUpIdRef.current;
      if (editId) {
        composerImageStaging.cancelEdit({ contextKey: prevKey, followUpId: editId });
        releaseFollowUpEditImages(editId);
      }
      const saved = editId ? savedComposerBeforeFollowUpEditRef.current : undefined;
      const outgoing: ComposerDraft = {
        prompt: saved?.prompt ?? composerPromptRef.current,
        attachments: saved ? [...saved.attachments] as ComposerImageAttachment[] : composerAttachmentsRef.current,
        ...(saved?.rewindTarget
          ? { rewindTarget: saved.rewindTarget as ComposerRewindTarget }
          : !saved && composerRewindTargetRef.current ? { rewindTarget: composerRewindTargetRef.current } : {}),
      };
      // A placeholder for a not-yet-loaded draft is not an intentional empty draft.
      if (!composerDraftInFlightRef.current.has(prevKey) || knownComposerDraftKeysRef.current.has(prevKey) ||
        outgoing.prompt || outgoing.attachments.length) {
        updateComposerDraftSnapshot(prevKey, outgoing);
        saveComposerDraftInBackground(prevKey, outgoing.prompt, outgoing.attachments);
      }
    }

    if (prevKey !== composerContextKey) {
      const draft = composerContextKey ? composerDraftsByKeyRef.current[composerContextKey] : undefined;
      const threadId = composerContextKey ? threadIdFromComposerContextKey(composerContextKey) : undefined;
      const prevThreadId = prevKey ? threadIdFromComposerContextKey(prevKey) : undefined;
      if (editingFollowUpIdRef.current && prevThreadId) {
        void releaseThreadFollowUpEditingLock(prevThreadId).catch((caught) => setError(errorMessage(caught)));
      }
      const nextPrompt = draft?.prompt ?? "";
      editingFollowUpIdRef.current = undefined;
      editingFollowUpThreadIdRef.current = undefined;
      savedComposerBeforeFollowUpEditRef.current = undefined;
      setEditingFollowUpId(undefined);
      composerPromptRef.current = nextPrompt;
      setPrompt(nextPrompt);
      setComposerAttachments(
        draft?.attachments ? [...draft.attachments] : [],
      );
      setComposerRewindTarget(
        draft?.rewindTarget &&
          (!threadId || draft.rewindTarget.threadId === threadId)
          ? draft.rewindTarget
          : undefined,
      );
      setComposerImageNotice(undefined);
      prevComposerContextKeyRef.current = composerContextKey;

      const requestId = ++composerDraftLoadRequestRef.current;
      if (
        draft === undefined &&
        composerContextKey && !knownComposerDraftKeysRef.current.has(composerContextKey) &&
        typeof window.eco?.getComposerDraft === "function"
      ) {
        void fetchComposerDraftDeduped(composerContextKey)
          .then((persisted) => {
            if (
              requestId !== composerDraftLoadRequestRef.current ||
              composerContextKeyRef.current !== composerContextKey ||
              composerPromptRef.current !== nextPrompt ||
              knownComposerDraftKeysRef.current.has(composerContextKey) ||
              !persisted
            ) {
              return;
            }
            const restored: ComposerDraft = {
              prompt: persisted.prompt,
              attachments: fromPromptImageAttachments(persisted.attachments ?? []),
            };
            updateComposerDraftSnapshot(composerContextKey, restored, persisted.updatedAt);
            composerPromptRef.current = persisted.prompt;
            setPrompt(persisted.prompt);
            setComposerAttachments(restored.attachments);
          })
          .catch((caught) => {
            console.error("[eco] composer draft load failed", caught);
          });
      }
    }
  }, [composerContextKey]);

  useEffect(() => {
    // Only durable-reference attachments without a renderer-owned preview need a read.
    // A freshly pasted/dropped image already owns a local blob preview, and its staged
    // content reference is not persisted in the draft yet, so reading it back would fail
    // authorization and wrongly report the preview as unavailable.
    const needsPreview = composerAttachments.some(
      (attachment) => attachment.contentRef && !attachment.data && !attachment.previewUrl,
    );
    if (!composerContextKey || !needsPreview) {
      return;
    }
    const readChunk = window.eco?.readPromptImageChunk;
    if (typeof readChunk !== "function") {
      setComposerImageNotice(t("app.imagePreviewUnavailable"));
      return;
    }
    const contextKey = composerContextKey;
    const sourceAttachments = composerAttachments;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      composerContextKeyRef.current === contextKey &&
      composerAttachmentsRef.current.length === sourceAttachments.length &&
      sourceAttachments.every(
        (attachment, index) => composerAttachmentsRef.current[index] === attachment,
      );
    void hydrateComposerImageAttachments(sourceAttachments, contextKey, (request) => readChunk(request))
      .then((hydrated) => {
        if (!isCurrent()) {
          hydrated.forEach((attachment, index) => {
            if (attachment.previewUrl !== sourceAttachments[index]?.previewUrl) {
              revokeComposerAttachmentPreview(attachment);
            }
          });
          return;
        }
        setComposerAttachments(hydrated);
        setComposerImageNotice(undefined);
      })
      .catch((caught) => {
        if (!isCurrent()) {
          return;
        }
        console.error("[eco] composer image preview load failed", caught);
        setComposerImageNotice(t("app.imagePreviewUnavailable"));
      });
    return () => {
      cancelled = true;
    };
  }, [composerAttachments, composerContextKey, t]);

  useEffect(() => {
    if (
      !composerContextKey ||
      prevComposerContextKeyRef.current !== composerContextKey ||
      composerPromptRef.current !== prompt
    ) {
      return;
    }
    // While a send is in flight the composer is cleared for UX; do not autosave that empty
    // state (empty save deletes the draft and would release still-needed spool images).
    if (isStarting || followUpBusy || editingFollowUpIdRef.current ||
      (composerDraftInFlightRef.current.has(composerContextKey) &&
        !knownComposerDraftKeysRef.current.has(composerContextKey) &&
        !prompt && composerAttachmentsRef.current.length === 0)) {
      const pending = composerDraftSaveTimerRef.current;
      if (pending) {
        window.clearTimeout(pending.timer);
        composerDraftSaveTimerRef.current = undefined;
      }
      return;
    }
    updateComposerDraftSnapshot(composerContextKey, {
      prompt,
      attachments: composerAttachmentsRef.current,
      ...(composerRewindTargetRef.current ? { rewindTarget: composerRewindTargetRef.current } : {}),
    });
    const pending = composerDraftSaveTimerRef.current;
    if (pending) {
      window.clearTimeout(pending.timer);
    }
    const timer = window.setTimeout(() => {
      composerDraftSaveTimerRef.current = undefined;
      if (prevComposerContextKeyRef.current === composerContextKey && composerContextKeyRef.current === composerContextKey &&
        !editingFollowUpIdRef.current) {
        saveComposerDraftInBackground(composerContextKey, composerPromptRef.current, composerAttachmentsRef.current);
      }
    }, COMPOSER_DRAFT_SAVE_DEBOUNCE_MS);
    composerDraftSaveTimerRef.current = { key: composerContextKey, timer };
    return () => window.clearTimeout(timer);
  }, [composerAttachments, composerContextKey, draftWorktreeReadyKey, followUpBusy, isStarting, prompt]);

  useEffect(() => {
    const flushComposerDraft = () => {
      const contextKey = prevComposerContextKeyRef.current;
      if (contextKey) {
        const saved = editingFollowUpIdRef.current ? savedComposerBeforeFollowUpEditRef.current : undefined;
        if (composerDraftInFlightRef.current.has(contextKey) && !knownComposerDraftKeysRef.current.has(contextKey) &&
          !composerPromptRef.current && !composerAttachmentsRef.current.length) return;
        saveComposerDraftInBackground(contextKey, saved?.prompt ?? composerPromptRef.current,
          saved ? saved.attachments as ComposerImageAttachment[] : composerAttachmentsRef.current);
      }
    };
    const beforeUnload = () => {
      composerImageStaging.cancelAll();
      flushComposerDraft();
    };
    const flushHiddenComposerDraft = () => {
      if (document.visibilityState === "hidden") {
        flushComposerDraft();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("visibilitychange", flushHiddenComposerDraft);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      composerImageStaging.cancelAll();
      document.removeEventListener("visibilitychange", flushHiddenComposerDraft);
    };
  }, []);

  const canStopThread =
    activeThread?.status === "running" ||
    activeThread?.status === "queued" ||
    activeThread?.status === "awaiting_plan";

  // A settled failed/cancelled Codex attempt can start a new empty-input turn.
  // A completed attempt is not an interruption, even when the thread is idle.
  const latestContinueAttempt = displayProjection?.attempts.at(-1);
  const lastRunInterrupted =
    activeThread?.coreKind === "codex" &&
    (latestContinueAttempt?.status === "failed" || latestContinueAttempt?.status === "cancelled") &&
    (activeThread.status === "failed" || activeThread.status === "blocked" || activeThread.status === "idle");

  const composerContinueTarget = useMemo(() => {
    if (!lastRunInterrupted || !activeThread || !threadAcceptsInput || !latestContinueAttempt)
      return undefined;
    const timeline = displayProjection?.timeline ?? [];
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      const item = timeline[i];
      if (!item) continue;
      const target = readUserPromptRetryIdentity(item, { allowEmptyPrompt: true });
      if (target) return { ...target, sourceAttemptId: latestContinueAttempt.attemptId };
    }
    return undefined;
  }, [lastRunInterrupted, activeThread, threadAcceptsInput, displayProjection, latestContinueAttempt]);
  const codexAutoRetryRef = useRef(new CodexCapacityAutoRetry());
  const activeThreadIsCodexLogin = Boolean(activeThread && isCodexAuthThread(activeThread));
  const codexCapacityRetryNotice = useMemo(
    () =>
      latestContinueAttempt
        ? readLatestCodexCapacityRetryNotice(
            displayProjection?.timeline ?? [],
            latestContinueAttempt.attemptId,
          )
        : undefined,
    [displayProjection?.timeline, latestContinueAttempt?.attemptId],
  );
  const codexCapacityRetryNoticeRef = useRef(codexCapacityRetryNotice);
  codexCapacityRetryNoticeRef.current = codexCapacityRetryNotice;
  // Show only for a settled Codex attempt with an empty composer.
  const composerShowContinue =
    Boolean(composerContinueTarget) &&
    !composerHasContent &&
    !composerFollowUpMode &&
    !showComposerDockApproval &&
    composerRoutesReady &&
    !planActionBusy &&
    !contextCompactionInFlight;

  const activeFollowUps = activeThread ? (followUpsByThread[activeThread.id] ?? []) : [];
  const queuedFollowUps = useMemo(() => queuedThreadFollowUps(activeFollowUps), [activeFollowUps]);
  const activeScheduledMessages = useMemo(
    () => (activeThread ? scheduledMessages.filter((item) => item.threadId === activeThread.id) : []),
    [activeThread, scheduledMessages],
  );
  const activeSubagentTimings = activeConversationV2?.projectionExtras?.subagentTimings;
  const activeSubagentMetrics = activeConversationV2?.projectionExtras?.subagentMetrics;
  const coderTodos = activeConversationV2 ? conversationV2TodosToCoderTodos(activeConversationV2) : [];
  const threadModelByRole = useMemo(() => {
    const models: Record<string, string> = {};
    for (const metric of activeSubagentMetrics ?? []) {
      const modelId = metric.modelId?.trim();
      if (modelId && metric.role) {
        models[metric.role] = modelId;
      }
    }
    return models;
  }, [activeSubagentMetrics]);
  const activeRuntimeAgentDisplayNames = useMemo(
    () => buildRuntimeAgentDisplayNames(settings, activeThread?.runtimeConfig),
    [settings, activeThread?.runtimeConfig, t],
  );
  const activeRuntimeAgentThemes = useMemo(
    () => buildRuntimeAgentThemes(settings, activeThread?.runtimeConfig),
    [settings, activeThread?.runtimeConfig],
  );
  const activeProjectionViewModel = useMemo(
    () =>
      activityFeedBootReady && displayProjection
        ? buildThreadRunProjectionViewModel(
            displayProjection,
            activeThread ? { id: activeThread.id, prompt: activeThread.prompt } : undefined,
            {
              agentDisplayNames: activeRuntimeAgentDisplayNames,
              includePromptCacheTips: promptCacheTipPreferences.enabled,
              thinkingDisplayMode: thinkingDisplayPreferences.mode,
            },
          )
        : undefined,
    [
      activityFeedBootReady,
      activeRuntimeAgentDisplayNames,
      activeThread?.id,
      activeThread?.prompt,
      displayProjection,
      promptCacheTipPreferences.enabled,
      thinkingDisplayPreferences.mode,
    ],
  );
  const activeSubagentCards = useMemo(
    () => activeProjectionViewModel?.subagentCards ?? [],
    [activeProjectionViewModel?.subagentCards],
  );
  const activeMultiAgentsRuns = useMemo(
    () =>
      selectedThreadId
        ? multiAgents.snapshot.runs.filter(
            (run) =>
              run.sourceThreadId === selectedThreadId ||
              run.tasks.some((task) => task.threadId === selectedThreadId),
          )
        : [],
    [multiAgents.snapshot.runs, selectedThreadId],
  );
  const multiAgentsSourceThreadTitles = useMemo(() => {
    const titles: Record<string, string> = {};
    for (const group of multiAgents.snapshot.groups ?? []) {
      const title = group.source.title?.trim();
      if (title) titles[group.source.id] = title;
    }
    for (const run of activeMultiAgentsRuns) {
      if (titles[run.sourceThreadId]) continue;
      const title = threads.find((thread) => thread.id === run.sourceThreadId)?.title?.trim();
      if (title) titles[run.sourceThreadId] = title;
    }
    return titles;
  }, [activeMultiAgentsRuns, multiAgents.snapshot.groups, threads]);
  const activityUserMessageNavItems = useMemo(() => {
    if (!activeThread || !activeProjectionViewModel) {
      return [];
    }
    const drafts: ActivityUserMessageNavItemDraft[] = [];
    let currentDraft: ActivityUserMessageNavItemDraft | undefined;
    if (activeProjectionViewModel.showThreadPrompt && activeThread.prompt.trim()) {
      currentDraft = buildActivityUserMessageNavItem(
        `thread:${activeThread.id}`,
        activeThread.prompt,
        drafts.length,
      );
      drafts.push(currentDraft);
    }
    for (const entry of activeProjectionViewModel.mainFeedEntries) {
      if (entry.kind === "timeline" && isProjectionUserPromptItem(entry.item)) {
        currentDraft = buildActivityUserMessageNavItem(entry.item.id, entry.item.text, drafts.length);
        drafts.push(currentDraft);
        continue;
      }
      if (currentDraft) {
        collectActivityUserMessageRoundEntry(currentDraft, entry);
      }
    }
    return drafts.map(finishActivityUserMessageNavItem);
  }, [activeProjectionViewModel, activeThread?.id, activeThread?.prompt]);

  const taskPanelSessionRestoring = taskPanelUiThreadIdRef.current !== browserScopeId;

  useEffect(() => {
    const nextThreadId = browserScopeId;
    const prevThreadId = taskPanelUiThreadIdRef.current;
    if (prevThreadId === nextThreadId) {
      return;
    }

    if (prevThreadId) {
      const closing = pendingTaskPanelTabsCloseRef.current ?? [];
      const saved = liveTaskPanelUiRef.current;
      taskPanelUiByThreadRef.current[prevThreadId] = {
        ...saved,
        openTabIds: saved.openTabIds.filter((id) => !closing.includes(id)),
        activeTab: closing.includes(saved.activeTab) ? TASK_PANEL_HOME_TAB_ID : saved.activeTab,
      };
    }

    taskPanelAnimationControls.stop();
    taskPanelCloseRequestRef.current += 1;
    taskPanelClosingRef.current = false;
    setTaskPanelExiting(false);
    pendingTaskPanelTabsCloseRef.current = undefined;

    let restored: TaskPanelSessionUiState;
    if (
      prevThreadId === browserPersonalScopeId(currentProjectPath) &&
      activeThread?.id && adoptLandingTaskPanelUiRef.current
    ) {
      adoptLandingTaskPanelUiRef.current = false;
      restored = normalizeTaskPanelSessionUiState(liveTaskPanelUiRef.current);
      taskPanelUiByThreadRef.current[nextThreadId] = restored;
    } else {
      adoptLandingTaskPanelUiRef.current = false;
      restored = nextThreadId
        ? normalizeTaskPanelSessionUiState(taskPanelUiByThreadRef.current[nextThreadId])
        : emptyTaskPanelSessionUiState();
    }

    // A side-terminal request made during this project/thread switch wins over the
    // restored tab list: re-add the specific terminal tab and force the panel open.
    const pendingTerminalTabId =
      terminalPlacement === "side" ? pendingTerminalTabIdRef.current : undefined;
    if (pendingTerminalTabIdRef.current) {
      pendingTerminalTabIdRef.current = undefined;
    }
    const pendingTaskTabId = pendingTerminalTabId
      ? terminalTaskTabId(pendingTerminalTabId)
      : undefined;
    const restoredActiveTab = pendingTaskTabId ?? restored.activeTab;
    const restoredTabIds = pendingTaskTabId
      ? addOpenTaskPanelTab(restored.openTabIds, pendingTaskTabId)
      : restored.openTabIds;

    setTaskPanelActiveTab(restoredActiveTab);
    setOpenTaskPanelTabIds(restoredTabIds);
    setBrowserSplit(restored.browserSplit);
    browserSplitRequestRef.current += 1;
    setBrowserSplitBusy(false);
    setSelectedSubagentAgentId(restored.selectedSubagentAgentId);
    setTaskPanelFullscreen(restored.open && restored.fullscreen);
    setFileBrowserTarget(undefined);

    if (restored.fileTarget?.path) {
      fileReferenceRequestIdRef.current += 1;
      setFileTarget({
        ...restored.fileTarget,
        requestId: fileReferenceRequestIdRef.current,
      });
    } else {
      setFileTarget(undefined);
    }

    taskPanelActiveTabRef.current = restoredActiveTab;
    if (restored.open || Boolean(pendingTaskTabId)) {
      taskDrawerOpenRef.current = true;
      taskPanelAnimationControls.set(prefersReducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 });
      setTaskPanelLayoutPresent(true);
      setTaskDrawerOpen(true);
      if (restoredActiveTab === TASK_PANEL_REVIEW_TAB_ID) {
        void refreshReviewDiffRef.current();
      }
    } else {
      taskDrawerOpenRef.current = false;
      setTaskDrawerOpen(false);
      setTaskPanelLayoutPresent(false);
      void window.eco?.browserSetVisible?.({ visible: false });
    }

    taskPanelUiThreadIdRef.current = nextThreadId;
  }, [
    activeThread?.id,
    browserScopeId,
    currentProjectPath,
    prefersReducedMotion,
    taskPanelAnimationControls,
    terminalPlacement,
  ]);

  useEffect(() => {
    const mediaQuery = window.matchMedia(taskPanelNarrowMediaQuery);
    const exitFullscreenOnNarrow = () => {
      if (mediaQuery.matches) {
        setTaskPanelFullscreen(false);
      }
    };
    exitFullscreenOnNarrow();
    mediaQuery.addEventListener("change", exitFullscreenOnNarrow);
    return () => mediaQuery.removeEventListener("change", exitFullscreenOnNarrow);
  }, []);

  const revealTaskPanel = useCallback(() => {
    const openRequest = taskPanelCloseRequestRef.current + 1;
    taskPanelCloseRequestRef.current = openRequest;
    const reversingExit = taskPanelClosingRef.current;
    taskPanelClosingRef.current = false;
    // Cancel parallel exit reflow immediately so the panel returns to grid flow.
    setTaskPanelExiting(false);
    const closingTabs = pendingTaskPanelTabsCloseRef.current;
    if (closingTabs) {
      setOpenTaskPanelTabIds((current) => current.filter((id) => !closingTabs.includes(id)));
      setTaskPanelActiveTab((current) =>
        closingTabs.includes(current) ? TASK_PANEL_HOME_TAB_ID : current,
      );
    }
    pendingTaskPanelTabsCloseRef.current = undefined;
    taskPanelAnimationControls.stop();
    if (!taskPanelLayoutPresent) {
      taskPanelAnimationControls.set(
        prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: taskPanelWidth + 18 },
      );
    }
    setTaskPanelLayoutPresent(true);
    setTaskDrawerOpen(true);
    requestAnimationFrame(() => {
      if (taskPanelCloseRequestRef.current !== openRequest) {
        return;
      }
      void taskPanelAnimationControls.start(
        { opacity: 1, x: 0 },
        prefersReducedMotion
          ? { duration: 0.12, ease: "easeOut" }
          : {
              x: {
                type: "spring",
                bounce: 0,
                duration: reversingExit ? 0.28 : 0.34,
              },
              opacity: { duration: 0.18, ease: "easeOut" },
            },
      );
    });
  }, [prefersReducedMotion, taskPanelAnimationControls, taskPanelLayoutPresent, taskPanelWidth]);

  const dismissTaskPanel = useCallback(() => {
    if (!taskPanelLayoutPresent || taskPanelClosingRef.current) {
      return;
    }
    taskPanelClosingRef.current = true;
    const closeRequest = taskPanelCloseRequestRef.current + 1;
    taskPanelCloseRequestRef.current = closeRequest;
    // Hide browser surfaces via viewport rects (BrowserWebviewLayer); do not destroy guests.
    void window.eco?.browserSetVisible?.({ visible: false });
    // Detach the panel from grid flow immediately so the feed reflows in parallel
    // with the exit transform (avoids "animation finishes then layout pops open").
    setTaskPanelExiting(true);
    void taskPanelAnimationControls
      .start(
        prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: taskPanelWidth + 18 },
        prefersReducedMotion
          ? { duration: 0.12, ease: "easeOut" }
          : {
              x: { type: "spring", bounce: 0, duration: 0.34 },
              opacity: { duration: 0.2, ease: "easeOut" },
            },
      )
      .then(() => {
        if (taskPanelCloseRequestRef.current !== closeRequest) {
          return;
        }
        taskPanelClosingRef.current = false;
        setTaskPanelExiting(false);
        const pendingTabIds = pendingTaskPanelTabsCloseRef.current;
        pendingTaskPanelTabsCloseRef.current = undefined;
        const availableWidth = mainPaneRef.current?.getBoundingClientRect().width;
        const nextLayoutMode = availableWidth
          ? resolveActivityWorkspaceLayoutMode(availableWidth, activityWorkspaceLayoutMode)
          : undefined;
        // Release layout on the critical path — startTransition delayed the grid reclaim
        // and read as a post-exit hitch.
        setTaskDrawerOpen(false);
        setTaskPanelLayoutPresent(false);
        setTaskPanelFullscreen(false);
        // Idempotent: covers any late reveal race during the exit spring.
        void window.eco?.browserSetVisible?.({ visible: false });
        if (pendingTabIds) {
          setOpenTaskPanelTabIds((current) => current.filter((id) => !pendingTabIds.includes(id)));
          setTaskPanelActiveTab((current) =>
            pendingTabIds.includes(current) ? TASK_PANEL_HOME_TAB_ID : current,
          );
          setSelectedSubagentAgentId(undefined);
        }
        if (nextLayoutMode) {
          startTransition(() => {
            setActivityWorkspaceLayoutMode(nextLayoutMode);
          });
        }
      });
  }, [
    activityWorkspaceLayoutMode,
    prefersReducedMotion,
    taskPanelAnimationControls,
    taskPanelLayoutPresent,
    taskPanelWidth,
  ]);

  const connectSshBookmark = useCallback(
    async (bookmark: SshBookmarkView) => {
      if (!activeWorkspacePath || !window.eco?.connectSshBookmark) {
        return;
      }
      try {
        const result = await window.eco.connectSshBookmark({
          workspacePath: activeWorkspacePath,
          bookmarkId: bookmark.id,
        });
        dismissTaskPanel();
        openTerminalSessionTab(activeWorkspacePath, result.sessionId, {
          kind: "ssh",
          label: result.label,
          endpoint: result.endpoint,
        });
        if (result.passwordAutoInject === false && bookmark.authType === "password") {
          showAppMessageError(t("app.sshBookmarks.passwordManualHint"));
        }
      } catch (error) {
        showAppMessageError(error instanceof Error ? error.message : t("app.sshBookmarks.connectFailed"));
      }
    },
    [activeWorkspacePath, dismissTaskPanel, openTerminalSessionTab, showAppMessageError, t],
  );

  const fileViewerWorkspace = moriOpen
    ? (moriWorkspace?.id === activeMoriAssistantId ? moriWorkspace.path : undefined)
    : currentProjectPath;
  useEffect(() => {
    const handleFileReference = (event: Event) => {
      const reference = (event as CustomEvent<WorkspaceFileReference>).detail;
      if (!reference?.path || !fileViewerWorkspace) {
        return;
      }
      revealTaskPanel();
      fileReferenceRequestIdRef.current += 1;
      setFileTarget({
        ...reference,
        requestId: fileReferenceRequestIdRef.current,
      });
      setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, TASK_PANEL_FILE_VIEWER_TAB_ID));
      setTaskPanelActiveTab(TASK_PANEL_FILE_VIEWER_TAB_ID);
      setSelectedSubagentAgentId(undefined);
      setTaskPanelFullscreen(false);
    };
    window.addEventListener(WORKSPACE_FILE_REFERENCE_EVENT, handleFileReference);
    return () => window.removeEventListener(WORKSPACE_FILE_REFERENCE_EVENT, handleFileReference);
  }, [fileViewerWorkspace, revealTaskPanel]);

  useEffect(() => {
    const handleBrowserLink = (event: Event) => {
      const requestedScopeId = browserScopeIdRef.current;
      const url = (event as CustomEvent<string>).detail;
      if (typeof url !== "string" || !url.trim()) {
        return;
      }
      if (!currentProjectPath) {
        return;
      }
      void window.eco
        ?.browserOpen?.({
          url,
          reveal: true,
          newBrowser: true,
          ...(activeThread?.id ? { threadId: activeThread.id } : { workspacePath: currentProjectPath }),
        })
        .then((state) => {
          if (
            !state || state.uiScopeId !== requestedScopeId ||
            requestedScopeId !== browserScopeIdRef.current
          ) return;
          const focusId = state.focusedBrowserId ?? state.revealBrowserId ?? state.instances.at(-1)?.id;
          if (focusId) {
            const tabId = browserTaskTabId(focusId);
            setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
            setTaskPanelActiveTab(tabId);
          }
          setSelectedSubagentAgentId(undefined);
          setTaskPanelFullscreen(false);
          revealTaskPanel();
        });
    };
    window.addEventListener(BROWSER_LINK_OPEN_EVENT, handleBrowserLink);
    return () => window.removeEventListener(BROWSER_LINK_OPEN_EVENT, handleBrowserLink);
  }, [activeThread?.id, currentProjectPath, revealTaskPanel]);

  useEffect(() => {
    const handleBrowserHtml = (event: Event) => {
      const requestedScopeId = browserScopeIdRef.current;
      const html = (event as CustomEvent<string>).detail;
      if (typeof html !== "string" || !html.trim()) {
        return;
      }
      if (!currentProjectPath) {
        return;
      }
      void window.eco
        ?.browserOpen?.({
          htmlContent: html,
          reveal: true,
          newBrowser: true,
          ...(activeThread?.id ? { threadId: activeThread.id } : { workspacePath: currentProjectPath }),
        })
        .then((state) => {
          if (
            !state || state.uiScopeId !== requestedScopeId ||
            requestedScopeId !== browserScopeIdRef.current
          ) return;
          const focusId = state.focusedBrowserId ?? state.revealBrowserId ?? state.instances.at(-1)?.id;
          if (focusId) {
            const tabId = browserTaskTabId(focusId);
            setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
            setTaskPanelActiveTab(tabId);
          }
          setSelectedSubagentAgentId(undefined);
          setTaskPanelFullscreen(false);
          revealTaskPanel();
        });
    };
    window.addEventListener(BROWSER_HTML_OPEN_EVENT, handleBrowserHtml);
    return () => window.removeEventListener(BROWSER_HTML_OPEN_EVENT, handleBrowserHtml);
  }, [activeThread?.id, currentProjectPath, revealTaskPanel]);

  useEffect(() => {
    if (settingsOpen) {
      void window.eco?.browserSetVisible?.({ visible: false });
    }
  }, [settingsOpen]);

  useEffect(() => {
    void window.eco
      ?.browserSetUiScope?.({
        threadId: browserThreadId ?? null,
        ...(currentProjectPath ? { workspacePath: currentProjectPath } : {}),
      })
      .then(() => {
        // Switching chats while the work panel is collapsed must not leave guests painted.
        if (!taskDrawerOpenRef.current) {
          void window.eco?.browserSetVisible?.({ visible: false });
        }
      });
  }, [browserThreadId, currentProjectPath]);

  useEffect(() => {
    const unsubscribe = browserStateStore.onStateChange((state) => {
      if (state.uiScopeId !== browserScopeIdRef.current) return;
      // Separate browser windows do not activate the work panel or dismiss settings.
      state = { ...state, instances: state.instances.filter(instance => !instance.windowed),
        guestInstances: state.guestInstances.filter(instance => !instance.windowed) };
      // `revealBrowserId` is sticky in main (it survives every emit until the page is
      // closed or the panel hides it), so an unchanged id is not a new request. Treating
      // every snapshot as one drags the panel back to the previous tab right after the
      // user opens a new one — the new tab's own switch is undone by the old reveal.
      const isNewRevealIntent = lastRevealBrowserIdRef.current !== state.revealBrowserId;
      lastRevealBrowserIdRef.current = state.revealBrowserId;
      // Navigation replaces a local start tab before exposing its newly created guest.
      if (pendingNewTabNavigationsRef.current.size > 0) return;
      // Agent navigated / created a page: track tabs, but never force-open the work panel.
      // When the panel is already open on a non-browser tab (files / plan / …), do not
      // switch active tab — that would mount BrowserPanel and steal composer focus.
      // Only follow the agent when the human is already watching a browser tab.
      if (
        state.revealBrowserId &&
        currentProjectPath &&
        !replacingBrowserHomeIdsRef.current.has(state.revealBrowserId)
      ) {
        const tabId = browserTaskTabId(state.revealBrowserId);
        setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
        if (
          taskDrawerOpenRef.current &&
          isNewRevealIntent &&
          isBrowserTaskTabId(String(taskPanelActiveTabRef.current ?? ""))
        ) {
          setTaskPanelActiveTab(tabId);
          setSelectedSubagentAgentId(undefined);
        }
      }
      // Explicit request to show a browser tab: switch once per intent.
      // Main keeps `activateBrowserId` set for the page's lifetime, so re-switching on every
      // later emit would drag the user off whatever tab they opened next (files / file viewer).
      if (
        state.activateBrowserId && state.instances.some(instance => instance.id === state.activateBrowserId) &&
        (currentProjectPath || state.instances.some(instance => instance.id === state.activateBrowserId && instance.accountId)) &&
        !replacingBrowserHomeIdsRef.current.has(state.activateBrowserId)
      ) {
        const tabId = browserTaskTabId(state.activateBrowserId);
        const activationKey = `${state.activateBrowserId}:${state.activationRevision ?? 0}`;
        const isNewActivation = handledActivateBrowserIdRef.current !== activationKey;
        handledActivateBrowserIdRef.current = activationKey;
        setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
        const accountPage = state.instances.find(instance => instance.id === state.activateBrowserId && instance.accountId);
        if (accountPage && isNewActivation) {
          setSettingsOpen(false);
          setMoriOpen(false);
          setTaskPanelFullscreen(false);
          revealTaskPanel();
        }
        if (state.openPanelOnActivate && isNewActivation && !accountPage) revealTaskPanel();
        if ((taskDrawerOpenRef.current || accountPage || state.openPanelOnActivate) && isNewActivation) {
          setTaskPanelActiveTab(tabId);
          setSelectedSubagentAgentId(undefined);
        }
      }
      // Keep open browser tabs aligned with live instances for current UI scope.
      if (state.instances.length > 0) {
        setOpenTaskPanelTabIds((current) => {
          let next = current;
          for (const instance of state.instances) {
            if (replacingBrowserHomeIdsRef.current.has(instance.id)) continue;
            next = addOpenTaskPanelTab(next, browserTaskTabId(instance.id));
          }
          return next;
        });
      }
    });
    return () => unsubscribe?.();
  }, [currentProjectPath, revealTaskPanel]);

  useEffect(() => {
    // IPC still describes the previous chat until the scope-switch broadcast arrives.
    // Do not remove the newly restored chat's tabs using the previous chat's ids.
    if (!browserScopeReady) return;
    const liveBrowserIds = new Set(browserInstanceIds);
    const projectionLoaded = Boolean(activeProjectionViewModel);
    setOpenTaskPanelTabIds((current) => {
      const next = current.filter((tabId) => {
        if (
          tabId === TASK_PANEL_FILES_TAB_ID ||
          tabId === TASK_PANEL_FILE_VIEWER_TAB_ID ||
          tabId === TASK_PANEL_REVIEW_TAB_ID ||
          tabId === TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID ||
          tabId === TASK_PANEL_PLAN_TAB_ID ||
          tabId === TASK_PANEL_SSH_BOOKMARKS_TAB_ID ||
          tabId === TASK_PANEL_STARTUP_SCRIPTS_TAB_ID ||
          tabId === TASK_PANEL_IMAGE_GENERATION_TAB_ID ||
          tabId === TASK_PANEL_VIDEO_GENERATION_TAB_ID ||
          tabId === TASK_PANEL_SPEECH_GENERATION_TAB_ID ||
          isNewTaskPanelTabId(tabId) ||
          activeSubagentCards.some((card) => card.key === tabId)
        ) {
          return true;
        }
        if (parseTerminalTaskTabId(String(tabId))) {
          return true;
        }
        if (parseTtsTaskTabId(String(tabId))) return true;
        if (parseImageGenerationTaskTabId(String(tabId))) {
          return true;
        }
        if (parseImageDisplayTaskTabId(String(tabId))) {
          return true;
        }
        const browserId = parseBrowserTaskTabId(String(tabId));
        if (browserId) {
          return liveBrowserIds.has(browserId);
        }
        // Subagent tabs restored before projection hydrates must not be dropped.
        return !projectionLoaded;
      });
      if (next.length === current.length && next.every((tabId, index) => tabId === current[index])) {
        return current;
      }
      if (taskPanelActiveTab !== TASK_PANEL_HOME_TAB_ID && !next.includes(taskPanelActiveTab)) {
        const fallback = next.at(-1);
        setTaskPanelActiveTab(fallback ?? TASK_PANEL_HOME_TAB_ID);
        setSelectedSubagentAgentId(
          fallback && activeSubagentCards.some((card) => card.key === fallback) ? fallback : undefined,
        );
      }
      return next;
    });
  }, [activeProjectionViewModel, activeSubagentCards, browserInstanceIds, browserScopeReady, taskPanelActiveTab]);

  useEffect(() => {
    // A scope switch first restores its own tabs. Do not close that panel using
    // the previous conversation's empty list from the switching render.
    if (taskPanelSessionRestoring || !browserScopeReady || openTaskPanelTabIds.length > 0) return;
    dismissTaskPanel();
  }, [browserScopeReady, dismissTaskPanel, openTaskPanelTabIds.length, taskPanelSessionRestoring]);

  const toggleWorkPanelForCurrentProject = useCallback(() => {
    toggleWorkspacePanelForCurrentProject();
  }, [toggleWorkspacePanelForCurrentProject]);

  useEffect(() => {
    if (!browserScopeReady) return;
    setBrowserSplit(current => normalizeBrowserSplitLayout(current, openTaskPanelTabIds));
  }, [browserScopeReady, openTaskPanelTabIds]);

  const toggleFileTreeForCurrentProject = useCallback(() => {
    if (!currentProjectPath) {
      return;
    }
    if (taskDrawerOpen && taskPanelActiveTab === TASK_PANEL_FILES_TAB_ID && !taskPanelClosingRef.current) {
      dismissTaskPanel();
      return;
    }
    setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, TASK_PANEL_FILES_TAB_ID));
    setTaskPanelActiveTab(TASK_PANEL_FILES_TAB_ID);
    setSelectedSubagentAgentId(undefined);
    setTaskPanelFullscreen(false);
    revealTaskPanel();
  }, [currentProjectPath, dismissTaskPanel, revealTaskPanel, taskDrawerOpen, taskPanelActiveTab]);

  // --- Side-placed terminal (设置-常规-终端: right panel) -------------------
  // Each interactive terminal session renders as its own top-level task-panel
  // tab (`terminal:<tabId>`); TerminalPanel runs in fill mode without an inner
  // tab bar so tabs are never nested.

  const ensureOrReuseSideTerminalTab = useCallback((): string | undefined => {
    if (!activeWorkspacePath) {
      return undefined;
    }
    const existing = terminalByProjectRef.current[activeWorkspacePath];
    if (existing?.open && existing.tabs.length > 0) {
      return existing.tabs.some((tab) => tab.id === existing.activeTabId)
        ? existing.activeTabId
        : existing.tabs[0]?.id;
    }
    const stored = storedTerminalByProject[activeWorkspacePath];
    const hasLiveSessions = hasTerminalSessionsForProject(activeWorkspacePath);
    const label =
      activeWorkspacePath === currentProjectPath ? currentProjectName : pathToName(activeWorkspacePath);
    const nextState = ensureProjectTerminalOpen({ existing, stored, hasLiveSessions, label });
    setTerminalByProject((current) => ({
      ...current,
      [activeWorkspacePath]: nextState,
    }));
    return nextState.activeTabId;
  }, [activeWorkspacePath, currentProjectName, currentProjectPath, storedTerminalByProject]);

  const createNewSideTerminalTab = useCallback((): string | undefined => {
    if (!activeWorkspacePath) {
      return undefined;
    }
    const existing = terminalByProjectRef.current[activeWorkspacePath];
    const stored = storedTerminalByProject[activeWorkspacePath];
    const label =
      activeWorkspacePath === currentProjectPath ? currentProjectName : pathToName(activeWorkspacePath);
    let nextState: ProjectTerminalState;
    if (existing && existing.tabs.length > 0 && hasTerminalSessionsForProject(activeWorkspacePath)) {
      const tab = createTerminalTab(nextTerminalTabLabel(label, existing.tabs));
      nextState = {
        ...existing,
        open: true,
        tabs: [...existing.tabs, tab],
        activeTabId: tab.id,
      };
    } else {
      const created = createProjectTerminalState(label, true);
      nextState = {
        ...created,
        height: existing?.height ?? stored?.height ?? created.height,
      };
    }
    setTerminalByProject((current) => ({
      ...current,
      [activeWorkspacePath]: nextState,
    }));
    return nextState.activeTabId;
  }, [activeWorkspacePath, currentProjectName, currentProjectPath, storedTerminalByProject]);

  const openTerminalTabForSidePanel = useCallback(
    (terminalTabId: string) => {
      if (!currentProjectPath && !browserThreadId) {
        return;
      }
      const taskTabId = terminalTaskTabId(terminalTabId);
      if (activeWorkspacePath) {
        setTerminalByProject((current) => {
          const existing = current[activeWorkspacePath];
          if (!existing || !existing.tabs.some((tab) => tab.id === terminalTabId)) {
            return current;
          }
          if (existing.open && existing.activeTabId === terminalTabId) {
            return current;
          }
          return {
            ...current,
            [activeWorkspacePath]: { ...existing, open: true, activeTabId: terminalTabId },
          };
        });
      }
      if (shouldResetTaskPanelFullscreenOnBrowserOpen(taskDrawerOpenRef.current)) {
        setTaskPanelFullscreen(false);
      }
      setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, taskTabId));
      setTaskPanelActiveTab(taskTabId);
      setSelectedSubagentAgentId(undefined);
      revealTaskPanel();
    },
    [activeWorkspacePath, browserThreadId, currentProjectPath, revealTaskPanel],
  );

  const toggleTerminalTabForCurrentProject = useCallback(() => {
    if (!currentProjectPath && !browserThreadId) {
      return;
    }
    if (
      taskDrawerOpen &&
      isTerminalTaskTabId(String(taskPanelActiveTab)) &&
      !taskPanelClosingRef.current
    ) {
      dismissTaskPanel();
      return;
    }
    const tabId = ensureOrReuseSideTerminalTab();
    if (tabId) {
      openTerminalTabForSidePanel(tabId);
    }
  }, [
    browserThreadId,
    currentProjectPath,
    dismissTaskPanel,
    ensureOrReuseSideTerminalTab,
    openTerminalTabForSidePanel,
    taskDrawerOpen,
    taskPanelActiveTab,
  ]);

  // Bridged to the earlier toggle/open callbacks (declaration order + stable deps).
  toggleTerminalTabRef.current = toggleTerminalTabForCurrentProject;
  openTerminalTabRef.current = openTerminalTabForSidePanel;

  const handleSideTerminalStateChange = useCallback(
    (workspacePath: string, next: ProjectTerminalState) => {
      updateProjectTerminal(workspacePath, next);
      const liveIds = new Set(next.tabs.map((tab) => tab.id));
      setOpenTaskPanelTabIds((current) => {
        const filtered = current.filter((tabId) => {
          const innerId = parseTerminalTaskTabId(String(tabId));
          return !innerId || liveIds.has(innerId);
        });
        return filtered.length === current.length ? current : filtered;
      });
    },
    [updateProjectTerminal],
  );

  const sideTerminalPanel = useMemo(() => {
    if (terminalPlacement !== "side" || !activeWorkspacePath) {
      return undefined;
    }
    const terminalState = terminalByProject[activeWorkspacePath];
    if (!terminalState || terminalState.tabs.length === 0) {
      return undefined;
    }
    const activeSideTerminalTabId = parseTerminalTaskTabId(String(taskPanelActiveTab));
    const hasSelectedTab = Boolean(
      activeSideTerminalTabId && terminalState.tabs.some((tab) => tab.id === activeSideTerminalTabId),
    );
    const effectiveState =
      hasSelectedTab && activeSideTerminalTabId && terminalState.activeTabId !== activeSideTerminalTabId
        ? { ...terminalState, activeTabId: activeSideTerminalTabId }
        : terminalState;
    const workspaceLabel =
      projects.find((item) => item.path === activeWorkspacePath)?.name ?? pathToName(activeWorkspacePath);
    const sideTerminalActive = taskDrawerOpen && hasSelectedTab;
    return (
      <SuspensePanel>
        <LazyTerminalPanel
          key={activeWorkspacePath}
          workspacePath={activeWorkspacePath}
          workspaceLabel={workspaceLabel}
          state={effectiveState}
          isCurrentProject
          fill
          active={sideTerminalActive}
          onStateChange={(next) => handleSideTerminalStateChange(activeWorkspacePath, next)}
          onSessionExit={handleTerminalSessionExit}
          sessionPresentations={terminalSessionPresentations}
          injectedSessionId={injectedTerminalSessionId}
          onInjectedSessionConsumed={() => setInjectedTerminalSessionId(null)}
        />
      </SuspensePanel>
    );
  }, [
    activeWorkspacePath,
    handleSideTerminalStateChange,
    handleTerminalSessionExit,
    injectedTerminalSessionId,
    projects,
    taskDrawerOpen,
    taskPanelActiveTab,
    terminalByProject,
    terminalPlacement,
    terminalSessionPresentations,
  ]);

  // Keep task-panel terminal tabs aligned with live terminal tabs and placement:
  // strip orphans when switching back to bottom placement or when a terminal exits.
  useEffect(() => {
    const liveIds =
      terminalPlacement === "side"
        ? new Set((currentTerminalState?.tabs ?? []).map((tab) => tab.id))
        : undefined;
    setOpenTaskPanelTabIds((current) => {
      const next = current.filter((tabId) => {
        const innerId = parseTerminalTaskTabId(String(tabId));
        if (!innerId) {
          return true;
        }
        return Boolean(liveIds?.has(innerId));
      });
      return next.length === current.length ? current : next;
    });
  }, [currentTerminalState, terminalPlacement]);

  // When switching from bottom placement to side placement with open terminals,
  // carry their tabs over as independent task-panel tabs so they stay reachable.
  const prevTerminalPlacementRef = useRef(terminalPlacement);
  useEffect(() => {
    const prev = prevTerminalPlacementRef.current;
    prevTerminalPlacementRef.current = terminalPlacement;
    if (prev === terminalPlacement || terminalPlacement !== "side" || moriOpen) {
      return;
    }
    const terminalState = activeWorkspacePath ? terminalByProjectRef.current[activeWorkspacePath] : undefined;
    if (!terminalState?.open || terminalState.tabs.length === 0) {
      return;
    }
    setOpenTaskPanelTabIds((current) => {
      let next = current;
      for (const tab of terminalState.tabs) {
        next = addOpenTaskPanelTab(next, terminalTaskTabId(tab.id));
      }
      return next;
    });
    const targetId =
      terminalState.tabs.find((tab) => tab.id === terminalState.activeTabId)?.id ??
      terminalState.tabs[0]?.id;
    if (targetId) {
      setTaskPanelActiveTab(terminalTaskTabId(targetId));
      setSelectedSubagentAgentId(undefined);
      revealTaskPanel();
    }
  }, [activeWorkspacePath, moriOpen, revealTaskPanel, terminalPlacement]);

  // Reselect when an active terminal tab was closed underneath it.
  useEffect(() => {
    if (
      !isTerminalTaskTabId(String(taskPanelActiveTab)) ||
      openTaskPanelTabIds.includes(taskPanelActiveTab)
    ) {
      return;
    }
    setTaskPanelActiveTab(openTaskPanelTabIds.at(-1) ?? TASK_PANEL_HOME_TAB_ID);
  }, [openTaskPanelTabIds, taskPanelActiveTab]);

  const selectBrowserTaskTab = useCallback((browserId: string): boolean => {
    const state = browserStateStore.getState();
    if (
      state?.uiScopeId !== browserScopeIdRef.current ||
      !state.guestInstances.some((g) => g.id === browserId)
    ) return false;
    const tabId = browserTaskTabId(browserId);
    setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
    setTaskPanelActiveTab(tabId);
    setSelectedSubagentAgentId(undefined);
    void window.eco?.browserFocus?.({ browserId, reveal: true });
    return true;
  }, []);

  const toggleBrowserSplit = useCallback(async (browserId: string) => {
    if (browserSplit?.browserIds.includes(browserId)) {
      setBrowserSplit(undefined);
      return;
    }
    const eco = window.eco;
    const state = browserStateStore.getState();
    const scopeId = browserScopeIdRef.current;
    if (!eco || (!currentProjectPath && !browserThreadId) || state?.uiScopeId !== scopeId || browserSplitBusy) return;
    if (!state.instances.some(instance => instance.id === browserId)) return;
    const otherId = openTaskPanelTabIds.map(id => parseBrowserTaskTabId(id)).find(id =>
      id && id !== browserId && state.instances.some(instance => instance.id === id));
    if (otherId) {
      setBrowserSplit({ browserIds: [browserId, otherId], ratio: 0.5 });
      return;
    }
    const request = ++browserSplitRequestRef.current;
    setBrowserSplitBusy(true);
    try {
      const next = await eco.browserOpen({
        newBrowser: true, reveal: false,
        ...(browserThreadId ? { threadId: browserThreadId } : currentProjectPath ? { workspacePath: currentProjectPath } : {}),
      });
      if (request !== browserSplitRequestRef.current || scopeId !== browserScopeIdRef.current || next.uiScopeId !== scopeId) return;
      const newId = next.focusedBrowserId;
      if (!newId || newId === browserId) throw new Error(t("browser.split.createFailed"));
      // Closing the source while its new guest is being created must not revive it.
      const latest = browserStateStore.getState();
      if (!latest?.instances.some(instance => instance.id === browserId)) return;
      setOpenTaskPanelTabIds(current => addOpenTaskPanelTab(current, browserTaskTabId(newId)));
      setBrowserSplit({ browserIds: [browserId, newId], ratio: 0.5 });
      // Keep the side from which the user entered split mode focused.
      if (taskPanelActiveTabRef.current === browserTaskTabId(browserId)) selectBrowserTaskTab(browserId);
    } catch (error) {
      showAppMessageError(error instanceof Error ? error.message : String(error));
    } finally {
      if (request === browserSplitRequestRef.current) setBrowserSplitBusy(false);
    }
  }, [browserThreadId, browserSplit, browserSplitBusy, currentProjectPath, openTaskPanelTabIds, selectBrowserTaskTab, showAppMessageError, t]);

  const openBrowserTaskPanel = useCallback(
    (options?: string | { browserId?: string; url?: string; webChatSiteId?: string }) => {
      const requestedScopeId = browserScopeIdRef.current;
      if ((!currentProjectPath && !browserThreadId)) {
        return;
      }
      const resolved = typeof options === "string" ? { browserId: options } : (options ?? {});
      if (shouldResetTaskPanelFullscreenOnBrowserOpen(taskDrawerOpenRef.current)) {
        setTaskPanelFullscreen(false);
      }
      if (resolved.browserId) {
        if (selectBrowserTaskTab(resolved.browserId) && !taskDrawerOpenRef.current) {
          revealTaskPanel();
        }
        return;
      }
      setSelectedSubagentAgentId(undefined);
      if (!resolved.url) {
        const tabId = newTaskPanelTabId(crypto.randomUUID());
        setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
        setTaskPanelActiveTab(tabId);
        if (!taskDrawerOpenRef.current) revealTaskPanel();
        return;
      }
      void window.eco
        ?.browserOpen?.({
          reveal: true,
          newBrowser: true,
          ...(resolved.webChatSiteId ? { webChatSiteId: resolved.webChatSiteId } : {}),
          ...(resolved.url ? { url: resolved.url } : {}),
          ...(browserThreadId ? { threadId: browserThreadId } : currentProjectPath ? { workspacePath: currentProjectPath } : {}),
        })
        .then((state) => {
          if (
            !state || state.uiScopeId !== requestedScopeId ||
            requestedScopeId !== browserScopeIdRef.current
          ) return;
          const focusId = state.focusedBrowserId ?? state.revealBrowserId ?? state.instances.at(-1)?.id;
          if (focusId) {
            selectBrowserTaskTab(focusId);
            if (!taskDrawerOpenRef.current) {
              revealTaskPanel();
            }
          }
        })
        .catch((error) => showAppMessageError(error instanceof Error ? error.message : String(error)));
    },
    [browserThreadId, currentProjectPath, revealTaskPanel, selectBrowserTaskTab, showAppMessageError],
  );

  // The sidebar is a read projection of the selected assistant only. Recheck
  // scope and live tab membership at the explicit click (including after a
  // close or assistant switch). A stale row never creates or navigates a page.
  const openAssistantBrowser = useCallback((assistantId:string,browserId?:string) => {
    const scope=moriBrowserScopeId(assistantId);
    if(!moriOpen||activeMoriAssistantId!==assistantId||!moriBrowserEnabled||
      browserScopeIdRef.current!==scope||taskPanelUiThreadIdRef.current!==scope)return;
    const state=browserStateStore.getState();
    const pages=moriSidebarBrowserTabs(state,assistantId);
    if(!pages)return;
    const target=browserId?pages.find(page=>page.id===browserId):pages.find(page=>page.focused)??pages.at(-1);
    if(browserId&&!target)return;
    if(target?.windowed){
      void window.eco?.browserFocus?.({browserId:target.id,reveal:true})
        .catch(error=>showAppMessageError(errorMessage(error)));
      return;
    }
    if(target){openBrowserTaskPanel({browserId:target.id});return;}
    // Reuse the current scope's already-open blank start tab, not an external
    // host page or a new instance. An explicit open may create one start tab
    // if none exists; navigation still requires the normal user action.
    const closing=pendingTaskPanelTabsCloseRef.current??[];
    const existing=openTaskPanelTabIds.find(id=>isNewTaskPanelTabId(id)&&!closing.includes(id));
    if(existing){
      setTaskPanelFullscreen(false);
      setSelectedSubagentAgentId(undefined);
      setTaskPanelActiveTab(existing);
      if(!taskDrawerOpenRef.current||taskPanelClosingRef.current)revealTaskPanel();
    }else openBrowserTaskPanel();
  },[moriOpen,activeMoriAssistantId,moriBrowserEnabled,openBrowserTaskPanel,openTaskPanelTabIds,revealTaskPanel,showAppMessageError]);

  const navigateNewTaskPanelTab = useCallback(
    async (sourceTabId: string, url: string) => {
      const eco = window.eco;
      if (!eco || (!currentProjectPath && !browserThreadId) || pendingNewTabNavigationsRef.current.has(sourceTabId)) return;
      const requestedScopeId = browserScopeIdRef.current;
      pendingNewTabNavigationsRef.current.add(sourceTabId);
      try {
        const next = await eco.browserOpen({
          url,
          reveal: false,
          newBrowser: true,
          ...(browserThreadId ? { threadId: browserThreadId } : currentProjectPath ? { workspacePath: currentProjectPath } : {}),
        });
        if (next.uiScopeId !== requestedScopeId || requestedScopeId !== browserScopeIdRef.current) return;
        const browserId = next.focusedBrowserId;
        if (!browserId) throw new Error(t("desktopGlobal.app.browserNoPage"));
        const tabId = browserTaskTabId(browserId);
        setOpenTaskPanelTabIds((current) => replaceOpenTaskPanelTab(current, sourceTabId, tabId));
        if (taskPanelActiveTabRef.current === sourceTabId) {
          taskPanelActiveTabRef.current = tabId;
          setTaskPanelActiveTab(tabId);
        }
        browserStateStore.setState(next);
      } catch (error) {
        showAppMessageError(error instanceof Error ? error.message : String(error));
      } finally {
        pendingNewTabNavigationsRef.current.delete(sourceTabId);
        if (pendingNewTabNavigationsRef.current.size === 0) {
          const latest = browserStateStore.getState();
          if (latest) browserStateStore.setState({ ...latest });
        }
      }
    },
    [browserThreadId, currentProjectPath, showAppMessageError],
  );

  const detachTaskPanelBrowserTab = useCallback((tabId: string) => {
    const eco = window.eco;
    const browserId = parseBrowserTaskTabId(tabId);
    const state = browserStateStore.getState();
    if (!eco || !browserId || !state || state.uiScopeId !== browserScopeIdRef.current) return;
    const instance = state.instances.find(page => page.id === browserId);
    if (!instance || instance.windowed || instance.presentationLocked || instance.closeBlocked) return;
    void eco.browserSetWindowed(browserId, true).catch(error => showAppMessageError(errorMessage(error)));
  }, [showAppMessageError]);

  const toggleTaskPanelForCurrentProject = useCallback(() => {
    if (!currentProjectPath && !browserThreadId) {
      return;
    }
    if (taskDrawerOpen) {
      if (taskPanelClosingRef.current) {
        // Reversing a close-all animation must start fresh, not revive closing tabs.
        if (pendingTaskPanelTabsCloseRef.current?.length) openBrowserTaskPanel();
        revealTaskPanel();
      } else {
        dismissTaskPanel();
      }
      return;
    }
    setTaskPanelFullscreen(false);
    // Reopening the sidebar restores the tab it was collapsed on; only an empty panel
    // (every tab closed) gets a fresh start page.
    const restoreTab = resolveTaskPanelReopenTab(openTaskPanelTabIds, taskPanelActiveTabRef.current);
    if (!restoreTab) {
      openBrowserTaskPanel();
      return;
    }
    setTaskPanelActiveTab(restoreTab);
    setSelectedSubagentAgentId(
      activeSubagentCards.some((card) => card.key === restoreTab) ? restoreTab : undefined,
    );
    revealTaskPanel();
  }, [
    activeSubagentCards,
    browserThreadId,
    currentProjectPath,
    dismissTaskPanel,
    openBrowserTaskPanel,
    openTaskPanelTabIds,
    revealTaskPanel,
    taskDrawerOpen,
  ]);

  const [pendingWebChatItem, setPendingWebChatItem] = useState<WebChatItem>();
  useEffect(() => {
    if (moriOpen || !browserScopeReady || !pendingWebChatItem) return;
    setPendingWebChatItem(undefined);
    openBrowserTaskPanel({ url: pendingWebChatItem.url, webChatSiteId: pendingWebChatItem.id });
  }, [browserScopeReady, moriOpen, openBrowserTaskPanel, pendingWebChatItem]);

  // Resources popover: a page owned by another conversation / personal scope
  // opens once the UI re-scopes to it (same deferral as pendingWebChatItem).
  const [pendingBrowserPage, setPendingBrowserPage] = useState<{
    browserId: string;
    scopeId: string;
  }>();
  useEffect(() => {
    if (moriOpen || !browserScopeReady || !pendingBrowserPage) return;
    if (pendingBrowserPage.scopeId !== browserScopeId) {
      setPendingBrowserPage(undefined);
      return;
    }
    const { browserId } = pendingBrowserPage;
    setPendingBrowserPage(undefined);
    openBrowserTaskPanel({ browserId });
  }, [browserScopeId, browserScopeReady, moriOpen, openBrowserTaskPanel, pendingBrowserPage]);

  const openWebChatItem = useCallback(
    (item: WebChatItem) => {
      if (moriOpen) {
        setPendingWebChatItem(item);
        setMoriOpen(false);
        return;
      }
      openBrowserTaskPanel({ url: item.url, webChatSiteId: item.id });
    },
    [moriOpen, openBrowserTaskPanel],
  );

  const toggleBrowserForCurrentProject = useCallback(() => {
    if (!currentProjectPath) {
      return;
    }
    if (
      taskDrawerOpen &&
      (isBrowserTaskTabId(taskPanelActiveTab) || isNewTaskPanelTabId(taskPanelActiveTab)) &&
      !taskPanelClosingRef.current
    ) {
      dismissTaskPanel();
      return;
    }
    openBrowserTaskPanel();
  }, [currentProjectPath, dismissTaskPanel, openBrowserTaskPanel, taskDrawerOpen, taskPanelActiveTab]);

  function openProjectTodos() {
    if (!projectTodoDraftRef.current.id && !projectTodoDraftRef.current.text && !projectTodoDraftRef.current.images.length)
      projectTodoDraftRef.current = { ...projectTodoDraftRef.current, projectPath: currentProjectPath ?? projects[0]?.path ?? "" };
    setProjectTodosOpen(true);
  }

  menuCommandHandlerRef.current = (command) => {
    switch (command) {
      case "open-mori":
        setSettingsOpen(false);
        setMoriOpen(true);
        return;
      case "open-scheduling":
        setSettingsOpen(false);
        setSchedulingOpen(true);
        return;
      case "open-image-library":
        setSettingsOpen(false);
        setImageLibraryOpen(true);
        return;
      case "open-todos":
        setSettingsOpen(false);
        openProjectTodos();
        return;
      case "open-codex-quota-pool":
        setCodexQuotaPoolOpen(true);
        return;
      case "open-search":
        setSidebarSearchOpen(true);
        return;
      case "open-settings":
        openSettings();
        return;
      case "new-chat":
        startNewChat();
        return;
      case "open-folder":
        void openWorkspace();
        return;
      case "check-for-updates":
        void window.eco?.checkDesktopForUpdates();
        return;
      case "toggle-sidebar":
        setSidebarOpen((current) => !current);
        return;
      case "toggle-bottom-panel":
        if (moriOpen && terminalPlacement === "side") {
          setMoriOpen(false);
          const tabId = ensureOrReuseSideTerminalTab();
          if (tabId) {
            pendingTerminalTabIdRef.current = tabId;
          }
          return;
        }
        setMoriOpen(false);
        toggleTerminalForCurrentProject();
        return;
      case "toggle-work-panel":
        setMoriOpen(false);
        toggleWorkPanelForCurrentProject();
        return;
      case "toggle-review-panel":
        setMoriOpen(false);
        toggleTaskPanelForCurrentProject();
        return;
      case "toggle-file-tree":
        setMoriOpen(false);
        toggleFileTreeForCurrentProject();
        return;
      case "toggle-browser":
        if (moriOpen) {
          if (moriBrowserEnabled) toggleTaskPanelForCurrentProject();
        } else toggleBrowserForCurrentProject();
        return;
      default: {
        const exhaustiveCommand: never = command;
        throw new Error(`Unhandled app menu command: ${exhaustiveCommand}`);
      }
    }
  };

  const openPlanTaskDrawer = useCallback(() => {
    if (!taskPanelPlan) {
      return;
    }
    setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, TASK_PANEL_PLAN_TAB_ID));
    setTaskPanelActiveTab(TASK_PANEL_PLAN_TAB_ID);
    setSelectedSubagentAgentId(undefined);
    setTaskPanelFullscreen(false);
    revealTaskPanel();
  }, [revealTaskPanel, taskPanelPlan]);

  const openSubagentTaskDrawer = useCallback(
    (agentId: string) => {
      if (isAcpSubagentAgentId(agentId)) {
        return;
      }
      setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, agentId));
      setTaskPanelActiveTab(agentId);
      setSelectedSubagentAgentId(agentId);
      setTaskPanelFullscreen(false);
      revealTaskPanel();
    },
    [revealTaskPanel],
  );

  const openImageGenerationArtifact = useCallback(
    (artifactId: string) => {
      const tabId = imageGenerationTaskTabId(artifactId);
      setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
      setTaskPanelActiveTab(tabId);
      setSelectedSubagentAgentId(undefined);
      setTaskPanelFullscreen(false);
      setImageArtifactFocusNonce((current) => current + 1);
      revealTaskPanel();
    },
    [revealTaskPanel],
  );

  const navigateImageGenerationArtifact = useCallback(
    (fromArtifactId: string, toArtifactId: string) => {
      if (fromArtifactId === toArtifactId) return;
      const fromTabId = imageGenerationTaskTabId(fromArtifactId);
      const toTabId = imageGenerationTaskTabId(toArtifactId);
      setOpenTaskPanelTabIds((current) => replaceOpenTaskPanelTab(current, fromTabId, toTabId));
      setTaskPanelActiveTab(toTabId);
      setSelectedSubagentAgentId(undefined);
      revealTaskPanel();
    },
    [revealTaskPanel],
  );

  const openTtsArtifact = useCallback(
    (artifactId: string) => {
      const tabId = ttsTaskTabId(artifactId);
      setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
      setTaskPanelActiveTab(tabId);
      setSelectedSubagentAgentId(undefined);
      setTaskPanelFullscreen(false);
      revealTaskPanel();
    },
    [revealTaskPanel],
  );

  const openImageGenerationTool = useCallback(
    (toolUseId: string) => {
      const threadId = activeThread?.id;
      if (!threadId) return;
      const artifact = (imageArtifactsByThread[threadId] ?? []).find(
        (candidate) => candidate.toolUseId === toolUseId,
      );
      if (artifact) openImageGenerationArtifact(artifact.id);
    },
    [activeThread?.id, imageArtifactsByThread, openImageGenerationArtifact],
  );

  const openImageDisplayArtifact = useCallback(
    (artifactId: string) => {
      if (deletedImageDisplayArtifactIdsRef.current.has(artifactId)) return;
      const tabId = imageDisplayTaskTabId(artifactId);
      setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, tabId));
      setTaskPanelActiveTab(tabId);
      setSelectedSubagentAgentId(undefined);
      setTaskPanelFullscreen(false);
      setImageDisplayArtifactFocusNonce((current) => current + 1);
      revealTaskPanel();
    },
    [revealTaskPanel],
  );

  const navigateImageDisplayArtifact = useCallback(
    (fromArtifactId: string, toArtifactId: string) => {
      if (fromArtifactId === toArtifactId) return;
      if (deletedImageDisplayArtifactIdsRef.current.has(toArtifactId)) return;
      const fromTabId = imageDisplayTaskTabId(fromArtifactId);
      const toTabId = imageDisplayTaskTabId(toArtifactId);
      setOpenTaskPanelTabIds((current) => {
        if (current.includes(toTabId)) return current.filter((id) => id !== fromTabId);
        const index = current.indexOf(fromTabId);
        if (index < 0) return addOpenTaskPanelTab(current, toTabId);
        const next = [...current];
        next[index] = toTabId;
        return next;
      });
      setTaskPanelActiveTab(toTabId);
      setSelectedSubagentAgentId(undefined);
      revealTaskPanel();
    },
    [revealTaskPanel],
  );

  const openImageDisplayTool = useCallback(
    (toolUseId: string) => {
      const threadId = activeThread?.id;
      if (!threadId) return;
      const artifact = (imageDisplayArtifactsByThread[threadId] ?? []).find(
        (candidate) => candidate.toolUseId === toolUseId,
      );
      if (artifact) openImageDisplayArtifact(artifact.id);
    },
    [activeThread?.id, imageDisplayArtifactsByThread, openImageDisplayArtifact],
  );

  const openHtmlHostArtifact = useCallback(
    (artifactId: string) => {
      const threadId = activeThread?.id;
      if (!threadId) return;
      const artifact = (htmlHostArtifactsByThread[threadId] ?? []).find(
        (candidate) => candidate.id === artifactId,
      );
      if (!artifact?.publicUrl?.trim()) return;
      void openPublishedHtmlInBrowser(artifact.publicUrl);
    },
    [activeThread?.id, htmlHostArtifactsByThread],
  );

  const closeTaskPanelTabs = useCallback(
    (tabIds: readonly TaskPanelActiveTab[]) => {
      const closing = openTaskPanelTabIds.filter((id) => {
        if (!tabIds.includes(id)) return false;
        const browserId = parseBrowserTaskTabId(id);
        return !browserId || !browserStateStore.getState()?.instances.some(instance => instance.id === browserId && instance.closeBlocked);
      });
      if (!closing.length) return;
      const result = removeOpenTaskPanelTabs(openTaskPanelTabIds, closing, taskPanelActiveTab);
      const closingBrowserIds = closing.flatMap((id) => {
        const browserId = parseBrowserTaskTabId(id);
        return browserId ? [browserId] : [];
      });
      const splitAffected = browserSplit?.browserIds.some((id) => closingBrowserIds.includes(id));
      const splitPartner = splitAffected
        ? browserSplit?.browserIds.find((id) => !closingBrowserIds.includes(id))
        : undefined;
      if (splitAffected) setBrowserSplit(undefined);
      for (const browserId of closingBrowserIds) {
        // Match tab ×: closing a browser tab destroys its page and Agent target.
        void window.eco?.browserCloseInstance?.({ browserId });
      }
      const closingTerminalTabIds = closing
        .map((id) => parseTerminalTaskTabId(String(id)))
        .filter((id): id is string => Boolean(id));
      if (closingTerminalTabIds.length > 0 && activeWorkspacePath) {
        for (const tabId of closingTerminalTabIds) {
          // Match tab ×: closing a side terminal tab terminates its PTY session.
          const sessionId = deleteTerminalSessionId(activeWorkspacePath, tabId);
          if (sessionId && window.eco) {
            void window.eco.killTerminal(sessionId);
          }
        }
        const closingSet = new Set(closingTerminalTabIds);
        setTerminalByProject((current) => {
          const existing = current[activeWorkspacePath];
          if (!existing) {
            return current;
          }
          const remaining = existing.tabs.filter((tab) => !closingSet.has(tab.id));
          if (remaining.length === existing.tabs.length) {
            return current;
          }
          if (remaining.length === 0) {
            return {
              ...current,
              [activeWorkspacePath]: { ...existing, tabs: [], activeTabId: "", open: false },
            };
          }
          const activeTabId = closingSet.has(existing.activeTabId)
            ? (remaining[remaining.length - 1]?.id ?? "")
            : existing.activeTabId;
          return {
            ...current,
            [activeWorkspacePath]: { ...existing, tabs: remaining, activeTabId },
          };
        });
      }
      if (result.tabs.length === 0) {
        pendingTaskPanelTabsCloseRef.current = closing;
        dismissTaskPanel();
        return;
      }
      setOpenTaskPanelTabIds(result.tabs);
      if (closing.includes(taskPanelActiveTab)) {
        const fallback = splitPartner ? browserTaskTabId(splitPartner) : result.fallback;
        setTaskPanelActiveTab(fallback ?? TASK_PANEL_HOME_TAB_ID);
        setSelectedSubagentAgentId(
          fallback && activeSubagentCards.some((card) => card.key === fallback) ? fallback : undefined,
        );
      }
    },
    [
      activeSubagentCards,
      activeWorkspacePath,
      browserSplit,
      dismissTaskPanel,
      openTaskPanelTabIds,
      taskPanelActiveTab,
    ],
  );

  const closeTaskPanelTab = useCallback(
    (tabId: TaskPanelActiveTab) => closeTaskPanelTabs([tabId]),
    [closeTaskPanelTabs],
  );

  const deleteImageDisplayArtifact = useCallback(
    async (artifactId: string) => {
      if (!window.eco) throw new Error(t("activity.imageDisplay.error.bridgeUnavailable"));
      await window.eco.deleteImageDisplayArtifact(artifactId);
    },
    [t],
  );

  useEffect(() => {
    return window.eco?.onImageDisplayArtifactDeleted(({ artifactId, threadId }) => {
      deletedImageDisplayArtifactIdsRef.current.add(artifactId);
      setImageDisplayArtifactsByThread((current) => ({
        ...current,
        [threadId]: (current[threadId] ?? []).filter((artifact) => artifact.id !== artifactId),
      }));
      setImageGalleryQueue((current) => current.filter(
        (item) => item.kind !== "display" || item.artifactId !== artifactId,
      ));
      closeTaskPanelTab(imageDisplayTaskTabId(artifactId));
    });
  }, [closeTaskPanelTab]);

  const handleTaskPanelResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!taskDrawerOpen || taskPanelFullscreen || event.button !== 0) {
        return;
      }
      event.preventDefault();
      taskPanelResizeCleanupRef.current?.();
      const startX = event.clientX;
      const startWidth = taskPanelWidth;
      taskPanelResizeCleanupRef.current = startTaskPanelResizeSession({
        handle: event.currentTarget,
        pointerId: event.pointerId,
        onMove: (clientX) => {
          setTaskPanelWidth(
            clampTaskPanelWidth(startWidth + (startX - clientX), mainPaneRef.current?.clientWidth),
          );
        },
      });
    },
    [taskDrawerOpen, taskPanelFullscreen, taskPanelWidth],
  );

  useEffect(() => () => {
    taskPanelResizeCleanupRef.current?.();
    taskPanelResizeCleanupRef.current = undefined;
  }, [browserScopeId, currentProjectPath, taskDrawerOpen, taskPanelFullscreen]);

  const handleTaskPanelResizeKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 24;
    const paneWidth = mainPaneRef.current?.clientWidth;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setTaskPanelWidth((current) => clampTaskPanelWidth(current + step, paneWidth));
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setTaskPanelWidth((current) => clampTaskPanelWidth(current - step, paneWidth));
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      setTaskPanelWidth(TASK_PANEL_GEOMETRY.minWidth);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      if (paneWidth && paneWidth > 0) {
        setTaskPanelWidth(taskPanelMaxWidthForPane(paneWidth));
      }
    }
  }, []);

  const threadUsageSummary = useMemo(() => {
    if (!activeThread) {
      return undefined;
    }
    const rawBilling = activeConversationV2?.projectionExtras?.billing;
    const billing = rawBilling ? enrichBillingDisplaySource(rawBilling, activeThread.status) : undefined;
    return buildThreadUsageSummary({
      ...(billing && { billing }),
      ...(activeConversationV2?.projectionExtras?.ledgerEvents && {
        ledgerEvents: activeConversationV2.projectionExtras.ledgerEvents,
      }),
      ...(activeConversationV2?.projectionExtras?.context
        ? { context: activeConversationV2.projectionExtras.context }
        : {}),
      ...(activeThread.hostUiFeatures && { hostUiFeatures: activeThread.hostUiFeatures }),
    });
  }, [activeConversationV2, activeThread]);
  const canEditComposerConfig =
    !activeThread ||
    (threadAcceptsInput && activeThread.status !== "running" && activeThread.status !== "queued");
  const canEditComposerTools = canEditComposerConfig || activeThread?.status === "running" || activeThread?.status === "queued";
  // Codex/Pi approval launches a new turn from the saved configuration. Claude/ACP
  // may still be parked inside a live plan bridge, whose model is already bound.
  const canEditPendingPlanModel =
    activeThread?.status === "awaiting_plan" &&
    (composerCoreKind === "codex" || composerCoreKind === "pi") &&
    !planActionBusy;
  const canEditComposerModel = canEditComposerConfig || canEditPendingPlanModel;
  const canSwitchActiveThreadHarness = Boolean(
    activeThread &&
      canEditComposerConfig &&
      !isStarting &&
      !isSavingSettings &&
      activeThread.status !== "awaiting_plan" &&
      !activeThread.cancelling,
  );
  const canEditBashReviewMode = Boolean(composerRuntimeConfig);
  // Route settings remain viewable for every thread state, including an active run;
  // canEditComposerConfig continues to gate every route mutation handler/control.
  // Auxiliary / approval / vision requests are stateless single-shot calls: the host
  // re-reads their selection for each request, so they stay switchable mid-run and
  // take effect on the next auxiliary / approval / vision request.
  const canEditStatelessModelConfig = !isSavingSettings;
  // Open permission only collapses while settings are saving.
  const canOpenComposerRoute = !isSavingSettings;
  const resetComposerToGlobalSettings = useCallback(async () => {
    if (!canEditComposerConfig || isSavingSettings) {
      return;
    }

    try {
      const next = buildComposerGlobalRuntimeConfig({
        coreKind: composerCoreKind,
        settings,
        workflowDefaults: workflowSettings,
        mcpServers: mcpSettings.servers,
      });
      if (!next) {
        setError(t("composer.route.globalResetUnavailable"));
        return;
      }
      setError(undefined);
      await persistComposerRuntimeConfig(next, { refreshOrchestrationSnapshot: true });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [
    canEditComposerConfig,
    composerCoreKind,
    errorMessage,
    isSavingSettings,
    mcpSettings.servers,
    persistComposerRuntimeConfig,
    settings,
    t,
    workflowSettings,
  ]);
  const openComposerRoutePopover = useCallback(
    () => {
      if (!canOpenComposerRoute) {
        return;
      }
      setComposerPlusMenuOpen(false);
      setScheduledMessageEditor(undefined);
      setComposerSubagentsOrigin(undefined);
      setComposerRoutePopoverOpen(true);
    },
    [canOpenComposerRoute],
  );
  const agentModelLabels = useMemo(
    () =>
      buildComposerAgentModelLabels({
        routes: activeRoutes,
        threadModelByRole,
        snapshot: selectedOrchestrationSnapshot,
        templates: settings.agentTemplates,
      }),
    [activeRoutes, selectedOrchestrationSnapshot, settings.agentTemplates, threadModelByRole, t],
  );
  const activityModelByRole = useMemo(() => {
    const configured: Record<string, string> = {};
    for (const route of activeRoutes) {
      const modelId = route.modelId.trim();
      if (modelId) {
        configured[route.role] = modelId;
      }
    }
    const merged: Record<string, string> = { ...configured };
    for (const [role, live] of Object.entries(threadModelByRole ?? {})) {
      const displayModelId = live.trim() || configured[role];
      if (displayModelId) {
        merged[role] = displayModelId;
      }
    }
    return merged;
  }, [activeRoutes, threadModelByRole]);
  const activityMessagesRef = useRef<HTMLDivElement>(null);
  const activityFeedContentRef = useRef<HTMLDivElement>(null);
  const activityEndRef = useRef<HTMLDivElement>(null);
  const activityWorkspaceRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLElement>(null);
  const workspaceCardsPanelRef = useRef<HTMLElement>(null);
  const [topbarSolid, setTopbarSolid] = useState(true);
  const userDetachedFromBottomRef = useRef(false);
  const [feedUserDetached, setFeedUserDetached] = useState(false);
  const activityFeedScrollTopRef = useRef(0);
  const programmaticActivityFeedScrollRef = useRef(false);
  const forceActivityFeedScrollUntilRef = useRef(0);
  const activityFeedUserScrollDirectionRef = useRef<ActivityFeedUserScrollDirection | null>(null);
  const activityFeedScrollJumpRef = useRef<ActivityFeedScrollJump | null>(null);
  const [activityFeedScrollJump, setActivityFeedScrollJump] = useState<ActivityFeedScrollJump | null>(null);
  const activeActivityUserMessageNavIdRef = useRef<string | undefined>(undefined);
  const [activeActivityUserMessageNavId, setActiveActivityUserMessageNavId] = useState<string>();
  const activityFeedLayoutScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityFeedLayoutScrollAtRef = useRef(0);
  const activityUserMessageJumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composerRef = useRef<ComposerSkillsInputHandle>(null);
  const selectedComposerMainModel = composerRuntimeConfig?.orchestrationSelection?.mainModel ??
    selectedOrchestrationSnapshot?.selection.mainModel;
  const composerPickerModel = composerMainAgentModelOverride
    ? {
        ...composerMainAgentModelOverride,
        ...(selectedComposerMainModel?.providerId === composerMainAgentModelOverride.providerId &&
          selectedComposerMainModel.accountId ? { accountId: selectedComposerMainModel.accountId } : {}),
      }
    : selectedComposerMainModel;
  const zhProjectSubagents = uiI18n.language === "zh-CN";
  const [moriSubagentRoleRevision, setMoriSubagentRoleRevision] = useState(0);
  const projectSubagentsRefreshEpoch = useMemo(
    () => ({ settings, moriSubagentRoleRevision, status: activeThread?.status }),
    [settings, moriSubagentRoleRevision, activeThread?.status],
  );
  const onMoriSubagentsChanged = useCallback(() => {
    setMoriSubagentRoleRevision(value => value + 1);
    setAntigravityAgentsRevision(value => value + 1);
  }, []);
  const projectSubagents = useProjectSubagentControls({
    workspacePath: activeThread?.workspacePath || currentProjectPath || undefined,
    coreKind: composerCoreKind,
    threadId: activeThread?.id,
    // An existing conversation is resolved from its saved binding by the host.
    // Renderer display/model projections must not invalidate its roster scope.
    previewModel: activeThread ? undefined : composerPickerModel,
    enabled: true,
    refreshEpoch: projectSubagentsRefreshEpoch,
    zh: zhProjectSubagents,
  });
  const composerUsesCodexLogin = composerCoreKind === "codex" && Boolean(
    composerPickerModel && isCodexLoginProvider(composerPickerModel.providerId, settings.providers));
  const composerNeedsProjectSubagentState = Boolean(
    composerNeedsOrchestration && composerCoreKind !== "acp" &&
    (activeThread?.workspacePath || currentProjectPath),
  );
  const composerSubagentsEnabledCount = composerNeedsProjectSubagentState
    ? projectSubagents.view?.roles.filter(role => role.enabled).length
    : agentModelLabels.filter(role => !role.main && (!role.subagentRole ||
      (composerRuntimeConfig?.subagentEnabled ?? defaultSubagentAvailability())[role.subagentRole])).length;
  const composerSubagentsStatus = useSubagentRosterStatus({
    enabledCount: composerSubagentsEnabledCount,
    loading: projectSubagents.recovering,
    error: projectSubagents.error,
  });
  useEffect(() => {
    if (!composerNeedsOrchestration || settingsOpen || answerRequest) {
      setComposerSubagentsOrigin(undefined);
    }
  }, [composerNeedsOrchestration, settingsOpen, answerRequest]);
  const canPickProjectSubagent = composerNeedsProjectSubagentState && canEditComposerConfig &&
    !answerRequest && !settingsOpen && !composerFollowUpMode && !activeComposerRewindTarget &&
    !projectSubagents.pending && !projectSubagents.error;
  const scopedSubagentReferences = useMemo(() => canPickProjectSubagent
    ? projectSubagentReferences(projectSubagents.view, zhProjectSubagents)
    : [], [canPickProjectSubagent, projectSubagents.view, zhProjectSubagents]);
  const composerCapabilityReferences = useMemo(
    () =>
      [...buildComposerCapabilityReferences({
        availability: integrationAvailability,
        integrationsEnabled: composerIntegrationSettings,
        integrationLabels: {
          browser: t("settings.browser"),
          imageGeneration: t("settings.imageGeneration.title"),
          videoGeneration: t("settings.video.title"),
          tts: t("settings.tts.title"),
          asr: t("asr.integrationTitle"),
          computerUse: t("settings.computerUse"),
        },
        mcpServers: mcpSettings.servers,
        mcpServersEnabled: composerMcpSettings,
        agents:
          composerNeedsProjectSubagentState || composerCoreKind === "acp" || !selectedOrchestrationSnapshot
            ? []
            : agentModelLabels
                .filter((agent) => !agent.main)
                .map((agent) => ({
                  agentKey: agent.role,
                  name: agent.displayName,
                  modelId: activeRoutes.find((route) => route.role === agent.role)?.modelId ?? "",
                  enabled:
                    selectedOrchestrationSnapshot.agents.some(
                      (entry) => entry.agentKey === agent.role && entry.enabled,
                    ) &&
                    (!agent.subagentRole ||
                      (composerRuntimeConfig?.subagentEnabled ?? defaultSubagentAvailability())[
                        agent.subagentRole
                      ] === true),
                })),
      }), ...scopedSubagentReferences],
    [
      composerNeedsProjectSubagentState,
      scopedSubagentReferences,
      integrationAvailability,
      composerIntegrationSettings,
      mcpSettings.servers,
      composerMcpSettings,
      composerCoreKind,
      selectedOrchestrationSnapshot,
      agentModelLabels,
      activeRoutes,
      composerRuntimeConfig?.subagentEnabled,
      t,
    ],
  );
  const composerReferencesMenu = useComposerReferences({
    browserScopeId,
    prompt: composerEditorText,
    cursor: composerCursor,
    inputRef: composerRef,
    onChange: setComposerEditorText,
    onCursorChange: setComposerCursor,
    capabilities: composerCapabilityReferences,
    projects,
    resolveSelection: (reference, draft, start, end) => {
      if (reference.kind !== "subagent" || !composerNeedsProjectSubagentState) return undefined;
      const exact = scopedSubagentReferences.find(role => role.id === reference.id);
      return exact ? insertPickedSubagentDraft(
        exact, draft, zhProjectSubagents, { start, end }, composerCoreKind === "codex",
      ) ?? null : null;
    },
  });
  useEffect(() => {
    if (composerReferencesMenu.open) {
      setComposerPlusMenuOpen(false);
      setComposerRoutePopoverOpen(false);
      setComposerSubagentsOrigin(undefined);
      setScheduledMessageEditor(undefined);
    }
  }, [composerReferencesMenu.open]);
  const COMPOSER_TEXTAREA_MAX_HEIGHT = 200;
  const runProjectionLayoutSignature = useMemo(() => {
    if (!runProjection?.sourceEventCount) {
      return "";
    }
    const lastMainItem = runProjection.timeline.at(-1);
    const agentSignature = runProjection.agents
      .map((agent) => {
        const lastAgentItem = agent.timeline.at(-1);
        return `${agent.agentId}:${agent.status}:${agent.timeline.length}:${lastAgentItem?.id ?? ""}:${lastAgentItem?.text.length ?? 0}`;
      })
      .join(",");
    return [
      runProjection.sourceEventCount,
      runProjection.thread.status,
      lastMainItem?.id ?? "",
      agentSignature,
    ].join("|");
  }, [runProjection]);

  const composerSkillsByName = useMemo(() => buildSkillMap(slashPickerSkills), [slashPickerSkills]);

  const distanceFromActivityFeedBottom = useCallback((container: HTMLElement) => {
    return container.scrollHeight - container.scrollTop - container.clientHeight;
  }, []);

  const clampActivityFeedOverscroll = useCallback((container: HTMLElement): boolean => {
    // A reader mid-history may sit past the (shrinking) bottom: the rubber-band gap self-heals
    // when the tail regrows, and snapping them back would lurch the content they are reading.
    // Only the follow state needs the hard clamp.
    if (userDetachedFromBottomRef.current) {
      return false;
    }
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    if (container.scrollTop <= maxScrollTop) {
      return false;
    }
    programmaticActivityFeedScrollRef.current = true;
    container.scrollTop = maxScrollTop;
    activityFeedScrollTopRef.current = container.scrollTop;
    requestAnimationFrame(() => {
      programmaticActivityFeedScrollRef.current = false;
    });
    return true;
  }, []);

  const syncActivityFeedScrollJump = useCallback(
    (container: HTMLElement) => {
      const state = selectedThreadIdRef.current ? conversationV2ByThreadRef.current[selectedThreadIdRef.current] : undefined;
      const next = state?.feedWindow?.mode === "history" ? "bottom" : resolveActivityFeedScrollJump(
        container.scrollTop,
        distanceFromActivityFeedBottom(container),
        activityFeedUserScrollDirectionRef.current,
      );
      if (next !== activityFeedScrollJumpRef.current) {
        activityFeedScrollJumpRef.current = next;
        setActivityFeedScrollJump(next);
      }
    },
    [distanceFromActivityFeedBottom],
  );

  const updateActiveActivityUserMessageNavId = useCallback((next: string | undefined) => {
    if (activeActivityUserMessageNavIdRef.current === next) {
      return;
    }
    activeActivityUserMessageNavIdRef.current = next;
    setActiveActivityUserMessageNavId(next);
  }, []);

  const syncActivityUserMessageNavigator = useCallback(
    (container: HTMLElement) => {
      const containerRect = container.getBoundingClientRect();
      const anchors = Array.from(
        container.querySelectorAll<HTMLElement>("[data-user-message-anchor-id]"),
      )
        .map((anchor) => ({
          id: anchor.dataset.userMessageAnchorId ?? "",
          top: anchor.getBoundingClientRect().top - containerRect.top,
        }))
        .filter((anchor) => anchor.id);
      updateActiveActivityUserMessageNavId(
        resolveActivityUserMessageActiveAnchorId(anchors, {
          top: 0,
          height: containerRect.height,
          distanceFromBottomPx: distanceFromActivityFeedBottom(container),
        }),
      );
    },
    [distanceFromActivityFeedBottom, updateActiveActivityUserMessageNavId],
  );

  // Hand scroll anchoring back to the browser while the reader is detached from the bottom.
  // The follow state uses overflow-anchor: none so Chromium can't fight the JS stick-to-bottom
  // on a growing tail — but with anchoring off, any content reflow *above* the viewport
  // (thinking-block auto-collapse, lazy mounts, expanding blocks) lurches the reading position
  // with no compensation. Anchoring on while detached keeps the content the user is reading
  // stable; the class flips back off as soon as they return to the bottom (or force-scroll).
  const setActivityFeedDetachedAnchor = useCallback((detached: boolean) => {
    activityMessagesRef.current?.classList.toggle("is-reading-detached", detached);
    setFeedUserDetached(detached);
  }, []);

  /**
   * True while the Feed renders virtualized rows. Those rows are end-anchored,
   * so virtual-core already compensates content growth at the tail
   * (`resizeItem`'s `wasAtEnd` path). Writing `scrollTop` here as well makes the
   * two writers disagree inside one frame: the follow write moves the viewport,
   * the virtual window re-derives its boundary from the moved offset, the
   * spacers change, and the ResizeObserver fires the follow again.
   */
  const feedEndAnchoredRef = useRef(false);
  const handleFeedEndAnchorChange = useCallback((endAnchored: boolean) => {
    feedEndAnchoredRef.current = endAnchored;
  }, []);

  const jumpToActivityUserMessage = useCallback(
    (anchorId: string, behavior: ScrollBehavior = "smooth") => {
      const container = activityMessagesRef.current;
      if (!container) {
        return;
      }
      const scrollToMountedAnchor = () => {
        const anchors = Array.from(container.querySelectorAll<HTMLElement>("[data-user-message-anchor-id]"));
        const target = anchors.find((anchor) => anchor.dataset.userMessageAnchorId === anchorId && !anchor.dataset.virtualAnchor);
        if (!target) {
          return false;
        }
        if (activityUserMessageJumpTimerRef.current) {
          clearTimeout(activityUserMessageJumpTimerRef.current);
        }
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const targetTop = Math.max(0, container.scrollTop + targetRect.top - containerRect.top - 18);
        userDetachedFromBottomRef.current = true;
        activityFeedUserScrollDirectionRef.current = targetTop < container.scrollTop ? "up" : "down";
        setActivityFeedDetachedAnchor(true);
        programmaticActivityFeedScrollRef.current = true;
        updateActiveActivityUserMessageNavId(anchorId);
        container.scrollTo({ top: targetTop, behavior });
        activityUserMessageJumpTimerRef.current = setTimeout(() => {
          activityUserMessageJumpTimerRef.current = null;
          programmaticActivityFeedScrollRef.current = false;
          if (activityMessagesRef.current !== container) {
            return;
          }
          activityFeedScrollTopRef.current = container.scrollTop;
          syncActivityFeedScrollJump(container);
          syncActivityUserMessageNavigator(container);
        }, 360);
        return true;
      };
      userDetachedFromBottomRef.current = true;
      setActivityFeedDetachedAnchor(true);
      updateActiveActivityUserMessageNavId(anchorId);
      // Commit userDetached to the virtualizer before scrolling; its follow-end writer
      // otherwise pins scrollToIndex straight back to the tail in the same frame.
      requestAnimationFrame(() => {
        if (activityMessagesRef.current !== container || scrollToMountedAnchor()) return;
        if (!dispatchFeedScrollToAnchor(container, anchorId)) return;
        window.setTimeout(() => {
          if (activityMessagesRef.current !== container) return;
          if (!scrollToMountedAnchor()) {
            syncActivityFeedScrollJump(container);
            syncActivityUserMessageNavigator(container);
          }
        }, 48);
      });
    },
    [
      syncActivityFeedScrollJump,
      syncActivityUserMessageNavigator,
      setActivityFeedDetachedAnchor,
      updateActiveActivityUserMessageNavId,
    ],
  );

  useEffect(() => {
    if (todoMessageReveal && selectedThreadId !== todoMessageReveal.threadId) {
      setTodoMessageReveal(undefined);
      return;
    }
    if (!todoMessageReveal || activeThread?.id !== todoMessageReveal.threadId || !activityFeedBootReady ||
      !activeConversationV2 || activeConversationV2.hasOlder) return;
    const anchorId = `conversation-v2:${todoMessageReveal.messageId}`;
    const message = activeConversationV2.messages.get(todoMessageReveal.messageId);
    if (!message || message.isDeleted || (message.status !== "queued" && !activityUserMessageNavItems.some(item => item.id === anchorId))) {
      setTodoMessageReveal(undefined);
      setError(t("todos.messageUnavailable"));
      return;
    }
    // A cold Feed can report ready before its virtual sections have installed their
    // scroll listener. Keep the reveal intent until the measured message is visible.
    const deadline = performance.now() + 3000;
    let lastJump = -Infinity;
    let frame = 0;
    const reveal = () => {
      if (message.status === "queued") {
        const queued = [...document.querySelectorAll<HTMLElement>("[data-conversation-message-id]")]
          .find(node => node.dataset.conversationMessageId === message.messageId);
        if (queued) {
          queued.scrollIntoView({ block: "nearest" });
          queued.querySelector<HTMLElement>('[role="button"]')?.focus({ preventScroll: true });
          setTodoMessageReveal(undefined);
          return;
        }
      }
      const container = activityMessagesRef.current;
      const anchor = container && [...container.querySelectorAll<HTMLElement>("[data-user-message-anchor-id]")]
        .find(node => node.dataset.userMessageAnchorId === anchorId && !node.dataset.virtualAnchor);
      if (container && anchor) {
        const offset = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top;
        if (offset >= 0 && offset < container.clientHeight) {
          setTodoMessageReveal(undefined);
          return;
        }
      }
      const now = performance.now();
      if (now >= deadline) {
        setTodoMessageReveal(undefined);
        setError(t("todos.messageRevealFailed"));
        return;
      }
      if (message.status !== "queued" && now - lastJump >= 100) {
        forceActivityFeedScrollUntilRef.current = 0;
        jumpToActivityUserMessage(anchorId, "auto");
        lastJump = now;
      }
      frame = requestAnimationFrame(reveal);
    };
    frame = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(frame);
  }, [todoMessageReveal, selectedThreadId, activeThread?.id, activityFeedBootReady, activeConversationV2,
    activityUserMessageNavItems, jumpToActivityUserMessage, t]);

  const scrollActivityFeedToEnd = useCallback(
    (force = false) => {
      if (todoMessageRevealRef.current?.threadId === selectedThreadIdRef.current && activityFeedBootReadyRef.current) return;
      const container = activityMessagesRef.current;
      if (!container) {
        return;
      }
      const effectiveForce = force || Date.now() < forceActivityFeedScrollUntilRef.current;
      if (!effectiveForce) {
        if (userDetachedFromBottomRef.current) {
          return;
        }
        // An end-anchored Feed is pinned inside virtual-core already. Following
        // again from here is the second writer that made the virtual boundary
        // re-derive on nearly every stream tick.
        if (feedEndAnchoredRef.current) {
          return;
        }
      }
      programmaticActivityFeedScrollRef.current = true;
      const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTop = maxScrollTop;
      activityFeedScrollTopRef.current = container.scrollTop;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          programmaticActivityFeedScrollRef.current = false;
          const el = activityMessagesRef.current;
          if (!el) {
            return;
          }
          activityFeedScrollTopRef.current = el.scrollTop;
          if (distanceFromActivityFeedBottom(el) <= ACTIVITY_FEED_STICK_THRESHOLD_PX) {
            userDetachedFromBottomRef.current = false;
            activityFeedUserScrollDirectionRef.current = null;
            setActivityFeedDetachedAnchor(false);
          }
          syncActivityFeedScrollJump(el);
          // Programmatic writes never reach the scroll listener (it early-returns on
          // `programmaticActivityFeedScrollRef`), so the rail would keep whatever the
          // pre-scroll geometry produced — a freshly opened thread stayed pinned to
          // the first message while the Feed sat at its end.
          syncActivityUserMessageNavigator(el);
        });
      });
    },
    [distanceFromActivityFeedBottom, syncActivityFeedScrollJump, syncActivityUserMessageNavigator],
  );

  const cancelActivityFeedLayoutScroll = useCallback(() => {
    if (activityFeedLayoutScrollTimerRef.current) {
      clearTimeout(activityFeedLayoutScrollTimerRef.current);
      activityFeedLayoutScrollTimerRef.current = null;
    }
  }, []);

  const markActivityFeedUserDetached = useCallback(
    (direction: ActivityFeedUserScrollDirection = "up") => {
      userDetachedFromBottomRef.current = true;
      activityFeedUserScrollDirectionRef.current = direction;
      setActivityFeedDetachedAnchor(true);
      // Stop stick-to-bottom timers so virtualization remounts cannot snap back mid-gesture.
      cancelActivityFeedLayoutScroll();
      forceActivityFeedScrollUntilRef.current = 0;
    },
    [cancelActivityFeedLayoutScroll, setActivityFeedDetachedAnchor],
  );

  const scheduleActivityFeedLayoutScroll = useCallback(() => {
    if (userDetachedFromBottomRef.current) {
      return;
    }
    const now = Date.now();
    const elapsed = now - lastActivityFeedLayoutScrollAtRef.current;
    if (elapsed >= ACTIVITY_FEED_LAYOUT_SCROLL_DEBOUNCE_MS) {
      lastActivityFeedLayoutScrollAtRef.current = now;
      scrollActivityFeedToEnd();
      requestAnimationFrame(() => scrollActivityFeedToEnd());
      return;
    }
    if (activityFeedLayoutScrollTimerRef.current) {
      return;
    }
    activityFeedLayoutScrollTimerRef.current = setTimeout(() => {
      activityFeedLayoutScrollTimerRef.current = null;
      if (userDetachedFromBottomRef.current) {
        return;
      }
      lastActivityFeedLayoutScrollAtRef.current = Date.now();
      scrollActivityFeedToEnd();
      requestAnimationFrame(() => scrollActivityFeedToEnd());
    }, ACTIVITY_FEED_LAYOUT_SCROLL_DEBOUNCE_MS - elapsed);
  }, [scrollActivityFeedToEnd]);

  const flushActivityFeedLayoutScroll = useCallback(() => {
    cancelActivityFeedLayoutScroll();
    if (userDetachedFromBottomRef.current) {
      return;
    }
    lastActivityFeedLayoutScrollAtRef.current = Date.now();
    scrollActivityFeedToEnd();
    requestAnimationFrame(() => scrollActivityFeedToEnd());
  }, [cancelActivityFeedLayoutScroll, scrollActivityFeedToEnd]);

  useEffect(
    () => () => {
      if (activityFeedLayoutScrollTimerRef.current) {
        clearTimeout(activityFeedLayoutScrollTimerRef.current);
      }
      if (activityUserMessageJumpTimerRef.current) {
        clearTimeout(activityUserMessageJumpTimerRef.current);
      }
      if (activityFeedStickRecoveryFrameRef.current !== null) {
        cancelAnimationFrame(activityFeedStickRecoveryFrameRef.current);
        activityFeedStickRecoveryFrameRef.current = null;
      }
    },
    [],
  );

  useLayoutEffect(() => {
    if (!moriOpen && (!currentProjectPath || !activeThread)) {
      setActivityWorkspaceLayoutMode("feed-only");
      return undefined;
    }

    const activityWorkspace = activityWorkspaceRef.current;
    if (!activityWorkspace) {
      return undefined;
    }

    let frame = 0;
    const update = () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        // MainPane / activity-workspace width → cards dock|float program only.
        const width = activityWorkspace.clientWidth;
        setActivityWorkspaceLayoutMode((current) => resolveActivityWorkspaceLayoutMode(width, current));
      });
    };

    const observer = new ResizeObserver(update);
    observer.observe(activityWorkspace);
    window.addEventListener("resize", update);
    update();

    return () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [activeThread?.id, currentProjectPath, moriOpen]);

  useLayoutEffect(() => {
    if (!currentProjectPath || !activeThread) {
      setFeedLeftGutterPx(0);
      return undefined;
    }

    const feedColumn = scrollBodyRef.current;
    if (!feedColumn) {
      return undefined;
    }

    let frame = 0;
    const update = () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        setFeedLeftGutterPx(measureFeedColumnLeftGutterPx(feedColumn));
      });
    };

    const observer = new ResizeObserver(update);
    observer.observe(feedColumn);
    const feedStack = feedColumn.querySelector(".codex-feed-stack");
    if (feedStack) {
      observer.observe(feedStack);
    }
    window.addEventListener("resize", update);
    update();

    return () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [activeThread?.id, activityWorkspaceLayoutMode, currentProjectPath]);

  useEffect(() => {
    setActivityMessageNavSpaceVisible((current) =>
      shouldShowActivityMessageNav(feedLeftGutterPx, activityUserMessageNavItems.length, current),
    );
  }, [activityUserMessageNavItems.length, feedLeftGutterPx]);

  const requestActivityFeedForceScroll = useCallback(() => {
    if (todoMessageRevealRef.current?.threadId === selectedThreadIdRef.current && activityFeedBootReadyRef.current) return;
    const selected = selectedThreadIdRef.current;
    if (selected && conversationV2ByThreadRef.current[selected]?.feedWindow?.mode === "history") {
      void navigateFeedWindow({conversationId:selected,timeline:true},"latest").catch(() => {});
      return;
    }
    forceActivityFeedScrollUntilRef.current = Date.now() + ACTIVITY_FEED_FORCE_SCROLL_MS;
    userDetachedFromBottomRef.current = false;
    activityFeedUserScrollDirectionRef.current = null;
    setActivityFeedDetachedAnchor(false);
    activityFeedScrollJumpRef.current = null;
    setActivityFeedScrollJump(null);
    scrollActivityFeedToEnd(true);
    requestAnimationFrame(() => {
      scrollActivityFeedToEnd(true);
      requestAnimationFrame(() => scrollActivityFeedToEnd(true));
    });
  }, [scrollActivityFeedToEnd, setActivityFeedDetachedAnchor, navigateFeedWindow]);

  const activityFeedStickRecoveryFrameRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!activityFeedBootReady) return;
    if (feedFollowLatestRef.current) {
      feedFollowLatestRef.current = false;
      requestActivityFeedForceScroll();
      return;
    }
    const pending = feedReadingAnchorRef.current;
    if (!pending || pending.threadId !== activeThread?.id) return;
    let frame = 0, attempts = 0;
    programmaticActivityFeedScrollRef.current = true;
    const restore = () => {
      const container = activityMessagesRef.current;
      if (!container || selectedThreadIdRef.current !== pending.threadId || feedReadingAnchorRef.current !== pending) {
        programmaticActivityFeedScrollRef.current = false;
        return;
      }
      restoreFeedReadingAnchor(container,pending.anchor);
      activityFeedScrollTopRef.current = container.scrollTop;
      if (++attempts < 6) frame = window.requestAnimationFrame(restore);
      else { feedReadingAnchorRef.current = undefined; programmaticActivityFeedScrollRef.current = false; }
    };
    restore();
    return () => { window.cancelAnimationFrame(frame); programmaticActivityFeedScrollRef.current = false; };
  }, [activeConversationV2, activityFeedBootReady, activeThread?.id, requestActivityFeedForceScroll]);
  /**
   * The virtualizer swaps a top spacer for a freshly mounted (often heavy,
   * ProseMirror-backed) row inside one commit. A forced layout landing between
   * those mutations makes Chromium clamp `scrollTop` against the transiently
   * shorter `scrollHeight`; once the row lands the height is restored but the
   * offset is not, and virtual-core's end anchor declines to correct it because
   * it no longer sees the feed at its end. The follow state deliberately runs
   * `overflow-anchor: none`, so nothing else heals a drift past the growth band
   * (the content observer only re-pins within `STICK_THRESHOLD * 2`). Re-pin
   * once the layout settles, and never for a reader who scrolled away.
   */
  const recoverActivityFeedStick = useCallback(() => {
    if (userDetachedFromBottomRef.current) {
      return;
    }
    const container = activityMessagesRef.current;
    if (
      !container ||
      distanceFromActivityFeedBottom(container) <= ACTIVITY_FEED_STICK_THRESHOLD_PX
    ) {
      return;
    }
    // `force` past `feedEndAnchoredRef`; the anchor already declined to correct
    // this offset (it no longer considers the feed at its end). Correct before
    // the next paint when `scrollHeight` already settled, then verify once on the
    // next frame for a clamp measured against a still-transient height.
    scrollActivityFeedToEnd(true);
    if (activityFeedStickRecoveryFrameRef.current !== null) {
      return;
    }
    activityFeedStickRecoveryFrameRef.current = requestAnimationFrame(() => {
      activityFeedStickRecoveryFrameRef.current = null;
      if (userDetachedFromBottomRef.current) {
        return;
      }
      const el = activityMessagesRef.current;
      if (!el || distanceFromActivityFeedBottom(el) <= ACTIVITY_FEED_STICK_THRESHOLD_PX) {
        return;
      }
      scrollActivityFeedToEnd(true);
    });
  }, [distanceFromActivityFeedBottom, scrollActivityFeedToEnd]);

  const jumpActivityFeedToTop = useCallback(() => {
    const container = activityMessagesRef.current;
    if (!container) {
      return;
    }
    markActivityFeedUserDetached("up");
    programmaticActivityFeedScrollRef.current = true;
    container.scrollTo({ top: 0, behavior: "smooth" });
    activityFeedScrollTopRef.current = 0;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        programmaticActivityFeedScrollRef.current = false;
        if (activityMessagesRef.current) {
          syncActivityFeedScrollJump(activityMessagesRef.current);
        }
      });
    });
  }, [markActivityFeedUserDetached, syncActivityFeedScrollJump]);

  const handleActivityFeedScrollJump = useCallback(() => {
    if (activityFeedScrollJump === "top") {
      jumpActivityFeedToTop();
      return;
    }
    requestActivityFeedForceScroll();
  }, [activityFeedScrollJump, jumpActivityFeedToTop, requestActivityFeedForceScroll]);

  const handleActivityPlannerLayoutChange = useCallback(
    (options?: { immediate?: boolean }) => {
      if (userDetachedFromBottomRef.current) {
        const container = activityMessagesRef.current;
        if (container) {
          clampActivityFeedOverscroll(container);
        }
        return;
      }
      if (options?.immediate) {
        const container = activityMessagesRef.current;
        if (container) {
          clampActivityFeedOverscroll(container);
        }
        flushActivityFeedLayoutScroll();
        return;
      }
      scheduleActivityFeedLayoutScroll();
    },
    [clampActivityFeedOverscroll, flushActivityFeedLayoutScroll, scheduleActivityFeedLayoutScroll],
  );

  const tryAdvanceActivityFeedBoot = useCallback(() => {
    const threadId = selectedThreadIdRef.current;
    if (!threadId || activityFeedBootReadyRef.current) {
      return;
    }
    const projection = runProjectionRef.current;
    const settled = feedProjectionSettledByThreadRef.current[threadId] === true;
    if (!projection && !settled) {
      return;
    }
    const container = activityMessagesRef.current;
    if (!container || container.clientHeight < 32) {
      return;
    }
    const finish = () => finishActivityFeedBoot(threadId);
    const hasMountedFeed = container.scrollHeight > container.clientHeight + 8;
    if (!hasMountedFeed) {
      finish();
      return;
    }
    programmaticActivityFeedScrollRef.current = true;
    container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    activityFeedScrollTopRef.current = container.scrollTop;
    requestAnimationFrame(() => {
      programmaticActivityFeedScrollRef.current = false;
      finish();
    });
  }, [finishActivityFeedBoot]);
  tryAdvanceActivityFeedBootRef.current = tryAdvanceActivityFeedBoot;

  const syncActivityFeedBoot = useCallback((container?: HTMLElement | null) => {
    if (!container && !activityMessagesRef.current) {
      return;
    }
    if (!activityFeedBootReadyRef.current) {
      tryAdvanceActivityFeedBootRef.current();
    }
  }, []);
  syncActivityFeedBootRef.current = syncActivityFeedBoot;

  useEffect(() => {
    if (!activeThread?.id || activityFeedBootReady) {
      return;
    }
    const threadId = activeThread.id;
    const timer = window.setTimeout(() => {
      finishActivityFeedBoot(threadId);
    }, ACTIVITY_FEED_BOOT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [activeThread?.id, activityFeedBootReady, finishActivityFeedBoot]);

  useLayoutEffect(() => {
    if (activityFeedBootReady) {
      return;
    }
    tryAdvanceActivityFeedBoot();
  }, [activityFeedBootReady, feedProjectionSettledByThread, runProjection, tryAdvanceActivityFeedBoot]);

  useEffect(() => {
    const container = activityMessagesRef.current;
    if (!container) {
      return;
    }
    activityFeedScrollTopRef.current = container.scrollTop;
    let scrollbarDragging = false;
    let userScrollUntil = 0;
    let touchStartY: number | undefined;
    let edgeLoadFrame: number | undefined;
    const loadAtReadingEdge = (forcedDirection?: "older" | "newer") => {
      // A wheel at scrollTop=0 does not have to produce a scroll event. Pass the
      // physical gesture direction directly instead of relying on the intent ref,
      // which can be cleared by a completed page request during the same gesture.
      const direction = forcedDirection ?? feedScrollIntentRef.current;
      const threadId = selectedThreadIdRef.current;
      const state = threadId ? conversationV2ByThreadRef.current[threadId] : undefined;
      if (!threadId || !state?.feedWindow?.request.timeline || !direction || !activityFeedBootReadyRef.current ||
        conversationV2LoadingThreadsRef.current.has(threadId) || programmaticActivityFeedScrollRef.current) return;
      if (direction === "older" && container.scrollTop <= Math.max(480,container.clientHeight * 1.5) && state.hasOlder && state.feedWindow.olderFeedCursor) {
        void navigateFeedWindow({conversationId:threadId,timeline:true,beforeFeedCursor:state.feedWindow.olderFeedCursor},"older").catch(() => {});
      } else if (direction === "newer" && distanceFromActivityFeedBottom(container) <= Math.max(480,container.clientHeight * 1.5) && state.feedWindow.mode === "history") {
        void navigateFeedWindow({conversationId:threadId,timeline:true,
          ...(state.feedWindow.hasNewer && state.feedWindow.newerFeedCursor ? {afterFeedCursor:state.feedWindow.newerFeedCursor} : {})},"newer").catch(() => {});
      }
    };
    const scheduleReadingEdgeLoad = (direction: "older" | "newer") => {
      if (edgeLoadFrame !== undefined) {
        cancelAnimationFrame(edgeLoadFrame);
      }
      edgeLoadFrame = requestAnimationFrame(() => {
        edgeLoadFrame = undefined;
        loadAtReadingEdge(direction);
      });
    };
    const onScroll = () => {
      if (programmaticActivityFeedScrollRef.current) {
        return;
      }
      const scrollTop = container.scrollTop;
      if (Date.now() < forceActivityFeedScrollUntilRef.current) {
        activityFeedScrollTopRef.current = scrollTop;
        syncActivityFeedBoot(container);
        return;
      }
      const distanceFromBottom = distanceFromActivityFeedBottom(container);
      if (scrollTop < activityFeedScrollTopRef.current - ACTIVITY_FEED_USER_SCROLL_DELTA_PX) {
        // Virtualizer corrections and browser clamps also emit scroll events.
        // Wheel, touch and keyboard intent detach before scrolling; only a
        // scrollbar drag still needs to infer its direction here.
        if (scrollbarDragging) {
          feedScrollIntentRef.current = "older";
          markActivityFeedUserDetached("up");
        }
      } else if (scrollTop > activityFeedScrollTopRef.current + ACTIVITY_FEED_USER_SCROLL_DELTA_PX) {
        if (scrollbarDragging || performance.now() < userScrollUntil) {
          if (scrollbarDragging) feedScrollIntentRef.current = "newer";
          activityFeedUserScrollDirectionRef.current = "down";
        }
        if (
          distanceFromBottom <= ACTIVITY_FEED_STICK_THRESHOLD_PX &&
          (scrollbarDragging || performance.now() < userScrollUntil)
        ) {
          userDetachedFromBottomRef.current = false;
          setActivityFeedDetachedAnchor(false);
        }
      } else if (
        distanceFromBottom <= ACTIVITY_FEED_STICK_THRESHOLD_PX &&
        (scrollbarDragging || performance.now() < userScrollUntil) &&
        activityFeedUserScrollDirectionRef.current !== "up"
      ) {
        // A trackpad can report an upward gesture as a sequence of 1px scroll
        // events. The wheel handler has already recorded that intent, so do not
        // interpret the sub-threshold movement as a return to the bottom.
        userDetachedFromBottomRef.current = false;
        activityFeedUserScrollDirectionRef.current = null;
        setActivityFeedDetachedAnchor(false);
      }
      activityFeedScrollTopRef.current = scrollTop;
      if (scrollTop <= ACTIVITY_FEED_SCROLL_JUMP_THRESHOLD_PX) {
        activityFeedUserScrollDirectionRef.current = null;
      }
      syncActivityFeedBoot(container);
      syncActivityFeedScrollJump(container);
      syncActivityUserMessageNavigator(container);
      loadAtReadingEdge();
      // No wheel/touch/keyboard intent, yet the follow state is far from the
      // bottom: the browser clamped a transient spacer collapse. Recover it.
      if (
        !userDetachedFromBottomRef.current &&
        !scrollbarDragging &&
        performance.now() >= userScrollUntil &&
        distanceFromBottom > ACTIVITY_FEED_STICK_THRESHOLD_PX
      ) {
        recoverActivityFeedStick();
      }
    };
    const cancelReadingCorrection = () => {
      feedReadingAnchorRef.current = undefined;
      programmaticActivityFeedScrollRef.current = false;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY !== 0) cancelReadingCorrection();
      userScrollUntil = performance.now() + 500;
      if (event.deltaY > 0) {
        feedScrollIntentRef.current = "newer";
        if (userDetachedFromBottomRef.current) {
          activityFeedUserScrollDirectionRef.current = "down";
        }
        // Let the browser apply this wheel before taking the reading anchor.
        // Starting the page request inside the wheel event captures the old
        // bottom anchor when the request resolves before the native scroll.
        scheduleReadingEdgeLoad("newer");
        return;
      }
      if (event.deltaY === 0) {
        return;
      }
      feedScrollIntentRef.current = "older";
      // Detach before virtualization ResizeObserver can snap stick-to-bottom mid-gesture.
      if (userDetachedFromBottomRef.current) {
        markActivityFeedUserDetached("up");
      } else {
        // Disable virtual-core's resize/append follow before the next observer
        // callback, even when this gesture has not left the 120px stick band.
        flushSync(() => markActivityFeedUserDetached("up"));
      }
      syncActivityFeedBoot(container);
      // Let the browser apply this wheel before taking the reading anchor.
      scheduleReadingEdgeLoad("older");
    };
    const detachForInput = () => flushSync(() => markActivityFeedUserDetached("up"));
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented) return;
      if (target instanceof Element) {
        if (target.closest("input, textarea, [contenteditable=true]")) return;
        if (event.key === " " && target.closest("button")) return;
      }
      if (event.key === "End") {
        event.preventDefault();
        requestActivityFeedForceScroll();
        return;
      }
      if (["ArrowUp","PageUp","Home","ArrowDown","PageDown"," "].includes(event.key)) cancelReadingCorrection();
      userScrollUntil = performance.now() + 500;
      if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)) {
        feedScrollIntentRef.current = "older";
        detachForInput();
      } else if (["ArrowDown","PageDown"," "].includes(event.key)) {
        feedScrollIntentRef.current = "newer";
      }
      loadAtReadingEdge();
    };
    const onPointerDown = (event: PointerEvent) => {
      cancelReadingCorrection();
      if (event.pointerType === "touch") {
        touchStartY = event.clientY;
      } else if (
        event.target === container &&
        event.clientX >= container.getBoundingClientRect().right - 20
      ) {
        scrollbarDragging = true;
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) scrollbarDragging = false;
      if (touchStartY === undefined) return;
      userScrollUntil = performance.now() + 500;
      const deltaY = event.clientY - touchStartY;
      if (deltaY > 2) {
        feedScrollIntentRef.current = "older";
        detachForInput();
      } else if (deltaY < -2 && userDetachedFromBottomRef.current) {
        feedScrollIntentRef.current = "newer";
        activityFeedUserScrollDirectionRef.current = "down";
      }
      loadAtReadingEdge();
    };
    const onPointerUp = () => {
      scrollbarDragging = false;
      touchStartY = undefined;
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("wheel", onWheel, { passive: true });
    container.addEventListener("keydown", onKeyDown);
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("blur", onPointerUp);
    syncActivityFeedBoot(container);
    syncActivityFeedScrollJump(container);
    syncActivityUserMessageNavigator(container);
    return () => {
      if (edgeLoadFrame !== undefined) {
        cancelAnimationFrame(edgeLoadFrame);
      }
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("keydown", onKeyDown);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("blur", onPointerUp);
    };
  }, [
    activeThread?.id,
    distanceFromActivityFeedBottom,
    markActivityFeedUserDetached,
    recoverActivityFeedStick,
    requestActivityFeedForceScroll,
    navigateFeedWindow,
    setActivityFeedDetachedAnchor,
    syncActivityFeedBoot,
    syncActivityFeedScrollJump,
    syncActivityUserMessageNavigator,
  ]);

  useEffect(() => {
    const container = activityMessagesRef.current;
    if (!container || !activeThread?.id) {
      return;
    }
    // This host survives loading, lazy Feed mount and projection replacement.
    // Observing .run-log once could miss its later mount entirely.
    const content = activityFeedContentRef.current;
    if (!content) {
      return;
    }
    let lastContentHeight = content.getBoundingClientRect().height;
    const observer = new ResizeObserver(() => {
      const nextContentHeight = content.getBoundingClientRect().height;
      const heightDelta = nextContentHeight - lastContentHeight;
      lastContentHeight = nextContentHeight;
      const distanceFromBottom = distanceFromActivityFeedBottom(container);
      clampActivityFeedOverscroll(container);
      syncActivityFeedBoot(container);
      if (userDetachedFromBottomRef.current) {
        syncActivityUserMessageNavigator(container);
        return;
      }
      // Ordinary rows have no virtualizer to compensate their growth. Follow
      // before paint, even when one table reflow exceeds the near-bottom band.
      // Wheel / keyboard / drag intent detaches before this observer runs.
      if (!feedEndAnchoredRef.current) {
        scrollActivityFeedToEnd();
        syncActivityUserMessageNavigator(container);
        return;
      }
      // Virtualization remounts change .run-log height while the user is mid scroll-up,
      // often before detach is committed. Never treat "far from bottom" as stick recovery
      // here — that path snapped the viewport back and caused jitter.
      if (distanceFromBottom <= ACTIVITY_FEED_STICK_THRESHOLD_PX) {
        scrollActivityFeedToEnd();
        requestAnimationFrame(() => scrollActivityFeedToEnd());
        requestAnimationFrame(() => syncActivityUserMessageNavigator(container));
        return;
      }
      // Content grew while we were slightly outside the stick zone (stream append) — follow.
      if (heightDelta > 1 && distanceFromBottom <= ACTIVITY_FEED_STICK_THRESHOLD_PX * 2) {
        scheduleActivityFeedLayoutScroll();
      }
      syncActivityUserMessageNavigator(container);
    });
    observer.observe(content);
    syncActivityUserMessageNavigator(container);
    return () => observer.disconnect();
  }, [
    activeThread?.id,
    clampActivityFeedOverscroll,
    distanceFromActivityFeedBottom,
    scheduleActivityFeedLayoutScroll,
    scrollActivityFeedToEnd,
    syncActivityFeedBoot,
    syncActivityUserMessageNavigator,
  ]);

  useEffect(() => {
    const container = activityMessagesRef.current;
    if (!container || !activeThread?.id) {
      return;
    }
    let lastClientHeight = container.clientHeight;
    const observer = new ResizeObserver(() => {
      const nextClientHeight = container.clientHeight;
      const delta = lastClientHeight - nextClientHeight;
      lastClientHeight = nextClientHeight;
      if (delta === 0) {
        return;
      }
      clampActivityFeedOverscroll(container);
      syncActivityFeedBoot(container);
      // Terminal open/close resizes the feed viewport. Keep stick-to-bottom so content
      // rises with the panel instead of being clipped under it. End-anchored rows
      // compensate item growth, not a shrinking scroll element (upstream
      // TanStack/virtual#1297 is still open on that), so this writer stays on even
      // when the Feed is virtualized — hence the forced call.
      if (userDetachedFromBottomRef.current) {
        if (delta > 0) {
          container.scrollTop = Math.max(0, container.scrollTop + delta);
          activityFeedScrollTopRef.current = container.scrollTop;
        }
        syncActivityFeedScrollJump(container);
        syncActivityUserMessageNavigator(container);
        return;
      }
      scrollActivityFeedToEnd(true);
      requestAnimationFrame(() => scrollActivityFeedToEnd(true));
      syncActivityUserMessageNavigator(container);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [
    activeThread?.id,
    clampActivityFeedOverscroll,
    scrollActivityFeedToEnd,
    syncActivityFeedBoot,
    syncActivityFeedScrollJump,
    syncActivityUserMessageNavigator,
  ]);

  useEffect(() => {
    if (!activeThread?.id || !currentProjectPath) {
      return;
    }
    if (userDetachedFromBottomRef.current) {
      return;
    }
    // Follow terminal height animation frames while stick-to-bottom is active.
    const startedAt = performance.now();
    const durationMs = 360;
    let frame = 0;
    const tick = () => {
      scrollActivityFeedToEnd();
      if (performance.now() - startedAt < durationMs) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [
    activeThread?.id,
    currentProjectPath,
    currentTerminalState?.height,
    currentTerminalState?.open,
    scrollActivityFeedToEnd,
  ]);

  useLayoutEffect(() => {
    activityFeedUserScrollDirectionRef.current = null;
    activityFeedScrollJumpRef.current = null;
    activeActivityUserMessageNavIdRef.current = undefined;
    setActiveActivityUserMessageNavId(undefined);
    setActivityFeedScrollJump(null);
  }, [activeThread?.id]);

  useLayoutEffect(() => {
    const container = activityMessagesRef.current;
    if (container) {
      const distanceFromBottom = distanceFromActivityFeedBottom(container);
      if (distanceFromBottom <= ACTIVITY_FEED_STICK_THRESHOLD_PX) {
        activityFeedUserScrollDirectionRef.current = null;
      } else if (container.scrollTop <= ACTIVITY_FEED_SCROLL_JUMP_THRESHOLD_PX) {
        activityFeedUserScrollDirectionRef.current = null;
      }
      syncActivityFeedScrollJump(container);
      syncActivityUserMessageNavigator(container);
    }
  }, [
    distanceFromActivityFeedBottom,
    runProjectionLayoutSignature,
    syncActivityFeedScrollJump,
    syncActivityUserMessageNavigator,
  ]);

  useLayoutEffect(() => {
    if (!activityFeedBootReady || !activeThread?.id) {
      return;
    }
    requestActivityFeedForceScroll();
    scrollActivityFeedToEnd(true);
    const frame = requestAnimationFrame(() => scrollActivityFeedToEnd(true));
    return () => cancelAnimationFrame(frame);
  }, [activeThread?.id, activityFeedBootReady, requestActivityFeedForceScroll, scrollActivityFeedToEnd]);

  useLayoutEffect(() => {
    requestActivityFeedForceScroll();
  }, [activeThread?.id, requestActivityFeedForceScroll]);

  useLayoutEffect(() => {
    if (!runProjectionLayoutSignature || !activeThread) {
      return;
    }
    const container = activityMessagesRef.current;
    if (container) {
      clampActivityFeedOverscroll(container);
    }
    const forceScroll = Date.now() < forceActivityFeedScrollUntilRef.current;
    if (forceScroll) {
      scrollActivityFeedToEnd(true);
      const frame = requestAnimationFrame(() => scrollActivityFeedToEnd(true));
      return () => cancelAnimationFrame(frame);
    }
    if (userDetachedFromBottomRef.current) {
      return;
    }
    if (activeThread.status === "running") {
      scheduleActivityFeedLayoutScroll();
      return;
    }
    flushActivityFeedLayoutScroll();
    const frame = requestAnimationFrame(() => scrollActivityFeedToEnd(true));
    return () => cancelAnimationFrame(frame);
  }, [
    activeThread?.id,
    activeThread?.status,
    clampActivityFeedOverscroll,
    flushActivityFeedLayoutScroll,
    runProjectionLayoutSignature,
    scheduleActivityFeedLayoutScroll,
    scrollActivityFeedToEnd,
  ]);

  useLayoutEffect(() => {
    if (!showPlanApproval || !activeThread) {
      return;
    }
    scrollActivityFeedToEnd(true);
    const frame = requestAnimationFrame(() => scrollActivityFeedToEnd(true));
    return () => cancelAnimationFrame(frame);
  }, [activeThread?.id, scrollActivityFeedToEnd, showPlanApproval]);

  async function openWorkspace() {
    setError(undefined);
    if (!window.eco) {
      setError("Electron preload API is unavailable. Run the desktop app with bun run dev:electron.");
      return;
    }

    setIsOpening(true);
    try {
      const result = await window.eco.openWorkspace();
      if (!result.canceled && result.workspace) {
        activateWorkspace(result.workspace);
        await refreshGitStatus(result.workspace.path);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsOpening(false);
    }
  }

  async function openProjectFromPath(path: string) {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable. Run the desktop app with bun run dev:electron.");
    }
    const workspace = await window.eco.openWorkspacePath(path);
    activateWorkspace(workspace);
  }

  async function handleOpenProjectFromDrop(path: string) {
    setError(undefined);
    setIsOpening(true);
    try {
      await openProjectFromPath(path);
      await refreshGitStatus(path);
    } catch (caught) {
      setError(errorMessage(caught));
      throw caught;
    } finally {
      setIsOpening(false);
    }
  }

  async function handleOpenProjectFolder(path: string) {
    try {
      if (!window.eco?.openWorkspaceInFileManager) {
        throw new Error(t("app.preload.openWorkspaceInFileManager"));
      }
      await window.eco.openWorkspaceInFileManager(path);
    } catch (error) {
      showAppMessageError(
        error instanceof Error
          ? error.message
          : t("thread.openProjectFolderFailed", { detail: formatUserFacingError(error, { translate: t }) }),
      );
    }
  }

  function handleOpenProjectRowDragOver(event: ReactDragEvent<HTMLElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files")) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleOpenProjectRowDrop(event: ReactDragEvent<HTMLElement>) {
    if (!window.eco || !Array.from(event.dataTransfer.types).includes("Files")) {
      return;
    }
    event.preventDefault();
    for (const file of Array.from(event.dataTransfer.files)) {
      const path = window.eco.getPathForFile(file);
      if (!path) {
        continue;
      }
      void handleOpenProjectFromDrop(path).catch(() => {
        // handleOpenProjectFromDrop already surfaced the error in the sidebar.
      });
      return;
    }
  }

  async function resyncThreadSummaryAfterWaitForRun(threadId: string): Promise<void> {
    if (!window.eco) {
      return;
    }
    try {
      const [summary, threads] = await Promise.all([
        typeof window.eco.getThread === "function"
          ? window.eco.getThread(threadId)
          : Promise.resolve(undefined),
        typeof window.eco.listThreads === "function" ? window.eco.listThreads() : Promise.resolve(undefined),
      ]);
      if (threads) {
        setThreads(threads);
      } else if (summary) {
        setThreads((current) => current.map((thread) => (thread.id === summary.id ? summary : thread)));
      }
      await refreshThreadState(threadId);
    } catch {
      // Best-effort resync so Stop becomes available when renderer/main status drifted.
    }
  }

  async function refreshThreadState(threadId: string) {
    if (!window.eco) {
      return;
    }
    const [plan, approvedPlan, clarification, bashApprovals, followUps] = await Promise.all([
      window.eco.getPendingPlan(threadId),
      typeof window.eco.getApprovedPlan === "function"
        ? window.eco.getApprovedPlan(threadId)
        : Promise.resolve(undefined),
      window.eco.getPendingClarification(threadId),
      loadPendingBashApprovalsForThread(threadId),
      typeof window.eco.listThreadFollowUps === "function"
        ? window.eco.listThreadFollowUps(threadId)
        : Promise.resolve({ followUps: [] }),
    ]);
    if (plan) {
      upsertPendingPlanForThread(threadId, plan);
    } else {
      clearPendingPlanForThread(threadId);
      if (approvedPlan) {
        rememberApprovedPlanForThread(threadId, approvedPlan);
      } else {
        clearApprovedPlanForThread(threadId);
      }
    }
    if (clarification) {
      upsertPendingClarificationForThread(threadId, clarification);
    } else {
      clearPendingClarificationForThread(threadId);
    }
    replacePendingBashApprovalsForThread(threadId, bashApprovals);
    setFollowUpsByThread((current) => {
      const previous = current[threadId];
      if (!previous?.length && followUps.followUps.length === 0) return current;
      return { ...current, [threadId]: mergeThreadFollowUps(previous ?? [], followUps.followUps) };
    });
    refreshConversationV2ProjectionExtras(threadId);
  }

  const restorePrompt = useCallback(
    (text: string, rewindTarget?: ThreadActivityRewindTarget) => {
      setPrompt(text);
      if (activeThread && rewindTarget) {
        setComposerRewindTarget({ ...rewindTarget, threadId: activeThread.id });
      } else {
        setComposerRewindTarget(undefined);
      }
      window.requestAnimationFrame(() => {
        composerRef.current?.focus();
        composerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    },
    [activeThread?.id],
  );

  async function loadUserMessageEdit(activityLineId: string) {
    if (!activeThread) {
      throw new Error(t("activity.editUnavailable", { defaultValue: "未选择会话，无法编辑此消息" }));
    }
    if (typeof window.eco?.getUserMessageEdit !== "function") {
      throw new Error(t("activity.editUnavailable", { defaultValue: "当前版本不支持消息编辑" }));
    }
    return window.eco.getUserMessageEdit({
      threadId: activeThread.id,
      activityLineId,
    });
  }

  async function rewriteUserMessage(input: {
    activityLineId: string;
    prompt: string;
    attachments: PromptImageAttachment[];
    expectedHistoryRevision: number;
    runtimeConfig?: ThreadRuntimeConfig;
  }) {
    if (!activeThread) {
      throw new Error(t("activity.editUnavailable", { defaultValue: "未选择会话，无法编辑此消息" }));
    }
    if (typeof window.eco?.rewriteThreadFromMessage !== "function") {
      throw new Error(t("activity.editUnavailable", { defaultValue: "当前版本不支持消息编辑" }));
    }
    const threadId = activeThread.id;
    try {
      const result = await window.eco.rewriteThreadFromMessage({
        principalId: "desktop-local",
        clientCommandId: `history_rewrite_${stableHash({
          threadId,
          activityLineId: input.activityLineId,
          prompt: input.prompt,
          attachments: input.attachments,
          expectedHistoryRevision: input.expectedHistoryRevision,
          ...(input.runtimeConfig ? { runtimeConfig: input.runtimeConfig } : {}),
        })}`,
        threadId,
        activityLineId: input.activityLineId,
        prompt: input.prompt,
        attachments: input.attachments,
        expectedHistoryRevision: input.expectedHistoryRevision,
        ...(input.runtimeConfig ? { runtimeConfig: input.runtimeConfig } : {}),
      });
      setThreads((current) =>
        current.map((thread) => (thread.id === result.thread.id ? result.thread : thread)),
      );
      clearPendingPlanForThread(threadId);
      clearPendingClarificationForThread(threadId);
      clearPendingBashApprovalForThread(threadId);
      queueConversationV2Recovery(threadId);
      try {
        await refreshThreadState(threadId);
      } catch (caught) {
        throw new Error(
          t("activity.editRefreshFailed", {
            defaultValue: "消息已提交，但历史刷新失败：{{detail}}",
            detail: errorMessage(caught),
          }),
        );
      }
      requestActivityFeedForceScroll();
      return result;
    } catch (caught) {
      queueConversationV2Recovery(threadId);
      try {
        await refreshThreadState(threadId);
      } catch {
        // Preserve the original rewrite failure.
      }
      throw caught;
    }
  }

  const activityLoadUserMessageEdit = useStableCallback(loadUserMessageEdit);
  const activityRewriteUserMessage = useStableCallback(rewriteUserMessage);
  const activityForkMessage = useStableCallback(
    async (input: {
      activityLineId: string;
      expectedHistoryRevision: number;
      runtimeConfig?: ThreadRuntimeConfig;
    }) => {
      if (!activeThread || !window.eco) throw new Error(t("desktopGlobal.app.threadUnavailable"));
      const result = await window.eco.forkThreadFromMessage({
        principalId: "desktop-local",
        clientCommandId: `history_fork_${crypto.randomUUID()}`,
        threadId: activeThread.id,
        ...input,
      });
      updateComposerDraftSnapshot(`thread:${result.thread.id}`, {
        prompt: result.draft.prompt,
        attachments: fromPromptImageAttachments(result.draft.attachments),
      });
      setThreads((current) =>
        current.some((thread) => thread.id === result.thread.id)
          ? current.map((thread) => (thread.id === result.thread.id ? result.thread : thread))
          : [result.thread, ...current],
      );
      selectThread(result.thread);
      queueConversationV2Recovery(result.thread.id);
      await refreshThreadState(result.thread.id);
    },
  );
  const activityRetryFailedRequest = useStableCallback(retryFailedRequest);

  async function sendConversationV2Continuation(input: {
    thread: ThreadSummary;
    prompt: string;
    runtimeConfig: ThreadRuntimeConfig;
    attachments?: PromptImageAttachment[];
    commandScope: string;
    historyRevision?: number;
    projectSubagentSelectionRevision?: number;
    projectSubagentPickedRoleId?: string;
    projectSubagentPickedRoleIds?: string[];
    codexLoginDispatchClientId?: string;
  }): Promise<ThreadSummary | undefined> {
    const eco = window.eco;
    if (
      !eco ||
      typeof eco.conversationV2SendMessage !== "function" ||
      typeof eco.updateThreadRuntimeConfig !== "function"
    ) {
      throw new Error("Conversation V2 sending is unavailable; refusing legacy continuation.");
    }
    const configured = await eco.updateThreadRuntimeConfig(
      await buildV2CommandEnvelope(input.thread.id, "runtime-config", {
        runtimeConfig: input.runtimeConfig,
      }),
    );
    try {
      const clientCommandId = `conversation_send_${input.commandScope}_${input.codexLoginDispatchClientId ?? crypto.randomUUID()}`;
      await eco.conversationV2SendMessage({
        principalId: "desktop-local",
        conversationId: input.thread.id,
        clientCommandId,
        text: input.prompt,
        ...(input.projectSubagentSelectionRevision !== undefined
          ? { projectSubagentSelectionRevision: input.projectSubagentSelectionRevision } : {}),
        ...(input.projectSubagentPickedRoleIds?.length
          ? { projectSubagentPickedRoleIds: input.projectSubagentPickedRoleIds }
          : input.projectSubagentPickedRoleId ? { projectSubagentPickedRoleId: input.projectSubagentPickedRoleId } : {}),
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      });
      clearPendingPlanForThread(input.thread.id);
      clearPendingClarificationForThread(input.thread.id);
      clearPendingBashApprovalForThread(input.thread.id);
      const [updated] = await Promise.all([
        eco.getThread(input.thread.id),
        refreshThreadState(input.thread.id),
      ]);
      const summary = updated ?? configured.thread;
      startTransition(() =>
        setThreads((current) => current.map((thread) => (thread.id === summary.id ? summary : thread))),
      );
      return summary;
    } catch (caught) {
      // Configuration was committed even if sending or refreshing failed.
      setThreads((current) =>
        current.map((thread) => (thread.id === configured.thread.id ? configured.thread : thread)),
      );
      throw caught;
    }
  }

  async function continueInterruptedCodexTurn(
    target: RequestFailureRetryTarget & { sourceAttemptId: string },
  ) {
    if (!activeThread || isStarting || !window.eco) return;
    const threadId = activeThread.id;
    setIsStarting(true);
    setError(undefined);
    try {
      const command = await buildV2CommandEnvelope(threadId, "codex_continue", {
        activityLineId: target.activityLineId,
        prompt: target.prompt,
        hasImages: target.hasImages,
        sourceAttemptId: target.sourceAttemptId,
      });
      const result = await window.eco.continueCodexThread(command);
      setThreads((current) =>
        current.map((thread) => (thread.id === result.thread.id ? result.thread : thread)),
      );
      queueConversationV2Recovery(threadId);
      await refreshThreadState(threadId);
      requestActivityFeedForceScroll();
    } catch (caught) {
      setError(errorMessage(caught));
      queueConversationV2Recovery(threadId);
    } finally {
      setIsStarting(false);
    }
  }

  async function sendCodexCapacityRetry(retryPrompt: string): Promise<boolean> {
    if (activeThread?.coreKind !== "codex" || !composerFollowUpMode || isStarting || followUpBusy || planActionBusy) {
      return false;
    }
    if (typeof window.eco?.enqueueThreadFollowUp !== "function") {
      setError(t("app.preload.followUpEnqueue"));
      return false;
    }
    setError(undefined);
    setFollowUpBusy(true);
    try {
      await enqueueComposerFollowUp(activeThread.id, retryPrompt, "steer");
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setFollowUpBusy(false);
    }
  }

  const autoSteerCodexCapacityRetry = useStableCallback(async () => {
    const accepted = await sendCodexCapacityRetry("继续");
    if (!accepted) {
      setError(t("desktopGlobal.app.capacityRetryFailed"));
    }
  });
  useEffect(() => {
    codexAutoRetryRef.current.observe(
      {
        threadId: activeThread?.id ?? "",
        attemptId: latestContinueAttempt?.attemptId ?? "",
        threadStatus: activeThread?.status ?? "",
        enabled: codexAutoRetryEnabled,
        isCodexLogin: activeThreadIsCodexLogin,
        notice: codexCapacityRetryNotice,
      },
      () => {
        void autoSteerCodexCapacityRetry();
      },
    );
  }, [
    activeThread?.id,
    activeThread?.status,
    activeThreadIsCodexLogin,
    autoSteerCodexCapacityRetry,
    codexAutoRetryEnabled,
    codexCapacityRetryNotice?.id,
    latestContinueAttempt?.attemptId,
  ]);

  const setThreadCodexAutoRetry = useCallback(
    (enabled: boolean) => {
      if (!activeThread) return;
      window.localStorage.setItem(`codex-capacity-auto-retry:${activeThread.id}`, String(enabled));
      setCodexAutoRetryEnabled(enabled);
    },
    [activeThread?.id],
  );

  async function retryFailedRequest(target: RequestFailureRetryTarget) {
    if (!activeThread) {
      setError(t("activity.retryUnavailable"));
      return;
    }
    if (target.codexMidTurnPrompt) {
      // Codex turn/steer rejects an empty input. Use an explicit continuation
      // instruction while the provider's capacity retry is still in flight.
      const notice = codexCapacityRetryNoticeRef.current;
      if (notice) codexAutoRetryRef.current.markHandled(activeThread.id, notice);
      await sendCodexCapacityRetry(target.codexMidTurnPrompt);
      return;
    }
    if (typeof window.eco?.retryThreadFromMessage !== "function") {
      setError(t("activity.retryUnavailable"));
      return;
    }
    if (isStarting) {
      return;
    }
    const threadId = activeThread.id;
    const useRewrite = usesRewindOnRequestRetry(activeThread.coreKind);
    setError(undefined);
    requestActivityFeedForceScroll();
    setIsStarting(true);
    try {
      const command = await buildV2CommandEnvelope(threadId, "history_retry", {
        activityLineId: target.activityLineId,
        prompt: target.prompt,
        hasImages: target.hasImages,
      });
      const result = await window.eco.retryThreadFromMessage(command);
      setThreads((current) =>
        current.map((thread) => (thread.id === result.thread.id ? result.thread : thread)),
      );
      clearPendingPlanForThread(threadId);
      clearPendingClarificationForThread(threadId);
      clearPendingBashApprovalForThread(threadId);
      queueConversationV2Recovery(threadId);
      try {
        await refreshThreadState(threadId);
      } catch (caught) {
        setError(
          t("activity.editRefreshFailed", {
            defaultValue: "消息已提交，但历史刷新失败：{{detail}}",
            detail: errorMessage(caught),
          }),
        );
      }
      requestActivityFeedForceScroll();
    } catch (caught) {
      if (useRewrite) {
        queueConversationV2Recovery(threadId);
        try {
          await refreshThreadState(threadId);
        } catch {
          // Preserve the original retry failure.
        }
      }
      setError(errorMessage(caught));
    } finally {
      setIsStarting(false);
    }
  }

  async function buildV2CommandEnvelope<T extends Record<string, unknown>>(
    threadId: string,
    operation: string,
    payload: T,
  ): Promise<
    T & { principalId: string; clientCommandId: string; threadId: string; expectedHistoryRevision: number }
  > {
    const api = window.eco;
    if (!api) {
      throw new Error("Desktop API is unavailable.");
    }
    return buildConversationV2CommandEnvelope({
      threadId,
      operation,
      payload,
      getHead: (id) => api.conversationV2Head(id),
    });
  }

  async function releaseThreadFollowUpEditingLock(threadId: string) {
    if (typeof window.eco?.setThreadFollowUpEditing !== "function") {
      return;
    }
    await window.eco.setThreadFollowUpEditing(await buildV2CommandEnvelope(threadId, "editing-release", {}));
  }

  function restoreComposerAfterFollowUpEdit() {
    const restored = resolveComposerAfterFollowUpEdit(savedComposerBeforeFollowUpEditRef.current);
    savedComposerBeforeFollowUpEditRef.current = undefined;
    const restoredAttachments = restored.attachments as ComposerImageAttachment[];
    const restoredPreviewUrls = new Set(
      restoredAttachments.map((attachment) => attachment.previewUrl).filter(Boolean),
    );
    composerAttachmentsRef.current.forEach((attachment) => {
      if (!restoredPreviewUrls.has(attachment.previewUrl)) {
        revokeComposerAttachmentPreview(attachment);
      }
    });
    composerPromptRef.current = restored.prompt;
    setPrompt(restored.prompt);
    setComposerAttachments(restoredAttachments);
    setComposerRewindTarget(restored.rewindTarget as ComposerRewindTarget | undefined);
    setComposerImageNotice(restored.imageNotice);
  }

  async function startEditingFollowUp(followUp: ThreadPendingFollowUp) {
    if (typeof window.eco?.setThreadFollowUpEditing !== "function") {
      setError(t("app.preload.followUpEditing"));
      return;
    }
    setFollowUpBusy(true);
    setError(undefined);
    try {
      await window.eco.setThreadFollowUpEditing({
        ...(await buildV2CommandEnvelope(followUp.threadId, "editing-acquire", {
          followUpId: followUp.id,
        })),
      });
      if (selectedThreadIdRef.current !== followUp.threadId) {
        await releaseThreadFollowUpEditingLock(followUp.threadId);
        return;
      }
      const savedDraft = captureComposerBeforeFollowUpEdit({
        alreadyEditing: Boolean(editingFollowUpIdRef.current),
        prompt: composerPromptRef.current,
        attachments: composerAttachmentsRef.current,
        ...(composerRewindTargetRef.current ? { rewindTarget: composerRewindTargetRef.current } : {}),
        ...(composerImageNotice ? { imageNotice: composerImageNotice } : {}),
      });
      if (savedDraft) {
        savedComposerBeforeFollowUpEditRef.current = savedDraft;
      }
      if (editingFollowUpIdRef.current && editingFollowUpIdRef.current !== followUp.id) {
        composerImageStaging.cancelEdit({ contextKey: composerContextKeyRef.current, followUpId: editingFollowUpIdRef.current });
        releaseFollowUpEditImages(editingFollowUpIdRef.current);
      }
      editingFollowUpIdRef.current = followUp.id;
      editingFollowUpThreadIdRef.current = followUp.threadId;
      setEditingFollowUpId(followUp.id);
      setPrompt(followUp.prompt);
      setComposerAttachments(fromPromptImageAttachments(followUp.attachments ?? []));
      setComposerImageNotice(undefined);
      setComposerRewindTarget(undefined);
      composerRef.current?.focus();
    } catch (caught) {
      await refreshFollowUpsAfterMutationError(followUp.threadId, caught);
    } finally {
      setFollowUpBusy(false);
    }
  }

  async function cancelEditingFollowUp(accepted = false) {
    const expectedFollowUpId = editingFollowUpIdRef.current;
    const threadId = editingFollowUpThreadIdRef.current ?? selectedThreadIdRef.current;
    if (editingFollowUpIdRef.current && threadId) {
      await releaseThreadFollowUpEditingLock(threadId);
    }
    // A thread switch during the unlock must not clear the new composer/draft.
    if (
      editingFollowUpIdRef.current !== expectedFollowUpId ||
      editingFollowUpThreadIdRef.current !== threadId
    )
      return;
    composerImageStaging.cancelEdit({ contextKey: composerContextKeyRef.current, followUpId: expectedFollowUpId });
    releaseFollowUpEditImages(expectedFollowUpId, accepted);
    editingFollowUpIdRef.current = undefined;
    editingFollowUpThreadIdRef.current = undefined;
    setEditingFollowUpId(undefined);
    restoreComposerAfterFollowUpEdit();
  }

  useEffect(() => {
    if (!editingFollowUpId || followUpBusy) return;
    const edited = activeFollowUps.find((followUp) => followUp.id === editingFollowUpId);
    if (edited && edited.status !== "queued") {
      void cancelEditingFollowUp().catch((caught) => setError(errorMessage(caught)));
    }
  }, [activeFollowUps, editingFollowUpId, followUpBusy]);

  useEffect(() => {
    return () => {
      const threadId = editingFollowUpThreadIdRef.current ?? selectedThreadIdRef.current;
      if (editingFollowUpIdRef.current && threadId) {
        void buildV2CommandEnvelope(threadId, "editing-release", {})
          .then((request) => window.eco?.setThreadFollowUpEditing?.(request))
          .catch(() => undefined);
      }
    };
  }, []);

  const updateThreadWorkLocation = useCallback((threadId: string, location: ThreadWorkLocation) => {
    setThreads(current => current.map(thread => thread.id === threadId &&
      JSON.stringify(thread.workLocation) !== JSON.stringify(location) ? { ...thread, workLocation: location } : thread));
  }, []);

  const updateThreadWechatFollow = useCallback(async (enabled: boolean) => {
    const threadId = selectedThreadIdRef.current;
    if (!threadId || !window.eco?.setThreadWechatFollow) throw new Error(t("thread.wechatUnavailable"));
    const updated = await window.eco.setThreadWechatFollow({ threadId, enabled });
    if (!updated) throw new Error(t("thread.wechatFollowSaveFailed"));
    setThreads((current) => current.map((thread) => (thread.id === updated.id ? updated : thread)));
  }, [t]);

  async function enqueueComposerFollowUp(
    threadId: string,
    prompt: string,
    deliveryMode: FollowUpDeliveryMode,
    attachments?: PromptImageAttachment[],
  ): Promise<void> {
    const api = window.eco;
    if (!api) throw new Error("Desktop API is unavailable.");
    const result = await api.enqueueThreadFollowUp(
      await buildV2CommandEnvelope(threadId, "enqueue", {
        prompt,
        ...(attachments && { attachments }),
        followUpDeliveryMode: deliveryMode,
      }),
    );
    setFollowUpsByThread((current) => ({
      ...current,
      [threadId]: mergeThreadFollowUps(current[threadId] ?? [], result.followUps),
    }));
    requestActivityFeedForceScroll();
  }

  async function sendComposerMessage(followUpDeliveryMode?: FollowUpDeliveryMode): Promise<boolean> {
    if (composerImageDropPending || composerImageStaging.hasPending(currentComposerImageScope()) ||
      composerWorktreeCheckPendingRef.current) return false;
    if (composerNeedsProjectSubagentState) {
      if (projectSubagents.hasPendingMutation() || !projectSubagents.view || projectSubagents.error) {
        setError(projectSubagents.error ?? (zhProjectSubagents
          ? t("desktopGlobal.app.subagentsLoading")
          : "SubAgents selections are not ready. Your draft is still here."));
        return false;
      }
      // π and Claude filter unavailable children at dispatch. A real mention is checked
      // separately below and is never degraded to ordinary chat.
      if (projectSubagents.view.issues.length && composerCoreKind !== "pi" && composerCoreKind !== "claude" &&
          !(activeThread && composerCoreKind === "codex")) {
        const role = projectSubagents.labels.find(label => label.role === projectSubagents.view?.issues[0]?.roleId);
        const label = role ? `「${role.displayName}」` : "";
        setError(zhProjectSubagents
          ? t("desktopGlobal.app.subagentsUnavailable",{label})
          : `SubAgents ${label} is unavailable. Choose a model or disable the role. Your draft is still here.`);
        return false;
      }
    }
    if (
      !currentProjectPath ||
      !window.eco ||
      (!composerPromptRef.current.trim() && composerAttachmentsRef.current.length === 0)
    ) {
      return false;
    }
    const canSendWithPrompt = composerFollowUpMode
      ? Boolean(activeThread && !followUpBusy && !isStarting && !planActionBusy)
      : Boolean(
          composerRoutesReady &&
            !isStarting &&
            !planActionBusy &&
            !clarificationBusy &&
            !bashApprovalBusy &&
            !pendingClarification &&
            !pendingBashApproval &&
            !contextCompactionInFlight &&
            threadAcceptsInput,
        );
    if (activeThread?.workLocation?.mode === "needs_choice") {
      setError(t("desktopGlobal.app.chooseWorkLocation"));
      return false;
    }
    if (!activeThread && !draftWorkLocationReady) {
      setError(draftWorktreeError || t("desktopGlobal.app.restoringDraftLocation"));
      return false;
    }
    if (!composerFollowUpMode && grokModelSendIssue) {
      setError(grokModelSendIssue);
      return false;
    }
    if (!canSendWithPrompt) return false;
    if (activeThread?.workLocation?.mode === "isolated") {
      const draftLoadRequest = composerDraftLoadRequestRef.current;
      composerWorktreeCheckPendingRef.current = true;
      try {
        const worktree = await window.eco.getWorktreeStatus(activeThread.id);
        if (worktree.location) updateThreadWorkLocation(activeThread.id, worktree.location);
        if (!worktree.exists || worktree.error || worktree.location?.mode !== "isolated") {
          setError(worktree.error || t("desktopGlobal.app.worktreeUnavailable"));
          return false;
        }
      } catch (caught) {
        setError(errorMessage(caught));
        return false;
      } finally {
        composerWorktreeCheckPendingRef.current = false;
      }
      if (
        selectedThreadIdRef.current !== activeThread.id ||
        composerContextKeyRef.current !== composerContextKey ||
        composerDraftLoadRequestRef.current !== draftLoadRequest ||
        editingFollowUpIdRef.current !== editingFollowUpId ||
        composerEditorKeyRef.current !== composerEditorKey ||
        (pendingImageDropRef.current && pendingImageDropRef.current.contextKey === composerContextKey) ||
        composerImageStaging.hasPending(currentComposerImageScope())
      ) return false;
    }
    if (isStarting || followUpBusy) {
      return false;
    }
    if (contextCompactionInFlight && !composerFollowUpMode) {
      setError(t("app.contextCompacting"));
      return false;
    }
    // The composer stays editable while the worktree check is in flight.
    const rawDraft = composerPromptRef.current.trim();
    const isCodex = composerCoreKind === "codex";
    const pickedCodex = isCodex ? readPickedSubagentsDraft(rawDraft) : undefined;
    const pickedSingle = !isCodex ? readPickedSubagentDraft(rawDraft) : undefined;
    const pickedRoles = pickedCodex?.roles ?? (pickedSingle ? [pickedSingle.role] : []);
    const references = pickedRoles.length ? projectSubagentReferences(projectSubagents.view, zhProjectSubagents) : [];
    if (pickedRoles.some(picked => !references.some(role =>
      role.id === picked.id && role.label.trim() === picked.label.trim()
    ))) {
      setError(t("composer.subagentsMentionUnavailable"));
      return false;
    }
    const messagePrompt = (pickedCodex?.prompt ?? pickedSingle?.prompt)?.trim() ?? rawDraft;
    const viewForDispatch = projectSubagents.view;
    const dispatchEnabled = new Set(viewForDispatch?.roles.filter(role => role.enabled).map(role => role.roleId));
    const pickedCodexIds = pickedCodex?.roles.map(role => role.id);
    // Only the picker carries exact role identities. Ordinary message text is
    // for Codex to interpret and does not change queueing or retry behavior.
    const pickedCodexRoles = pickedCodexIds?.length ? matchExplicitProjectSubagents(messagePrompt,
      (viewForDispatch?.definitions ?? [])
        .filter(role => dispatchEnabled.has(role.roleId))
        .map(role => ({ roleId: role.agentKey, selectionId: role.roleId, names: [role.name] })), pickedCodexIds,
    ) : [];
    if (pickedCodexIds?.length && activeThread && (composerFollowUpMode || activeComposerRewindTarget)) {
      // These paths can't preserve the picked role IDs. Keep the chips and
      // attachments rather than silently converting them to ordinary text.
      setSubagentSendProblem({ contextKey: composerContextKey, message: t(activeComposerRewindTarget
        ? "composer.subagentsPickedRewindDraft" : "composer.subagentsPickedQueueDraft") });
      if (composerContextKey) {
        try {
          saveComposerDraftInBackground(composerContextKey, rawDraft, composerAttachmentsRef.current);
        } catch (caught) {
          // Even a local staging error cannot discard what's still in the editor.
          console.error("[eco] Could not persist the blocked SubAgents draft", caught);
        }
      }
      return false;
    }
    setSubagentSendProblem(undefined);
    const attachmentsForSend = composerAttachmentsRef.current;
    if (!messagePrompt && attachmentsForSend.length === 0) return false;
    let attachments =
      attachmentsForSend.length > 0 ? toPromptImageAttachments(attachmentsForSend) : undefined;
    setError(undefined);
    requestActivityFeedForceScroll();

    if (composerFollowUpMode && activeThread) {
      if (editingFollowUpId) {
        if (typeof window.eco.updateThreadFollowUp !== "function") {
          setError(t("app.preload.followUpUpdate"));
          return false;
        }
        setFollowUpBusy(true);
        transferringFollowUpImagesRef.current.add(editingFollowUpId);
        let updated = false;
        try {
          const result = await window.eco.updateThreadFollowUp(
            await buildV2CommandEnvelope(activeThread.id, "update", {
              followUpId: editingFollowUpId,
              prompt: messagePrompt,
              ...(attachments && { attachments }),
            }),
          );
          setFollowUpsByThread((current) => ({
            ...current,
            [activeThread.id]: mergeThreadFollowUps(current[activeThread.id] ?? [], result.followUps),
          }));
          releaseFollowUpEditImages(editingFollowUpId, true);
          if (editingFollowUpIdRef.current === editingFollowUpId) await cancelEditingFollowUp(true);
          updated = true;
        } catch (caught) {
          setError(errorMessage(caught));
        } finally {
          transferringFollowUpImagesRef.current.delete(editingFollowUpId);
          if (!updated && editingFollowUpIdRef.current !== editingFollowUpId) releaseFollowUpEditImages(editingFollowUpId);
          setFollowUpBusy(false);
        }
        return updated;
      }

      if (typeof window.eco.enqueueThreadFollowUp !== "function") {
        setError(t("app.preload.followUpEnqueue"));
        return false;
      }
      setFollowUpBusy(true);
      // Clear composer immediately so mid-turn waits do not leave text in the input
      // while a (possibly transient) queue card is visible.
      const restorePrompt = messagePrompt;
      const restoreAttachments = [...attachmentsForSend];
      removeComposerDraft(composerContextKey, { releaseAttachments: false });
      setPrompt("");
      setComposerRewindTarget(undefined);
      setComposerAttachments([]);
      setComposerImageNotice(undefined);
      let enqueued = false;
      try {
        const defaultDelivery = workflowSettings.followUpDeliveryMode ?? "steer";
        const deliveryMode = resolveFollowUpDeliveryModeForCore(
          activeThread.coreKind,
          followUpDeliveryMode ?? defaultDelivery,
          activeThread.acpAgentId,
        );
        await enqueueComposerFollowUp(activeThread.id, messagePrompt, deliveryMode, attachments);
        revokeComposerAttachmentPreviews(restoreAttachments);
        enqueued = true;
      } catch (caught) {
        setPrompt(restorePrompt);
        setComposerAttachments(restoreAttachments);
        setError(errorMessage(caught));
      } finally {
        setFollowUpBusy(false);
      }
      return enqueued;
    }

    setIsStarting(true);
    const runtimeConfigForSend = resolveComposerRuntimeConfigForSend();
    if (!runtimeConfigForSend) {
      setError(t("app.configureOrchestration"));
      setIsStarting(false);
      return false;
    }
    const continuable = Boolean(activeThread && isContinuableThreadStatus(activeThread.status));
    const rewindTarget =
      continuable && activeComposerRewindTarget
        ? {
            activityLineId: activeComposerRewindTarget.activityLineId,
            ...(activeComposerRewindTarget.userMessageId
              ? { userMessageId: activeComposerRewindTarget.userMessageId }
              : {}),
          }
        : undefined;
    const restorePrompt = rawDraft;
    const restoreAttachments = [...attachmentsForSend];
    const projectSubagentPickedRoleId = pickedSingle?.role.id;
    const projectSubagentPickedRoleIds = pickedCodexRoles.length ? pickedCodexIds : undefined;
    const handoffDraftKey = !activeThread ? composerContextKey : undefined;
    const planExecutionId = handoffDraftKey
      ? planHandoffForSend(messagePrompt, window.localStorage.getItem(`plan-handoff:${handoffDraftKey}`) ?? undefined)
      : undefined;
    const needsCodexDraftNonce = isCodex && !planExecutionId && !rewindTarget &&
      (!continuable || pickedCodexRoles.length > 0);
    const keepCodexDraftUntilAccepted = isCodex && !rewindTarget;
    const dispatchKey = needsCodexDraftNonce && composerContextKey ? `codex-login-pending-intent:${composerContextKey}` : undefined;
    let codexClientId: string | undefined;
    const clearAcceptedDraft = () => {
      if (dispatchKey) window.localStorage.removeItem(dispatchKey);
      if (keepCodexDraftUntilAccepted && (composerContextKey !== composerContextKeyRef.current ||
          composerPromptRef.current.trim() !== rawDraft ||
          composerAttachmentsRef.current.some((item, index) => item.id !== restoreAttachments[index]?.id) ||
          composerAttachmentsRef.current.length !== restoreAttachments.length)) return;
      removeComposerDraft(composerContextKey, { releaseAttachments: false });
      setPrompt("");
      setComposerRewindTarget(undefined);
      setComposerAttachments([]);
      setComposerImageNotice(undefined);
    };
    if (!keepCodexDraftUntilAccepted) clearAcceptedDraft();
    requestActivityFeedForceScroll();
    let sent = false;
    try {
      if (dispatchKey && composerContextKey) {
        // Keep the original draft including any @ chips and image references until local acceptance.
        // Hash canonical content identity, not a staging path that can change on reload.
        await composerDraftWritesRef.current.wait(composerContextKey);
        const durableDraft = await window.eco.saveComposerDraft({
          contextKey: composerContextKey, prompt: rawDraft,
          ...(attachments?.length ? { attachments } : {}),
          ...(composerContextKey.startsWith("landing:") && composerContextKey in draftWorktreeBindingsRef.current
            ? { managedWorktreeId: draftWorktreeBindingsRef.current[composerContextKey] } : {}),
        });
        attachments = durableDraft?.attachments ?? attachments;
        const imageIds = attachments?.map(item => [item.mediaType, item.contentRef ?? item.data ?? item.path]) ?? [];
        const keyData = new TextEncoder().encode(JSON.stringify([rawDraft, imageIds]));
        const signatureBytes = await crypto.subtle.digest("SHA-256", keyData);
        const signature = Array.from(new Uint8Array(signatureBytes), b => b.toString(16).padStart(2, "0")).join("");
        let old: { signature?: string; id?: string } | undefined;
        try { old = JSON.parse(window.localStorage.getItem(dispatchKey) ?? "null") ?? undefined; } catch { /* a stale nonce is optional */ }
        codexClientId = old?.signature === signature && old?.id ? old.id : crypto.randomUUID();
        window.localStorage.setItem(dispatchKey, JSON.stringify({ signature, id: codexClientId }));
      }
      if (continuable && activeThread) {
        if (rewindTarget) {
          const result = await rewriteUserMessage({
            activityLineId: rewindTarget.activityLineId,
            prompt: messagePrompt,
            attachments: attachments ?? [],
            expectedHistoryRevision: displayProjection?.historyRevision ?? 0,
            runtimeConfig: runtimeConfigForSend,
          });
          setThreads((current) =>
            current.map((thread) => (thread.id === result.thread.id ? result.thread : thread)),
          );
        } else {
          await sendConversationV2Continuation({
            thread: activeThread,
            prompt: messagePrompt,
            runtimeConfig: runtimeConfigForSend,
            ...(attachments ? { attachments } : {}),
            ...(composerNeedsProjectSubagentState && projectSubagents.view
              ? { projectSubagentSelectionRevision: projectSubagents.view.revision } : {}),
            ...(projectSubagentPickedRoleId ? { projectSubagentPickedRoleId } : {}),
            ...(projectSubagentPickedRoleIds?.length ? { projectSubagentPickedRoleIds } : {}),
            ...(codexClientId ? { codexLoginDispatchClientId: codexClientId } : {}),
            commandScope: "composer",
          });
          if (keepCodexDraftUntilAccepted) clearAcceptedDraft();
        }
        requestActivityFeedForceScroll();
      } else {
        const result = await window.eco.startThread({
          workspacePath: currentProjectPath,
          prompt: messagePrompt,
          coreKind: newThreadCoreKind,
          ...(codexClientId ? { projectSubagentDispatchClientId: codexClientId } : {}),
          ...(!planExecutionId && composerNeedsProjectSubagentState && projectSubagents.view
            ? { projectSubagentSelectionRevision: projectSubagents.view.revision } : {}),
          ...(!planExecutionId && projectSubagentPickedRoleId ? { projectSubagentPickedRoleId } : {}),
          ...(!planExecutionId && projectSubagentPickedRoleIds?.length ? { projectSubagentPickedRoleIds } : {}),
          ...(planExecutionId ? { planExecutionId } : {}),
          developmentMode: newThreadWorktree ? "direct" : newThreadDevelopmentMode,
          ...(newThreadWorktree ? { managedWorktreeId: newThreadWorktree.id } : {}),
          runtimeConfig: runtimeConfigForSend,
          ...(attachments && { attachments }),
        });
        if (keepCodexDraftUntilAccepted) clearAcceptedDraft();
        if (handoffDraftKey) window.localStorage.removeItem(`plan-handoff:${handoffDraftKey}`);
        adoptLandingTaskPanelUiRef.current = true;
        setThreads((current) => [
          result.thread,
          ...current.filter((thread) => thread.id !== result.thread.id),
        ]);
        adoptLandingThreadSelection(result.thread.id);
        clearPendingPlanForThread(result.thread.id);
        if (result.thread.status === "blocked") {
          setError(result.thread.message?.trim() || t("app.configureOrchestration"));
        }
        requestActivityFeedForceScroll();
      }
      sent = true;
      if (!needsCodexDraftNonce || composerContextKey !== composerContextKeyRef.current || !composerAttachmentsRef.current.length)
        revokeComposerAttachmentPreviews(restoreAttachments);
    } catch (caught) {
      if (!keepCodexDraftUntilAccepted) {
        setPrompt(restorePrompt);
        setComposerAttachments(restoreAttachments);
      }
      setError(errorMessage(caught));
      if (isWaitForRunError(caught) && activeThread) {
        void resyncThreadSummaryAfterWaitForRun(activeThread.id);
      }
    } finally {
      setIsStarting(false);
    }
    return sent;
  }

  async function refreshFollowUpsAfterMutationError(threadId: string, caught: unknown) {
    setError(errorMessage(caught));
    try {
      const api = window.eco;
      if (!api) throw new Error("Desktop API is unavailable.");
      const result = await api.listThreadFollowUps(threadId);
      setFollowUpsByThread((current) => ({
        ...current,
        [threadId]: mergeThreadFollowUps(current[threadId] ?? [], result.followUps),
      }));
    } catch (refreshError) {
      setError(t("desktopGlobal.app.queueRefreshFailed",{error:errorMessage(caught),detail:errorMessage(refreshError)}));
    }
  }

  async function reorderQueuedFollowUps(followUpIds: string[]) {
    if (!activeThread || typeof window.eco?.reorderThreadFollowUps !== "function") {
      return;
    }
    const threadId = activeThread.id;
    setError(undefined);
    try {
      const result = await window.eco.reorderThreadFollowUps(
        await buildV2CommandEnvelope(threadId, "reorder", { followUpIds }),
      );
      setFollowUpsByThread((current) => ({
        ...current,
        [threadId]: mergeThreadFollowUps(current[threadId] ?? [], result.followUps),
      }));
    } catch (caught) {
      // A row may have been delivered during the drag. Never roll back a whole
      // captured queue over live events; reload current rows and retain the error.
      await refreshFollowUpsAfterMutationError(threadId, caught);
    }
  }

  async function cancelQueuedFollowUp(followUp: ThreadPendingFollowUp) {
    if (!window.eco || typeof window.eco.cancelThreadFollowUp !== "function") {
      setError(t("app.preload.followUpCancel"));
      return;
    }
    setError(undefined);
    setFollowUpCancelBusyId(followUp.id);
    try {
      const result = await window.eco.cancelThreadFollowUp(
        await buildV2CommandEnvelope(followUp.threadId, "cancel", { followUpId: followUp.id }),
      );
      setFollowUpsByThread((current) => ({
        ...current,
        [followUp.threadId]: mergeThreadFollowUps(current[followUp.threadId] ?? [], result.followUps),
      }));
      if (editingFollowUpId === followUp.id) {
        await cancelEditingFollowUp();
      }
    } catch (caught) {
      await refreshFollowUpsAfterMutationError(followUp.threadId, caught);
    } finally {
      setFollowUpCancelBusyId(undefined);
    }
  }

  async function moveQueuedFollowUpToTodo(followUp: ThreadPendingFollowUp) {
    if (typeof window.eco?.moveThreadFollowUpToTodo !== "function") {
      setError(t("app.preload.followUpToTodo"));
      return;
    }
    setError(undefined);
    setFollowUpToTodoBusyId(followUp.id);
    try {
      const result = await window.eco.moveThreadFollowUpToTodo(
        await buildV2CommandEnvelope(followUp.threadId, "move-to-todo", { followUpId: followUp.id }),
      );
      setFollowUpsByThread(current => ({
        ...current,
        [followUp.threadId]: mergeThreadFollowUps(current[followUp.threadId] ?? [], result.followUps),
      }));
      if (editingFollowUpId === followUp.id) await cancelEditingFollowUp();
      showAppMessageSuccessRef.current(t("thread.followUpMovedToTodo"));
    } catch (caught) {
      await refreshFollowUpsAfterMutationError(followUp.threadId, caught);
    } finally {
      setFollowUpToTodoBusyId(undefined);
    }
  }

  async function setFollowUpMergeSelecting(threadId: string, selecting: boolean) {
    if (typeof window.eco?.setThreadFollowUpEditing !== "function") return;
    try {
      await window.eco.setThreadFollowUpEditing(
        await buildV2CommandEnvelope(threadId, selecting ? "merge-hold" : "merge-release", {
          holdQueue: selecting,
        }),
      );
    } catch {
      // Non-fatal: server TTL and lock protect against races even if hold RPC fails.
    }
  }

  async function mergeQueuedFollowUps(input: {
    followUpIds: string[];
    note?: string;
    escalate: boolean;
  }): Promise<boolean> {
    if (!activeThread || typeof window.eco?.mergeQueuedThreadFollowUps !== "function") {
      setError(t("app.preload.followUpMerge"));
      return false;
    }
    const threadId = activeThread.id;
    setError(undefined);
    setFollowUpMergeBusy(true);
    try {
      const result = await window.eco.mergeQueuedThreadFollowUps(
        await buildV2CommandEnvelope(threadId, "merge", {
          followUpIds: input.followUpIds,
          ...(input.note ? { note: input.note } : {}),
          ...(input.escalate ? { escalate: true } : {}),
        }),
      );
      setFollowUpsByThread((current) => ({
        ...current,
        [threadId]: mergeThreadFollowUps(current[threadId] ?? [], result.followUps),
      }));
      if (editingFollowUpId && input.followUpIds.includes(editingFollowUpId)) {
        await cancelEditingFollowUp();
      }
      return true;
    } catch (caught) {
      await refreshFollowUpsAfterMutationError(threadId, caught);
      return false;
    } finally {
      setFollowUpMergeBusy(false);
    }
  }

  async function splitQueuedFollowUp(followUp: ThreadPendingFollowUp, removeItemId?: string) {
    if (typeof window.eco?.splitQueuedThreadFollowUp !== "function") {
      setError(t("app.preload.followUpMerge"));
      return;
    }
    setError(undefined);
    setFollowUpSplitBusyId(followUp.id);
    try {
      const result = await window.eco.splitQueuedThreadFollowUp(
        await buildV2CommandEnvelope(followUp.threadId, "split", {
          followUpId: followUp.id,
          ...(removeItemId ? { removeItemId } : {}),
        }),
      );
      setFollowUpsByThread((current) => ({
        ...current,
        [followUp.threadId]: mergeThreadFollowUps(current[followUp.threadId] ?? [], result.followUps),
      }));
    } catch (caught) {
      await refreshFollowUpsAfterMutationError(followUp.threadId, caught);
    } finally {
      setFollowUpSplitBusyId(undefined);
    }
  }

  async function toggleFollowUpQueuePaused(paused: boolean) {
    if (!activeThread || typeof window.eco?.setThreadFollowUpQueuePaused !== "function") {
      setError(t("app.preload.followUpQueuePause"));
      return;
    }
    setError(undefined);
    setFollowUpQueuePauseBusy(true);
    const threadId = activeThread.id;
    const pauseRevision = followUpQueuePauseRevisionRef.current[threadId] ?? 0;
    try {
      const result = await window.eco.setThreadFollowUpQueuePaused(
        await buildV2CommandEnvelope(activeThread.id, "queue-paused", { paused }),
      );
      if ((followUpQueuePauseRevisionRef.current[threadId] ?? 0) !== pauseRevision) return;
      setThreads((current) =>
        current.map((thread) =>
          thread.id === result.thread.id
            ? {
                ...thread,
                // Resume can start a run before this receipt arrives. Only update
                // the queue flag; its captured thread status may already be stale.
                followUpQueuePaused: result.paused === true,
              }
            : thread,
        ),
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setFollowUpQueuePauseBusy(false);
    }
  }

  async function escalateQueuedFollowUp(followUp: ThreadPendingFollowUp) {
    if (!window.eco || typeof window.eco.escalateThreadFollowUp !== "function") {
      setError(t("app.preload.followUpEscalate"));
      return;
    }
    setError(undefined);
    setFollowUpEscalateBusyId(followUp.id);
    try {
      const result = await window.eco.escalateThreadFollowUp(
        await buildV2CommandEnvelope(followUp.threadId, "escalate", { followUpId: followUp.id }),
      );
      setFollowUpsByThread((current) => ({
        ...current,
        [followUp.threadId]: mergeThreadFollowUps(current[followUp.threadId] ?? [], result.followUps),
      }));
      if (editingFollowUpId === followUp.id) {
        await cancelEditingFollowUp();
      }
    } catch (caught) {
      await refreshFollowUpsAfterMutationError(followUp.threadId, caught);
    } finally {
      setFollowUpEscalateBusyId(undefined);
    }
  }

  async function approvePendingPlan() {
    await approvePendingPlanWithTarget({ kind: "main" });
  }

  async function reviewPendingPlanCode() {
    if (!activeThread || !pendingPlan || !window.eco || planActionBusy || isStarting || isSavingSettings) return;
    const threadId = activeThread.id;
    const planToRemember = pendingPlan;
    const runtimeConfigForSend = resolveComposerRuntimeConfigForSend();
    if (!runtimeConfigForSend) {
      setError(t("app.configureOrchestration"));
      return;
    }
    setError(undefined);
    setPlanActionBusy(true);
    try {
      const expectedHistoryRevision = displayProjection?.historyRevision ?? 0;
      // Awaiting-plan messages only queue. Resolve the gate before sending the review request.
      const result = await window.eco.dismissPlan({
        principalId: "desktop-local",
        clientCommandId: `plan_resolve_${stableHash({
          threadId,
          resolution: "review-code",
          expectedHistoryRevision,
        })}`,
        threadId,
        expectedHistoryRevision,
      });
      rememberApprovedPlanForThread(threadId, planToRemember);
      clearPendingPlanForThread(threadId);
      const updatedThread = result.thread;
      if (!updatedThread) {
        throw new Error(t("desktopGlobal.app.planReviewUnavailable"));
      }
      setThreads((current) =>
        current.map((thread) => (thread.id === updatedThread.id ? updatedThread : thread)),
      );
      await sendConversationV2Continuation({
        thread: updatedThread,
        prompt: "计划已经实施，请审查代码。",
        runtimeConfig: { ...runtimeConfigForSend, sessionMode: "agent" },
        commandScope: "plan_review",
      });
      requestActivityFeedForceScroll();
    } catch (caught) {
      setError(errorMessage(caught));
      if (isWaitForRunError(caught)) {
        void resyncThreadSummaryAfterWaitForRun(threadId);
      }
    } finally {
      setPlanActionBusy(false);
    }
  }

  async function approvePendingPlanWithSubagent(agentKey: string, additionalMessage?: string) {
    await approvePendingPlanWithTarget({
      kind: "subagent",
      agentKey,
      ...(additionalMessage ? { additionalMessage } : {}),
    });
  }

  async function approvePendingPlanWithTarget(executionTarget: PlanExecutionTarget) {
    if (!activeThread || !window.eco || planActionBusy || isSavingSettings) return;
    const threadId = activeThread.id;
    const planToRemember = pendingPlan;
    setError(undefined);
    setPlanActionBusy(true);
    try {
      const result = await window.eco.approvePlan({
        principalId: "desktop-local",
        clientCommandId: `plan_resolve_${stableHash({
          threadId,
          resolution: "approve",
          executionTarget,
          // A failed delegation leaves the same plan and history revision in place.
          // Retrying after that run must dispatch a new command, not replay its receipt.
          previousAttemptId: displayProjection?.attempts.at(-1)?.attemptId,
          expectedHistoryRevision: displayProjection?.historyRevision ?? 0,
        })}`,
        threadId,
        expectedHistoryRevision: displayProjection?.historyRevision ?? 0,
        executionTarget,
      });
      if (planToRemember) {
        rememberApprovedPlanForThread(threadId, planToRemember);
      }
      clearPendingPlanForThread(threadId);
      setPlanDelegationMessagesByThread((current) => {
        if (!(threadId in current)) {
          return current;
        }
        const next = { ...current };
        delete next[threadId];
        return next;
      });
      const updatedThread = result.thread;
      if (updatedThread) {
        setThreads((current) =>
          current.map((thread) => (thread.id === updatedThread.id ? updatedThread : thread)),
        );
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPlanActionBusy(false);
    }
  }

  async function submitClarificationAnswers(answers: ClarificationAnswers, attachments?: PromptImageAttachment[]) {
    if (!window.eco || !activeThread || clarificationBusyRef.current ||
      pendingClarification?.toolUseId !== answers.toolUseId) return;
    clarificationBusyRef.current = true;
    setClarificationBusy(true);
    setError(undefined);
    try {
      const expectedHistoryRevision = displayProjection?.historyRevision ?? 0;
      const result = await window.eco.submitClarification({
        principalId: "desktop-local",
        clientCommandId: `clarification_resolve_${stableHash({
          threadId: activeThread.id,
          toolUseId: answers.toolUseId,
          resolution: "submit",
          selections: answers.selections,
          customInputIndices: answers.customInputIndices ?? [],
          ...(attachments?.length ? { attachments } : {}),
          expectedHistoryRevision,
        })}`,
        threadId: activeThread.id,
        ...answers,
        ...(attachments?.length ? { attachments } : {}),
        expectedHistoryRevision,
      });
      // An async Codex question is answered by a message into the run, not by the RPC
      // return. Only an unconfirmed delivery keeps the question open (with its answers)
      // so the answer can be sent again — everything else is done with it.
      if (result.delivery?.state === "unknown") {
        setError(
          t("desktopGlobal.app.answerUnconfirmed",{detail:result.delivery.message??t("desktopGlobal.app.unknownReason")}),
        );
        return;
      }
      if (result.delivery?.state === "queued") {
        showAppMessageSuccessRef.current(
          result.delivery.message ?? t("desktopGlobal.app.answerQueued"),
        );
      } else if (result.delivery) {
        showAppMessageSuccessRef.current(t("desktopGlobal.app.answerDelivered"));
      }
      await refreshPendingClarificationForThread(activeThread.id);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      clarificationBusyRef.current = false;
      setClarificationBusy(false);
    }
  }

  function advanceComposerAnswer() {
    if (!answerRequest || composerImageDropPending || clarificationBusyRef.current || clarificationComposer.loadingImages || !clarificationComposer.ready) return;
    if (!clarificationComposer.last) {
      clarificationComposer.setIndex(clarificationComposer.index + 1);
      return;
    }
    try {
      const submission = clarificationComposer.buildSubmission();
      if (submission) {
        void submitClarificationAnswers({ toolUseId: answerRequest.toolUseId, selections: submission.selections },
          submission.attachments);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function dismissPendingClarification() {
    if (!pendingClarification || !window.eco || clarificationBusyRef.current) return;
    clarificationBusyRef.current = true;
    setClarificationBusy(true);
    setError(undefined);
    try {
      const expectedHistoryRevision = displayProjection?.historyRevision ?? 0;
      await window.eco.dismissClarification({
        principalId: "desktop-local",
        clientCommandId: `clarification_resolve_${stableHash({
          threadId: pendingClarification.threadId,
          toolUseId: pendingClarification.toolUseId,
          resolution: "dismiss",
          expectedHistoryRevision,
        })}`,
        threadId: pendingClarification.threadId,
        toolUseId: pendingClarification.toolUseId,
        expectedHistoryRevision,
      });
      await refreshPendingClarificationForThread(pendingClarification.threadId);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      clarificationBusyRef.current = false;
      setClarificationBusy(false);
    }
  }

  async function resolvePendingBashApproval(resolution: BashApprovalResolutionInput) {
    if (!pendingBashApproval || !window.eco) return;
    setBashApprovalBusy(true);
    setError(undefined);
    try {
      await window.eco.resolveBashApproval({
        principalId: "desktop-local",
        clientCommandId: `approval_resolve_${stableHash({
          threadId: pendingBashApproval.threadId,
          toolUseId: pendingBashApproval.toolUseId,
          decision: resolution.decision,
          feedback: resolution.feedback?.trim() || null,
          expectedHistoryRevision: displayProjection?.historyRevision ?? 0,
        })}`,
        threadId: pendingBashApproval.threadId,
        toolUseId: pendingBashApproval.toolUseId,
        decision: resolution.decision,
        ...(resolution.feedback ? { feedback: resolution.feedback } : {}),
        expectedHistoryRevision: displayProjection?.historyRevision ?? 0,
      });
      clearPendingBashApprovalForThread(pendingBashApproval.threadId, pendingBashApproval.toolUseId);
      await fetchPendingBashApprovalsForThread(pendingBashApproval.threadId);
    } catch (caught) {
      const message = errorMessage(caught);
      if (isStalePendingBashApprovalError(message)) {
        clearPendingBashApprovalForThread(pendingBashApproval.threadId, pendingBashApproval.toolUseId);
        await fetchPendingBashApprovalsForThread(pendingBashApproval.threadId);
      } else {
        setError(message);
      }
    } finally {
      setBashApprovalBusy(false);
    }
  }

  async function dismissPendingPlan() {
    if (!activeThread || !window.eco || planActionBusy || isSavingSettings) return;
    setError(undefined);
    setPlanActionBusy(true);
    try {
      const expectedHistoryRevision = displayProjection?.historyRevision ?? 0;
      const result = await window.eco.dismissPlan({
        principalId: "desktop-local",
        clientCommandId: `plan_resolve_${stableHash({
          threadId: activeThread.id,
          resolution: "dismiss",
          expectedHistoryRevision,
        })}`,
        threadId: activeThread.id,
        expectedHistoryRevision,
      });
      const updatedThread = result.thread;
      if (updatedThread) {
        setThreads((current) =>
          current.map((thread) => (thread.id === updatedThread.id ? updatedThread : thread)),
        );
      }
      clearPendingPlanForThread(activeThread.id);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPlanActionBusy(false);
    }
  }

  async function performCancel() {
    if (!activeThread || !window.eco) {
      return;
    }
    const threadId = activeThread.id;
    setError(undefined);
    setCancelBusy(true);
    setThreads((current) =>
      current.map((thread) => (thread.id === threadId ? { ...thread, cancelling: true } : thread)),
    );
    try {
      const command = await buildConversationV2CommandEnvelope({
        threadId,
        operation: "run_cancel",
        payload: {},
        getHead: (id) => window.eco!.conversationV2Head(id),
      });
      await window.eco.cancelThread(command);
    } catch (caught) {
      setThreads((current) =>
        current.map((thread) => {
          if (thread.id !== threadId) {
            return thread;
          }
          const { cancelling: _cleared, ...rest } = thread;
          return rest;
        }),
      );
      setError(errorMessage(caught));
    } finally {
      setCancelBusy(false);
    }
  }

  async function requestStopThread() {
    if (!activeThread || !window.eco || cancelBusy) {
      return;
    }
    await performCancel();
  }

  async function refreshSkillsList(workspacePath?: string) {
    if (!window.eco) return;
    setIsLoadingSkills(true);
    try {
      const snapshot = await window.eco.listSkills(workspacePath);
      setSkillsSnapshot(snapshot);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsLoadingSkills(false);
    }
  }

  async function refreshGrokAgentsList(workspacePath?: string) {
    if (!window.eco?.listGrokAgents) return;
    try {
      const snapshot = await window.eco.listGrokAgents(workspacePath);
      setGrokAgentsSnapshot(snapshot);
    } catch (caught) {
      console.warn("[eco] listGrokAgents failed", caught);
    }
  }

  async function linkProjectAgentsSkills() {
    if (!window.eco || !currentProjectPath) {
      return;
    }
    setSkillsLinking(true);
    setError(undefined);
    try {
      const result = await window.eco.linkAgentsSkills({ workspacePath: currentProjectPath });
      setSkillsLinkResult(result);
      await refreshSkillsList(currentProjectPath);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSkillsLinking(false);
    }
  }

  async function linkUserAgentsSkills() {
    const userAgents = skillsSnapshot?.agentsOnlySkills.filter((skill) => skill.source === "user") ?? [];
    const baseDir = userAgents[0]?.baseDir;
    if (!window.eco || !baseDir) {
      return;
    }
    setSkillsLinking(true);
    setError(undefined);
    try {
      const result = await window.eco.linkAgentsSkills({
        workspacePath: currentProjectPath ?? baseDir,
        baseDir,
      });
      setSkillsLinkResult(result);
      await refreshSkillsList(currentProjectPath);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSkillsLinking(false);
    }
  }

  async function uninstallSkill(skill: SkillInfo) {
    if (!window.eco) {
      throw new Error("Desktop bridge is unavailable.");
    }
    await window.eco.uninstallSkill({ directory: skill.directory });
    await refreshSkillsList(currentProjectPath);
  }

  async function searchSkillsCatalog(query: string) {
    if (!window.eco) throw new Error("Desktop bridge is unavailable.");
    return window.eco.searchSkillsCatalog({ query, limit: 20 });
  }

  async function loadSkillsCatalogLeaderboard() {
    if (!window.eco) throw new Error("Desktop bridge is unavailable.");
    return window.eco.listSkillsCatalogLeaderboard(12);
  }

  async function installCatalogSkill(entry: SkillCatalogEntry, layout: SkillLayout) {
    if (!window.eco) throw new Error("Desktop bridge is unavailable.");
    await window.eco.installCatalogSkill({ source: entry.source, skillId: entry.skillId, layout });
    await refreshSkillsList(currentProjectPath);
  }

  function openModelsSettings(tab: ModelsSettingsTab = "subagents") {
    setModelsSettingsTab(tab);
    setSettingsSection(tab === "compositionParts" ? "orchestrationComponents" : "projectSubagents");
    setSettingsOpen(true);
  }

  function openProviderSettings(tab: ModelsSettingsTab = "providers", providerId?: string) {
    setModelsSettingsProviderId(tab === "providers" ? providerId?.trim() || undefined : undefined);
    setModelsSettingsTab(tab);
    setSettingsSection("providers");
    setSettingsOpen(true);
  }

  function openQuickModelConnection() {
    if (!window.eco) return;
    setComposerRoutePopoverOpen(false);
    setComposerPlusMenuOpen(false);
    setQuickConnectionProtocol(composerCoreKind === "claude" ? "anthropic" :
      composerCoreKind === "codex" ? "openai_responses" : "openai_chat_completions");
  }

  function finishQuickModelConnection() {
    setQuickConnectionProtocol(undefined);
    // The connection flow has already persisted and reverified the new
    // account/candidate. Refresh the catalog only; do not select a model,
    // change Harness, start a run, or write the current conversation's route.
    showAppMessageSuccess(t("quickConnection.added"));
    void window.eco?.getModelSettings().then(setSettings).catch((error: unknown) => {
      showAppMessageError(formatUserFacingError(error, { translate: t }));
    });
  }

  useEffect(() => {
    const configure = () => {
      setModelsSettingsTab("providers");
      setSettingsSection("providers");
      setSettingsOpen(true);
    };
    window.addEventListener("mori:configure-providers", configure);
    return () => window.removeEventListener("mori:configure-providers", configure);
  }, []);

  const openConversationModelPicker = useCallback(() => setModelPickerOpenRequest(current => current + 1), []);
  const openChatGptSubscriptionAccounts = useCallback((accountId?: string) => {
    setModelsSettingsChatGptAccountId(accountId?.trim() || undefined);
    setModelsSettingsTab("chatgptAccounts");
    setSettingsSection("providers");
    setSettingsOpen(true);
  }, []);

  function openVoiceSettings(destination: VoiceSettingsDestination) {
    setVoiceSettingsTab(voiceSettingsTabForDestination(destination));
    setSettingsSection("voice");
    setSettingsOpen(true);
  }

  function openSettings() {
    setSettingsSection("preferences");
    setSettingsOpen(true);
  }

  function openGitSettings() {
    setSettingsSection("git");
    setSettingsOpen(true);
  }

  async function saveGitSettingsSnapshot(snapshot: GitSettingsSnapshot) {
    if (!window.eco) {
      return;
    }
    const saved = await window.eco.saveGitSettings(snapshot);
    setGitSettings(saved);
  }

  async function savePersonalizationSettingsSnapshot(snapshot: PersonalizationSettingsSnapshot) {
    if (!window.eco) {
      return;
    }
    const saved = await window.eco.savePersonalizationSettings(snapshot);
    setPersonalizationSettings(saved);
  }

  async function saveBrowserSettingsSnapshot(snapshot: BrowserSettingsSnapshot) {
    if (!window.eco?.saveBrowserSettings) {
      return;
    }
    const saved = await window.eco.saveBrowserSettings(snapshot);
    setBrowserSettings(saved);
    setIntegrationAvailability(await window.eco.getIntegrationAvailability());
  }

  async function saveComputerUseSettingsSnapshot(snapshot: ComputerUseSettingsSnapshot) {
    if (!window.eco?.saveComputerUseSettings) {
      return;
    }
    const saved = await window.eco.saveComputerUseSettings(snapshot);
    setComputerUseSettings(saved);
    setIntegrationAvailability(await window.eco.getIntegrationAvailability());
  }

  async function runComputerUseDoctor(engine?: ComputerUseEngine) {
    if (!window.eco?.runComputerUseDoctor) {
      return { ok: false, onboardingLaunched: false, reason: t("desktopGlobal.app.doctorUnavailable") };
    }
    return window.eco.runComputerUseDoctor(engine);
  }

  async function checkComputerUsePermissionStatus(engine?: ComputerUseEngine) {
    if (!window.eco?.checkComputerUsePermissionStatus) {
      return { ok: false, missing: [] as string[] };
    }
    return window.eco.checkComputerUsePermissionStatus(engine);
  }

  async function saveNotificationSettingsSnapshot(snapshot: NotificationSettingsSnapshot) {
    if (!window.eco?.saveNotificationSettings) {
      return;
    }
    const saved = await window.eco.saveNotificationSettings(snapshot);
    setNotificationSettings(saved);
  }

  async function saveContextWindowLimit(contextWindowLimitTokens: number) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        contextWindowLimitTokens,
      });
      setWorkflowSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function saveMaxOutputLimit(maxOutputLimitTokens: WorkflowSettingsSnapshot["maxOutputLimitTokens"]) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        maxOutputLimitTokens,
      });
      setWorkflowSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function saveFollowUpDeliveryMode(followUpDeliveryMode: FollowUpDeliveryMode) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        followUpDeliveryMode,
      });
      setWorkflowSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function saveShowBilling(showBilling: boolean) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        showBilling,
      });
      setWorkflowSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function saveComposerPredictionsEnabled(composerPredictionsEnabled: boolean) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        composerPredictionsEnabled,
      });
      setWorkflowSettings(saved);
      if (!composerPredictionsEnabled) {
        setComposerPredictionsByThread({});
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function saveDefaultBashReviewMode(defaultBashReviewMode: BashReviewMode) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        defaultBashReviewMode,
      });
      setWorkflowSettings(saved);
      if (!activeThread) {
        setComposerRuntimeConfig(buildComposerDefaultConfig({ workflowDefaults: saved }) ?? null);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function runAsrProfilesMutation(mutation: () => Promise<AsrProfilesSnapshot>): Promise<void> {
    if (asrBusyRef.current) throw new Error(t("asr.busy"));
    asrBusyRef.current = true;
    setAsrBusy(true);
    try {
      setAsrProfiles(await mutation());
      if (window.eco) setIntegrationAvailability(await window.eco.getIntegrationAvailability());
      setAsrSettingsLoadError(undefined);
    } finally {
      asrBusyRef.current = false;
      setAsrBusy(false);
    }
  }

  async function saveAsrProfile(input: AsrProfileSaveInput): Promise<AsrProfileSnapshot> {
    const eco = window.eco;
    if (!eco) throw new Error(t("asr.apiUnavailable"));
    if (asrBusyRef.current) throw new Error(t("asr.busy"));
    asrBusyRef.current = true;
    setAsrBusy(true);
    try {
      const saved = await eco.saveAsrProfile(input);
      setAsrProfiles(await eco.listAsrProfiles());
      setIntegrationAvailability(await eco.getIntegrationAvailability());
      setAsrSettingsLoadError(undefined);
      return saved;
    } finally {
      asrBusyRef.current = false;
      setAsrBusy(false);
    }
  }

  async function saveAsrInputDevice(inputDeviceId: string) {
    const eco = window.eco;
    if (!eco) throw new Error(t("asr.apiUnavailable"));
    await runAsrProfilesMutation(() => eco.saveAsrInputDevice({ inputDeviceId: inputDeviceId || null }));
  }

  async function saveCommitMessageModelPreference(selection: AuxiliaryModelSelection) {
    await selectComposerAuxiliaryModel(selection);
  }

  async function handleGitCheckoutBranch(branch: string) {
    if (!activeWorkspacePath || !window.eco) {
      return;
    }
    setGitStatusBusy(true);
    try {
      const status = await window.eco.checkoutGitBranch({
        workspacePath: activeWorkspacePath,
        branch,
      });
      storeGitStatus(activeWorkspacePath, status);
      const workspace = await window.eco.inspectWorkspace(activeWorkspacePath);
      setProjectWorkspace(workspace);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setGitStatusBusy(false);
    }
  }

  async function handleGitCreateBranch(branch: string) {
    if (!activeWorkspacePath || !window.eco) {
      return;
    }
    setGitStatusBusy(true);
    try {
      const status = await window.eco.createGitBranch({
        workspacePath: activeWorkspacePath,
        branch,
      });
      storeGitStatus(activeWorkspacePath, status);
      const workspace = await window.eco.inspectWorkspace(activeWorkspacePath);
      setProjectWorkspace(workspace);
    } finally {
      setGitStatusBusy(false);
    }
  }

  async function handleGitCommitSuccess() {
    if (!activeWorkspacePath || !window.eco) {
      return;
    }
    await refreshGitStatus(undefined, { force: true });
    const workspace = await window.eco.inspectWorkspace(activeWorkspacePath);
    setProjectWorkspace(workspace);
  }

  const handleChangesDiffLoaded = useCallback(
    async (diff: WorkspaceDiffResult) => {
      cacheWorkspaceReviewSummary(diff);
      setReviewDiff(diff);
      if (reviewDiffManualRefreshRef.current) {
        reviewDiffManualRefreshRef.current = false;
        // Only a manual refresh forces a per-file diff refetch: an automatic reload
        // already invalidates the cache through its path/stat signature.
        setReviewDiffRevision((current) => current + 1);
      }
      setReviewDiffError(diff.watchError);
      setReviewSelection((current) => resolveWorkspaceDiffSelection(diff.files, current));
      if (!activeWorkspacePath || !window.eco) {
        return;
      }
      const current = gitStatusByWorkspaceRef.current[activeWorkspacePath]?.status;
      if (current) {
        storeGitStatus(activeWorkspacePath, {
          ...current,
          insertions: diff.totalAdditions,
          deletions: diff.totalDeletions,
          dirtyFileCount: diff.fileCount,
          canCommit: diff.fileCount > 0,
        });
      }
      setProjectWorkspace((current) =>
        current?.path === activeWorkspacePath ? { ...current, dirtyFileCount: diff.fileCount } : current,
      );
    },
    [activeWorkspacePath, storeGitStatus],
  );

  const handleChangesDiffLoadingChange = useCallback((loading: boolean) => {
    setReviewDiffLoading(loading);
  }, []);

  const handleChangesDiffError = useCallback((message?: string) => {
    setReviewDiffError(message);
    if (!message) {
      return;
    }
    reviewDiffManualRefreshRef.current = false;
    if (reviewDiffRef.current) {
      // A failed refresh keeps the last good list on screen (shown as an inline error
      // banner); wiping it would throw away the file the reviewer is reading.
      return;
    }
    setReviewDiff(undefined);
    setReviewSelection(undefined);
  }, []);

  const refreshReviewDiff = useCallback(async () => {
    const eco = window.eco;
    if (!activeWorkspacePath || !eco) {
      return;
    }
    const requestId = reviewDiffRequestRef.current + 1;
    reviewDiffRequestRef.current = requestId;
    await loadTaskPanelReviewDiff({
      workspacePath: activeWorkspacePath,
      getWorkspaceDiff: (workspacePath) =>
        eco.getWorkspaceDiff(workspacePath, { refresh: reviewDiffManualRefreshRef.current }),
      isCurrent: () => reviewDiffRequestRef.current === requestId,
      onLoadingChange: handleChangesDiffLoadingChange,
      onLoaded: handleChangesDiffLoaded,
      onError: handleChangesDiffError,
    });
  }, [activeWorkspacePath, handleChangesDiffError, handleChangesDiffLoaded, handleChangesDiffLoadingChange]);
  refreshReviewDiffRef.current = refreshReviewDiff;

  useEffect(() => {
    if (!window.eco?.onGitStatusChanged) return;
    return window.eco.onGitStatusChanged((event) => {
      const current = gitStatusByWorkspaceRef.current[event.workspacePath]?.status;
      if (!current) return;
      storeGitStatus(event.workspacePath, {
        ...current,
        dirtyFileCount: event.dirtyFileCount,
        insertions: event.insertions,
        deletions: event.deletions,
        canCommit: event.dirtyFileCount > 0,
      });
    });
  }, [storeGitStatus]);

  useEffect(() => {
    if (!activeWorkspacePath || !window.eco?.onGitDiffChanged) return;
    const unsubscribe = window.eco.onGitDiffChanged((event) => {
      if (event.workspacePath !== activeWorkspacePath) return;
      invalidateWorkspaceReviewSummary(activeWorkspacePath);
      if (event.error) {
        setReviewDiffError(event.error);
        return;
      }
      if (taskDrawerOpenRef.current && taskPanelActiveTabRef.current === TASK_PANEL_REVIEW_TAB_ID) {
        void refreshReviewDiffRef.current();
      }
    });
    const onFocus = () => {
      if (taskDrawerOpenRef.current && taskPanelActiveTabRef.current === TASK_PANEL_REVIEW_TAB_ID) {
        reviewDiffManualRefreshRef.current = true;
        void refreshReviewDiffRef.current();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [activeWorkspacePath]);

  const requestReviewDiffRefresh = useCallback(() => {
    reviewDiffManualRefreshRef.current = true;
    void refreshReviewDiff();
  }, [refreshReviewDiff]);

  const discardReviewPath = useCallback(
    async (filePath: string) => {
      const eco = window.eco;
      if (!activeWorkspacePath || !eco || reviewDiscardBusy) {
        return;
      }
      setReviewDiscardBusy(true);
      try {
        await eco.discardWorkspaceChanges({ workspacePath: activeWorkspacePath, path: filePath });
        reviewDiffManualRefreshRef.current = true;
        await refreshReviewDiff();
      } catch (caught) {
        setReviewDiffError(errorMessage(caught));
      } finally {
        setReviewDiscardBusy(false);
      }
    },
    [activeWorkspacePath, refreshReviewDiff, reviewDiscardBusy],
  );

  const deleteReviewPath = useCallback(
    async (filePath: string) => {
      const eco = window.eco;
      if (!activeWorkspacePath || !eco || reviewDiscardBusy) {
        return;
      }
      setReviewDiscardBusy(true);
      try {
        await eco.deleteWorkspacePath({ workspacePath: activeWorkspacePath, path: filePath });
        reviewDiffManualRefreshRef.current = true;
        await refreshReviewDiff();
      } catch (caught) {
        setReviewDiffError(errorMessage(caught));
      } finally {
        setReviewDiscardBusy(false);
      }
    },
    [activeWorkspacePath, refreshReviewDiff, reviewDiscardBusy],
  );

  const openReviewContainingFolder = useCallback(
    async (absolutePath: string) => {
      const eco = window.eco;
      if (!eco) {
        return;
      }
      try {
        await eco.openContainingFolder(absolutePath);
      } catch (caught) {
        showAppMessageError(errorMessage(caught));
      }
    },
    [showAppMessageError],
  );

  const selectTaskPanelFiles = () => {
    setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, TASK_PANEL_FILES_TAB_ID));
    setTaskPanelActiveTab(TASK_PANEL_FILES_TAB_ID);
    setSelectedSubagentAgentId(undefined);
  };

  const openReviewFile = (path: string) => {
    if (!reviewDiff?.workspacePath) return;
    setFileBrowserTarget({
      scopeId: browserScopeId,
      workspacePath: reviewDiff.workspacePath,
      path,
      requestId: ++fileReferenceRequestIdRef.current,
    });
    selectTaskPanelFiles();
  };

  const openTaskPanelHomeTool = useCallback(
    async (sourceTabId: string, tool: TaskPanelHomeTool) => {
      const eco = window.eco;
      if (!eco || moriOpenRef.current) return;
      const browserId = parseBrowserTaskTabId(sourceTabId);
      if (browserId && replacingBrowserHomeIdsRef.current.has(browserId)) return;
      if (browserId) replacingBrowserHomeIdsRef.current.add(browserId);
      try {
        setSelectedSubagentAgentId(undefined);
        if (tool === "terminal") {
          if (terminalPlacement === "side") {
            // Side placement: open a fresh independent terminal tab in the
            // task panel, replacing the source new-tab slot.
            const terminalTabId = createNewSideTerminalTab();
            if (terminalTabId) {
              const taskTabId = terminalTaskTabId(terminalTabId);
              setOpenTaskPanelTabIds((current) =>
                replaceOpenTaskPanelTab(current, sourceTabId, taskTabId),
              );
              taskPanelActiveTabRef.current = taskTabId;
              setTaskPanelActiveTab(taskTabId);
              revealTaskPanel();
            }
          } else {
            setOpenTaskPanelTabIds((current) => removeOpenTaskPanelTab(current, sourceTabId).tabs);
            taskPanelActiveTabRef.current = TASK_PANEL_HOME_TAB_ID;
            setTaskPanelActiveTab(TASK_PANEL_HOME_TAB_ID);
            toggleTerminalForCurrentProject();
            dismissTaskPanel();
          }
        } else {
          const tabId = {
            review: TASK_PANEL_REVIEW_TAB_ID,
            files: TASK_PANEL_FILES_TAB_ID,
            sshBookmarks: TASK_PANEL_SSH_BOOKMARKS_TAB_ID,
            startupScripts: TASK_PANEL_STARTUP_SCRIPTS_TAB_ID,
            imageGeneration: TASK_PANEL_IMAGE_GENERATION_TAB_ID,
            videoGeneration: TASK_PANEL_VIDEO_GENERATION_TAB_ID,
            speechGeneration: TASK_PANEL_SPEECH_GENERATION_TAB_ID,
          }[tool];
          setOpenTaskPanelTabIds((current) => replaceOpenTaskPanelTab(current, sourceTabId, tabId));
          taskPanelActiveTabRef.current = tabId;
          setTaskPanelActiveTab(tabId);
          if (tool === "review") void refreshReviewDiff();
        }
        // UI replacement happens in the click batch, before IPC can emit a browser removal.
        if (browserId) {
          const next = await eco.browserCloseInstance({ browserId });
          browserStateStore.setState(next);
        }
      } catch (error) {
        showAppMessageError(error instanceof Error ? error.message : String(error));
      } finally {
        if (browserId) replacingBrowserHomeIdsRef.current.delete(browserId);
      }
    },
    [
      createNewSideTerminalTab,
      dismissTaskPanel,
      refreshReviewDiff,
      revealTaskPanel,
      showAppMessageError,
      terminalPlacement,
      toggleTerminalForCurrentProject,
    ],
  );

  useEffect(() => window.eco?.onBrowserWindowAction(action => {
    if (action.kind === "selection") window.dispatchEvent(new CustomEvent(BROWSER_SELECTION_INSERT_EVENT, { detail: action.selection }));
    else if (action.kind === "screenshot") window.dispatchEvent(new CustomEvent(BROWSER_SCREENSHOT_CAPTURED_EVENT, { detail: action }));
    else {
      revealTaskPanel();
      void openTaskPanelHomeTool(browserTaskTabId(action.browserId), action.tool);
    }
  }), [openTaskPanelHomeTool, revealTaskPanel]);

  const openReviewTaskDrawer = useCallback(async () => {
    setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, TASK_PANEL_REVIEW_TAB_ID));
    setTaskPanelActiveTab(TASK_PANEL_REVIEW_TAB_ID);
    setSelectedSubagentAgentId(undefined);
    setTaskPanelFullscreen(false);
    revealTaskPanel();
    await refreshReviewDiff();
  }, [refreshReviewDiff, revealTaskPanel]);

  async function handleGitPullSuccess() {
    await handleGitCommitSuccess();
  }

  async function handleGitPullConflictsWithAgent(conflictFiles: string[]) {
    if (!currentProjectPath || !window.eco || conflictFiles.length === 0) {
      return;
    }
    const runtimeConfigForSend = resolveComposerRuntimeConfigForSend();
    if (!runtimeConfigForSend) {
      setError(t("app.configureOrchestration"));
      return;
    }
    const fileList = conflictFiles.map((file) => `- ${file}`).join("\n");
    const prompt = `Git pull 产生了合并冲突，请解决以下文件的冲突并完成合并：\n${fileList}\n\n请查看冲突标记（<<<<<<< / ======= / >>>>>>>），保留正确代码，然后 git add 相关文件并完成合并提交。`;
    setError(undefined);

    if (activeThread) {
      if (
        activeThread.status === "running" ||
        activeThread.status === "queued" ||
        activeThread.followUpQueuePaused
      ) {
        if (typeof window.eco.enqueueThreadFollowUp !== "function") {
          setError(t("app.preload.followUpEnqueue"));
          return;
        }
        setFollowUpBusy(true);
        try {
          const result = await window.eco.enqueueThreadFollowUp(
            await buildV2CommandEnvelope(activeThread.id, "enqueue", { prompt }),
          );
          setFollowUpsByThread((current) => ({
            ...current,
            [activeThread.id]: mergeThreadFollowUps(current[activeThread.id] ?? [], result.followUps),
          }));
        } catch (caught) {
          setError(errorMessage(caught));
        } finally {
          setFollowUpBusy(false);
        }
        return;
      }
      if (isContinuableThreadStatus(activeThread.status)) {
        setIsStarting(true);
        try {
          await sendConversationV2Continuation({
            thread: activeThread,
            prompt,
            runtimeConfig: runtimeConfigForSend,
            commandScope: "git_conflict",
          });
        } catch (caught) {
          setError(errorMessage(caught));
          if (isWaitForRunError(caught)) {
            void resyncThreadSummaryAfterWaitForRun(activeThread.id);
          }
        } finally {
          setIsStarting(false);
        }
        return;
      }
    }

    setIsStarting(true);
    try {
      const result = await window.eco.startThread({
        workspacePath: currentProjectPath,
        prompt,
        coreKind: newThreadCoreKind,
        developmentMode: newThreadWorktree ? "direct" : newThreadDevelopmentMode,
        ...(newThreadWorktree ? { managedWorktreeId: newThreadWorktree.id } : {}),
        runtimeConfig: runtimeConfigForSend,
      });
      adoptLandingTaskPanelUiRef.current = true;
      setThreads((current) => [result.thread, ...current.filter((thread) => thread.id !== result.thread.id)]);
      adoptLandingThreadSelection(result.thread.id);
      clearPendingPlanForThread(result.thread.id);
      await refreshThreadState(result.thread.id);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsStarting(false);
    }
  }

  async function persistComposerRuntimeConfig(
    next: ThreadRuntimeConfig,
    options?: {
      persistWhileRunning?: boolean;
      toolToggle?: ThreadToolToggle;
      refreshOrchestrationSnapshot?: boolean;
      pendingPlanModel?: boolean;
      throwOnError?: boolean;
    },
  ): Promise<ThreadSummary | boolean> {
    if (!activeThread) {
      setComposerRuntimeConfig(next);
      return true;
    }
    if (!window.eco) {
      const message = t("desktopGlobal.app.configSaveUnavailable");
      if (options?.throwOnError) throw new Error(message);
      setError(message);
      return false;
    }
    const isRunning = activeThread.status === "running" || activeThread.status === "queued";
    const canPersist =
      canEditComposerConfig ||
      (options?.pendingPlanModel === true && canEditPendingPlanModel) ||
      (options?.persistWhileRunning === true && isRunning);
    if (!canPersist) {
      return false;
    }
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const result = await window.eco.updateThreadRuntimeConfig(
        await buildV2CommandEnvelope(activeThread.id, "runtime-config", {
          runtimeConfig: next,
          ...(options?.toolToggle ? { toolToggle: options.toolToggle } : {}),
          ...(options?.refreshOrchestrationSnapshot ? { refreshOrchestrationSnapshot: true } : {}),
        }),
      );
      setThreads((current) =>
        current.map((thread) => (thread.id === result.thread.id ? result.thread : thread)),
      );
      return result.thread;
    } catch (caught) {
      if (options?.throwOnError) throw caught;
      setError(errorMessage(caught));
      return false;
    } finally {
      setIsSavingSettings(false);
    }
  }

  function resolveComposerTargetOrchestration(coreKind: CoreKind) {
    return (projectModelSettings
      ? resolveHarnessOrchestrationSelection(coreKind, settings, projectModelSettings)
      : undefined) ?? globalSelectionForHarness(workflowSettings, coreKind);
  }

  function buildTargetHarnessRuntimeConfig(
    targetCoreKind: CoreKind,
    targetAcpAgentId?: AcpAgentId,
    overrides?: Partial<ThreadRuntimeConfig>,
  ): ThreadRuntimeConfig {
    const existing = activeThread?.runtimeConfig ?? composerRuntimeConfig;
    const preservedSessionMode =
      targetCoreKind === "acp" && targetAcpAgentId === "antigravity" && existing?.sessionMode === "ask"
        ? "agent"
        : existing?.sessionMode ?? "agent";
    const preservedBashReviewMode =
      existing?.bashReviewMode ?? normalizeBashReviewMode(workflowSettings.defaultBashReviewMode);
    if (targetCoreKind === "acp") {
      const defaultGrokAccount = composerRuntimeConfig?.grokAccountId ?? defaultUsableGrokAccountId;
      const baseAcp = buildAcpThreadRuntimeConfig({
        sessionMode: preservedSessionMode,
        bashReviewMode: preservedBashReviewMode,
        ...(existing?.mcpServersEnabled ? { mcpServersEnabled: existing.mcpServersEnabled } : {}),
        ...(existing?.integrationsEnabled ? { integrationsEnabled: existing.integrationsEnabled } : {}),
        ...(existing?.auxiliaryModel ? { auxiliaryModel: existing.auxiliaryModel } : {}),
        ...(existing?.approvalModel ? { approvalModel: existing.approvalModel } : {}),
        ...(existing?.visionModel ? { visionModel: existing.visionModel } : {}),
        ...(targetAcpAgentId === "grok" && draftGrokModelId ? { grokModelId: draftGrokModelId } : {}),
        ...(targetAcpAgentId === "grok" && defaultGrokAccount ? { grokAccountId: defaultGrokAccount } : {}),
      });
      return { ...baseAcp, ...overrides };
    }
    const targetSelection = resolveComposerTargetOrchestration(targetCoreKind) ?? emptyOrchestrationSelection();
    const baseConfig = buildThreadRuntimeConfigFromDefaults({
      settings,
      workflowDefaults: {
        ...workflowSettings,
        sessionMode: preservedSessionMode,
        defaultBashReviewMode: preservedBashReviewMode,
        ...(existing?.mcpServersEnabled ? { mcpServersEnabled: existing.mcpServersEnabled } : {}),
        ...(existing?.integrationsEnabled ? { integrationsEnabled: existing.integrationsEnabled } : {}),
      },
      orchestrationSelection: targetSelection,
      mcpServers: mcpSettings.servers,
    });
    return {
      ...baseConfig,
      ...(existing?.skillsEnabled !== undefined ? { skillsEnabled: existing.skillsEnabled } : {}),
      ...overrides,
    };
  }

  async function switchActiveThreadHarness(input: {
    coreKind: CoreKind;
    acpAgentId?: AcpAgentId;
    runtimeConfig?: ThreadRuntimeConfig;
    requirePreparedTarget?: boolean;
    throwOnError?: boolean;
  }): Promise<ThreadSummary | boolean> {
    if (!activeThread || !window.eco?.switchThreadHarness) {
      return false;
    }
    if (!canSwitchActiveThreadHarness) {
      return false;
    }
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const nextConfig =
        input.runtimeConfig ??
        buildTargetHarnessRuntimeConfig(input.coreKind, input.acpAgentId);
      const result = await window.eco.switchThreadHarness(
        await buildV2CommandEnvelope(activeThread.id, "switch-harness", {
          coreKind: input.coreKind,
          ...(input.acpAgentId ? { acpAgentId: input.acpAgentId } : {}),
          ...(input.requirePreparedTarget ? { requirePreparedTarget: true as const } : {}),
          runtimeConfig: nextConfig,
        }),
      );
      setThreads((current) =>
        current.map((thread) => (thread.id === result.thread.id ? result.thread : thread)),
      );
      if (result.thread.runtimeConfig && selectedThreadIdRef.current === result.thread.id) {
        setComposerRuntimeConfig(result.thread.runtimeConfig);
      }
      return result.thread;
    } catch (caught) {
      if (input.throwOnError) throw caught;
      setError(errorMessage(caught));
      return false;
    } finally {
      setIsSavingSettings(false);
    }
  }

  function emptyOrchestrationSelection(): OrchestrationSelection {
    return {
      mainPrompt: { mode: "builtin" },
      subagents: { mode: "none" },
    };
  }

  async function applyComposerOrchestrationSelection(patch: {
    mainModel?: ModelRef;
    mainPrompt?: MainAgentPromptSelection;
    subagents?: SubagentSelection;
  }) {
    const pendingPlanModel = Boolean(patch.mainModel && !patch.mainPrompt && !patch.subagents);
    if (!canEditComposerConfig && !(pendingPlanModel && canEditPendingPlanModel)) {
      return;
    }
    const current: OrchestrationSelection =
      composerRuntimeConfig?.orchestrationSelection ??
      projectOrchestrationSelection ??
      composerGlobalOrchestrationSelection ??
      emptyOrchestrationSelection();
    const requestedSelection: OrchestrationSelection = {
      ...(!patch.mainModel && current.mainAgentConfigId
        ? { mainAgentConfigId: current.mainAgentConfigId } : {}),
      ...((patch.mainModel ?? current.mainModel)
        ? { mainModel: patch.mainModel ?? current.mainModel }
        : {}),
      mainPrompt: patch.mainPrompt ?? current.mainPrompt,
      subagents: patch.subagents ?? current.subagents,
    };
    const nextSelection = pruneThreadRuntimeConfigReferences(settings, {
      ...(composerRuntimeConfig ?? buildAcpThreadRuntimeConfig()),
      orchestrationSelection: withoutRetiredSubagentSelection(requestedSelection),
    }).orchestrationSelection!;
    if (!hasCompleteOrchestrationSelection(nextSelection)) {
      const partialBase = composerRuntimeConfig ?? {
        subagentEnabled: defaultSubagentAvailability(),
        sessionMode: "agent",
        bashReviewMode: normalizeBashReviewMode(workflowSettings.defaultBashReviewMode),
      };
      const { resolvedOrchestrationSnapshot: _removed, ...base } = partialBase;
      await persistComposerRuntimeConfig(
        { ...base, orchestrationSelection: nextSelection },
        { pendingPlanModel },
      );
      return;
    }
    let materialized: Pick<ThreadRuntimeConfig, "orchestrationSelection" | "resolvedOrchestrationSnapshot">;
    try {
      materialized = materializeThreadOrchestrationSnapshot(settings, nextSelection);
    } catch (caught) {
      setError(errorMessage(caught));
      return;
    }
    const snapshot = materialized.resolvedOrchestrationSnapshot!;
    const availableMcpServerKeys = listEnabledGlobalMcpServerKeys(mcpSettings.servers);
    const projectMcpServersEnabled =
      projectMcpSettings?.workspacePath === currentProjectPath
        ? projectMcpSettings?.enabledByServer
        : undefined;
    const bootstrapped =
      composerRuntimeConfig ??
      buildThreadRuntimeConfigFromDefaults({
        settings,
        workflowDefaults: { ...workflowSettings, sessionMode: "agent" },
        orchestrationSelection: nextSelection,
        mcpServers: mcpSettings.servers,
      });
    const { mainAgentModelOverride, ...baseConfig } = bootstrapped;
    const mainAgentChanged = current.mainAgentConfigId !== nextSelection.mainAgentConfigId ||
      JSON.stringify(current.mainModel) !== JSON.stringify(nextSelection.mainModel);
    const next: ThreadRuntimeConfig = {
      ...baseConfig,
      ...(!mainAgentChanged && mainAgentModelOverride ? { mainAgentModelOverride } : {}),
      ...materialized,
      subagentEnabled: deriveSubagentEnabledFromSnapshot(
        snapshot,
        composerRuntimeConfig?.subagentEnabled ?? bootstrapped.subagentEnabled,
      ),
      ...(availableMcpServerKeys.length > 0
        ? {
            mcpServersEnabled: deriveMcpServersEnabled(availableMcpServerKeys, {
              ...(composerRuntimeConfig?.mcpServersEnabled
                ? { existing: composerRuntimeConfig.mcpServersEnabled }
                : bootstrapped.mcpServersEnabled
                  ? { existing: bootstrapped.mcpServersEnabled }
                  : {}),
              ...(projectMcpServersEnabled && Object.keys(projectMcpServersEnabled).length > 0
                ? { remembered: projectMcpServersEnabled }
                : workflowSettings.mcpServersEnabled
                  ? { remembered: workflowSettings.mcpServersEnabled }
                  : {}),
            }),
          }
        : {}),
    };
    if (!activeThread) {
      try {
        assertCodexLoginSubagentPolicy({
          coreKind: composerCoreKind,
          snapshot,
          routes: runtimeRoleRoutesFromOrchestrationSnapshot(snapshot, next.mainAgentModelOverride),
          isCodexLoginProvider: (providerId) => isCodexLoginProvider(providerId, settings.providers),
        });
      } catch (caught) {
        setError(errorMessage(caught));
        return;
      }
    }
    if (!await persistComposerRuntimeConfig(next, { pendingPlanModel })) return;
    if (!activeThread && isOrchestrationHarness(composerCoreKind)) {
      await saveProjectOrchestrationSettings({ coreKind: composerCoreKind, orchestrationSelection: nextSelection });
    }
  }

  async function selectComposerMainModel(model: ModelRef) {
    if (!supportsComposerModel(composerCoreKind, model.providerId)) {
      throw new Error(t("desktopGlobal.app.codexLoginIncompatible"));
    }
    await applyComposerOrchestrationSelection({ mainModel: model });
  }

  async function selectComposerMainPrompt(selection: MainAgentPromptSelection) {
    await applyComposerOrchestrationSelection({ mainPrompt: selection });
  }

  async function selectComposerAuxiliaryModel(selection: AuxiliaryModelSelection | undefined) {
    if (!canEditStatelessModelConfig || !window.eco?.saveWorkflowSettings) {
      return;
    }
    const base =
      composerRuntimeConfig ??
      (composerCoreKind === "acp"
        ? buildAcpThreadRuntimeConfig({
            sessionMode: "agent",
            ...(workflowSettings.acpGrokModelId
              ? { grokModelId: workflowSettings.acpGrokModelId }
              : {}),
            ...(workflowSettings.defaultVisionModel
              ? { visionModel: workflowSettings.defaultVisionModel }
              : {}),
          })
        : null);
    if (!base) {
      return;
    }
    const { auxiliaryModel: _previous, ...rest } = base;
    if (!await persistComposerRuntimeConfig({
      ...rest,
      ...(selection ? { auxiliaryModel: selection } : {}),
    }, { persistWhileRunning: true })) return;
    try {
      const nextSettings = { ...workflowSettings };
      if (selection) nextSettings.defaultAuxiliaryModel = selection;
      else delete nextSettings.defaultAuxiliaryModel;
      const saved = await window.eco.saveWorkflowSettings(nextSettings);
      setWorkflowSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function selectComposerApprovalModel(selection: ApprovalModelSelection) {
    if (!canEditStatelessModelConfig || !window.eco?.saveWorkflowSettings) {
      return;
    }
    const base =
      composerRuntimeConfig ??
      (composerCoreKind === "acp"
        ? buildAcpThreadRuntimeConfig({
            sessionMode: "agent",
            ...(workflowSettings.acpGrokModelId
              ? { grokModelId: workflowSettings.acpGrokModelId }
              : {}),
            ...(workflowSettings.defaultVisionModel
              ? { visionModel: workflowSettings.defaultVisionModel }
              : {}),
          })
        : null);
    if (!base) {
      return;
    }
    await persistComposerRuntimeConfig({ ...base, approvalModel: selection }, { persistWhileRunning: true });
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        defaultApprovalModel: selection,
      });
      setWorkflowSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function selectComposerVisionModel(selection: VisionModelSelection | undefined) {
    if (!canEditStatelessModelConfig || !window.eco?.saveWorkflowSettings) {
      return;
    }
    const base =
      composerRuntimeConfig ??
      (composerCoreKind === "acp"
        ? buildAcpThreadRuntimeConfig({
            sessionMode: "agent",
            ...(workflowSettings.acpGrokModelId
              ? { grokModelId: workflowSettings.acpGrokModelId }
              : {}),
            ...(workflowSettings.defaultAuxiliaryModel
              ? { auxiliaryModel: workflowSettings.defaultAuxiliaryModel }
              : {}),
            ...(workflowSettings.defaultApprovalModel
              ? { approvalModel: workflowSettings.defaultApprovalModel }
              : {}),
          })
        : null);
    if (!base) {
      return;
    }
    const { visionModel: _previous, ...rest } = base;
    if (!await persistComposerRuntimeConfig({
      ...rest,
      ...(selection ? { visionModel: selection } : {}),
    }, { persistWhileRunning: true })) return;
    try {
      const nextSettings = { ...workflowSettings };
      if (selection) nextSettings.defaultVisionModel = selection;
      else delete nextSettings.defaultVisionModel;
      const saved = await window.eco.saveWorkflowSettings(nextSettings);
      setWorkflowSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function selectComposerGrokAccount(accountId: string | undefined) {
    if (!canEditComposerConfig || !accountId) return;
    const { grokAccountId: _previous, ...base } = composerRuntimeConfig ?? buildAcpThreadRuntimeConfig();
    await persistComposerRuntimeConfig({ ...base, grokAccountId: accountId });
    refreshGrokModels(accountId, activeThread?.id);
  }

  async function selectComposerAcpModel(modelId: string | undefined) {
    if (!canEditComposerConfig || (modelId !== undefined && !grokModels.some(model => model.id === modelId))) {
      return;
    }
    const base =
      composerRuntimeConfig ??
      buildAcpThreadRuntimeConfig({
        sessionMode: "agent",
        ...(workflowSettings.acpGrokModelId ? { grokModelId: workflowSettings.acpGrokModelId } : {}),
        ...(workflowSettings.defaultAuxiliaryModel
          ? { auxiliaryModel: workflowSettings.defaultAuxiliaryModel }
          : {}),
        ...(workflowSettings.defaultApprovalModel
          ? { approvalModel: workflowSettings.defaultApprovalModel }
          : {}),
        ...(workflowSettings.defaultVisionModel ? { visionModel: workflowSettings.defaultVisionModel } : {}),
        ...(modelId ? { grokModelId: modelId } : {}),
      });
    const { grokModelId: _current, ...rest } = base;
    const persisted = await persistComposerRuntimeConfig({
      ...rest,
      ...(modelId ? { grokModelId: modelId } : {}),
    });
    if (persisted && !activeThread) {
      await saveProjectOrchestrationSettings({ coreKind: "acp", grokModelId: modelId ?? null });
    }
  }

  async function selectComposerAntigravityModel(modelId: string | undefined, thinkingLevel?: string) {
    const accountId = composerAntigravityAccountId;
    if (!canEditComposerConfig || !accountId || !modelId || !antigravityCatalog?.catalog?.models.some(model => model.id === modelId)) return;
    if (modelId === composerAntigravityModelId && thinkingLevel === composerAntigravityThinkingLevel) return;
    if (!activeThread) {
      setDraftAntigravityModels(current => ({
        ...current,
        [accountId]: { modelId, ...(thinkingLevel ? { thinkingLevel } : {}) },
      }));
      return;
    }
    const base = activeThread.runtimeConfig;
    if (base) {
      const { antigravityThinkingLevel: _previous, ...rest } = base;
      await persistComposerRuntimeConfig({
        ...rest,
        antigravityModelId: modelId,
        ...(thinkingLevel ? { antigravityThinkingLevel: thinkingLevel } : {}),
      });
    }
  }

  async function toggleComposerSubagent(role: SubagentRole, enabled: boolean) {
    if (!composerRuntimeConfig) {
      return;
    }
    const next: ThreadRuntimeConfig = {
      ...composerRuntimeConfig,
      subagentEnabled: { ...composerRuntimeConfig.subagentEnabled, [role]: enabled },
    };
    await persistComposerRuntimeConfig(next);
  }

  async function toggleComposerMcpServer(serverKey: string, enabled: boolean) {
    if (!composerRuntimeConfig) {
      return;
    }
    const nextMcpServersEnabled = { ...composerMcpSettings, [serverKey]: enabled };
    const next: ThreadRuntimeConfig = {
      ...composerRuntimeConfig,
      mcpServersEnabled: nextMcpServersEnabled,
    };
    const persisted = await persistComposerRuntimeConfig(next, {
      persistWhileRunning: true,
      toolToggle: { kind: "mcp", key: serverKey, enabled },
    });
    if (!persisted || !window.eco || !currentProjectPath) return;
    try {
      const enabledByServer = typeof persisted === "object" ? persisted.runtimeConfig?.mcpServersEnabled : nextMcpServersEnabled;
      if (!enabledByServer) throw new Error(t("desktopGlobal.app.mcpSwitchMissing"));
      const saved = await window.eco.saveProjectMcpSettings({
        workspacePath: currentProjectPath,
        enabledByServer,
      });
      setProjectMcpSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function toggleComposerIntegration(integrationId: IntegrationId, enabled: boolean) {
    if (!composerRuntimeConfig || !window.eco) return;
    const nextEnabled = { ...composerIntegrationSettings, [integrationId]: enabled };
    const persisted = await persistComposerRuntimeConfig(
      { ...composerRuntimeConfig, integrationsEnabled: nextEnabled },
      { persistWhileRunning: true, toolToggle: { kind: "integration", key: integrationId, enabled } },
    );
    if (!persisted || !currentProjectPath) return;
    try {
      const savedSettings = typeof persisted === "object" ? persisted.runtimeConfig?.integrationsEnabled : nextEnabled;
      if (!savedSettings) throw new Error(t("desktopGlobal.app.integrationSwitchMissing"));
      const saved = await window.eco.saveProjectIntegrationsSettings({
        workspacePath: currentProjectPath,
        enabled: savedSettings,
      });
      setProjectIntegrationsSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function updateComposerSkillsEnabled(nextSkillsEnabled: SkillsEnabledSettings) {
    if (!composerRuntimeConfig || !currentProjectPath) return;
    const persisted = await persistComposerRuntimeConfig(
      { ...composerRuntimeConfig, skillsEnabled: nextSkillsEnabled },
      { persistWhileRunning: true },
    );
    if (!persisted) return;
    if (composerAntigravity) {
      if (activeThread) {
        const disabled = new Set(composerAvailableSkills.filter(skill => {
          const key = skill.settingsKey ?? skill.skillFilePath;
          return composerSkillsEnabled[key] && !nextSkillsEnabled[key];
        }).map(skill => skill.name));
        setAcpAvailableCommandsByThread(current => ({
          ...current,
          [activeThread.id]: (current[activeThread.id] ?? []).filter(command => !disabled.has(command.name)),
        }));
      }
      return;
    }
    if (!window.eco) return;
    try {
      const saved = await window.eco.saveProjectSkillsSettings({
        workspacePath: currentProjectPath,
        enabledByPath: nextSkillsEnabled,
      });
      setProjectSkillsSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function toggleComposerSkill(settingsKey: string, enabled: boolean) {
    await updateComposerSkillsEnabled({ ...composerSkillsEnabled, [settingsKey]: enabled });
  }

  async function toggleComposerSkills(skills: readonly SkillInfo[], enabled: boolean) {
    if (skills.length === 0) return;
    await updateComposerSkillsEnabled(
      setAllSkillsEnabled(skills, composerSkillsEnabled, enabled),
    );
  }

  async function selectComposerSessionMode(sessionMode: SessionMode) {
    if (!composerRuntimeConfig || !canEditComposerConfig) {
      return;
    }
    if (composerAntigravity && sessionMode === "ask") {
      return;
    }
    const next: ThreadRuntimeConfig = withSessionMode(composerRuntimeConfig, sessionMode);
    await persistComposerRuntimeConfig(next);
  }

  async function toggleComposerBashReviewMode(bashReviewMode: ThreadRuntimeConfig["bashReviewMode"]) {
    if (!composerRuntimeConfig || !canEditBashReviewMode) {
      return;
    }
    const next: ThreadRuntimeConfig = { ...composerRuntimeConfig, bashReviewMode };
    await persistComposerRuntimeConfig(next, { persistWhileRunning: true });
  }

  async function saveIntegratedWebSearchSettings(next: IntegratedWebSearchSettingsSaveInput) {
    if (!window.eco) return;
    setIsSavingIntegratedWebSearchSettings(true);
    setError(undefined);
    try {
      const saved = await window.eco.saveIntegratedWebSearchSettings(next);
      setIntegratedWebSearchSettings(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSavingIntegratedWebSearchSettings(false);
    }
  }

  async function saveDefaultOrchestrationSelection(selection: OrchestrationSelection | undefined) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        harnessSelections: {
          [defaultModelHarness]: selection && hasCompleteOrchestrationSelection(selection) ? selection : null,
        },
      });
      setWorkflowSettings(saved);
      if (!activeThread && composerCoreKind === defaultModelHarness && !projectOrchestrationSelection) {
        setComposerRuntimeConfig(buildComposerDefaultConfig({ workflowDefaults: saved }) ?? null);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function saveDefaultAuxiliaryModel(selection: AuxiliaryModelSelection | undefined) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const nextWorkflowSettings: WorkflowSettingsSnapshot = {
        ...workflowSettings,
      };
      if (selection) {
        nextWorkflowSettings.defaultAuxiliaryModel = selection;
      } else {
        delete nextWorkflowSettings.defaultAuxiliaryModel;
      }
      const saved = await window.eco.saveWorkflowSettings(nextWorkflowSettings);
      setWorkflowSettings(saved);
      if (!activeThread && composerRuntimeConfig) {
        const { auxiliaryModel: _previous, ...baseRuntimeConfig } = composerRuntimeConfig;
        setComposerRuntimeConfig({
          ...baseRuntimeConfig,
          ...(selection ? { auxiliaryModel: selection } : {}),
        });
      } else if (!activeThread && !composerRuntimeConfig && selection) {
        const next = buildComposerDefaultConfig({
          workflowDefaults: saved,
        });
        if (next) {
          setComposerRuntimeConfig(next);
        }
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function saveDefaultApprovalModel(selection: ApprovalModelSelection | undefined) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const nextWorkflowSettings: WorkflowSettingsSnapshot = {
        ...workflowSettings,
      };
      if (selection) {
        nextWorkflowSettings.defaultApprovalModel = selection;
      } else {
        delete nextWorkflowSettings.defaultApprovalModel;
      }
      const saved = await window.eco.saveWorkflowSettings(nextWorkflowSettings);
      setWorkflowSettings(saved);
      if (!activeThread && composerRuntimeConfig) {
        const { approvalModel: _previous, ...baseRuntimeConfig } = composerRuntimeConfig;
        setComposerRuntimeConfig({
          ...baseRuntimeConfig,
          ...(selection ? { approvalModel: selection } : {}),
        });
      } else if (!activeThread && !composerRuntimeConfig && selection) {
        const next = buildComposerDefaultConfig({
          workflowDefaults: saved,
        });
        if (next) {
          setComposerRuntimeConfig(next);
        }
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function saveDefaultVisionModel(selection: VisionModelSelection | undefined) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const nextWorkflowSettings: WorkflowSettingsSnapshot = {
        ...workflowSettings,
      };
      if (selection) {
        nextWorkflowSettings.defaultVisionModel = selection;
      } else {
        delete nextWorkflowSettings.defaultVisionModel;
      }
      const saved = await window.eco.saveWorkflowSettings(nextWorkflowSettings);
      setWorkflowSettings(saved);
      if (!activeThread && composerRuntimeConfig) {
        const { visionModel: _previous, ...baseRuntimeConfig } = composerRuntimeConfig;
        setComposerRuntimeConfig({
          ...baseRuntimeConfig,
          ...(selection ? { visionModel: selection } : {}),
        });
      } else if (!activeThread && !composerRuntimeConfig && selection) {
        const next = buildComposerDefaultConfig({
          workflowDefaults: saved,
        });
        if (next) {
          setComposerRuntimeConfig(next);
        }
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function saveProjectOrchestrationSettings(
    update: ProjectHarnessSelection,
  ): Promise<void> {
    if (!window.eco?.saveProjectOrchestrationSettings || !currentProjectPath) return;
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const saved = await window.eco.saveProjectOrchestrationSettings({ workspacePath: currentProjectPath, ...update });
      setProjectOrchestrationSettings((current) =>
        current?.workspacePath === saved.workspacePath ? saved : current);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function saveDefaultCoreKind(coreKind: CoreKind, acpAgentId?: AcpAgentId, antigravityAccountId?: string) {
    if (!window.eco?.saveWorkflowSettings) {
      return;
    }
    setIsSavingSettings(true);
    setError(undefined);
    try {
      const saved = await window.eco.saveWorkflowSettings({
        ...workflowSettings,
        defaultCoreKind: coreKind,
        ...(acpAgentId ? { defaultAcpAgentId: acpAgentId } : {}),
        ...(antigravityAccountId ? { defaultAntigravityAccountId: antigravityAccountId } : {}),
      });
      setWorkflowSettings(saved);
      if (!activeThread) {
        applyDefaultHarnessToDraft(saved);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function selectAntigravityHarness(asDefault = false) {
    if (!window.eco) return;
    const requestId = ++antigravitySwitchRequestRef.current;
    const preferredId = draftAntigravityAccountId ?? workflowSettings.defaultAntigravityAccountId;
    const pickConnected = (list: readonly import("../shared/ipc").AntigravityAccount[]) =>
      list.find(item => item.connected && item.id === preferredId)
      ?? list.find(item => item.connected);
    const cachedAvailability = coreAvailability ?? coreAvailabilityProbe.current.cached?.snapshot;
    const antigravityAlreadyAvailable = cachedAvailability?.antigravity?.available === true;
    const cachedAccount = pickConnected(antigravityAccounts);
    const switchedOptimistically = !asDefault && !activeThread && antigravityAlreadyAvailable && Boolean(cachedAccount);
    if (switchedOptimistically && cachedAccount) {
      setDraftAntigravityAccountId(cachedAccount.id);
      setNewThreadCoreKind("acp");
    }
    if (asDefault) setAcpEnableInFlight(true);
    try {
      const [accounts, availability] = await Promise.all([
        window.eco.listAntigravityAccounts(),
        antigravityAlreadyAvailable
          ? Promise.resolve(cachedAvailability)
          : refreshCoreAvailability({ reportError: asDefault }),
      ]);
      if (antigravitySwitchRequestRef.current !== requestId) return;
      setAntigravityAccounts(accounts);
      const account = pickConnected(accounts);
      if (!account || availability?.antigravity?.available !== true) {
        if (switchedOptimistically) {
          setDraftAntigravityAccountId(undefined);
        }
        openProviderSettings("antigravityAccounts");
        return;
      }
      if (asDefault) {
        await saveDefaultCoreKind("acp", "antigravity", account.id);
      } else if (activeThread) {
        await switchActiveThreadHarness({
          coreKind: "acp",
          acpAgentId: "antigravity",
          runtimeConfig: buildTargetHarnessRuntimeConfig("acp", "antigravity", {
            antigravityAccountId: account.id,
          }),
        });
      } else if (!switchedOptimistically || account.id !== cachedAccount?.id) {
        setDraftAntigravityAccountId(account.id);
        setNewThreadCoreKind("acp");
      }
    } catch (caught) {
      if (antigravitySwitchRequestRef.current === requestId) {
        setError(errorMessage(caught));
      }
    } finally {
      if (asDefault) setAcpEnableInFlight(false);
    }
  }

  async function saveMcpServer(input: McpServerConfigInput) {
    if (!window.eco) return;
    setIsSavingSettings(true);
    try {
      await window.eco.saveMcpServer(input);
      const snapshot = await window.eco.getMcpSettings();
      setMcpSettings(snapshot);
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function deleteMcpServer(serverId: string) {
    if (!window.eco) return;
    setIsSavingSettings(true);
    try {
      await window.eco.deleteMcpServer(serverId);
      const snapshot = await window.eco.getMcpSettings();
      setMcpSettings(snapshot);
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function checkMcpServer(
    input: McpServerConfigInput,
    checkId?: string,
  ): Promise<McpServerCheckResult> {
    if (!window.eco) {
      throw new Error("Mori desktop API is not available.");
    }
    return window.eco.checkMcpServer(input, checkId);
  }

  async function cancelMcpServerCheck(checkId: string): Promise<void> {
    if (!window.eco?.cancelMcpServerCheck) {
      return;
    }
    await window.eco.cancelMcpServerCheck(checkId);
  }

  function subscribeMcpServerCheckProgress(
    callback: (progress: McpServerCheckProgress) => void,
  ): () => void {
    if (!window.eco?.onMcpServerCheckProgress) {
      return () => undefined;
    }
    return window.eco.onMcpServerCheckProgress(callback);
  }

  async function saveCenterServerSettings(input: CenterServerSettingsInput) {
    if (!window.eco) {
      return emptyCenterServerSettings;
    }
    setIsSavingSettings(true);
    try {
      const snapshot = await window.eco.saveCenterServerSettings(input);
      setCenterServerSettings(snapshot);
      return snapshot;
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function applyCenterServerAuthResult(result: {
    settings?: CenterServerSettingsSnapshot["settings"];
    status?: CenterServerSettingsSnapshot["status"];
    emailConfirmationRequired?: boolean;
  }) {
    if (result.emailConfirmationRequired || !result.settings || !result.status) {
      return {
        settings: centerServerSettings.settings,
        status: centerServerSettings.status,
      };
    }
    setCenterServerSettings({
      settings: result.settings,
      status: result.status,
    });
    return {
      settings: result.settings,
      status: result.status,
    };
  }

  async function signUpCenterServer(request: CenterServerSignUpRequest) {
    if (!window.eco) {
      return { emailConfirmationRequired: true };
    }
    setIsSavingSettings(true);
    try {
      const result = await window.eco.signUpCenterServer(request);
      await applyCenterServerAuthResult(result);
      return result;
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function signInCenterServer(request: CenterServerSignInRequest) {
    if (!window.eco) {
      return { emailConfirmationRequired: true };
    }
    setIsSavingSettings(true);
    try {
      const result = await window.eco.signInCenterServer(request);
      await applyCenterServerAuthResult(result);
      return result;
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function testCenterServerConnection(input: { supabaseUrl: string; anonKey: string }) {
    if (!window.eco) {
      return { ok: false, error: "Electron preload API is unavailable." };
    }
    return window.eco.testCenterServerConnection(input);
  }

  async function createCenterServerPairing() {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    return window.eco.createCenterServerPairing();
  }

  async function listCenterServerBindings() {
    if (!window.eco) {
      return [];
    }
    return window.eco.listCenterServerBindings();
  }

  async function listCenterServerPresence() {
    if (!window.eco) {
      return [];
    }
    return window.eco.listCenterServerPresence();
  }

  async function revokeCenterServerBinding(bindingId: string) {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    return window.eco.revokeCenterServerBinding(bindingId);
  }

  async function connectCenterServer() {
    if (!window.eco) {
      return emptyCenterServerSettings;
    }
    const snapshot = await window.eco.connectCenterServer();
    setCenterServerSettings(snapshot);
    return snapshot;
  }

  async function disconnectCenterServer() {
    if (!window.eco) {
      return emptyCenterServerSettings;
    }
    const snapshot = await window.eco.disconnectCenterServer();
    setCenterServerSettings(snapshot);
    return snapshot;
  }

  async function removeCenterServerConnection(options?: { forceLocal?: boolean }) {
    if (!window.eco) {
      return emptyCenterServerSettings;
    }
    const snapshot = await window.eco.removeCenterServerConnection(options);
    setCenterServerSettings(snapshot);
    return snapshot;
  }

  async function getCenterServerVaultStatus() {
    if (!window.eco) {
      return { hasVaultKey: false, state: "idle" as const };
    }
    return window.eco.getCenterServerVaultStatus();
  }

  async function getCenterServerSyncStatus() {
    if (!window.eco) {
      return { domains: [] };
    }
    return window.eco.getCenterServerSyncStatus();
  }

  async function syncCenterServerConfigDomain(domain: CenterServerSyncDomain, mode: "pull" | "push") {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    const eco = window.eco;
    const result = await eco.syncCenterServerConfigDomain(domain, mode);
    if (domain === "agentLibrary" && result.settingsPulled) onMoriSubagentsChanged();
    await Promise.all([
      eco.getModelSettings().then(setSettings),
      eco.getMcpSettings().then(setMcpSettings),
      eco.getWorkflowSettings().then(setWorkflowSettings),
      eco.getIntegratedWebSearchSettings?.().then(setIntegratedWebSearchSettings) ?? Promise.resolve(),
      eco.getImageGenerationSettings?.().then(setImageGenerationSettings) ?? Promise.resolve(),
      eco.listAsrProfiles().then(setAsrProfiles),
    ]);
    if (domain === "defaultAgent") {
      await refreshCoreAvailability();
    }
    if (domain === "git") {
      await eco.getGitSettings().then(setGitSettings);
    }
    if (domain === "personalization") {
      await eco.getPersonalizationSettings().then(setPersonalizationSettings);
    }
    if (domain === "packageScriptArgs") {
      setPackageScriptArgsRevision((revision) => revision + 1);
    }
    return result;
  }

  async function unlockCenterServerVaultWithPassword(password: string) {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    return window.eco.unlockCenterServerVaultWithPassword(password);
  }

  async function wrapCenterServerVaultWithPassword(password: string) {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    return window.eco.wrapCenterServerVaultWithPassword(password);
  }

  async function requestCenterServerVaultClaim() {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    return window.eco.requestCenterServerVaultClaim();
  }

  async function listCenterServerPendingVaultClaims() {
    if (!window.eco) {
      return [];
    }
    return window.eco.listCenterServerPendingVaultClaims();
  }

  async function approveCenterServerVaultClaim(claimId: string) {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    return window.eco.approveCenterServerVaultClaim(claimId);
  }

  async function submitCenterServerVaultClaimCode(code: string) {
    if (!window.eco) {
      throw new Error("Electron preload API is unavailable.");
    }
    return window.eco.submitCenterServerVaultClaimCode(code);
  }

  async function cancelCenterServerVaultClaim() {
    if (!window.eco) {
      return { hasVaultKey: false, state: "idle" as const };
    }
    return window.eco.cancelCenterServerVaultClaim();
  }

  function activateWorkspace(nextWorkspace: WorkspaceInfo) {
    setNewThreadWorktree(undefined);
    setMoriOpen(false);
    setWorkspace(nextWorkspace);
    setSelectedProjectPath(nextWorkspace.path);
    registerImportedProject(nextWorkspace.path);
    setCollapsedProjectPaths((current) => {
      if (!current.has(nextWorkspace.path)) {
        return current;
      }
      const next = new Set(current);
      next.delete(nextWorkspace.path);
      window.localStorage.setItem(collapsedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
    commitSidebarThreadSelection(undefined);
    applyFeedThreadSelection(undefined, { immediate: true });
    setComposerRuntimeConfig(null);
    setFollowUpsByThread({});
  }

  function registerImportedProject(path: string, resolvedHomeProjectPath?: string) {
    const homePath = resolvedHomeProjectPath ?? homeProjectPath;
    const isHome = homePath ? isHomeProjectPath(path, homePath) : false;

    setHiddenProjectPaths((current) => {
      if (!current.has(path)) {
        return current;
      }
      const next = new Set(current);
      next.delete(path);
      window.localStorage.setItem(hiddenProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
    if (!isHome) {
      setRecentProjects((current) => {
        const withoutHome = homePath
          ? current.filter((item) => !isHomeProjectPath(item.path, homePath))
          : current;
        const existing = withoutHome.find((item) => item.path === path);
        // Preserve the user's custom name; otherwise keep the resolved display name.
        const next = existing
          ? withoutHome.map((item) =>
              item.path === path
                ? {
                    ...item,
                    name: resolveProjectName(item.path, customProjectNames[item.path], homePath).name,
                  }
                : item,
            )
          : [
              {
                path,
                name: resolveProjectName(path, customProjectNames[path], homePath).name,
                importedAt: new Date().toISOString(),
              },
              ...withoutHome,
            ].slice(0, 12);
        window.localStorage.setItem(recentProjectsStorageKey, JSON.stringify(next));
        return next;
      });
    }
    setProjectOrder((current) => {
      const next = prependProjectOrder(current, path);
      window.localStorage.setItem(projectOrderStorageKey, JSON.stringify(next));
      projectOrderInitializedRef.current = true;
      return next;
    });
  }

  function pinProject(projectPath: string) {
    setPinnedProjectPaths((current) => {
      if (current.has(projectPath)) {
        return current;
      }
      const next = new Set(current);
      next.add(projectPath);
      window.localStorage.setItem(pinnedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
    setProjectOrder((current) => {
      const next = prependProjectOrder(current, projectPath);
      window.localStorage.setItem(projectOrderStorageKey, JSON.stringify(next));
      projectOrderInitializedRef.current = true;
      return next;
    });
  }

  function unpinProject(projectPath: string) {
    setPinnedProjectPaths((current) => {
      if (!current.has(projectPath)) {
        return current;
      }
      const next = new Set(current);
      next.delete(projectPath);
      window.localStorage.setItem(pinnedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
  }

  async function setThreadArchived(thread: ThreadSummary, archived: boolean) {
    if (!window.eco) return;
    try {
      await window.eco.setThreadSidebarFlag(thread.id, "archived", archived);
      if (!archived) selectSearchThread(thread);
      else if (thread.id === selectedThreadIdRef.current) switchProject(thread.workspacePath);
    } catch (caught) { setError(errorMessage(caught)); }
  }

  function setThreadPinned(threadId: string, pinned: boolean) {
    void window.eco?.setThreadSidebarFlag(threadId, "pinned", pinned).catch(caught => setError(errorMessage(caught)));
  }

  function removeProject(projectPath: string) {
    if (homeProjectPath && isHomeProjectPath(projectPath, homeProjectPath)) {
      return;
    }
    setHiddenProjectPaths((current) => {
      const next = new Set(current);
      next.add(projectPath);
      window.localStorage.setItem(hiddenProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
    setRecentProjects((current) => {
      const next = current.filter((project) => project.path !== projectPath);
      window.localStorage.setItem(recentProjectsStorageKey, JSON.stringify(next));
      return next;
    });
    setProjectOrder((current) => {
      const next = current.filter((path) => path !== projectPath);
      window.localStorage.setItem(projectOrderStorageKey, JSON.stringify(next));
      return next;
    });
    setPinnedProjectPaths((current) => {
      if (!current.has(projectPath)) {
        return current;
      }
      const next = new Set(current);
      next.delete(projectPath);
      window.localStorage.setItem(pinnedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
    setCollapsedProjectPaths((current) => {
      if (!current.has(projectPath)) {
        return current;
      }
      const next = new Set(current);
      next.delete(projectPath);
      window.localStorage.setItem(collapsedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
    setProjectThreadVisibleCounts((current) => {
      const projectPathKey = normalizeProjectPath(projectPath);
      if (!current.has(projectPathKey)) {
        return current;
      }
      const next = new Map(current);
      next.delete(projectPathKey);
      return next;
    });
    setSelectedProjectPath((current) => (current === projectPath ? undefined : current));
    if (selectedThreadIdRef.current) {
      const thread = threads.find((item) => item.id === selectedThreadIdRef.current);
      if (thread?.workspacePath === projectPath) {
        commitSidebarThreadSelection(undefined);
        applyFeedThreadSelection(undefined, { immediate: true });
      }
    }
    resetComposerDefaultConfig();
  }

  function reorderProjects(draggedPath: string, targetPath: string, position: ProjectReorderPosition) {
    if (
      homeProjectPath &&
      (isHomeProjectPath(draggedPath, homeProjectPath) || isHomeProjectPath(targetPath, homeProjectPath))
    ) {
      return;
    }
    setProjectOrder((current) => {
      const next = reorderProjectPaths(current, draggedPath, targetPath, position);
      window.localStorage.setItem(projectOrderStorageKey, JSON.stringify(next));
      return next;
    });
  }

  function switchProject(nextPath: string) {
    setNewThreadWorktree(undefined);
    setNewThreadDevelopmentMode("direct");
    setMoriOpen(false);
    const leavingThread = Boolean(selectedThreadIdRef.current);
    const sameProject = nextPath === currentProjectPath || nextPath === selectedProjectPath;
    setSelectedProjectPath(nextPath);
    commitSidebarThreadSelection(undefined);
    applyFeedThreadSelection(undefined, { immediate: true });
    setComposerRewindTarget(undefined);
    if (!sameProject) {
      // Different project: drop in-memory config so project/default defaults load.
      setComposerRuntimeConfig(null);
    } else if (leavingThread) {
      // Same project, leaving a real thread → project/default composition.
      resetComposerDefaultConfig();
    }
    // Same project while already on landing: keep composerRuntimeConfig (new-chat affordance).
  }

  function requestSidebarReveal(kind: "project" | "thread", id: string) {
    setSidebarRevealTarget((current) => ({ kind, id, requestId: (current?.requestId ?? 0) + 1 }));
  }

  function selectSearchProject(projectPath: string) {
    switchProject(projectPath);
    setCollapsedProjectPaths((current) => {
      if (!current.has(projectPath)) {
        return current;
      }
      const next = new Set(current);
      next.delete(projectPath);
      window.localStorage.setItem(collapsedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
    requestSidebarReveal("project", projectPath);
  }

  function selectThread(thread: ThreadSummary) {
    setNewThreadWorktree(undefined);
    setMoriOpen(false);
    setUnreadThreadIds((current) => {
      if (!current.has(thread.id)) {
        return current;
      }
      const next = new Set(current);
      next.delete(thread.id);
      window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
      return next;
    });
    commitSidebarThreadSelection(thread.id);
    applyFeedThreadSelection(thread.id);
    setSelectedProjectPath(thread.workspacePath);
    setComposerRewindTarget(undefined);
    setCollapsedProjectPaths((current) => {
      if (!current.has(thread.workspacePath)) {
        return current;
      }
      const next = new Set(current);
      next.delete(thread.workspacePath);
      window.localStorage.setItem(collapsedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
  }

  function selectSearchThread(thread: ThreadSummary) {
    selectThread(thread);
    requestSidebarReveal("thread", thread.id);
  }

  function clearThreadClientState(threadId: string) {
    evictInactiveThreadProjectionCaches(threadId);
    removeComposerDraft(`thread:${threadId}`);
    setThreads((current) => current.filter((thread) => thread.id !== threadId));
    setUnreadThreadIds((current) => {
      if (!current.has(threadId)) {
        return current;
      }
      const next = new Set(current);
      next.delete(threadId);
      window.localStorage.setItem(unreadThreadsStorageKey, JSON.stringify([...next]));
      return next;
    });
    void window.eco?.dismissThreadNotifications?.({ threadId, reason: "deleted" });
    if (selectedThreadIdRef.current === threadId) {
      commitSidebarThreadSelection(undefined);
      applyFeedThreadSelection(undefined, { immediate: true });
      resetComposerDefaultConfig();
      setComposerRewindTarget(undefined);
    } else {
      setSelectedThreadId((current) => (current === threadId ? undefined : current));
    }
    if (feedThreadIdRef.current === threadId) {
      feedThreadIdRef.current = undefined;
      setFeedThreadId(undefined);
      syncActivityFeedBootForThread(undefined);
    }
    setFollowUpsByThread((current) => removeRecordKey(current, threadId));
    clearPendingPlanForThread(threadId);
    setApprovedPlansByThread((current) => removeRecordKey(current, threadId));
    clearPendingClarificationForThread(threadId);
    clearPendingBashApprovalForThread(threadId);
  }

  async function deleteThread(thread: ThreadSummary) {
    if (!window.eco) {
      return;
    }
    if (thread.status === "running" || thread.status === "queued") {
      setError(t("thread.stopFirst"));
      return;
    }
    if (deletingThreadId) {
      return;
    }
    setDeletingThreadId(thread.id);
    try {
      let command = threadDeleteCommandsRef.current.get(thread.id);
      if (!command) {
        const head = await window.eco.conversationV2Head(thread.id);
        command = {
          expectedHistoryRevision: head.historyRevision,
          clientCommandId: `thread_delete_${stableHash({
            threadId: thread.id,
            expectedHistoryRevision: head.historyRevision,
          })}`,
        };
        threadDeleteCommandsRef.current.set(thread.id, command);
      }
      await window.eco.deleteThread({
        principalId: "desktop-local",
        clientCommandId: command.clientCommandId,
        threadId: thread.id,
        expectedHistoryRevision: command.expectedHistoryRevision,
      });
      threadDeleteCommandsRef.current.delete(thread.id);
      clearThreadClientState(thread.id);
      setPinnedThreadIds((current) => {
        if (!current.has(thread.id)) {
          return current;
        }
        const next = new Set(current);
        next.delete(thread.id);
        return next;
      });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDeletingThreadId(undefined);
    }
  }

  function expandProjectThreads(projectPath: string) {
    setProjectThreadVisibleCounts((current) => {
      const projectPathKey = normalizeProjectPath(projectPath);
      const visibleCount = current.get(projectPathKey) ?? sidebarThreadsPageSize;
      return new Map(current).set(projectPathKey, visibleCount + sidebarThreadsPageSize);
    });
  }

  function toggleProjectCollapsed(projectPath: string) {
    setCollapsedProjectPaths((current) => {
      const next = new Set(current);
      if (next.has(projectPath)) {
        next.delete(projectPath);
      } else {
        next.add(projectPath);
      }
      window.localStorage.setItem(collapsedProjectsStorageKey, JSON.stringify([...next]));
      return next;
    });
  }

  function startNewChat() {
    setNewThreadWorktree(undefined);
    setNewThreadDevelopmentMode("direct");
    setMoriOpen(false);
    const leavingThread = Boolean(selectedThreadIdRef.current);
    const editingThreadId = editingFollowUpThreadIdRef.current;
    setComposerRoutePopoverOpen(false);
    setComposerSubagentsOrigin(undefined);
    const landingKey = composerContextKeyFromParts(undefined, currentProjectPath);
    removeComposerDraft(landingKey);
    commitSidebarThreadSelection(undefined);
    applyFeedThreadSelection(undefined, { immediate: true });
    applyDefaultHarnessToDraft(workflowSettings);
    // Already on an unstarted landing composer: keep orchestration / model edits.
    // Only reset when leaving an existing thread into a new landing surface.
    if (leavingThread) {
      if (editingFollowUpIdRef.current && editingThreadId) {
        composerImageStaging.cancelEdit({
          contextKey: `thread:${editingThreadId}`, followUpId: editingFollowUpIdRef.current,
        });
        releaseFollowUpEditImages(editingFollowUpIdRef.current);
      }
      // Keep the old editor identity and saved ordinary draft until the context
      // effect has actually saved it. A normal upload can complete during this
      // transition and must merge into the saved draft, not the edited queue item.
      resetComposerDefaultConfig();
    } else {
      // On a context change the effect saves the outgoing composer before loading the landing draft.
      // Clear directly only when the composer stays on the same landing context.
      setPrompt("");
      setComposerRewindTarget(undefined);
      revokeComposerAttachmentPreviews(composerAttachmentsRef.current);
      setComposerAttachments([]);
    }
    setEditingFollowUpId(undefined);
    setComposerImageNotice(undefined);
    setError(undefined);
  }

  async function composeProjectTodo(todo: ProjectTodo, threadId?: string) {
    const api = window.eco!;
    const targetThread = threadId ? threads.find(thread => thread.id === threadId) : undefined;
    if (threadId && (!targetThread || targetThread.workspacePath !== todo.projectPath)) {
      throw new Error(t("todos.threadUnavailable"));
    }
    if (threadId && threadId === selectedThreadIdRef.current && (editingFollowUpIdRef.current || isStarting || followUpBusy)) {
      throw new Error(t("todos.composerBusy"));
    }
    if (!projects.some(project => project.path === todo.projectPath)) {
      // Reopen a removed project before selecting it; currentProjectPath only
      // accepts registered projects and must never fall back to another folder.
      await api.openWorkspacePath(todo.projectPath);
      registerImportedProject(todo.projectPath);
    }
    const contextKey = composerContextKeyFromParts(threadId, todo.projectPath)!;
    if (composerImageStaging.hasPending({ contextKey, followUpId: undefined })) throw new Error(t("todos.composerBusy"));
    await composerDraftWritesRef.current.wait(contextKey);
    // Persist the target draft before appending an atomic reference; retain its
    // existing text and images in the same composer.
    if (composerDraftSaveTimerRef.current?.key === contextKey) {
      window.clearTimeout(composerDraftSaveTimerRef.current.timer);
      composerDraftSaveTimerRef.current = undefined;
    }
    const memory = composerContextKeyRef.current === contextKey
      ? { prompt: composerPromptRef.current, attachments: composerAttachmentsRef.current }
      : composerDraftsByKeyRef.current[contextKey];
    if (memory) await api.saveComposerDraft({ contextKey, prompt: memory.prompt, attachments: toPromptImageAttachments(memory.attachments) });
    const previous = await api.getComposerDraft(contextKey);
    const nextPrompt = appendProjectTodoReference(previous?.prompt ?? "", todo);
    const attachments = previous?.attachments ?? [];
    const nextAttachments = await hydrateComposerImageAttachments(
      fromPromptImageAttachments(attachments), contextKey, request => api.readPromptImageChunk(request),
    );
    await api.saveComposerDraft({ contextKey, prompt: nextPrompt, attachments });
    await api.markProjectTodoComposed({ id: todo.id, revision: todo.revision, contextKey, ...(threadId ? { threadId } : {}) });
    updateComposerDraftSnapshot(contextKey, { prompt: nextPrompt, attachments: nextAttachments });
    ++composerDraftLoadRequestRef.current;
    const sameContext = composerContextKeyRef.current === contextKey;
    if (targetThread) {
      selectSearchThread(targetThread);
    } else {
      switchProject(todo.projectPath);
      applyDefaultHarnessToDraft(workflowSettings);
    }
    if (sameContext) {
      revokeComposerAttachmentPreviews(composerAttachmentsRef.current);
      composerPromptRef.current = nextPrompt;
      setPrompt(nextPrompt);
      setComposerAttachments(nextAttachments);
      setComposerImageNotice(undefined);
    }
    projectTodoComposerFocusRef.current = true;
    setProjectTodosOpen(false);
    if (!targetThread) requestSidebarReveal("project", todo.projectPath);
    showAppMessageSuccessRef.current(t(targetThread ? "todos.composedExisting" : "todos.composed"));
  }

  async function openProjectTodoHandoff(todo: ProjectTodo, handoff: ProjectTodoHandoff) {
    const thread = handoff.threadId ? await window.eco!.getThread(handoff.threadId) : undefined;
    if (handoff.threadId && !thread) throw new Error(t("todos.threadUnavailable"));
    if (thread && handoff.messageId) {
      const message = await window.eco!.conversationV2MessageGet(thread.id, handoff.messageId);
      if (!message || message.isDeleted || message.role !== "user") throw new Error(t("todos.messageUnavailable"));
    }
    const projectPath = thread?.workspacePath ?? (handoff.contextKey.startsWith("landing:")
      ? handoff.contextKey.slice("landing:".length) : todo.projectPath);
    if (!projects.some(project => project.path === projectPath)) {
      await window.eco!.openWorkspacePath(projectPath);
      registerImportedProject(projectPath);
    }
    if (thread) {
      setThreads(current => current.some(row => row.id === thread.id)
        ? current.map(row => row.id === thread.id ? thread : row) : [...current, thread]);
      selectSearchThread(thread);
    } else switchProject(projectPath);
    if (thread && handoff.messageId) {
      const reveal = { threadId: thread.id, messageId: handoff.messageId };
      todoMessageRevealRef.current = reveal;
      setTodoMessageReveal(reveal);
    } else {
      setTodoMessageReveal(undefined);
      projectTodoComposerFocusRef.current = true;
    }
    setProjectTodosOpen(false);
  }

  async function prepareSelfHostDeployment(bookmark: SshBookmarkView) {
    const api = window.eco;
    if (!api) throw new Error(t("settings.center.selfHost.homeUnavailable"));
    const [homePath, deployment] = await Promise.all([
      homeProjectPath ?? api.getHomeProjectPath(),
      api.getSupabaseSelfHostDeploymentContext(),
    ]);
    if (!homePath) throw new Error(t("settings.center.selfHost.homeUnavailable"));
    const contextKey = composerContextKeyFromParts(undefined, homePath)!;
    if (composerDraftSaveTimerRef.current?.key === contextKey) {
      window.clearTimeout(composerDraftSaveTimerRef.current.timer);
      composerDraftSaveTimerRef.current = undefined;
    }
    const sameContext = composerContextKeyRef.current === contextKey;
    if (composerImageStaging.hasPending({ contextKey, followUpId: undefined })) throw new Error(t("todos.composerBusy"));
    await composerDraftWritesRef.current.wait(contextKey);
    const memory = sameContext
      ? { prompt: composerPromptRef.current, attachments: composerAttachmentsRef.current }
      : composerDraftsByKeyRef.current[contextKey];
    if (memory) await api.saveComposerDraft({ contextKey, prompt: memory.prompt, attachments: toPromptImageAttachments(memory.attachments) });
    const previous = await api.getComposerDraft(contextKey);
    const deploymentPrompt = `${t("settings.center.selfHost.prompt")}\n\n${t("settings.center.selfHost.resources", {
      version: deployment.backendVersion,
      directory: deployment.supabaseDirectory,
      script: deployment.applyScriptPath,
      guide: deployment.guidePath,
    })}`;
    const nextPrompt = appendSupabaseSelfHostDraft(previous?.prompt ?? "", bookmark, deploymentPrompt);
    const attachments = previous?.attachments ?? [];
    const nextAttachments = await hydrateComposerImageAttachments(
      fromPromptImageAttachments(attachments), contextKey, request => api.readPromptImageChunk(request),
    );
    await api.saveComposerDraft({ contextKey, prompt: nextPrompt, attachments, managedWorktreeId: null });
    draftWorktreeBindingsRef.current[contextKey] = null;
    updateComposerDraftSnapshot(contextKey, { prompt: nextPrompt, attachments: nextAttachments });
    ++composerDraftLoadRequestRef.current;
    setHomeProjectPath(homePath);
    switchProject(homePath);
    applyDefaultHarnessToDraft(workflowSettings);
    // Keep the current Home model when possible, and always prepare an Agent draft.
    setComposerRuntimeConfig(sameContext && composerRuntimeConfig ? withSessionMode(composerRuntimeConfig, "agent") : null);
    if (sameContext) {
      revokeComposerAttachmentPreviews(composerAttachmentsRef.current);
      composerPromptRef.current = nextPrompt;
      setPrompt(nextPrompt);
      setComposerAttachments(nextAttachments);
      setComposerImageNotice(undefined);
      setDraftWorktreeReadyKey(contextKey);
      setDraftWorktreeError(undefined);
    }
    projectTodoComposerFocusRef.current = true;
    requestSidebarReveal("project", homePath);
    setSettingsOpen(false);
    showAppMessageSuccessRef.current(t("settings.center.selfHost.draftReady"));
  }

  async function startNewChatWithPlan(plan: ThreadPendingPlan) {
    if (!window.eco || !activeThread || activeThread.id !== plan.threadId || planActionBusy || isSavingSettings) return;
    setPlanActionBusy(true);
    setError(undefined);
    try {
      const current = await window.eco.getPendingPlan(plan.threadId);
      if (!current?.referenceId || current.referenceId !== plan.referenceId || current.plan !== plan.plan || current.analysis !== plan.analysis || current.userPrompt !== plan.userPrompt) {
        throw new Error(t("planExecution.planChanged"));
      }
      const contextKey = composerContextKeyFromParts(undefined, current.workspacePath)!;
      if (composerImageStaging.hasPending({ contextKey, followUpId: undefined })) throw new Error(t("todos.composerBusy"));
      await composerDraftWritesRef.current.wait(contextKey);
      if (composerDraftSaveTimerRef.current?.key === contextKey) {
        window.clearTimeout(composerDraftSaveTimerRef.current.timer);
        composerDraftSaveTimerRef.current = undefined;
      }
      const memory = composerDraftsByKeyRef.current[contextKey];
      if (memory) await window.eco.saveComposerDraft({ contextKey, prompt: memory.prompt, attachments: toPromptImageAttachments(memory.attachments) });
      const previous = await window.eco.getComposerDraft(contextKey);
      const nextPrompt = appendPlanReference(previous?.prompt ?? "", current, activeThread, t("planExecution.referenceLabel", { version: current.version }));
      const attachments = previous?.attachments ?? [];
      const nextAttachments = await hydrateComposerImageAttachments(
        fromPromptImageAttachments(attachments), contextKey, request => window.eco!.readPromptImageChunk(request),
      );
      await window.eco.saveComposerDraft({ contextKey, prompt: nextPrompt, attachments });
      updateComposerDraftSnapshot(contextKey, { prompt: nextPrompt, attachments: nextAttachments });
      window.localStorage.setItem(`plan-handoff:${contextKey}`, current.referenceId);
      ++composerDraftLoadRequestRef.current;
      switchProject(current.workspacePath);
      applyDefaultHarnessToDraft(workflowSettings);
      projectTodoComposerFocusRef.current = true;
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPlanActionBusy(false);
    }
  }

  async function navigatePlanConversation(threadId: string) {
    try {
      const thread = await window.eco!.getThread(threadId);
      if (!thread) throw new Error(t("planExecution.conversationMissing"));
      if (!projects.some(project => project.path === thread.workspacePath)) {
        await window.eco!.openWorkspacePath(thread.workspacePath);
        registerImportedProject(thread.workspacePath);
      }
      setThreads(current => current.some(item => item.id === thread.id) ? current : [thread, ...current]);
      selectSearchThread(thread);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function addComposerImageFiles(files: FileList | File[] | (() => Promise<File[]>)) {
    if (answerRequest) {
      if (!clarificationBusyRef.current) await clarificationComposer.addImages(
        typeof files === "function" ? await files() : Array.from(files),
      );
      return;
    }
    if (isStarting || followUpBusy) return;
    const scope = currentComposerImageScope();
    const key = scope.contextKey;
    const api = window.eco;
    if (plannerCapability && !plannerCapability.capabilitiesResolved) {
      setComposerImageNotice(t("app.imageCapabilityUnknown"));
    } else {
      setComposerImageNotice(undefined);
    }
    const destination = () => composerImageDestination(scope, {
      contextKey: prevComposerContextKeyRef.current, followUpId: editingFollowUpIdRef.current,
    });
    const editorSnapshot = (): ComposerDraft | undefined => {
      if (destination() === "visible") {
        return { prompt: composerPromptRef.current, attachments: composerAttachmentsRef.current,
          ...(composerRewindTargetRef.current ? { rewindTarget: composerRewindTargetRef.current } : {}) };
      }
      if (destination() === "discard") return undefined;
      if (destination() === "saved-draft") {
        const saved = savedComposerBeforeFollowUpEditRef.current;
        if (saved) return { prompt: saved.prompt, attachments: [...saved.attachments] as ComposerImageAttachment[],
          ...(saved.rewindTarget ? { rewindTarget: saved.rewindTarget as ComposerRewindTarget } : {}) };
      }
      return key ? composerDraftsByKeyRef.current[key] : undefined;
    };
    const load = key ? composerDraftInFlightRef.current.get(key) : undefined;
    await composerImageStaging.add({
      scope,
      files: typeof files === "function" ? files : Array.from(files),
      ...(load ? { ready: load } : {}),
      getCount: () => editorSnapshot()?.attachments.length ?? 0,
      ...(typeof api?.stagePromptImage === "function" ? { stage: (request: Parameters<typeof api.stagePromptImage>[0]) => api.stagePromptImage(request) } : {}),
      ...(typeof api?.releasePromptImages === "function" ? { release: (path: string) => api.releasePromptImages({ paths: [path] }) } : {}),
      onError: caught => console.error("[eco] prompt image stage failed", caught),
      commit: (attachment, loaded) => {
        // Follow-up editors are transient; ordinary drafts survive a switch.
        const target = destination();
        if (target === "discard") return false;
        let snapshot = editorSnapshot();
        if (!snapshot && key && !knownComposerDraftKeysRef.current.has(key) && loaded && typeof loaded === "object") {
          const persisted = loaded as Awaited<ReturnType<NonNullable<typeof window.eco>["getComposerDraft"]>>;
          if (persisted) snapshot = {
            prompt: persisted.prompt,
            attachments: fromPromptImageAttachments(persisted.attachments ?? []),
          };
        }
        const next = appendStagedComposerImage(snapshot?.attachments ?? [], attachment);
        if (!next) {
          if (snapshot && !editorSnapshot()) revokeComposerAttachmentPreviews(snapshot.attachments);
          return false;
        }
        if (scope.followUpId) {
          if (attachment.path) {
            const paths = stagedFollowUpImagePathsRef.current.get(scope.followUpId) ?? new Set<string>();
            paths.add(attachment.path);
            stagedFollowUpImagePathsRef.current.set(scope.followUpId, paths);
          }
          setComposerAttachments(next);
          return true;
        }
        const merged: ComposerDraft = { ...(snapshot ?? { prompt: "" }), attachments: next };
        if (key) {
          // Validate the outbound snapshot before taking ownership of the
          // staged path. Inactive drafts have no React autosave effect.
          saveComposerDraftInBackground(key, merged.prompt, merged.attachments, true);
          updateComposerDraftSnapshot(key, merged);
        }
        if (target === "visible") {
          setComposerAttachments(next);
        } else if (target === "saved-draft") {
          savedComposerBeforeFollowUpEditRef.current = {
            ...savedComposerBeforeFollowUpEditRef.current,
            prompt: merged.prompt, attachments: next,
            ...(merged.rewindTarget ? { rewindTarget: merged.rewindTarget } : {}),
          };
        }
        return true;
      },
    });
  }

  function handleComposerPaste(event: ClipboardEvent<HTMLDivElement>) {
    const items = event.clipboardData?.items;
    if (!items?.length) {
      return;
    }
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          imageFiles.push(file);
        }
      }
    }
    if (imageFiles.length === 0) {
      return;
    }
    event.preventDefault();
    void addComposerImageFiles(imageFiles);
  }

  function handleComposerDragOver(event: ReactDragEvent<HTMLDivElement>) {
    const types = event.dataTransfer.types;
    if (!types.includes(PROJECT_DRAG_MIME) && !types.includes(CONVERSATION_REFERENCE_DRAG_MIME) &&
        !types.includes(WORKSPACE_FILE_DRAG_MIME) && !types.includes("Files") &&
        !types.includes("text/html") && !types.includes("text/uri-list")) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = composerDisabled ? "none" : "copy";
  }

  async function addDroppedComposerImages(files: File[], source?: string) {
    if (!answerRequest) {
      if (composerEditorImages.length >= COMPOSER_MAX_IMAGES) {
        setComposerImageNotice(t("app.imageDropLimit", { count: COMPOSER_MAX_IMAGES }));
        return;
      }
      const scope = currentComposerImageScope();
      try {
        await addComposerImageFiles(async () => {
          const images = source === undefined ? files : [await readDroppedWebImage(source)];
          const valid = images.filter(file =>
            isAllowedImageMediaType(file.type) && file.size > 0 && file.size <= COMPOSER_MAX_IMAGE_BYTES);
          if (!valid.length) throw new Error("No supported image data in drop.");
          if (valid.length < images.length && composerContextKeyRef.current === scope.contextKey &&
            editingFollowUpIdRef.current === scope.followUpId) setComposerImageNotice(t("app.imageDropUnsupported"));
          return valid;
        });
      } catch {
        if (composerContextKeyRef.current === scope.contextKey && editingFollowUpIdRef.current === scope.followUpId)
          setComposerImageNotice(t("app.imageDropUnsupported"));
      }
      return;
    }
    const setNotice = answerRequest ? clarificationComposer.setNotice : setComposerImageNotice;
    const isCurrentEditor = () => composerContextKeyRef.current === composerContextKey &&
      composerEditorKeyRef.current === composerEditorKey;
    const existing = pendingImageDropRef.current;
    if (existing && existing.contextKey === composerContextKey && existing.editorKey === composerEditorKey) return;
    if (composerEditorImages.length >= COMPOSER_MAX_IMAGES) {
      setNotice(t("app.imageDropLimit", { count: COMPOSER_MAX_IMAGES }));
      return;
    }
    const pending = { contextKey: composerContextKey, editorKey: composerEditorKey };
    pendingImageDropRef.current = pending;
    setPendingImageDrop(pending);
    try {
      const images = source === undefined ? files : [await readDroppedWebImage(source)];
      if (!isCurrentEditor() || pendingImageDropRef.current !== pending) return;
      const valid = images.filter(file =>
        isAllowedImageMediaType(file.type) && file.size > 0 && file.size <= COMPOSER_MAX_IMAGE_BYTES);
      if (!valid.length) throw new Error("No supported image data in drop.");
      await addComposerImageFiles(valid);
      if (valid.length < images.length && isCurrentEditor()) setNotice(t("app.imageDropUnsupported"));
    } catch {
      if (isCurrentEditor()) setNotice(t("app.imageDropUnsupported"));
    } finally {
      if (pendingImageDropRef.current === pending) {
        pendingImageDropRef.current = undefined;
        setPendingImageDrop(undefined);
      }
    }
  }

  function handleComposerDrop(event: ReactDragEvent<HTMLDivElement>) {
    if (event.dataTransfer.types.includes(PROJECT_DRAG_MIME)) {
      event.preventDefault();
      event.stopPropagation();
      if (composerDisabled) return;
      const projectPath = event.dataTransfer.getData(PROJECT_DRAG_MIME);
      if (isAbsoluteLocalFilePath(projectPath)) {
        composerRef.current?.insertTextAtPoint(`${fileAttachmentToken(projectPath)} `, event.clientX, event.clientY);
      }
      return;
    }
    if (event.dataTransfer.types.includes(CONVERSATION_REFERENCE_DRAG_MIME)) {
      event.preventDefault();
      event.stopPropagation();
      if (composerDisabled) return;
      const reference = readConversationReferenceDrag(event.dataTransfer);
      if (!reference) return;
      if (composerReferences(composerEditorTextRef.current).some(item => item.kind === "conversation" && item.id === reference.id)) {
        composerRef.current?.focus();
        return;
      }
      composerRef.current?.insertTextAtPoint(`${composerReferenceToken(reference)} `, event.clientX, event.clientY);
      return;
    }
    const transfer = event.dataTransfer;
    const internalFileDrag = transfer.types.includes(WORKSPACE_FILE_DRAG_MIME);
    const files = internalFileDrag ? [] : Array.from(transfer.files);
    const webImageSource = !internalFileDrag && !files.length ? readDroppedWebImageSource(transfer) : undefined;
    if (!internalFileDrag && !transfer.types.includes("Files") && webImageSource === undefined) return;

    event.preventDefault();
    event.stopPropagation();
    if (composerDisabled) return;

    const internalPath = internalFileDrag ? readWorkspaceFileDrag(transfer) : undefined;
    const resolvedPaths: string[] = internalPath ? [internalPath] : [];
    const images: File[] = [];
    let failed = 0;
    for (const file of files) {
      const rawPath = window.eco?.getPathForFile?.(file)?.trim() ?? "";
      if (isAbsoluteLocalFilePath(rawPath)) {
        resolvedPaths.push(rawPath);
      } else if (file.type.startsWith("image/")) {
        images.push(file);
      } else {
        failed += 1;
      }
    }
    if (images.length || webImageSource !== undefined) {
      void addDroppedComposerImages(images, webImageSource);
      if (!resolvedPaths.length) return;
    }
    const setImageNotice = answerRequest ? clarificationComposer.setNotice : setComposerImageNotice;
    if (resolvedPaths.length === 0) {
      setImageNotice(t("app.fileDropNoPath"));
      return;
    }
    if (failed > 0) {
      setImageNotice(t("app.fileDropPartial", { ok: resolvedPaths.length, failed }));
    } else {
      setImageNotice(undefined);
    }

    const composer = composerRef.current;
    const selectionStart = composer?.getSelectionStart() ?? composerEditorText.length;
    const selectionEnd = composer?.getSelectionEnd() ?? composerEditorText.length;
    const insertion = resolvedPaths.map((path) => `${fileAttachmentToken(path)} `).join("");
    const next = `${composerEditorText.slice(0, selectionStart)}${insertion}${composerEditorText.slice(selectionEnd)}`;
    const cursor = selectionStart + insertion.length;
    setComposerEditorText(next);
    queueMicrotask(() => {
      composer?.setCursor(cursor);
      composer?.focus();
      composer?.fitHeight();
      setComposerCursor(cursor);
    });
  }

  function removeComposerAttachment(id: string) {
    if (answerRequest) {
      if (!clarificationBusyRef.current) clarificationComposer.removeImage(id);
      return;
    }
    const current = composerAttachmentsRef.current;
    const target = current.find(attachment => attachment.id === id);
    const next = current.filter(attachment => attachment.id !== id);
    if (target) revokeComposerAttachmentPreview(target);
    setComposerAttachments(next);
    const key = prevComposerContextKeyRef.current;
    if (key && !editingFollowUpIdRef.current) {
      updateComposerDraftSnapshot(key, { prompt: composerPromptRef.current, attachments: next,
        ...(composerRewindTargetRef.current ? { rewindTarget: composerRewindTargetRef.current } : {}) });
      saveComposerDraftInBackground(key, composerPromptRef.current, next, true);
    }
    const path = target?.path?.trim();
    const editPaths = editingFollowUpIdRef.current
      ? stagedFollowUpImagePathsRef.current.get(editingFollowUpIdRef.current) : undefined;
    const ownsPath = !editingFollowUpIdRef.current || (path && editPaths?.delete(path));
    const api = window.eco;
    if (path && ownsPath && typeof api?.releasePromptImages === "function") {
      const release = () => api.releasePromptImages({ paths: [path] });
      void (key ? composerDraftWritesRef.current.enqueue(key, release) : release()).catch(caught =>
        console.error("[eco] prompt image release failed", caught));
    }
  }

  function insertComposerNewline() {
    const composer = composerRef.current;
    if (!composer) {
      return;
    }
    composer.insertNewline();
    composer.focus();
  }

  function syncComposerCursor() {
    const composer = composerRef.current;
    if (composer) {
      setComposerCursor(composer.getSelectionEnd());
    }
  }

  function selectComposerSkill(skill: SkillInfo) {
    const composer = composerRef.current;
    if (!composerSkillSlash || !composer || promptIncludesSkillName(prompt, skill.name)) {
      return;
    }
    const selectionEnd = composer.getSelectionEnd();
    const insertSkill = composerAntigravity ? applySlashCommandSelection : applySlashSkillSelection;
    const { next, cursor } = insertSkill(
      prompt,
      { start: composerSkillSlash.start, end: selectionEnd },
      skill.name,
    );
    setPrompt(next);
    setComposerSkillActiveIndex(0);
    queueMicrotask(() => {
      composer.setCursor(cursor);
      composer.focus();
      composer.fitHeight();
      setComposerCursor(cursor);
    });
  }

  function selectComposerAcpCommand(command: import("@eco/shared").AcpAvailableCommand) {
    const composer = composerRef.current;
    if (!composerSkillSlash || !composer) {
      return;
    }
    const selectionEnd = composer.getSelectionEnd();
    const { next, cursor } = applySlashCommandSelection(
      prompt,
      { start: composerSkillSlash.start, end: selectionEnd },
      command.name,
    );
    setPrompt(next);
    setComposerSkillActiveIndex(0);
    queueMicrotask(() => {
      composer.setCursor(cursor);
      composer.focus();
      composer.fitHeight();
      setComposerCursor(cursor);
    });
  }

  function handleComposerKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (composerReferencesMenu.onKeyDown(event)) return;
    if (composerSkillPopoverOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setComposerSkillActiveIndex((current) =>
          composerSlashTotalMatches === 0 ? 0 : (current + 1) % composerSlashTotalMatches,
        );
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setComposerSkillActiveIndex((current) =>
          composerSlashTotalMatches === 0
            ? 0
            : (current - 1 + composerSlashTotalMatches) % composerSlashTotalMatches,
        );
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (composerSkillActiveIndex < composerSkillMatches.length) {
          const match = composerSkillMatches[composerSkillActiveIndex];
          if (match) {
            selectComposerSkill(match.skill);
          }
        } else {
          const command = composerAcpCommandMatches[composerSkillActiveIndex - composerSkillMatches.length];
          if (command) {
            selectComposerAcpCommand(command);
          }
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        return;
      }
    }

    if (event.nativeEvent.isComposing) return;
    if (shortcutMatches(event, "composer-newline")) {
      event.preventDefault();
      insertComposerNewline();
      return;
    }
    if (
      activeComposerPrediction &&
      !answerRequest &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.ctrlKey
    ) {
      if (event.key === "Tab") {
        event.preventDefault();
        acceptComposerPrediction();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismissComposerPrediction(activeThread?.id);
        return;
      }
    }
    if (answerRequest) {
      if (shortcutMatches(event, "composer-send")) {
        event.preventDefault();
        advanceComposerAnswer();
      }
      return;
    }
    // Follow-up mode: ⌘↩ does the opposite of the default delivery (queue ↔ steer).
    // Grok ACP has no native mid-turn steer; ⌘↩ queues the same as Enter.
    if (composerFollowUpMode && shortcutMatches(event, "composer-opposite")) {
      event.preventDefault();
      if (!canSend) {
        return;
      }
      if (!coreSupportsMidTurnFollowUp(activeThread?.coreKind, activeThread?.acpAgentId)) {
        void sendComposerMessage("queue");
        return;
      }
      const defaultDelivery = workflowSettings.followUpDeliveryMode ?? "steer";
      const opposite: FollowUpDeliveryMode = defaultDelivery === "queue" ? "steer" : "queue";
      void sendComposerMessage(opposite);
      return;
    }
    if (!shortcutMatches(event, "composer-send")) return;
    event.preventDefault();
    if (canSend) void sendComposerMessage();
  }

  const showLanding = !activeThread;
  const showWorkspacePanel = moriOpen || Boolean(currentProjectPath);
  useEffect(() => {
    if (window.eco?.platform !== "win32" && window.eco?.platform !== "linux") {
      return;
    }
    void window.eco.setWindowTitlebarMode(showLanding && !moriOpen ? "landing" : "conversation");
  }, [moriOpen, showLanding]);
  const workspaceCardsLayoutMode = workspacePanelLayoutForMode(activityWorkspaceLayoutMode);
  const workspaceCardsPanelOpen = Boolean(showWorkspacePanel && workspacePanelResolvedOpen);
  const codexBackgroundTerminalsForActiveThread = useMemo(
    () => selectCodexBackgroundTerminalsForThread(codexBackgroundTerminals, activeThread?.id),
    [activeThread?.id, codexBackgroundTerminals],
  );
  const piBashTasksForActiveThread = useMemo(
    () => selectPiBashTasksForThread(piBashTasks, activeThread?.id),
    [activeThread?.id, piBashTasks],
  );
  const claudeBackgroundTasksForActiveThread = useMemo(
    () => selectClaudeBackgroundTasksForThread(claudeBackgroundTasks, activeThread?.id),
    [activeThread?.id, claudeBackgroundTasks],
  );
  useEffect(() => {
    if ((!workspaceCardsPanelOpen || moriOpen) && !runningResourcesOpen) {
      return;
    }
    void refreshCodexBackgroundTerminals();
    void refreshClaudeBackgroundTasks();
    void refreshPiBashTasks();
    const timer = window.setInterval(() => {
      void refreshCodexBackgroundTerminals();
      void refreshClaudeBackgroundTasks();
      void refreshPiBashTasks();
    }, 2000);
    return () => {
      window.clearInterval(timer);
    };
  }, [
    refreshClaudeBackgroundTasks,
    refreshPiBashTasks,
    refreshCodexBackgroundTerminals,
    runningResourcesOpen,
    workspaceCardsPanelOpen,
  ]);
  useEffect(() => {
    if (showWorkspacePanel && !moriOpen) {
      void refreshGitStatus();
    }
  }, [moriOpen, showWorkspacePanel, workspaceCardsPanelOpen, activeThread?.id, refreshGitStatus]);
  const workspaceCardsDockedLayout = Boolean(
    workspaceCardsPanelOpen && (moriOpen || !showLanding) && workspaceCardsLayoutMode === "docked",
  );
  const fileOnlyPanel = moriOpen && !moriBrowserEnabled;
  const showTaskPanel = showWorkspacePanel && (!fileOnlyPanel ||
    (taskPanelActiveTab === TASK_PANEL_FILE_VIEWER_TAB_ID && Boolean(fileViewerWorkspace)));
  const taskPanelOpen = Boolean(showTaskPanel && taskDrawerOpen);
  const taskPanelLayoutOpen = Boolean(showTaskPanel && taskPanelLayoutPresent);
  const taskPanelFullscreenOpen = Boolean(taskPanelLayoutOpen && taskPanelFullscreen);
  const taskPanelPhase = resolveTaskPanelLayoutPhase({
    layoutPresent: taskPanelLayoutOpen,
    exiting: taskPanelExiting,
    fullscreen: taskPanelFullscreenOpen,
  });
  const chromeFsSlotOpen = taskPanelPhase === "open" || taskPanelPhase === "fullscreen";
  const activityUserMessageNavHidden = !activityMessageNavSpaceVisible;
  const activityFeedPanelLayout = activityWorkspaceLayoutMode === "feed-panel";
  const conversationWorkspaceLayout = {
    hasWorkspacePanel: showWorkspacePanel,
    cardsDocked: workspaceCardsDockedLayout,
    feedPanelLayout: activityFeedPanelLayout,
  };
  const showWorkspaceActionGroupA = shouldShowWorkspaceActionGroupA({
    settingsOpen,
    showWorkspacePanel: showWorkspacePanel && !moriOpen,
  });
  const showPanelChromeGroupB = shouldShowPanelChromeGroupB({
    settingsOpen,
    showWorkspacePanel: showWorkspacePanel && (!moriOpen || taskPanelLayoutOpen),
  });
  const rightPanelStyle = {
    "--workspace-panel-width": `${WORKSPACE_CARDS_PANEL_WIDTH_PX}px`,
    "--workspace-cards-panel-width": `${WORKSPACE_CARDS_PANEL_WIDTH_PX}px`,
    "--task-panel-width": `${taskPanelWidth}px`,
    ...taskPanelGeometryCssVariables(),
    ...(showPanelChromeGroupB
      ? panelChromeCssVariables({
          fullscreenSlotOpen: chromeFsSlotOpen,
          showTerminalButton: !moriOpen && terminalPlacement !== "side",
        })
      : {}),
  } as CSSProperties;
  const toggleTaskPanelFullscreen = useCallback(() => {
    if (window.matchMedia(taskPanelNarrowMediaQuery).matches) {
      setTaskPanelFullscreen(false);
      return;
    }
    setTaskPanelFullscreen((current) => !current);
  }, []);

  // B group (ChromeStrip): top-only MainPane overlay — never mounts on settings.
  const renderPanelControlButtons = () =>
    showPanelChromeGroupB ? (
      <div
        className="codex-main-pane-panel-actions"
        data-group="chrome"
        aria-label={t("app.workspaceControls")}
      >
        <span
          className={[
            "codex-main-pane-panel-action-slot",
            // Open only while docked; collapse as soon as exit reflow starts so the slot
            // motion runs with the panel (not after the spring settles).
            taskPanelLayoutOpen && !taskPanelExiting ? "is-open" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-hidden={!taskPanelLayoutOpen || taskPanelExiting}
        >
          <button
            type="button"
            className={
              taskPanelFullscreenOpen
                ? "codex-main-toolbar-button is-active codex-main-topbar-fullscreen"
                : "codex-main-toolbar-button codex-main-topbar-fullscreen"
            }
            onClick={toggleTaskPanelFullscreen}
            title={taskPanelFullscreenOpen ? t("task.exitFullscreenTitle") : t("task.enterFullscreen")}
            aria-label={taskPanelFullscreenOpen ? t("task.exitFullscreen") : t("task.enterFullscreen")}
            aria-pressed={taskPanelFullscreenOpen}
            tabIndex={taskPanelLayoutOpen && !taskPanelExiting ? 0 : -1}
            disabled={!taskPanelLayoutOpen || taskPanelExiting}
          >
            {taskPanelFullscreenOpen ? (
              <Minimize2 size={15} aria-hidden />
            ) : (
              <Maximize2 size={15} aria-hidden />
            )}
          </button>
        </span>
        {!moriOpen && terminalPlacement !== "side" ? <button
          type="button"
          className={
            currentTerminalState?.open ? "codex-main-toolbar-button is-active" : "codex-main-toolbar-button"
          }
          onClick={toggleTerminalForCurrentProject}
          title={`${currentTerminalState?.open ? t("app.terminalClose") : t("app.terminalOpen")} (Ctrl+\`)`}
          aria-label={currentTerminalState?.open ? t("app.terminalClose") : t("app.terminalOpen")}
          aria-expanded={currentTerminalState?.open === true}
          aria-controls="terminal-panel"
        >
          <PanelBottom size={15} aria-hidden />
        </button> : null}
        <button
          type="button"
          className={taskPanelOpen ? "codex-main-toolbar-button is-active" : "codex-main-toolbar-button"}
          onClick={toggleTaskPanelForCurrentProject}
          title={taskPanelOpen ? t("app.taskSidebarCollapse") : t("app.taskSidebarOpen")}
          aria-label={taskPanelOpen ? t("app.taskSidebarCollapse") : t("app.taskSidebarOpen")}
          aria-expanded={taskPanelOpen}
          aria-controls="task-panel"
        >
          <PanelRight size={15} aria-hidden />
        </button>
      </div>
    ) : null;

  // A group (workspace): web chat + workpanel — rides the feed topbar. Hidden on settings.
  const renderWorkspaceCardsToggle = () => (
    <button
      type="button"
      className={
        workspaceCardsPanelOpen ? "codex-main-toolbar-button is-active" : "codex-main-toolbar-button"
      }
      onClick={toggleWorkspacePanelForCurrentProject}
      title={workspaceCardsPanelOpen ? t("app.workspaceCardsCollapse") : t("app.workspaceCardsOpen")}
      aria-label={
        workspaceCardsPanelOpen ? t("app.workspaceCardsCollapse") : t("app.workspaceCardsOpen")
      }
      aria-expanded={workspaceCardsPanelOpen}
      aria-controls="workspace-cards-panel"
    >
      <SlidersHorizontal size={15} aria-hidden />
    </button>
  );

  const renderWorkspaceTopbarActions = () =>
    showWorkspaceActionGroupA ? (
      <div className="codex-main-topbar-actions" aria-label={t("app.workspaceControls")}>
        <div className="codex-main-topbar-action-group" data-group="workspace">
          <button
            ref={runningResourcesAnchorRef}
            type="button"
            className={runningResourcesOpen ? "codex-main-toolbar-button is-active" : "codex-main-toolbar-button"}
            onClick={() => {
              setWebChatListOpen(false);
              setRunningResourcesOpen((open) => !open);
            }}
            title={t("app.running.title")}
            aria-label={t("app.running.title")}
            aria-expanded={runningResourcesOpen}
            aria-haspopup="dialog"
          >
            <Activity size={15} aria-hidden />
          </button>
          {runningResourcesOpen ? (
            <RunningResourcesPopover
              anchorRef={runningResourcesAnchorRef}
              threads={threads}
              projects={projects}
              terminalByProject={terminalByProject}
              codexTerminals={codexBackgroundTerminals}
              {...(codexBackgroundTerminalError && { codexTerminalError: codexBackgroundTerminalError })}
              onTerminateCodexTerminal={stopCodexBackgroundTerminal}
              piTasks={piBashTasks}
              {...(piBashTaskError && { piTaskError: piBashTaskError })}
              onStopPiTask={stopPiBashTask}
              claudeTasks={claudeBackgroundTasks}
              {...(claudeBackgroundTaskError && { claudeTaskError: claudeBackgroundTaskError })}
              onStopClaudeTask={stopClaudeBackgroundTask}
              onClose={() => setRunningResourcesOpen(false)}
              onTerminalClosed={handleRunningTerminalClosed}
              onOpenTerminal={handleOpenRunningTerminal}
              onOpenPage={handleOpenRunningPage}
            />
          ) : null}
          <button
            ref={webChatListAnchorRef}
            type="button"
            className={webChatListOpen ? "codex-main-toolbar-button is-active" : "codex-main-toolbar-button"}
            onClick={() => {
              setRunningResourcesOpen(false);
              setWebChatListOpen((open) => !open);
            }}
            title={t("app.webChat.openList")}
            aria-label={t("app.webChat.openList")}
            aria-expanded={webChatListOpen}
            aria-haspopup="dialog"
          >
            <MessageSquare size={15} aria-hidden />
          </button>
          <WebChatListPopover
            open={webChatListOpen}
            items={webChatList.items}
            siteProxies={webChatList.siteProxies}
            anchorRef={webChatListAnchorRef}
            onClose={() => setWebChatListOpen(false)}
            onSelect={openWebChatItem}
            onListChange={setWebChatList}
          />
          {renderWorkspaceCardsToggle()}
        </div>
      </div>
    ) : null;
  const renderTaskPanel = () =>
    showWorkspacePanel && taskPanelLayoutOpen && taskPanelUiThreadIdRef.current === browserScopeId ? (
      <motion.aside
        id="task-panel-container"
        className={["workspace-panel", "is-task-panel-mode", taskPanelFullscreenOpen ? "is-fullscreen" : ""]
          .filter(Boolean)
          .join(" ")}
        aria-label={taskPanelFullscreenOpen ? t("app.taskPanelFullscreen") : t("app.taskPanel")}
        aria-hidden={!taskPanelOpen}
        initial={false}
        animate={taskPanelAnimationControls}
        style={{ willChange: "transform, opacity" }}
      >
        <hr
          className="task-panel-resize-handle"
          aria-label={t("app.taskPanelResize")}
          aria-orientation="vertical"
          tabIndex={0}
          title={t("app.dragResize")}
          onPointerDown={handleTaskPanelResizePointerDown}
          onKeyDown={handleTaskPanelResizeKeyDown}
        />
        <SuspensePanel>
          <OpenTtsArtifactContext value={openTtsArtifact}>
          <TtsArtifactsContext value={activeThread ? (ttsArtifactsByThread[activeThread.id] ?? []) : []}>
          <LazySubagentTaskDrawer
            browserInstances={browserTaskInstances}
            browserSplit={browserSplit}
            browserSplitBusy={browserSplitBusy}
            onChangeBrowserSplit={setBrowserSplit}
            onToggleBrowserSplit={browserId => void toggleBrowserSplit(browserId)}
            open={taskPanelLayoutOpen}
            surfaceActive={taskPanelOpen && !taskPanelExiting}
            liveAcpSubagents={activeThread?.coreKind === "acp" && !moriOpen}
            fullscreen={taskPanelFullscreenOpen}
            browserOnly={moriOpen}
            cards={moriOpen ? [] : activeSubagentCards}
            v2Only={Boolean(activeConversationV2)}
            {...(!moriOpen && taskPanelPlan && { plan: taskPanelPlan })}
            activeTab={taskPanelActiveTab}
            openTabIds={fileOnlyPanel ? [TASK_PANEL_FILE_VIEWER_TAB_ID] : openTaskPanelTabIds}
            onReorderTabs={(source, target, position) =>
              setOpenTaskPanelTabIds((current) => moveOpenTaskPanelTab(current, source, target, position))
            }
            onDetachTab={detachTaskPanelBrowserTab}
            {...(runProjection && { projection: runProjection })}
            {...(activeThread && { threadStatus: activeThread.status })}
            agentDisplayNames={activeRuntimeAgentDisplayNames}
            agentThemes={activeRuntimeAgentThemes}
            backgroundTasks={backgroundTerminalTasks}
            terminalTabs={terminalPlacement === "side" && !moriOpen ? currentTerminalState?.tabs : undefined}
            terminalPanel={sideTerminalPanel}
            onSelectTerminalTab={openTerminalTabForSidePanel}
            ttsArtifacts={activeThread ? (ttsArtifactsByThread[activeThread.id] ?? []) : []}
            onSelectTtsArtifact={openTtsArtifact}
            imageArtifacts={activeThread ? (imageArtifactsByThread[activeThread.id] ?? []) : []}
            onSelectImageArtifact={openImageGenerationArtifact}
            onNavigateImageArtifact={navigateImageGenerationArtifact}
            imageArtifactFocusNonce={imageArtifactFocusNonce}
            imageDisplayArtifacts={activeThread ? (imageDisplayArtifactsByThread[activeThread.id] ?? []) : []}
            onSelectImageDisplayArtifact={openImageDisplayArtifact}
            onNavigateImageDisplayArtifact={navigateImageDisplayArtifact}
            imageDisplayArtifactFocusNonce={imageDisplayArtifactFocusNonce}
            onDeleteImageDisplayArtifact={deleteImageDisplayArtifact}
            {...(reviewDiff && { reviewDiff })}
            reviewLoading={reviewDiffLoading}
            {...(reviewDiffError && { reviewError: reviewDiffError })}
            {...(reviewSelection && { reviewSelection })}
            reviewRevision={reviewDiffRevision}
            onRefreshReview={requestReviewDiffRefresh}
            reviewDiscardBusy={reviewDiscardBusy}
            onDiscardReviewPath={discardReviewPath}
            onDeleteReviewPath={deleteReviewPath}
            onOpenReviewFile={openReviewFile}
            onOpenReviewContainingFolder={openReviewContainingFolder}
            onSelectAgent={(agentId) => {
              setTaskPanelActiveTab(agentId);
              setSelectedSubagentAgentId(agentId);
            }}
            onSelectPlan={() => {
              setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, TASK_PANEL_PLAN_TAB_ID));
              setTaskPanelActiveTab(TASK_PANEL_PLAN_TAB_ID);
              setSelectedSubagentAgentId(undefined);
            }}
            onCloseTab={closeTaskPanelTab}
            onCloseTabs={closeTaskPanelTabs}
            onSelectBackgroundTasks={() => {
              setOpenTaskPanelTabIds((current) =>
                addOpenTaskPanelTab(current, TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID),
              );
              setTaskPanelActiveTab(TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID);
              setSelectedSubagentAgentId(undefined);
            }}
            onSelectReview={() => {
              setOpenTaskPanelTabIds((current) => addOpenTaskPanelTab(current, TASK_PANEL_REVIEW_TAB_ID));
              setTaskPanelActiveTab(TASK_PANEL_REVIEW_TAB_ID);
              setSelectedSubagentAgentId(undefined);
              void refreshReviewDiff();
            }}
            workspacePath={fileViewerWorkspace ?? ""}
            {...(!moriOpen && activeThread ? { threadId: activeThread.id } : {})}
            {...(fileTarget && { fileTarget })}
            {...(fileBrowserTarget?.scopeId === browserScopeId && { fileBrowserTarget })}
            onSelectFiles={selectTaskPanelFiles}
            onSelectFileViewer={() => {
              setOpenTaskPanelTabIds((current) =>
                addOpenTaskPanelTab(current, TASK_PANEL_FILE_VIEWER_TAB_ID),
              );
              setTaskPanelActiveTab(TASK_PANEL_FILE_VIEWER_TAB_ID);
              setSelectedSubagentAgentId(undefined);
            }}
            onSelectBrowser={(browserId) => {
              if (browserId) {
                selectBrowserTaskTab(browserId);
                return;
              }
              openBrowserTaskPanel();
            }}
            onViewedFileChange={(target) => {
              fileReferenceRequestIdRef.current = Math.max(
                fileReferenceRequestIdRef.current,
                target.requestId,
              );
              setFileTarget(target);
            }}
            generationToolsActive={!settingsOpen}
            onOpenGenerationSettings={(kind) => {
              if (kind === "image" || kind === "video") {
                setSettingsSection(kind === "image" ? "imageGeneration" : "videoGeneration");
                setSettingsOpen(true);
              } else {
                openVoiceSettings("tts");
              }
            }}
            onSelectGenerationTool={(tabId) => {
              setTaskPanelActiveTab(tabId);
              setSelectedSubagentAgentId(undefined);
            }}
            onOpenHomeTool={(sourceTabId, tool) => void openTaskPanelHomeTool(sourceTabId, tool)}
            onNavigateNewTab={navigateNewTaskPanelTab}
            onSelectNewTab={(tabId) => {
              setTaskPanelActiveTab(tabId);
              setSelectedSubagentAgentId(undefined);
            }}
            {...(!fileOnlyPanel && { onNewBrowserTab: openBrowserTaskPanel })}
            onSelectReviewItem={setReviewSelection}
            onOpenTerminalTask={(task) => void openBackgroundTerminalTask(task)}
            onStopTerminalTask={(task) => void stopBackgroundTerminalTask(task)}
            sshBookmarks={sshBookmarks}
            onSshBookmarksChange={setSshBookmarks}
            onSelectSshBookmarks={() => {
              setOpenTaskPanelTabIds((current) =>
                addOpenTaskPanelTab(current, TASK_PANEL_SSH_BOOKMARKS_TAB_ID),
              );
              setTaskPanelActiveTab(TASK_PANEL_SSH_BOOKMARKS_TAB_ID);
              setSelectedSubagentAgentId(undefined);
            }}
            onSelectStartupScripts={() => {
              setOpenTaskPanelTabIds((current) =>
                addOpenTaskPanelTab(current, TASK_PANEL_STARTUP_SCRIPTS_TAB_ID),
              );
              setTaskPanelActiveTab(TASK_PANEL_STARTUP_SCRIPTS_TAB_ID);
              setSelectedSubagentAgentId(undefined);
            }}
            onConnectSshBookmark={(bookmark) => void connectSshBookmark(bookmark)}
            centerServerSyncVisible={centerServerSyncVisible}
            onSyncDomain={async (domain, mode) => {
              const result = await syncCenterServerConfigDomain(domain, mode);
              if (domain === "sshBookmarks") {
                const next = await window.eco?.getSshBookmarks?.();
                if (next) {
                  setSshBookmarks(next);
                }
              }
              return result;
            }}
          />
          </TtsArtifactsContext>
          </OpenTtsArtifactContext>
        </SuspensePanel>
      </motion.aside>
    ) : null;
  const syncTopbarMode = useCallback(() => {
    const scrollBody = scrollBodyRef.current;
    const topbar = topbarRef.current;
    if (!scrollBody || !topbar) {
      return;
    }
    const overlap = measureTopbarFeedOverlap(scrollBody, topbar);
    setTopbarSolid(overlap);
  }, []);
  useEffect(() => {
    if (showLanding || !currentProjectPath) {
      return undefined;
    }
    const scrollBody = scrollBodyRef.current;
    const topbar = topbarRef.current;
    if (!scrollBody || !topbar) {
      return undefined;
    }
    const run = () => {
      requestAnimationFrame(() => {
        syncTopbarMode();
      });
    };
    run();
    const observer = new ResizeObserver(run);
    observer.observe(scrollBody);
    observer.observe(topbar);
    const feed = scrollBody.querySelector(".codex-feed-stack");
    if (feed) {
      observer.observe(feed);
    }
    const title = topbar.querySelector(".activity-header");
    if (title) {
      observer.observe(title);
    }
    return () => observer.disconnect();
  }, [
    showLanding,
    currentProjectPath,
    activeThread?.id,
    workspaceCardsPanelOpen,
    workspaceCardsLayoutMode,
    taskDrawerOpen,
    syncTopbarMode,
  ]);
  useEffect(() => {
    if (showLanding || !currentProjectPath) {
      return undefined;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) {
        return;
      }
      const topbar = topbarRef.current;
      if (!topbar) {
        return;
      }
      const topbarRect = topbar.getBoundingClientRect();
      if (event.clientY > topbarRect.bottom + 1) {
        return;
      }
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.closest(
          ".terminal-panel, .ghostty-terminal-host, .xterm, textarea, input, [contenteditable='true']",
        )
      ) {
        active.blur();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [showLanding, currentProjectPath]);
  const shellClassName = [
    "shell",
    settingsOpen ? "shell-settings-open" : "",
    sidebarOpen ? "" : "shell-sidebar-hidden",
  ]
    .filter(Boolean)
    .join(" ");
  const composerPlaceholder = answerRequest
    ? t("approval.clarification.composerPlaceholder")
    : showBashApproval
      ? t("thread.composer.approveTool")
      : showPlanApproval
        ? t("thread.composer.approvePlan")
        : contextCompactionInFlight
          ? t("thread.composer.compacting")
          : activeThread?.status === "awaiting_plan"
            ? t("thread.composer.confirmPlan")
            : activeThread && isContinuableThreadStatus(activeThread.status)
              ? t("thread.composer.continue")
              : composerFollowUpMode
                ? editingFollowUpId
                  ? t("thread.composer.editFollowUp")
                  : t("thread.composer.requestChanges")
                : activeThread
                  ? t("thread.composer.unavailable")
                  : t("thread.composer.placeholder");
  const composerDisabled = answerRequest
    ? clarificationBusy
    : Boolean(activeThread && !threadAcceptsInput && !composerFollowUpMode);
  const activeComposerPrediction =
    workflowSettings.composerPredictionsEnabled !== false &&
    activeThread &&
    usesChatGptLogin(activeThread) &&
    activeThread.status !== "running" &&
    activeThread.status !== "awaiting_plan" &&
    !answerRequest &&
    !showBashApproval &&
    !showPlanApproval &&
    !contextCompactionInFlight &&
    !composerEditorText &&
    composerEditorImages.length === 0 &&
    !composerSkillPopoverOpen &&
    !composerReferencesMenu.open &&
    !composerDisabled
      ? composerPredictionsByThread[activeThread.id]?.suggestion
      : undefined;
  useEffect(() => {
    if (activeThread?.status !== "running") return;
    const threadId = activeThread.id;
    setComposerPredictionsByThread((current) => {
      if (!(threadId in current)) return current;
      const next = { ...current };
      delete next[threadId];
      return next;
    });
  }, [activeThread?.id, activeThread?.status]);
  function acceptComposerPrediction() {
    if (!activeComposerPrediction || !activeThread) return;
    const text = activeComposerPrediction;
    dismissComposerPrediction(activeThread.id, { cancelInFlight: false });
    acceptingComposerPredictionRef.current = true;
    try {
      if (composerRef.current) {
        composerRef.current.replaceAllText(text);
      } else {
        setComposerEditorText(text);
      }
    } finally {
      acceptingComposerPredictionRef.current = false;
    }
    if (composerRoutePopoverOpen) {
      setComposerRoutePopoverOpen(false);
    }
  }

  useEffect(() => {
    const insert = (event: Event) => {
      const selection = (event as CustomEvent<BrowserSelection>).detail;
      if (!selection || selection.scopeId !== browserScopeIdRef.current) return;
      if (moriOpenRef.current) { setTaskPanelFullscreen(false); return; }
      if (composerDisabled) { showAppMessageError(t("browser.selection.composerDisabled")); return; }
      const editorKey = composerEditorKeyRef.current;
      const current = composerEditorTextRef.current;
      const offset = Math.max(0, Math.min(composerCursor, current.length));
      const token = `${composerReferenceToken(browserSelectionReference(selection))} `;
      const next = current.slice(0, offset) + token + current.slice(offset);
      setComposerEditorText(next);
      const cursor = offset + token.length;
      window.requestAnimationFrame(() => {
        if (browserScopeIdRef.current !== selection.scopeId ||
          composerEditorKeyRef.current !== editorKey || composerEditorTextRef.current !== next) return;
        composerRef.current?.focus();
        composerRef.current?.setCursor(cursor);
        composerRef.current?.fitHeight();
        setComposerCursor(cursor);
      });
    };
    const reveal = (event: Event) => {
      const state = (event as CustomEvent<BrowserViewState>).detail;
      if (state?.uiScopeId !== browserScopeIdRef.current || !state.focusedBrowserId) return;
      const tabId = browserTaskTabId(state.focusedBrowserId);
      setOpenTaskPanelTabIds(current => addOpenTaskPanelTab(current, tabId));
      setTaskPanelActiveTab(tabId);
      setTaskPanelFullscreen(false);
      setSelectedSubagentAgentId(undefined);
      revealTaskPanel();
    };
    const attachMoriBrowser = () => setTaskPanelFullscreen(false);
    window.addEventListener(MORI_BROWSER_ATTACH_EVENT, attachMoriBrowser);
    window.addEventListener(BROWSER_SELECTION_INSERT_EVENT, insert);
    window.addEventListener(BROWSER_SELECTION_REVEAL_EVENT, reveal);
    return () => {
      window.removeEventListener(MORI_BROWSER_ATTACH_EVENT, attachMoriBrowser);
      window.removeEventListener(BROWSER_SELECTION_INSERT_EVENT, insert);
      window.removeEventListener(BROWSER_SELECTION_REVEAL_EVENT, reveal);
    };
  }, [composerCursor, composerDisabled, revealTaskPanel, setComposerEditorText, showAppMessageError, t]);
  const composerActionMode = answerRequest
    ? "answer"
    : editingFollowUpId
      ? "save-follow-up"
      : canStopThread
        ? composerHasContent
          ? "queue"
          : "stop"
        : composerShowContinue
          ? "continue"
          : "send";
  // The follow-up delivery mode actually applied when sending while the thread is running
  // (steer = 调整方向, queue = 排队); used to pick the composer action icon/label.
  const composerFollowUpDeliveryMode: FollowUpDeliveryMode = resolveFollowUpDeliveryModeForCore(
    activeThread?.coreKind,
    workflowSettings.followUpDeliveryMode ?? "steer",
    activeThread?.acpAgentId,
  );
  const composerActionBusy =
    composerActionMode === "answer"
      ? clarificationBusy || clarificationComposer.loadingImages || composerImageDropPending
      : composerActionMode === "stop"
        ? cancelBusy || Boolean(activeThread?.cancelling)
        : isStarting || followUpBusy || composerImageDropPending;
  const composerActionDisabled =
    composerActionMode === "answer"
      ? composerActionBusy || !clarificationComposer.ready
      : composerActionMode === "stop"
        ? cancelBusy || Boolean(activeThread?.cancelling)
        : composerActionMode === "continue"
          ? composerActionBusy
          : !canSend;
  const composerActionLabel =
    composerActionMode === "answer"
      ? t(clarificationComposer.last ? "approval.clarification.sendAnswer" : "approval.clarification.next")
      : composerActionMode === "stop"
        ? activeThread?.cancelling || cancelBusy
          ? t("thread.action.stopping")
          : t("thread.action.stop")
        : composerActionMode === "continue"
          ? t("thread.action.continue")
          : composerActionMode === "queue"
            ? composerFollowUpDeliveryMode === "steer"
              ? t("thread.action.steer")
              : t("thread.action.queue")
            : composerActionMode === "save-follow-up"
              ? t("thread.action.saveFollowUp")
              : t("thread.action.send");
  const composerActionClassName = ["send-button", composerActionMode].filter(Boolean).join(" ");
  const scheduledMessageEditorOnComposer = Boolean(scheduledMessageEditor && (
    scheduledMessageEditor.threadId === activeThread?.id || scheduledMessageEditor.draft?.contextKey === composerContextKey
  ));
  const scheduledMessageUsesCodexAccount = scheduledMessageEditor?.newThread
    ? isCodexAuthThread({
        coreKind: scheduledMessageEditor.newThread.executionProfile.coreKind,
        runtimeConfig: scheduledMessageEditor.newThread.executionProfile.runtimeConfig,
      })
    : Boolean(scheduledMessageEditor && threads.some((thread) =>
        thread.id === scheduledMessageEditor.threadId && isCodexAuthThread(thread),
      ));
  function openComposerScheduledMessage() {
    const result = resolveComposerScheduledMessageEditor({
      hasEcoBridge: Boolean(window.eco),
      contextKey: composerContextKey,
      activeThreadId: activeThread?.id,
      projectPath: currentProjectPath,
      coreKind: composerCoreKind,
      isAntigravity: composerAntigravity,
      antigravityAccountId: composerAntigravityAccountId,
      antigravityLoginGeneration,
      grokModelSendIssue,
      resolveRuntimeConfigForSend: resolveComposerRuntimeConfigForSend,
      createThreadId: () => `thr_${crypto.randomUUID()}`,
      draftPrompt: composerPromptRef.current,
      draftAttachments: composerAttachmentsRef.current,
      messages: {
        missingAntigravityAccount: t("workspaceCards.antigravityAgents.sessionBlocker.noAccount"),
        missingAcpConfig: t("scheduling.configRequired"),
        missingRuntimeConfig: t("app.configureOrchestration"),
      },
    });
    if (!result.ok) {
      if (result.error) setError(result.error);
      return;
    }
    setScheduledMessageEditor(result.editor);
  }
  const composerCompact = !showLanding;
  useLayoutEffect(() => {
    // The same editor survives landing → conversation. Its CSS minimum height
    // changes with compact mode, so remeasure before the first keystroke.
    composerRef.current?.fitHeight();
  }, [composerCompact]);
  const composerIconOnly = useComposerIconOnlyToolbar();
  const handleAsrText = useCallback((text: string) => {
    const start = composerRef.current?.getSelectionStart() ?? composerPromptRef.current.length;
    const end = composerRef.current?.getSelectionEnd() ?? start;
    const merged = mergeAsrTextAtSelection(composerPromptRef.current, text, start, end);
    composerPromptRef.current = merged.prompt;
    setPrompt(merged.prompt);
    requestAnimationFrame(() => composerRef.current?.setCursor(merged.cursor));
  }, []);
  const handleAsrSend = useCallback(
    (text: string) => {
      const start = composerRef.current?.getSelectionStart() ?? composerPromptRef.current.length;
      const end = composerRef.current?.getSelectionEnd() ?? start;
      const merged = mergeAsrTextAtSelection(composerPromptRef.current, text, start, end);
      composerPromptRef.current = merged.prompt;
      setPrompt(merged.prompt);
      requestAnimationFrame(() => composerRef.current?.setCursor(merged.cursor));
      void sendComposerMessage();
    },
    [sendComposerMessage],
  );
  const handleAsrError = useCallback((message: string) => {
    showAppMessageErrorRef.current(message);
  }, []);
  const asrComposerConfigured = isAsrComposerConfigured(asrProfiles);
  const asrSession = useAsrRecorder({
    ...(asrProfiles.activeProfileId ? { activeProfileId: asrProfiles.activeProfileId } : {}),
    selectedInputDeviceId: asrProfiles.inputDeviceId ?? "",
    disabled: composerDisabled || Boolean(answerRequest),
    onText: handleAsrText,
    onSendText: handleAsrSend,
    onError: handleAsrError,
  });

  useLayoutEffect(() => {
    if (!composerEditorKey || asrSession.active || settingsOpen) return;
    const end = composerEditorTextRef.current.length;
    composerRef.current?.focus();
    composerRef.current?.setCursor(end);
    setComposerCursor(end);
  }, [composerEditorKey, asrSession.active, settingsOpen]);

  useEffect(() => {
    if (!asrSession.active) return;
    setComposerPlusMenuOpen(false);
    if (composerRoutePopoverOpen) setComposerRoutePopoverOpen(false);
    setComposerSubagentsOrigin(undefined);
    setAntigravityAgentsOpenAt(undefined);
  }, [asrSession.active, composerRoutePopoverOpen]);

  const mentionComposerSubagent = (_name: string, roleId: string) => {
    const exact = scopedSubagentReferences.find(role => role.id === roleId);
    if (!exact || composerDisabled) return;
    const picked = insertPickedSubagentDraft(
      exact, composerEditorTextRef.current, zhProjectSubagents, undefined, composerCoreKind === "codex",
    );
    if (!picked) return;
    const contextKey = composerContextKeyRef.current;
    const editorKey = composerEditorKeyRef.current;
    setComposerEditorText(picked.prompt);
    setComposerSubagentsOrigin(undefined);
    window.requestAnimationFrame(() => {
      if (composerContextKeyRef.current !== contextKey || composerEditorKeyRef.current !== editorKey ||
          composerEditorTextRef.current !== picked.prompt) return;
      composerRef.current?.focus();
      composerRef.current?.setCursor(picked.cursor);
      setComposerCursor(picked.cursor);
    });
  };
  const openMultiAgentsFromSubagents = () => {
    setComposerSubagentsOrigin(undefined);
    setComposerRoutePopoverOpen(false);
    setComposerPlusMenuOpen(false);
    setSettingsSection("multiAgents");
    setSettingsOpen(true);
  };

  const renderComposerRouteControl = () => (
    <ComposerRoutePopover
      open={composerRoutePopoverOpen && canOpenComposerRoute && composerShowsRoute}
      settings={settings}
      busy={isSavingSettings}
      canEdit={canEditComposerConfig}
      canEditStatelessModels={canEditStatelessModelConfig}
      showOrchestration={composerNeedsOrchestration}
      invalidFields={invalidOrchestrationFields}
      orchestrationIssues={orchestrationIssues}
      anchorRef={composerAnchorRef}
      triggerRef={composerPlusButtonRef}
      onBack={() => { setComposerRoutePopoverOpen(false); setComposerPlusMenuOpen(true); }}
      runtimeConfig={composerRuntimeConfig ?? undefined}
      onClose={() => setComposerRoutePopoverOpen(false)}
      onAddProvider={openQuickModelConnection}
      onEditProvider={(providerId) => { setComposerRoutePopoverOpen(false); openProviderSettings("providers", providerId); }}
      onSelectMainModel={selectComposerMainModel}
      onSelectMainPrompt={selectComposerMainPrompt}
      onSelectAuxiliaryModel={selectComposerAuxiliaryModel}
      onSelectApprovalModel={selectComposerApprovalModel}
      onSelectVisionModel={selectComposerVisionModel}
      coreKind={composerCoreKind}
      onResetToGlobalSettings={() => void resetComposerToGlobalSettings()}
      onOpenFullSettings={() => openModelsSettings("compositionParts")}
      onManageAccounts={() => { setComposerRoutePopoverOpen(false); openProviderSettings("chatgptAccounts"); }}
    />
  );

  const setAntigravityAgentsPanelOpen = (open: boolean) => {
    if (open) {
      setComposerPlusMenuOpen(false);
      setComposerRoutePopoverOpen(false);
      setComposerSubagentsOrigin(undefined);
      setScheduledMessageEditor(undefined);
    }
    setAntigravityAgentsOpenAt(open ? antigravityAgentsSurface : undefined);
  };

  const renderComposerAntigravityAgentControl = (showTrigger: boolean) => (
    <ComposerAntigravityAgents
      key={antigravityAgentsSurface}
      open={antigravityAgentsOpen}
      showTrigger={showTrigger}
      plusTriggerRef={composerPlusButtonRef}
      dockAnchorRef={composerAnchorRef}
      error={antigravityAgentReadError}
      onOpenChange={setAntigravityAgentsPanelOpen}
      onRefresh={refreshAntigravityAgentList}
      roster={antigravityAgentsView ? {
        ...antigravityAgentsView,
        accountName: antigravityAccounts.find(account => account.id === antigravityAgentsView.accountId)?.name ?? "",
        canEditSession: antigravityAgentsView.canWriteSession,
        canEditProject: antigravityAgentsView.canWriteProject,
        onAction: manageAntigravityAgent,
        onRefresh: refreshAntigravityAgentList,
      } : undefined}
    />
  );

  const openComposerSubagents = (origin: "plus" | "toolbar") => {
    setComposerPlusMenuOpen(false);
    setComposerRoutePopoverOpen(false);
    setAntigravityAgentsOpenAt(undefined);
    setScheduledMessageEditor(undefined);
    setComposerSubagentsOrigin(current => current === origin ? undefined : origin);
  };
  const closeComposerSubagents = () => {
    const trigger = composerSubagentsOrigin === "toolbar" ? composerSubagentsButtonRef : composerPlusButtonRef;
    if (document.activeElement?.closest("#composer-subagents-menu")) trigger.current?.focus({ preventScroll: true });
    setComposerSubagentsOrigin(undefined);
  };
  const returnToComposerPlusFromSubagents = () => {
    setComposerSubagentsOrigin(undefined);
    setComposerPlusReturnToSubagents(true);
    setComposerPlusMenuOpen(true);
  };

  const renderComposerAgentModelsControl = () => <ComposerSubagentsTrigger
    buttonRef={composerSubagentsButtonRef}
    open={composerSubagentsOrigin === "toolbar"}
    status={composerSubagentsStatus}
    onOpen={() => openComposerSubagents("toolbar")}
  />;

  const renderComposerSubagentsControl = () => composerSubagentsOrigin && composerNeedsOrchestration && !settingsOpen ? (
    <ComposerSubagentsPanel
      anchorRef={composerSubagentsOrigin === "toolbar" ? composerSubagentsButtonRef : composerAnchorRef}
      triggerRef={composerSubagentsOrigin === "toolbar" ? composerSubagentsButtonRef : composerPlusButtonRef}
      onClose={closeComposerSubagents}
      onBack={composerSubagentsOrigin === "plus" ? returnToComposerPlusFromSubagents : undefined}
      enabledCount={composerSubagentsEnabledCount}
      labels={composerNeedsProjectSubagentState ? projectSubagents.labels : agentModelLabels}
      modelControls={projectSubagents.modelControls}
      subagentSettings={composerNeedsProjectSubagentState ? null :
        composerRuntimeConfig?.subagentEnabled ?? defaultSubagentAvailability()}
      canEditSubagents={canEditComposerConfig}
      subagentSaving={isSavingSettings || projectSubagents.pending}
      readOnly={projectSubagents.modelControls?.codexRosterReadOnly}
      sessionScope={projectSubagents.view?.capability.canEditExistingCodexSession}
      error={projectSubagents.error}
      loading={projectSubagents.recovering}
      onReload={projectSubagents.refresh}
      onOpenMultiAgents={openMultiAgentsFromSubagents}
      {...(canPickProjectSubagent ? { onMentionSubagent: mentionComposerSubagent } : {})}
      codexLogin={composerUsesCodexLogin}
      canContinueWithoutUnavailable={composerCoreKind === "pi" || composerCoreKind === "claude" || Boolean(activeThread && composerUsesCodexLogin)}
      showCodexProjectScope={!activeThread && composerCoreKind === "codex"}
      {...(!composerNeedsProjectSubagentState ? { onToggleSubagent: (role, enabled) =>
        void toggleComposerSubagent(role, enabled) } : {})}
    />
  ) : null;

  const renderComposerMcpControl = () => (
    <div>
      <ComposerMcpServers
        servers={mcpSettings.servers}
        enabledSettings={composerMcpSettings}
        canEdit={canEditComposerTools}
        saving={isSavingSettings}
        compact={composerCompact}
        onToggleServer={(serverKey, enabled) => void toggleComposerMcpServer(serverKey, enabled)}
      />
    </div>
  );

  const renderComposerIntegrationsControl = () => (
    <div>
      <ComposerIntegrations
        availability={integrationAvailability}
        enabledSettings={composerIntegrationSettings}
        canEdit={canEditComposerTools}
        saving={isSavingSettings}
        compact={composerCompact}
        onToggle={(id, enabled) => void toggleComposerIntegration(id, enabled)}
      />
    </div>
  );

  const renderComposerSkillsControl = () => (
    <div>
      <ComposerSkillsControl
        skills={composerAvailableSkills}
        enabledSettings={composerSkillsEnabled}
        canEdit={canEditComposerConfig}
        saving={isSavingSettings}
        compact={composerCompact}
        onToggleSkill={(settingsKey, enabled) => void toggleComposerSkill(settingsKey, enabled)}
        onToggleSkills={toggleComposerSkills}
      />
    </div>
  );

  const composerModelReadOnly =
    activeThread?.status === "running" || activeThread?.status === "queued" ||
    activeThread?.status === "awaiting_plan";
  const floatingConversationStatus = showComposerDockApproval ? "attention" : composerModelReadOnly ? "running" : "ready";
  const currentComposerHarness = composerHarnessId(composerCoreKind, composerAntigravity ? "antigravity" : undefined);
  const connectedAntigravityAccounts = antigravityAccounts.filter((account) => account.connected);
  const preferredComposerAntigravityAccount = draftAntigravityAccountId ?? workflowSettings.defaultAntigravityAccountId;
  const preparedComposerAntigravityAccount = preferredComposerAntigravityAccount
    ? connectedAntigravityAccounts.find((account) => account.id === preferredComposerAntigravityAccount)
    : connectedAntigravityAccounts.length === 1 ? connectedAntigravityAccounts[0] : undefined;
  const preparedComposerAntigravityKey = preparedComposerAntigravityAccount
    ? JSON.stringify([preparedComposerAntigravityAccount.id, preparedComposerAntigravityAccount.loginGeneration, undefined])
    : undefined;
  const preparedComposerAntigravityCatalog = preparedComposerAntigravityKey
    ? antigravityCatalogs.get(preparedComposerAntigravityKey)
    : undefined;
  const preparedComposerAntigravityModel = !preparedComposerAntigravityCatalog?.loading &&
    !preparedComposerAntigravityCatalog?.error
    ? preparedComposerAntigravityCatalog?.catalog?.modelId?.trim()
    : undefined;
  const composerHarnessChoices = buildComposerHarnessChoices({
    availability: coreAvailability,
    loading: grokProbeLoading,
    hasGrokAccount: Boolean(defaultUsableGrokAccountId),
    hasAntigravityAccount: Boolean(preparedComposerAntigravityAccount),
    hasAntigravityModel: Boolean(preparedComposerAntigravityModel),
    checkingAntigravity: preparedComposerAntigravityKey !== undefined &&
      antigravityPickerLookupKey === preparedComposerAntigravityKey,
    hasConfiguredModel: (kind) => {
      if (!activeThread) return true;
      const selection = resolveComposerTargetOrchestration(kind);
      if (!hasCompleteOrchestrationSelection(selection)) return false;
      const model = selection.mainModel ??
        settings.mainAgentConfigs.find((entry) => entry.id === selection.mainAgentConfigId)?.modelRef;
      return Boolean(model && supportsComposerModel(kind, model.providerId) &&
        (isCodexLoginProvider(model.providerId, settings.providers) ||
          settings.providers.some((provider) => provider.id === model.providerId && provider.enabled)));
    },
    t,
  });
  const composerHarnessBlocked = (activeThread && !window.eco?.switchThreadHarness)
    ? t("composer.harness.saveUnavailable")
    : (isStarting || isSavingSettings || Boolean(activeThread &&
      (!canSwitchActiveThreadHarness || pendingBashApproval || pendingClarification)))
      ? t("composer.harness.blocked")
      : undefined;

  async function changeComposerHarness(choiceId: ComposerHarnessId): Promise<void> {
    const target = composerHarnessChoices.find((choice) => choice.id === choiceId);
    if (choiceId === currentComposerHarness) return;
    if (composerHarnessBlocked || target?.unavailableReason || !target) {
      throw new Error(composerHarnessBlocked ?? target?.unavailableReason ?? t("composer.harness.unavailable"));
    }
    antigravitySwitchRequestRef.current += 1;
    setScheduledMessageEditor(undefined);
    if (!activeThread) {
      setDraftAntigravityAccountId(target.acpAgentId === "antigravity" ? preparedComposerAntigravityAccount?.id : undefined);
      setNewThreadCoreKind(target.coreKind);
      return;
    }
    const accountOverrides = target.acpAgentId === "antigravity" && preparedComposerAntigravityAccount && preparedComposerAntigravityModel
      ? {
          antigravityAccountId: preparedComposerAntigravityAccount.id,
          antigravityModelId: preparedComposerAntigravityModel,
          ...(preparedComposerAntigravityAccount.loginGeneration
            ? { antigravityLoginGeneration: preparedComposerAntigravityAccount.loginGeneration } : {}),
          ...(preparedComposerAntigravityCatalog?.catalog?.currentThinkingLevel
            ? { antigravityThinkingLevel: preparedComposerAntigravityCatalog.catalog.currentThinkingLevel } : {}),
        }
      : target.acpAgentId === "grok" && defaultUsableGrokAccountId
        ? { grokAccountId: defaultUsableGrokAccountId }
        : undefined;
    const saved = await switchActiveThreadHarness({
      coreKind: target.coreKind,
      ...(target.acpAgentId ? { acpAgentId: target.acpAgentId } : {}),
      runtimeConfig: buildTargetHarnessRuntimeConfig(target.coreKind, target.acpAgentId, accountOverrides),
      requirePreparedTarget: true,
      throwOnError: true,
    });
    if (typeof saved === "boolean") throw new Error(t("composer.harness.saveUnavailable"));
  }

  function readPreparedComposerHarnessCatalog() {
    const eco = window.eco;
    const account = preparedComposerAntigravityAccount;
    const key = preparedComposerAntigravityKey;
    if (!eco?.getCachedAntigravityModels || !account || !key || composerHarnessBlocked ||
      !coreAvailability?.antigravity?.available || antigravityCatalogsRef.current.has(key) ||
      antigravityCacheReadsRef.current.has(key)) return;
    antigravityCacheReadsRef.current.add(key);
    setAntigravityPickerLookupKey(key);
    // Read only a model catalog already stored for this signed-in account; no CLI probe or network.
    void eco.getCachedAntigravityModels(account.id, account.loginGeneration).then((catalog) => {
      if (!catalog || antigravityCatalogsRef.current.has(key)) return;
      const next = new Map(antigravityCatalogsRef.current).set(key, { catalog, loading: false });
      antigravityCatalogsRef.current = next;
      setAntigravityCatalogs(next);
    }).catch(() => {
      // A missing/stale catalog remains visibly unavailable until the user loads it in Antigravity.
    }).finally(() => {
      antigravityCacheReadsRef.current.delete(key);
      setAntigravityPickerLookupKey((current) => current === key ? undefined : current);
    });
  }

  const composerHarnessControl: ComposerHarnessControl = {
    current: currentComposerHarness,
    choices: composerHarnessChoices,
    existingConversation: Boolean(activeThread),
    unavailableReason: composerHarnessBlocked,
    onSelect: changeComposerHarness,
    onOpen: readPreparedComposerHarnessCatalog,
  };
  const composerCompatibleProviderIds = useMemo(() => new Set(composerUsableProviders
    .filter((provider) => provider.enabled && supportsComposerModel(composerCoreKind, provider.id))
    .map((provider) => provider.id)), [composerCoreKind, composerUsableProviders, supportsComposerModel]);

  const renderComposerModelControl = (anchorRef = composerAnchorRef, disabled = false, floatingMenu = false) =>
    composerAntigravity ? (
      <ComposerAcpModelTrigger
        antigravity
        anchorRef={anchorRef}
        panelZIndex={floatingMenu ? 10001 : undefined}
        showTooltip={!floatingMenu}
        harness={composerHarnessControl}
        models={antigravityCatalog?.catalog?.models ?? emptyGrokModels}
        selectedModelId={composerAntigravitySelectedModelId}
        thinking={{
          options: antigravityThinkingCatalog?.catalog?.thinkingLevels ?? [],
          value: composerAntigravityThinkingLevel ??
            antigravityThinkingCatalog?.catalog?.currentThinkingLevel,
          loading: !antigravityCatalogError && Boolean(composerAntigravityAccountId) &&
            (!antigravityThinkingCatalog || antigravityThinkingCatalog.loading),
          onChange: value => void selectComposerAntigravityModel(composerAntigravityModelId ?? antigravityDefaultModelId, value),
        }}
        disabled={disabled || isStarting || isSavingSettings || (!canEditComposerModel && !composerModelReadOnly)}
        readOnly={isSavingSettings || !canEditComposerModel}
        loading={Boolean(composerAntigravityAccountId) && (antigravityCatalog?.loading ?? true)}
        {...(antigravityCatalogError ? { error: antigravityCatalogError } : {})}
        openRequest={modelPickerOpenRequest}
        accounts={antigravityAccounts.map(account => ({ id: account.id, name: account.name, enabled: account.connected, antigravityQuota: account.quota, antigravityLoginGeneration: account.loginGeneration }))}
        selectedAccountId={composerAntigravityAccountId}
        accountReadOnly={Boolean(activeThread) ? !canSwitchActiveThreadHarness : isStarting}
        onAccountChange={(nextAccountId) => {
          if (activeThread) {
            if (nextAccountId && nextAccountId !== composerAntigravityAccountId) {
              void switchActiveThreadHarness({
                coreKind: "acp",
                acpAgentId: "antigravity",
                runtimeConfig: buildTargetHarnessRuntimeConfig("acp", "antigravity", {
                  antigravityAccountId: nextAccountId,
                }),
              });
            }
            return;
          }
          setDraftAntigravityAccountId(nextAccountId);
        }}
        onOpen={() => {
          void window.eco?.listAntigravityAccounts().then(setAntigravityAccounts).catch(caught => setError(errorMessage(caught)));
        }}
        onRefreshModels={() => {
          if (composerAntigravityAccountId) {
            refreshAntigravityModels(composerAntigravityAccountId, antigravityLoginGeneration, undefined, true);
          }
        }}
        onChange={modelId => {
          if (modelId !== composerAntigravityModelId) void selectComposerAntigravityModel(modelId);
        }}
      />
    ) : composerModelAvailability === "acp" ? (
      <ComposerAcpModelTrigger
        anchorRef={anchorRef}
        panelZIndex={floatingMenu ? 10001 : undefined}
        showTooltip={!floatingMenu}
        harness={composerHarnessControl}
        models={grokModels}
        knownModels={knownGrokModels}
        selectedModelId={composerAcpSelectedModelId ?? configuredGrokModelId}
        disabled={disabled || isSavingSettings || (!canEditComposerModel && !composerModelReadOnly)}
        readOnly={isSavingSettings || !canEditComposerModel}
        loading={grokModelsLoading}
        {...(grokModelsError ? { error: formatUserFacingError(grokModelsError, { translate: t }) } : {})}
        openRequest={modelPickerOpenRequest}
        accounts={grokApiKeys}
        accountReadOnly={Boolean(activeThread) ? !canSwitchActiveThreadHarness : isStarting}
        selectedAccountId={grokAccountId}
        onAccountChange={(nextAccountId) => {
          if (!nextAccountId || nextAccountId === grokAccountId) return;
          if (activeThread) {
            void switchActiveThreadHarness({
              coreKind: "acp",
              acpAgentId: "grok",
              runtimeConfig: buildTargetHarnessRuntimeConfig("acp", "grok", {
                grokAccountId: nextAccountId,
              }),
            }).then((saved) => {
              if (saved && typeof saved !== "boolean") {
                refreshGrokModels(nextAccountId, activeThread.id);
              }
            });
            return;
          }
          void selectComposerGrokAccount(nextAccountId);
        }}
        onRefreshModels={() => refreshGrokModels(grokAccountId, grokThreadId, true)}
        onOpen={() => {
          refreshGrokModels(grokAccountId, grokThreadId);
          void window.eco?.listGrokApiKeys().then(setGrokApiKeys).catch((error) => setError(errorMessage(error)));
        }}
        onChange={(modelId) => void selectComposerAcpModel(modelId)}
      />
    ) : (
      <ComposerMainModelPicker
        key={composerCoreKind}
        panelZIndex={floatingMenu ? 10001 : undefined}
        showTooltip={!floatingMenu}
        harness={composerHarnessControl}
        anchorRef={anchorRef}
        model={composerPickerModel && supportsComposerModel(composerCoreKind, composerPickerModel.providerId) ? composerPickerModel : undefined}
        compactLabel
        allowModelRefresh
        allowedCustomProviderIds={composerCompatibleProviderIds}
        openRequest={modelPickerOpenRequest}
        coreKind={composerCoreKind}
        disabled={disabled || isSavingSettings || (!canEditComposerModel && !composerModelReadOnly)}
        readOnly={isSavingSettings || !canEditComposerModel}
        onSelect={selectComposerMainModel}
        onAddProvider={openQuickModelConnection}
        quickConnectLabel={t("quickConnection.add")}
        onEditProvider={(providerId) => openProviderSettings("providers", providerId)}
      />
    );

  const showComposerContextOverlays = !asrSession.active && showLanding && !taskPanelFullscreenOpen;
  const showComposerInputOverlays = queuedFollowUps.length > 0 || activeScheduledMessages.length > 0 || showComposerContextOverlays;
  // Reported by the Feed, which owns the clock: the run is live, its waiting line is not up,
  // and nothing visible has changed for half a second — the gap while the agent writes its
  // next tool call. See `composer-floating-loading.ts`.
  const [composerAgentSilenceVisible, setComposerAgentSilenceVisible] = useState(false);

  const renderComposer = () => (
    <div
      className="codex-composer-wrap"
      style={
        {
          "--composer-input-overlays-height": `${composerInputOverlaysHeight}px`,
        } as CSSProperties
      }
    >

      {composerEditorNotice && <p className="composer-image-notice" role="status">{composerEditorNotice}</p>}
      {!answerRequest && (composerFollowUpMode || activeComposerRewindTarget) && composerContextKey &&
        subagentSendProblem?.contextKey === composerContextKey &&
        <p className="composer-image-notice composer-subagent-send-notice" role="status">{subagentSendProblem.message}</p>}
      <div className="composer-feed-notices">
        {!activeThread?.pendingContextHandoff && composerPromptCacheHint ? (
          <FeedStatusDivider message={composerPromptCacheHint} />
        ) : null}
        {composerRuntimeConfig ? (
          <FullAccessNotice
            bashReviewMode={composerRuntimeConfig.bashReviewMode}
            scopeKey={activeThread?.id ?? `draft:${currentProjectPath}`}
          />
        ) : null}
        {activeThread && threadIdleCacheWarningEligible ? (
          <ThreadIdleCacheWarning
            lastActivityAt={threadIdleCacheWarningActivityAt}
            onStartNewThread={startNewChat}
          />
        ) : null}
      </div>
      <div className="composer-input-stack">
        {showComposerInputOverlays ? (
          <div ref={composerInputOverlaysRef} className="composer-input-overlays">
            {(queuedFollowUps.length > 0 || activeScheduledMessages.length > 0) ? (
              <FollowUpQueuePanel
                variant={taskPanelFullscreenOpen ? "floating" : "default"}
                followUps={queuedFollowUps}
                scheduledMessages={activeScheduledMessages}
                editingFollowUpId={editingFollowUpId}
                queuePaused={Boolean(activeThread?.followUpQueuePaused)}
                threadActive={isLiveFollowUpThreadStatus(activeThread?.status) && !activeThread?.cancelling}
                pauseBusy={followUpQueuePauseBusy}
                cancelBusyId={followUpCancelBusyId}
                moveToTodoBusyId={followUpToTodoBusyId}
                mergeBusy={followUpMergeBusy}
                splitBusyId={followUpSplitBusyId}
                onMoveToTodo={(followUp) => void moveQueuedFollowUpToTodo(followUp)}
                onMerge={(input) => mergeQueuedFollowUps(input)}
                onSplit={(followUp, removeItemId) => void splitQueuedFollowUp(followUp, removeItemId)}
                onMergeSelectingChange={(selecting) => {
                  if (activeThread) void setFollowUpMergeSelecting(activeThread.id, selecting);
                }}
                escalateBusyId={followUpEscalateBusyId}
                allowEscalate={
                  activeThread ? coreSupportsFollowUpEscalate(activeThread.coreKind, activeThread.acpAgentId) : false
                }
                onCancel={(followUp) => void cancelQueuedFollowUp(followUp)}
                onEscalate={(followUp) => void escalateQueuedFollowUp(followUp)}
                onEdit={startEditingFollowUp}
                onReorder={(followUpIds) => void reorderQueuedFollowUps(followUpIds)}
                onTogglePause={(paused) => void toggleFollowUpQueuePaused(paused)}
              />
            ) : null}
            {showComposerContextOverlays ? (
              <div className="composer-context-bar">
                {showLanding ? <>
                  {canOpenAntigravityAgents ? renderComposerAntigravityAgentControl(true) :
                    composerNeedsOrchestration ? renderComposerAgentModelsControl() : null}
                  {renderComposerMcpControl()}
                  {renderComposerIntegrationsControl()}
                  {renderComposerSkillsControl()}
                  <ThreadWorktreeControl
                    key={`new:${currentProjectPath}`}
                    {...(newThreadWorktree ? { selectedWorktree: newThreadWorktree } : {})}
                    {...(draftWorktreeError ? { selectionError: draftWorktreeError } : {})}
                    workspacePath={currentProjectPath}
                    mode={newThreadDevelopmentMode}
                    busy={isStarting}
                    presentation="popover"
                    onModeChange={selectDraftProjectMode}
                    onLocationChange={updateThreadWorkLocation}
                    onOpenWorktreeSettings={() => {
                      setSettingsSection("worktrees");
                      setSettingsOpen(true);
                    }}
                  />
                </> : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {/* The overlay band is shared: a queued follow-up panel or the landing context bar
            already owns it, and stacking the dots under either would just collide. */}
        {composerAgentSilenceVisible && !showComposerInputOverlays && !answerRequest ? <ComposerFloatingLoading /> : null}
        <ComposerDockMorph
          showApproval={showBlockingComposerDockApproval}
          surfaceKey={composerDockSurfaceKey}
          approval={
            showBashApproval && pendingBashApproval ? (
              <BashApprovalPanel
                request={pendingBashApproval}
                queueCount={pendingBashApprovalQueueCount}
                busy={bashApprovalBusy}
                variant="dock"
                onResolve={(resolution) => void resolvePendingBashApproval(resolution)}
                onSkip={() => void resolvePendingBashApproval({ decision: "denied" })}
              />
            ) : showPlanApproval && pendingPlan ? (
              <PlanApprovalPanel
                plan={pendingPlan}
                busy={planActionBusy || isSavingSettings}
                variant="dock"
                dockRef={planModelAnchorRef}
                modelControl={renderComposerModelControl(planModelAnchorRef, planActionBusy)}
                {...(planFailureMessage && { failureMessage: planFailureMessage })}
                onApprove={() => void approvePendingPlan()}
                multiAgentsConfigs={multiAgents.snapshot.configs}
                multiAgentsLoadError={multiAgents.error}
                onApproveMultiAgents={(configId, additionalMessage) => void approvePendingPlanWithTarget({ kind: "multi_agents", configId, ...(additionalMessage ? { additionalMessage } : {}) })}
                onConfigureMultiAgents={() => { setSettingsSection("multiAgents"); setSettingsOpen(true); }}
                onStartNewSession={() => void startNewChatWithPlan(pendingPlan)}
                onNavigateExecution={(threadId) => void navigatePlanConversation(threadId)}
                onReviewCode={() => void reviewPendingPlanCode()}
                onScheduleExecution={() => {
                  setScheduledMessageEditor({
                    threadId: pendingPlan.threadId,
                    planPrompt: pendingPlan.plan,
                    planApproval: { expectedHistoryRevision: displayProjection?.historyRevision ?? 0 },
                  });
                }}
                onApproveWithSubagent={(agentKey, additionalMessage) =>
                  void approvePendingPlanWithSubagent(agentKey, additionalMessage)
                }
                delegationAgents={planDelegationAgents}
                additionalMessage={planDelegationMessagesByThread[pendingPlan.threadId] ?? ""}
                onAdditionalMessageChange={(value) =>
                  setPlanDelegationMessagesByThread((current) => ({
                    ...current,
                    [pendingPlan.threadId]: value,
                  }))
                }
                onDismiss={() => void dismissPendingPlan()}
                onOpenInPanel={openPlanTaskDrawer}
              />
            ) : showBlockingComposerDockApproval && pendingClarification ? (
              <ClarificationPanel
                key={`${pendingClarification.threadId}:${pendingClarification.toolUseId}`}
                request={pendingClarification}
                busy={clarificationBusy}
                variant="dock"
                onSubmit={submitClarificationAnswers}
                onDismiss={() => void dismissPendingClarification()}
              />
            ) : null
          }
          composer={
            asrSession.active ? (
              <ComposerSurface ref={composerAnchorRef} compact={composerCompact} iconOnly={composerIconOnly} voiceRecording>
                <AsrVoiceComposer session={asrSession} />
              </ComposerSurface>
            ) : (
              <ComposerSurface ref={composerAnchorRef} compact={composerCompact} iconOnly={composerIconOnly}
                onDragOver={handleComposerDragOver}
                onDrop={handleComposerDrop}
              >
                {composerReferencesMenu.open ? <ComposerReferencesMenu
                  anchorRef={composerAnchorRef}
                  items={composerReferencesMenu.items}
                  activeIndex={composerReferencesMenu.activeIndex}
                  loading={composerReferencesMenu.loading}
                  error={composerReferencesMenu.error}
                  hasMore={composerReferencesMenu.hasMore}
                  selectedKind={composerReferencesMenu.selectedKind}
                  onSelectedKindChange={composerReferencesMenu.setSelectedKind}
                  onActiveIndexChange={composerReferencesMenu.setActiveIndex}
                  onSelect={composerReferencesMenu.select}
                  onClose={composerReferencesMenu.close}
                /> : null}
                <ComposerSkillsSlashMenu
                  open={composerSkillPopoverOpen && !composerReferencesMenu.open}
                  query={composerSkillSlash?.query ?? ""}
                  skills={slashPickerSkills}
                  matches={composerSkillMatches}
                  acpCommands={composerAcpCommandMatches}
                  activeIndex={composerSkillActiveIndex}
                  anchorRef={composerAnchorRef}
                  onActiveIndexChange={setComposerSkillActiveIndex}
                  onSelect={selectComposerSkill}
                  onSelectAcpCommand={selectComposerAcpCommand}
                  onClose={() => syncComposerCursor()}
                />
                <div className="composer-primary">
                  {answerRequest ? (
                    <ComposerClarification
                      request={answerRequest}
                      index={clarificationComposer.index}
                      text={clarificationComposer.text}
                      busy={composerActionBusy}
                      onPage={clarificationComposer.setIndex}
                      onSelect={(text) => {
                        setComposerEditorText(text);
                        window.requestAnimationFrame(() => {
                          if (composerEditorKeyRef.current !== composerEditorKey || composerEditorTextRef.current !== text) return;
                          composerRef.current?.focus();
                          composerRef.current?.setCursor(text.length);
                          setComposerCursor(text.length);
                        });
                      }}
                      onDismiss={() => void dismissPendingClarification()}
                    />
                  ) : null}
                  <ComposerAttachmentStrip
                    key={composerEditorKey}
                    attachments={composerEditorImages}
                    removeDisabled={Boolean(answerRequest && clarificationBusy)}
                    onRemove={removeComposerAttachment}
                  />
                  <ComposerSkillsInput
                    key={composerEditorKey}
                    ref={composerRef}
                    referencePopup={composerReferencesMenu.open ? { activeIndex: composerReferencesMenu.items.length ? composerReferencesMenu.activeIndex : -1 } : undefined}
                    value={composerEditorText}
                    onChange={(next) => {
                      setComposerEditorText(next);
                      if (next && activeThread?.id && !acceptingComposerPredictionRef.current) {
                        dismissComposerPrediction(activeThread.id);
                      }
                      if (composerRoutePopoverOpen) {
                        setComposerRoutePopoverOpen(false);
                      }
                    }}
                    skillsByName={composerSkillsByName}
                    onCursorChange={setComposerCursor}
                    onKeyDown={handleComposerKeyDown}
                    maxHeight={COMPOSER_TEXTAREA_MAX_HEIGHT}
                    onPaste={handleComposerPaste}
                    onPasteImageFiles={(files) => void addComposerImageFiles(files)}
                    placeholder={composerPlaceholder}
                    prediction={activeComposerPrediction}
                    onAcceptPrediction={acceptComposerPrediction}
                    runningStartedAt={taskPanelFullscreenOpen && activeThread?.status === "running" && !showComposerDockApproval
                      ? displayProjection?.attempts.find((attempt) => attempt.status === "running")?.startedAt
                      : undefined}
                    disabled={composerDisabled}
                  />
                  <div className="composer-footer">
                    <div className="composer-footer-row composer-footer-config-row">
                      {answerRequest ? (
                        <button type="button" className="composer-plus-trigger"
                          disabled={composerActionBusy}
                          onClick={() => composerImageInputRef.current?.click()}
                          title={t("composer.plus.image")} aria-label={t("composer.plus.image")}>
                          <ImagePlus size={18} strokeWidth={ICON_STROKE} aria-hidden />
                        </button>
                      ) : <>
                      <ComposerPlusMenu
                        buttonRef={composerPlusButtonRef}
                        anchorRef={composerAnchorRef}
                        open={composerPlusMenuOpen}
                        panelActive={composerPlusMenuOpen || composerRoutePopoverOpen || composerSubagentsOrigin === "plus" ||
                          scheduledMessageEditorOnComposer || (!showLanding && antigravityAgentsOpen)}
                        focusSubagents={composerPlusReturnToSubagents}
                        sessionMode={
                          composerAntigravity
                            ? composerRuntimeConfig?.sessionMode === "plan"
                              ? "plan"
                              : "agent"
                            : composerRuntimeConfig?.sessionMode ?? "agent"
                        }
                        canEditMode={canEditComposerConfig}
                        showAskMode={!composerAntigravity}
                        canOpenRoute={canOpenComposerRoute}
                        showRoute={composerShowsRoute}
                        saving={isSavingSettings}
                        onSelectMode={(mode) => void selectComposerSessionMode(mode)}
                        onPickImage={() => composerImageInputRef.current?.click()}
                        onAddScheduledMessage={
                          canOpenComposerScheduledMessage({
                            hasEcoBridge: Boolean(window.eco),
                            contextKey: composerContextKey,
                            hasActiveThread: Boolean(activeThread),
                            projectPath: currentProjectPath,
                          })
                            ? openComposerScheduledMessage
                            : undefined
                        }
                        newConversation={!activeThread}
                        onOpenRoute={() => {
                          openComposerRoutePopover();
                        }}
                        onOpenSubagents={(!showLanding && canOpenAntigravityAgents) ? () => setAntigravityAgentsPanelOpen(true)
                          : composerNeedsOrchestration ? () => openComposerSubagents("plus") : undefined}
                        onOpenChange={(open) => {
                          setAntigravityAgentsOpenAt(undefined);
                          setComposerPlusMenuOpen(open);
                          setComposerPlusReturnToSubagents(false);
                          setComposerRoutePopoverOpen(false);
                          setComposerSubagentsOrigin(undefined);
                          setScheduledMessageEditor(undefined);
                        }}
                      />
                      {composerRuntimeConfig &&
                      (composerRuntimeConfig.sessionMode === "plan" ||
                        (!composerAntigravity && composerRuntimeConfig.sessionMode === "ask")) ? (
                        <ComposerSessionModeTag
                          mode={composerRuntimeConfig.sessionMode}
                          {...(canEditComposerConfig && !isSavingSettings
                            ? {
                                onClose: () => {
                                  void selectComposerSessionMode("agent");
                                },
                              }
                            : {})}
                        />
                      ) : null}
                      {composerRuntimeConfig && !taskPanelFullscreenOpen ? (
                        <ComposerBashReviewToggle
                          bashReviewMode={composerRuntimeConfig.bashReviewMode}
                          canEdit={canEditBashReviewMode}
                          saving={isSavingSettings}
                          onToggle={(mode) => void toggleComposerBashReviewMode(mode)}
                        />
                      ) : null}
                      </>}
                    </div>
                    <div className="composer-footer-spacer" aria-hidden />
                    {!answerRequest ? renderComposerRouteControl() : null}
                    {!answerRequest ? renderComposerSubagentsControl() : null}
                    {!answerRequest && !showLanding && canOpenAntigravityAgents ? renderComposerAntigravityAgentControl(false) : null}
                    <input
                      ref={composerImageInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="composer-image-file-input"
                      tabIndex={-1}
                      aria-hidden
                      onChange={(event) => {
                        const files = event.target.files;
                        if (files && files.length > 0) {
                          void addComposerImageFiles(files);
                        }
                        event.target.value = "";
                      }}
                    />
                    <div className="composer-footer-actions">
                      {!answerRequest && !taskPanelFullscreenOpen ? <ComposerThreadUsagePills
                        accountQuota={
                          composerUsesCodexAccount ? (
                            <CodexQuotaReminder
                              key={activeThread?.id ?? "draft"}
                              variant="composer"
                              accountId={composerPickerModel?.providerId === "openai" ? composerPickerModel.accountId : undefined}
                              threads={activeThread ? [activeThread] : []}
                            />
                          ) : composerAntigravity && composerAntigravityAccountId &&
                              (antigravityAccountsLoaded || Boolean(activeThread?.runtimeConfig?.antigravityLoginGeneration ?? antigravityLoginGeneration)) ? (
                            <AntigravityQuotaControl
                              key={JSON.stringify([composerAntigravityAccountId, activeThread?.runtimeConfig?.antigravityLoginGeneration ?? antigravityLoginGeneration])}
                              accountId={composerAntigravityAccountId}
                              loginGeneration={activeThread?.runtimeConfig?.antigravityLoginGeneration ?? antigravityLoginGeneration}
                              accountName={antigravityAccounts.find(account => account.id === composerAntigravityAccountId)?.name}
                              model={composerAntigravitySelectedModelId ? (
                                antigravityCatalog?.catalog?.models.find(model => model.id === composerAntigravitySelectedModelId) ??
                                  { id: composerAntigravitySelectedModelId }
                              ) : undefined}
                              initialQuota={(() => {
                                const account = antigravityAccounts.find(item => item.id === composerAntigravityAccountId);
                                const targetGeneration = activeThread?.runtimeConfig?.antigravityLoginGeneration ?? antigravityLoginGeneration;
                                if (!account?.quota) return undefined;
                                if (targetGeneration && account.loginGeneration && account.loginGeneration !== targetGeneration) return undefined;
                                return account.quota;
                              })()}
                            />
                          ) : composerUsesGrok && grokAccountId ? (() => {
                            const account = grokApiKeys.find(item => item.id === grokAccountId);
                            const canAutoQuery = Boolean(
                              account?.enabled && account.oauthExpiresAt !== undefined && account.oauthExpiresAt > 0,
                            );
                            return (
                              <GrokQuotaControl
                                key={grokAccountId}
                                accountId={grokAccountId}
                                accountName={account?.name}
                                initialQuota={account?.quota}
                                canAutoQuery={canAutoQuery}
                              />
                            );
                          })() : null
                        }
                        {...(activeThread && {
                          threadId: activeThread.id,
                          threadStatus: activeThread.status,
                        })}
                        {...(threadUsageSummary && { usageSummary: threadUsageSummary })}
                        showBilling={workflowSettings.showBilling !== false}
                        {...(activeThread?.hostUiFeatures && {
                          hostUiFeatures: activeThread.hostUiFeatures,
                        })}
                        contextCompactionInFlight={contextCompactionInFlight}
                        autoCompactSuspended={autoCompactSuspended}
                        promptCacheInvalidated={promptCacheInvalidated}
                        agentDisplayNames={activeRuntimeAgentDisplayNames}
                        agentThemes={activeRuntimeAgentThemes}
                        agentModelLabels={agentModelLabels}
                      /> : null}
                      {!answerRequest && !taskPanelFullscreenOpen && renderCodexQuotaPool(true)}
                      {!answerRequest && (taskPanelFullscreenOpen ? (
                        <ComposerFloatingSettings>
                          {renderComposerModelControl(composerAnchorRef, false, true)}
                          {composerRuntimeConfig ? (
                            <ComposerBashReviewToggle
                              variant="menu"
                              bashReviewMode={composerRuntimeConfig.bashReviewMode}
                              canEdit={canEditBashReviewMode}
                              saving={isSavingSettings}
                              onToggle={(mode) => void toggleComposerBashReviewMode(mode)}
                            />
                          ) : null}
                        </ComposerFloatingSettings>
                      ) : renderComposerModelControl())}
                      {!answerRequest && asrComposerConfigured ? (
                        <AsrMicButton session={asrSession} disabled={composerDisabled} />
                      ) : null}
                      <button
                        type="button"
                        className={composerActionClassName}
                        onClick={() => {
                          if (composerActionMode === "answer") {
                            advanceComposerAnswer();
                            return;
                          }
                          if (composerActionMode === "stop") {
                            void requestStopThread();
                            return;
                          }
                          if (composerActionMode === "continue" && composerContinueTarget) {
                            void continueInterruptedCodexTurn(composerContinueTarget);
                            return;
                          }
                          void sendComposerMessage();
                        }}
                        disabled={composerActionDisabled}
                        title={composerActionLabel}
                        aria-label={composerActionLabel}
                      >
                        {composerActionBusy ? (
                          <LoaderCircle
                            size={COMPOSER_SEND_ICON_PX}
                            strokeWidth={ICON_STROKE}
                            className="spinning"
                          />
                        ) : composerActionMode === "stop" ? (
                          <Square size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} />
                        ) : composerActionMode === "continue" ? (
                          <Play size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} />
                        ) : composerActionMode === "answer" && !clarificationComposer.last ? (
                          <ChevronRight size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} />
                        ) : composerActionMode === "queue" ? (
                          // Steer = 立即注入当前回合，与“发送”同义，复用发送图标；排队用折线入队图标。
                          composerFollowUpDeliveryMode === "steer" ? (
                            <ArrowUp size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} />
                          ) : (
                            <CornerDownRight size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} />
                          )
                        ) : (
                          <ArrowUp size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} />
                        )}
                      </button>
                    </div>
                  </div>
                  {!answerRequest && !composerFollowUpMode && isRetiredSubagentPreset(activeThread?.runtimeConfig) && (
                    <p className="composer-hint" role="status">{t("composer.route.subagentPresetRetired")}</p>
                  )}
                  {!answerRequest && !composerFollowUpMode && grokModelHintIssue && (
                    <p className="composer-hint" role="status">{grokModelHintIssue}</p>
                  )}
                  {!answerRequest &&
                  !composerRoutesReady &&
                  !composerFollowUpMode &&
                  composerModelAvailability !== "no-orchestration" && (
                    <p className="composer-hint">
                      {composerModelAvailability === "no-provider" ? (
                        <>
                          {t("composer.hint.noProviderPrefix")}{" "}
                          <button type="button" className="link-button" onClick={() => openProviderSettings()}>
                            {t("settings.providers")}
                          </button>{" "}
                          {t("composer.hint.noProviderSuffix")}
                        </>
                      ) : (
                        <>
                          {t("composer.hint.fixOrchestrationPrefix")}{" "}
                          <button
                            type="button"
                            className="link-button"
                            disabled={!canOpenComposerRoute}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              openComposerRoutePopover();
                            }}
                          >
                            {t("composer.hint.fixOrchestrationAction")}
                          </button>
                          {primaryOrchestrationIssue
                            ? t(orchestrationIssueDetailKey(primaryOrchestrationIssue), {
                                name:
                                  primaryOrchestrationIssue.mainAgentConfigName ||
                                  t("composer.route.mainAgent"),
                                orchestration:
                                  primaryOrchestrationIssue.orchestrationName ||
                                  t("composer.route.subagentOrchestration"),
                                agent: primaryOrchestrationIssue.agentKey
                                  ? t(`agent.role.${primaryOrchestrationIssue.agentKey}`, {
                                      defaultValue: primaryOrchestrationIssue.agentKey,
                                    })
                                  : "",
                                provider: primaryOrchestrationIssue.providerName,
                              })
                            : null}
                        </>
                      )}
                    </p>
                  )}
                </div>
              </ComposerSurface>
            )
          }
        />
      </div>
    </div>
  );

  const { bindings: keyboardBindings } = useKeyboardShortcuts();

  const isMacWindowChrome = window.eco?.platform === "darwin";

  // Electron: sibling `no-drag` cannot punch another element's drag region.
  // Keep controls inside a dedicated drag root, and leave a chrome gap in the sidebar.
  // Windows uses WCO (titleBarOverlay); macOS uses hiddenInset; Linux keeps a native frame.
  const renderWindowSidebarToolbar = () => (
    <div className={isMacWindowChrome ? "macos-window-chrome-root" : "window-sidebar-chrome-root"}>
      <div className={isMacWindowChrome ? "macos-window-toolbar" : "window-sidebar-toolbar"}>
        <button
          type="button"
          className="codex-main-toolbar-button"
          onClick={() => setSidebarOpen((current) => !current)}
          title={sidebarOpen ? t("app.sidebarCollapse") : t("app.sidebarOpen")}
          aria-label={sidebarOpen ? t("app.sidebarCollapse") : t("app.sidebarOpen")}
          aria-expanded={sidebarOpen}
          aria-controls="primary-sidebar"
        >
          <PanelLeft size={15} aria-hidden />
        </button>
        {!sidebarOpen ? (
          <>
            <button
              type="button"
              className={
                sidebarSearchOpen ? "codex-main-toolbar-button is-active" : "codex-main-toolbar-button"
              }
              onClick={() => setSidebarSearchOpen((current) => !current)}
              title={t("nav.search")}
              aria-label={t("nav.search")}
              aria-expanded={sidebarSearchOpen}
              aria-haspopup="dialog"
            >
              <Search size={15} aria-hidden />
            </button>
            {activeThread ? (
              <button
                type="button"
                className="codex-main-toolbar-button is-narrow-new-thread"
                onClick={startNewChat}
                title={t("nav.newThread")}
                aria-label={t("nav.newThread")}
              >
                <MessageCirclePlus size={15} aria-hidden />
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );

  const renderSidebarShortcut = (id: string) => {
    const key = keyboardBindings[id]?.[0];
    return key ? (
      <kbd className="sidebar-shortcut-hint" aria-hidden="true">
        {formatAccelerator(key, window.eco?.platform ?? "darwin")}
      </kbd>
    ) : null;
  };

  const sidebarToolActions: Record<SidebarToolId, () => void> = {
    "new-chat": startNewChat,
    "open-folder": openWorkspace,
    "open-scheduling": () => setSchedulingOpen(true),
    "open-todos": openProjectTodos,
    "open-file-shares": () => showShares(),
    "open-image-library": () => setImageLibraryOpen(true),
    "open-codex-quota-pool": () => setCodexQuotaPoolOpen(true),
  };

  const renderSidebarTool = ({ id }: { id: SidebarToolId }) => {
    const { label, icon } = sidebarTools[id];
    const opensProject = id === "open-folder";
    const openingProject = opensProject && isOpening;
    const Icon = openingProject ? LoaderCircle : icon;
    return (
      <button
        key={id}
        type="button"
        className={id === "new-chat" ? "sidebar-action" : "sidebar-action muted"}
        aria-haspopup={id === "new-chat" || opensProject ? undefined : "dialog"}
        onClick={sidebarToolActions[id]}
        disabled={openingProject}
        onDragOver={opensProject ? handleOpenProjectRowDragOver : undefined}
        onDrop={opensProject ? handleOpenProjectRowDrop : undefined}
      >
        <Icon size={ICON_SIZE.md} strokeWidth={ICON_STROKE} className={openingProject ? "spinning" : undefined} aria-hidden />
        {t(openingProject ? "nav.opening" : label)}
        {renderSidebarShortcut(id)}
      </button>
    );
  };

  const renderCodexQuotaPool = (suggestion = false) => {
    if (suggestion ? codexQuotaPoolOpen : !codexQuotaPoolOpen) return null;
    const thread = moriOpen ? undefined : activeThread;
    const policy = resolveQuotaPoolSwitchPolicy({
      moriOpen,
      activeThread: thread,
      composerCoreKind,
      composerAntigravity,
      composerAntigravityAccountId,
      composerGrokAccountId: grokAccountId,
      composerCodexModel: composerPickerModel,
      canEditComposerConfig,
      canEditComposerModel,
      isStarting,
      isSavingSettings,
      coreAvailability,
    });

    const modelId = composerAntigravitySelectedModelId ?? antigravityDefaultModelId;
    const antigravityModel = composerAntigravity && modelId
      ? antigravityCatalog?.catalog?.models.find(model => model.id === modelId) ?? { id: modelId, displayName: modelId }
      : undefined;
    const provider = policy.currentHarness;
    if (suggestion && (!provider || policy.blockedByTab[provider] || !quotaPools[provider].ids.length ||
      (provider === "antigravity" && !antigravityModel) ||
      (provider === "codex" && !composerUsesCodexAccount))) {
      return null;
    }

    const formatBlockReason = (reason: QuotaPoolBlockReason | undefined): string | undefined => {
      if (!reason) return undefined;
      switch (reason.kind) {
        case "moriOpen":
          return t("codexQuotaPool.moriOpen");
        case "conversationBusy":
          return t("codexQuotaPool.conversationBusy");
        case "codexNonLoginThread":
          return t("codexQuotaPool.codexNonLoginThread");
        case "antigravityExistingThread":
          return t("codexQuotaPool.antigravityExistingThread");
        case "differentHarness":
          return t("codexQuotaPool.differentHarness", { harness: reason.currentHarnessLabel });
        case "unsupportedThreadHarness":
          return t("codexQuotaPool.unsupportedThreadHarness", { harness: reason.currentHarnessLabel });
        case "harnessUnavailable":
          return reason.detail
            ? t("codexQuotaPool.harnessUnavailableDetail", {
                provider: quotaPoolProviderLabel(reason.provider),
                detail: reason.detail,
              })
            : t("codexQuotaPool.harnessUnavailable", {
                provider: quotaPoolProviderLabel(reason.provider),
              });
      }
    };

    const switchBlockedByTab: Record<QuotaPoolProvider, string | undefined> = {
      codex: formatBlockReason(policy.blockedByTab.codex),
      antigravity: formatBlockReason(policy.blockedByTab.antigravity),
      grok: formatBlockReason(policy.blockedByTab.grok),
    };

    const resolveDraftCodexBaseModel = async (): Promise<ModelRef> => {
      const codexProjectSelection = projectModelSettings
        ? resolveHarnessOrchestrationSelection("codex", settings, projectModelSettings)
        : undefined;
      const codexGlobalSelection = globalSelectionForHarness(workflowSettings, "codex");
      const candidates = [
        composerCoreKind === "codex" ? composerPickerModel : undefined,
        composerCoreKind === "codex" ? composerRuntimeConfig?.orchestrationSelection?.mainModel : undefined,
        composerCoreKind === "codex"
          ? composerRuntimeConfig?.resolvedOrchestrationSnapshot?.mainAgent.modelRef
          : undefined,
        codexProjectSelection?.mainModel,
        codexGlobalSelection?.mainModel,
      ];
      const existingOpenAI = candidates.find(
        (candidate): candidate is ModelRef => candidate?.providerId === "openai",
      );
      if (existingOpenAI) return existingOpenAI;

      const eco = window.eco;
      if (!eco?.getCodexModelCatalog) throw new Error(t("codexQuotaPool.noCodexModels"));
      let catalog = await eco.getCodexModelCatalog();
      let visible = catalog.models.filter((entry) => !entry.hidden);
      if (!visible.length && catalog.status.fetchedAt === undefined && eco.refreshCodexModelCatalog) {
        catalog = await eco.refreshCodexModelCatalog();
        visible = catalog.models.filter((entry) => !entry.hidden);
      }
      const chosen = visible[0];
      if (!chosen) throw new Error(t("codexQuotaPool.noCodexModels"));
      const validEfforts = new Set<NonNullable<ModelRef["thinkingEffort"]>>([
        "off",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
      ]);
      const candidateEffort =
        chosen.defaultReasoningEffort && chosen.reasoningEfforts.includes(chosen.defaultReasoningEffort)
          ? chosen.defaultReasoningEffort
          : chosen.reasoningEfforts[0];
      const thinkingEffort =
        candidateEffort && validEfforts.has(candidateEffort as NonNullable<ModelRef["thinkingEffort"]>)
          ? (candidateEffort as NonNullable<ModelRef["thinkingEffort"]>)
          : undefined;
      return {
        providerId: "openai",
        modelId: chosen.modelId,
        serviceTier: "default",
        ...(thinkingEffort ? { thinkingEffort } : {}),
      };
    };

    const switchQuotaPoolAccount = async (provider: QuotaPoolProvider, accountId: string) => {
      const blocked = switchBlockedByTab[provider];
      if (blocked) {
        throw new Error(blocked);
      }

      if (provider === "codex") {
        if (thread && thread.coreKind === "codex" && isCodexAuthThread(thread)) {
          const config = thread.runtimeConfig;
          const snapshot = config?.resolvedOrchestrationSnapshot;
          const selection = config?.orchestrationSelection ?? snapshot?.selection;
          const model =
            selection?.mainModel ??
            snapshot?.mainAgent.modelRef ??
            settings.mainAgentConfigs.find((agent) => agent.id === selection?.mainAgentConfigId)?.modelRef;
          if (!config || !selection || !model || model.providerId !== "openai") {
            throw new Error(t("codexSwitch.failed"));
          }
          const override = resolveMainAgentModelOverrideForProvider(model.providerId, config.mainAgentModelOverride);
          const saved = await persistComposerRuntimeConfig(
            {
              ...config,
              orchestrationSelection: { ...selection, mainModel: withCodexLoginAccount(model, accountId) },
              ...(override?.serviceTier === "ultrafast"
                ? { mainAgentModelOverride: { ...override, serviceTier: "default" } }
                : {}),
            },
            { pendingPlanModel: true, throwOnError: true },
          );
          if (typeof saved === "boolean" || codexAccountIdForThread(saved) !== accountId) {
            throw new Error(t("codexSwitch.failed"));
          }
          return;
        }

        // Unstarted conversation: switch harness to Codex (if needed) and set Codex Login account.
        const baseModel = await resolveDraftCodexBaseModel();
        const nextMainModel = withCodexLoginAccount(baseModel, accountId);
        const codexProjectSelection = projectModelSettings
          ? resolveHarnessOrchestrationSelection("codex", settings, projectModelSettings)
          : undefined;
        const codexGlobalSelection = globalSelectionForHarness(workflowSettings, "codex");
        const baseSelection: OrchestrationSelection =
          (composerCoreKind === "codex" ? composerRuntimeConfig?.orchestrationSelection : undefined) ??
          codexProjectSelection ??
          codexGlobalSelection ??
          emptyOrchestrationSelection();
        const requestedSelection: OrchestrationSelection = {
          mainModel: nextMainModel,
          mainPrompt: baseSelection.mainPrompt,
          subagents: baseSelection.subagents,
        };
        const nextSelection = pruneThreadRuntimeConfigReferences(settings, {
          ...(composerCoreKind === "codex" && composerRuntimeConfig
            ? composerRuntimeConfig
            : buildAcpThreadRuntimeConfig()),
          orchestrationSelection: requestedSelection,
        }).orchestrationSelection!;
        const materialized = materializeThreadOrchestrationSnapshot(settings, nextSelection);
        const snapshot = materialized.resolvedOrchestrationSnapshot!;
        const availableMcpServerKeys = listEnabledGlobalMcpServerKeys(mcpSettings.servers);
        const projectMcpServersEnabled =
          projectMcpSettings?.workspacePath === currentProjectPath
            ? projectMcpSettings?.enabledByServer
            : undefined;
        const projectIntegrationsEnabled =
          projectIntegrationsSettings && projectIntegrationsSettings.workspacePath === currentProjectPath
            ? projectIntegrationsSettings.enabled
            : workflowSettings.integrationsEnabled;
        const baseDraftConfig =
          (composerCoreKind === "codex" ? composerRuntimeConfig : undefined) ??
          buildThreadRuntimeConfigFromDefaults({
            settings,
            workflowDefaults: {
              ...workflowSettings,
              sessionMode: "agent",
              ...(projectMcpServersEnabled && Object.keys(projectMcpServersEnabled).length > 0
                ? { mcpServersEnabled: projectMcpServersEnabled }
                : workflowSettings.mcpServersEnabled
                  ? { mcpServersEnabled: workflowSettings.mcpServersEnabled }
                  : {}),
              ...(projectIntegrationsEnabled ? { integrationsEnabled: projectIntegrationsEnabled } : {}),
            },
            orchestrationSelection: nextSelection,
            mcpServers: mcpSettings.servers,
          });
        const existingOverride =
          composerCoreKind === "codex" &&
          baseDraftConfig.orchestrationSelection?.mainModel?.providerId === "openai"
            ? resolveMainAgentModelOverrideForProvider("openai", baseDraftConfig.mainAgentModelOverride)
            : undefined;
        const { mainAgentModelOverride: _removedOverride, ...restDraftConfig } = baseDraftConfig;
        const nextConfig: ThreadRuntimeConfig = {
          ...restDraftConfig,
          ...(existingOverride
            ? {
                mainAgentModelOverride:
                  existingOverride.serviceTier === "ultrafast"
                    ? { ...existingOverride, serviceTier: "default" }
                    : existingOverride,
              }
            : {}),
          ...materialized,
          subagentEnabled: deriveSubagentEnabledFromSnapshot(snapshot, baseDraftConfig.subagentEnabled),
          ...(availableMcpServerKeys.length > 0
            ? {
                mcpServersEnabled: deriveMcpServersEnabled(availableMcpServerKeys, {
                  ...(baseDraftConfig.mcpServersEnabled ? { existing: baseDraftConfig.mcpServersEnabled } : {}),
                  ...(projectMcpServersEnabled && Object.keys(projectMcpServersEnabled).length > 0
                    ? { remembered: projectMcpServersEnabled }
                    : workflowSettings.mcpServersEnabled
                      ? { remembered: workflowSettings.mcpServersEnabled }
                      : {}),
                }),
              }
            : {}),
        };
        assertCodexLoginSubagentPolicy({
          coreKind: "codex",
          snapshot,
          routes: runtimeRoleRoutesFromOrchestrationSnapshot(snapshot, nextConfig.mainAgentModelOverride),
          isCodexLoginProvider: (providerId) => isCodexLoginProvider(providerId, settings.providers),
        });
        if (thread) {
          const saved = await switchActiveThreadHarness({
            coreKind: "codex",
            runtimeConfig: nextConfig,
            throwOnError: true,
          });
          if (typeof saved === "boolean" || saved.coreKind !== "codex") {
            throw new Error(t("codexSwitch.failed"));
          }
          return;
        }
        if (composerCoreKind !== "codex") {
          pendingDraftRuntimeConfigRef.current = {
            scope: JSON.stringify([currentProjectPath, "codex"]),
            config: nextConfig,
          };
        } else {
          setComposerRuntimeConfig(nextConfig);
        }
        setDraftAntigravityAccountId(undefined);
        setNewThreadCoreKind("codex");
        await saveProjectOrchestrationSettings({ coreKind: "codex", orchestrationSelection: nextSelection });
        return;
      }

      if (provider === "antigravity") {
        if (window.eco?.listAntigravityAccounts) {
          const accounts = await window.eco.listAntigravityAccounts();
          setAntigravityAccounts(accounts);
        }
        if (thread) {
          const saved = await switchActiveThreadHarness({
            coreKind: "acp",
            acpAgentId: "antigravity",
            runtimeConfig: buildTargetHarnessRuntimeConfig("acp", "antigravity", {
              antigravityAccountId: accountId,
            }),
            throwOnError: true,
          });
          if (typeof saved === "boolean" || saved.acpAgentId !== "antigravity") {
            throw new Error(t("codexSwitch.failed"));
          }
          return;
        }
        setDraftAntigravityAccountId(accountId);
        setNewThreadCoreKind("acp");
        return;
      }

      // provider === "grok"
      if (window.eco?.listGrokApiKeys && !grokApiKeys.some((item) => item.id === accountId)) {
        const keys = await window.eco.listGrokApiKeys();
        setGrokApiKeys(keys);
      }
      if (thread) {
        const saved = await switchActiveThreadHarness({
          coreKind: "acp",
          acpAgentId: "grok",
          runtimeConfig: buildTargetHarnessRuntimeConfig("acp", "grok", {
            grokAccountId: accountId,
          }),
          throwOnError: true,
        });
        if (typeof saved === "boolean" || saved.coreKind !== "acp" || saved.acpAgentId === "antigravity") {
          throw new Error(t("codexSwitch.failed"));
        }
        refreshGrokModels(accountId, thread.id);
        return;
      }

      const baseAcpConfig =
        composerCoreKind === "acp" && composerRuntimeConfig
          ? composerRuntimeConfig
          : buildAcpThreadRuntimeConfig({
              ...(draftGrokModelId ? { grokModelId: draftGrokModelId } : {}),
              sessionMode: "agent",
              bashReviewMode: normalizeBashReviewMode(workflowSettings.defaultBashReviewMode),
              ...(workflowSettings.defaultAuxiliaryModel
                ? { auxiliaryModel: workflowSettings.defaultAuxiliaryModel }
                : {}),
              ...(workflowSettings.defaultApprovalModel
                ? { approvalModel: workflowSettings.defaultApprovalModel }
                : {}),
              ...(workflowSettings.defaultVisionModel ? { visionModel: workflowSettings.defaultVisionModel } : {}),
            });
      const { grokAccountId: _previous, ...restAcpConfig } = baseAcpConfig;
      const nextAcpConfig: ThreadRuntimeConfig = { ...restAcpConfig, grokAccountId: accountId };
      if (composerCoreKind !== "acp") {
        pendingDraftRuntimeConfigRef.current = {
          scope: JSON.stringify([currentProjectPath, "acp"]),
          config: nextAcpConfig,
        };
      } else {
        setComposerRuntimeConfig(nextAcpConfig);
      }
      setDraftAntigravityAccountId(undefined);
      setNewThreadCoreKind("acp");
      refreshGrokModels(accountId, undefined);
    };

    if (suggestion && provider) {
      return (
        <Suspense fallback={null}>
          <LazyComposerQuotaSuggestion
            key={provider === "grok" ? grokAccountRevision : provider === "antigravity"
              ? JSON.stringify(antigravityAccounts.map(a => [a.id, a.connected, a.loginGeneration]))
              : provider}
            pools={quotaPools}
            provider={provider}
            currentId={policy.currentAccountByTab[provider]}
            existingThread={Boolean(thread)}
            antigravityModel={antigravityModel}
            onSwitch={switchQuotaPoolAccount}
            onError={setError}
          />
        </Suspense>
      );
    }
    return (
      <SuspensePanel>
        <LazyCodexQuotaPoolDialog
          antigravityModel={antigravityModel}
          initialTab={policy.initialTab}
          currentHarness={policy.currentHarness}
          canSwitchHarness={policy.canSwitchHarness}
          currentAccountByTab={policy.currentAccountByTab}
          switchBlockedByTab={switchBlockedByTab}
          onClose={() => setCodexQuotaPoolOpen(false)}
          onSwitch={switchQuotaPoolAccount}
        />
      </SuspensePanel>
    );
  };

  async function configureFirstRun(route:FirstRunRoute){
    const api=window.eco!;
    if(!await validateFirstRunRoute(route))throw new Error(t("firstRun.unavailable"));
    if(route.harness==="recommended")throw Error(t("firstRun.unavailable"));
    const latest=await api.getWorkflowSettings();
    const coreKind=route.harness==="grok"||route.harness==="antigravity"?"acp":route.harness;
    const next:WorkflowSettingsSnapshot={...latest,defaultCoreKind:coreKind};
    if(route.harness==="grok"||route.harness==="antigravity"){
      next.defaultAcpAgentId=route.harness;
      if(route.harness==="grok"&&route.acpModelId)next.acpGrokModelId=route.acpModelId;
      if(route.harness==="antigravity"&&route.accountId)next.defaultAntigravityAccountId=route.accountId;
    }else if(route.model){
      const previous=latest.harnessSelections?.[route.harness]??emptyOrchestrationSelection();
      const {mainAgentConfigId:_old,...other}=previous;
      next.harnessSelections={...latest.harnessSelections,[route.harness]:{...other,mainModel:route.model}};
    }else throw Error(t("firstRun.unavailable"));
    const saved=await api.saveWorkflowSettings(next);
    if(saved.defaultCoreKind!==coreKind)throw Error(t("firstRun.saveError"));
    if(route.harness==="grok"&&(saved.defaultAcpAgentId!=="grok"||saved.acpGrokModelId!==route.acpModelId))throw Error(t("firstRun.saveError"));
    if(route.harness==="antigravity"&&(saved.defaultAcpAgentId!=="antigravity"||saved.defaultAntigravityAccountId!==route.accountId))throw Error(t("firstRun.saveError"));
    if(route.harness!=="grok"&&route.harness!=="antigravity"){
      const model=saved.harnessSelections?.[route.harness]?.mainModel;
      if(!model||model.modelId!==route.model?.modelId||model.providerId!==route.model.providerId||model.candidateModelId!==route.model.candidateModelId||model.accountId!==route.model.accountId||model.thinkingEffort!==route.model.thinkingEffort)throw Error(t("firstRun.saveError"));
    }
    setWorkflowSettings(saved);applyDefaultHarnessToDraft(saved);
  }
  async function finishSoftwareFirstRun(outcome:FirstRunOutcome,picked?:WorkspaceInfo,prompt?:string,route?:FirstRunRoute){
    const api=window.eco!;
    // Opening/skipping the guide never sends a message, erases a draft or changes an
    // existing user's selected session simply because the guide was reopened.
    if(picked||prompt||route||firstRunState?.software==="pending"){
      const workspaceToUse=picked??await api.openWorkspacePath(homeProjectPath??await api.getHomeProjectPath());
      const key=composerContextKeyFromParts(undefined,workspaceToUse.path);
      if(prompt&&key){
        await composerDraftWritesRef.current.wait(key);
        const existing=await api.getComposerDraft(key);
        const memory=composerContextKeyRef.current===key?{prompt:composerPromptRef.current,attachments:composerAttachmentsRef.current}:composerDraftsByKeyRef.current[key];
        if(!existing?.prompt&&!existing?.attachments?.length&&!memory?.prompt&&!memory?.attachments.length){
          await api.saveComposerDraft({contextKey:key,prompt,attachments:[]});
          updateComposerDraftSnapshot(key,{prompt,attachments:[]});
          if(composerContextKeyRef.current===key){composerPromptRef.current=prompt;setPrompt(prompt);}
        }
      }
      activateWorkspace(workspaceToUse);
      const saved=await api.getWorkflowSettings();setWorkflowSettings(saved);applyDefaultHarnessToDraft(saved);
      if(route?.harness==="antigravity"&&route.accountId&&route.acpModelId){
        setDraftAntigravityAccountId(route.accountId);
        setDraftAntigravityModels(current=>({...current,[route.accountId!]:{modelId:route.acpModelId!,...(route.thinkingLevel?{thinkingLevel:route.thinkingLevel}:{})}}));
      }else if(route?.harness==="grok"&&route.accountId&&route.acpModelId){
        setComposerRuntimeConfig({...buildAcpThreadRuntimeConfig({sessionMode:"agent",grokModelId:route.acpModelId}),grokAccountId:route.accountId});
      }
      projectTodoComposerFocusRef.current=true;
    }
    setFirstRunState(await api.finishFirstRun("software",outcome));setFirstRunGuide(false);
  }
  const renderAppLayout = () => (
    <main className={shellClassName}>
      {renderWindowSidebarToolbar()}
      {appMessageState ? (
        <AppMessage
          kind={appMessageState.kind}
          message={appMessageState.message}
          onDismiss={dismissAppMessage}
        />
      ) : null}
      <button
        type="button"
        className={["responsive-sidebar-backdrop", sidebarOpen ? "is-visible" : ""].filter(Boolean).join(" ")}
        onClick={() => setSidebarOpen(false)}
        aria-label={t("app.sidebarCollapse")}
        tabIndex={sidebarOpen ? 0 : -1}
        aria-hidden={!sidebarOpen}
      />
      <aside
        id="primary-sidebar"
        className="codex-sidebar"
        aria-hidden={!sidebarOpen || settingsOpen}
        inert={!sidebarOpen || settingsOpen ? true : undefined}
      >
        <div className="codex-sidebar-chrome" aria-hidden>
          <div className="codex-sidebar-chrome-drag" />
        </div>
        <div className="codex-sidebar-body-drag">
          <SidebarCoreSelector
            coreKind={activeThread ? activeThread.coreKind : newThreadCoreKind}
            locked={Boolean(activeThread) && !canSwitchActiveThreadHarness}
            busy={isStarting || isSavingSettings}
            codexAvailable={coreAvailability?.codex.available !== false}
            {...(coreAvailability?.codex.reason && {
              codexUnavailableReason: coreAvailability.codex.reason,
            })}
            {...(coreAvailability?.codex.version ? { codexVersion: coreAvailability.codex.version } : {})}
            piAvailable={coreAvailability?.pi.available !== false}
            {...(coreAvailability?.pi.reason && {
              piUnavailableReason: coreAvailability.pi.reason,
            })}
            {...(coreAvailability?.pi.version ? { piVersion: coreAvailability.pi.version } : {})}
            grokAvailable={coreAvailability?.grok.available === true}
            antigravitySelected={composerAntigravity}
            {...(coreAvailability?.antigravity?.version
              ? { antigravityVersion: coreAvailability.antigravity.version }
              : {})}
            onSelectAntigravity={() => void selectAntigravityHarness()}
            grokProbeLoading={grokProbeLoading || acpEnableInFlight}
            {...(coreAvailability?.grok.reason && {
              grokUnavailableReason: coreAvailability.grok.reason,
            })}
            {...(coreAvailability?.grok.version ? { grokVersion: coreAvailability.grok.version } : {})}
            {...(coreAvailability?.claude.version ? { claudeVersion: coreAvailability.claude.version } : {})}
            attentionItems={attentionItems}
            onDismissAttentionItems={(items) => {
              sidebarAttentionDismissals.dismiss(items);
              for (const item of items) {
                if (item.kind === "completed") {
                  void window.eco?.dismissThreadNotifications?.({
                    threadId: item.threadId,
                    kinds: ["completion"],
                    reason: "dismissed",
                  });
                } else if (item.kind === "plan" || item.kind === "bash") {
                  void window.eco?.dismissThreadNotifications?.({
                    threadId: item.threadId,
                    kinds: ["approval"],
                    attentionIds: [item.id],
                    reason: "dismissed",
                  });
                } else if (item.kind === "question") {
                  void window.eco?.dismissThreadNotifications?.({
                    threadId: item.threadId,
                    kinds: ["question"],
                    attentionIds: [item.id],
                    reason: "dismissed",
                  });
                }
              }
            }}
            attentionDismissalError={sidebarAttentionDismissals.error}
            onChange={(coreKind) => {
              antigravitySwitchRequestRef.current += 1;
              if (activeThread) {
                const targetAcpAgentId = coreKind === "acp" ? "grok" : undefined;
                if (
                  activeThread.coreKind === coreKind &&
                  (coreKind !== "acp" || activeThread.acpAgentId === "grok")
                ) {
                  return;
                }
                void switchActiveThreadHarness({
                  coreKind,
                  ...(targetAcpAgentId ? { acpAgentId: targetAcpAgentId } : {}),
                });
                return;
              }
              setDraftAntigravityAccountId(undefined);
              if (coreKind === "acp") {
                setNewThreadCoreKind("acp");
                if (coreAvailability?.grok.available !== true) {
                  void refreshCoreAvailability({ reportError: true });
                }
                return;
              }
              setNewThreadCoreKind(coreKind);
            }}
            onOpenSearch={() => setSidebarSearchOpen(true)}
            onSelectAttentionThread={(threadId) => {
              const thread = threads.find((item) => item.id === threadId);
              if (thread) {
                selectSearchThread(thread);
              }
            }}
          />
          {/* Primary actions stay above the scrollable tools and project tree. */}
          <div className="sidebar-nav-list">
            <button type="button" className={moriOpen ? "sidebar-action active" : "sidebar-action"} aria-label="Mori" aria-current={moriOpen ? "page" : undefined} onClick={() => setMoriOpen(true)}>
              <MoriAssistantAvatar size={ICON_SIZE.md} />
              Mori
              {renderSidebarShortcut("open-mori")}
            </button>
            {pinnedSidebarTools.map(renderSidebarTool)}
            <div className="sidebar-section sidebar-section-grow">
              {moreSidebarTools.length > 0 && (
                <details className="sidebar-more-tools">
                  <summary className="sidebar-action muted">
                    <Ellipsis size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
                    {t("nav.moreTools")}
                  </summary>
                  <div className="sidebar-more-tools-items">
                    {moreSidebarTools.map(renderSidebarTool)}
                  </div>
                </details>
              )}
              <ProjectSidebarTree
                multiAgentsSnapshot={multiAgents.snapshot}
                projectTree={projectTree}
                currentProjectPath={moriOpen ? undefined : currentProjectPath}
                activeThreadId={moriOpen ? undefined : selectedThreadId}
                revealTarget={sidebarRevealTarget}
                unreadThreadIds={unreadThreadIds}
                pinnedThreadIds={pinnedThreadIds}
                draftThreadIds={draftThreadIds}
                onSwitchProject={switchProject}
                onSelectThread={selectThread}
                onShareThread={(thread) => setShareThreadId(thread.id)}
                onToggleProjectCollapsed={toggleProjectCollapsed}
                onExpandProjectThreads={expandProjectThreads}
                onReorderProjects={reorderProjects}
                onOpenProjectPath={handleOpenProjectFromDrop}
                onOpenProjectFolder={(path) => void handleOpenProjectFolder(path)}
                onPinProject={pinProject}
                onUnpinProject={unpinProject}
                onRemoveProject={removeProject}
                onRenameProject={setCustomProjectName}
                onResetProjectName={(path) => setCustomProjectName(path, undefined)}
                onOpenTerminalSettings={(path, name) => setTerminalSettingsProject({ path, name })}
                customProjectNames={customProjectNames}
                onPinThread={id => setThreadPinned(id, true)}
                onUnpinThread={id => setThreadPinned(id, false)}
                archivedThreads={archivedThreads}
                onArchiveThread={(thread, archived) => void setThreadArchived(thread, archived)}
                deletingThreadId={deletingThreadId}
                onDeleteThread={(thread) => void deleteThread(thread)}
                pendingBashApprovalThreadIds={pendingBashApprovalThreadIds}
                pendingPlanThreadIds={pendingPlanThreadIds}
              />
            </div>
          </div>

          <div className="sidebar-settings-footer">
            <div className="sidebar-settings">
              <button
                type="button"
                className="sidebar-settings-action"
                onClick={openSettings}
                aria-label={
                  centerServerRegistered
                    ? `${sidebarCenterDeviceName} · ${sidebarCenterPresenceLabel} · ${t("nav.settings")}`
                    : t("nav.settings")
                }
                title={
                  centerServerRegistered
                    ? `${sidebarCenterDeviceName} · ${sidebarCenterPresenceLabel}`
                    : t("nav.settings")
                }
              >
                <Settings size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
                {centerServerRegistered ? (
                  <>
                    <span className="sidebar-settings-action-label">{sidebarCenterDeviceName}</span>
                    <span
                      className={`cs-dot cs-dot--${sidebarCenterPresenceDot} sidebar-settings-presence-dot`}
                      aria-hidden
                    />
                  </>
                ) : (
                  <span className="sidebar-settings-action-label">{t("nav.settings")}</span>
                )}
              </button>
              <SidebarSettingsUpdateControl
                state={desktopUpdateState}
                onCheck={() => {
                  void window.eco?.checkDesktopForUpdates();
                }}
                onDownload={() => {
                  void window.eco?.downloadDesktopUpdate();
                }}
                onInstall={() => {
                  void window.eco?.installDesktopUpdate();
                }}
                onOpenRelease={() => {
                  void window.eco?.openDesktopReleasePage();
                }}
              />
            </div>
          </div>
        </div>
      </aside>

      <DesktopUpdateNotice
        state={desktopUpdateState}
        onInstall={() => { void window.eco?.installDesktopUpdate(); }}
        onRetry={() => { void window.eco?.checkDesktopForUpdates(); }}
        onOpenRelease={() => { void window.eco?.openDesktopReleasePage(); }}
      />

      {renderCodexQuotaPool()}
      <SidebarSearchDialog
        open={sidebarSearchOpen}
        threads={sidebarSearchThreads}
        draftThreadIds={draftThreadIds}
        newThreadDrafts={landingComposerDrafts}
        projects={projects}
        scheduledMessages={scheduledMessages}
        websites={webChatList.items.filter((item) => !item.builtin)}
        sshBookmarks={sshBookmarks}
        browserPages={browserTaskInstances.map((page): SidebarSearchBrowserPage => ({
          id: page.id,
          title: page.title,
          url: page.url,
          ...(page.faviconUrl ? { faviconUrl: page.faviconUrl } : {}),
        }))}
        schedulingError={scheduling.error}
        onClose={() => setSidebarSearchOpen(false)}
        onSelectThread={selectSearchThread}
        onSelectNewThreadDraft={(projectPath) => {
          projectTodoComposerFocusRef.current = true;
          selectSearchProject(projectPath);
        }}
        onSelectProject={selectSearchProject}
        onSelectScheduledMessage={(_message, thread) => {
          dismissTaskPanel();
          selectSearchThread(thread);
          setScheduledMessagesReveal({ threadId: thread.id, requestId: Date.now() });
        }}
        onSelectTodo={(todo) => {
          projectTodoDraftRef.current = {
            id: todo.id,
            revision: todo.revision,
            projectPath: todo.projectPath,
            text: todo.text,
            images: todo.images,
            completed: todo.completed,
            status: todo.status,
          };
          openProjectTodos();
        }}
        onSelectWebsite={openWebChatItem}
        onSelectSshBookmark={(bookmark) => void connectSshBookmark(bookmark)}
        onSelectBrowserPage={(page) => openBrowserTaskPanel({ browserId: page.id })}
      />

      <section
        className={[
          "codex-main",
          moriOpen ? "mori-main-view" : "",
          showLanding && !moriOpen ? "codex-main-landing" : "",
          currentProjectPath ? "codex-main-has-toolbar" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div
          ref={mainPaneRef}
          className={[
            "codex-main-pane",
            showPanelChromeGroupB ? "has-panel-chrome" : "",
            chromeFsSlotOpen ? "is-chrome-fs-slot-open" : "",
            taskPanelLayoutOpen ? "is-task-panel-open" : "",
            taskPanelExiting ? "is-task-panel-exiting" : "",
            taskPanelFullscreenOpen ? "is-task-panel-fullscreen" : "",
            taskPanelPhase !== "closed" ? `is-task-phase-${taskPanelPhase}` : "",
            !moriOpen && !showLanding && !activityFeedBootReady ? "is-booting" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-busy={!moriOpen && !showLanding && !activityFeedBootReady}
          style={rightPanelStyle}
        >
          <div
            ref={activityWorkspaceRef}
            className={[
              "activity-workspace-shell",
              `is-${activityWorkspaceLayoutMode}`,
              workspaceCardsDockedLayout ? "has-docked-workspace-cards" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {moriOpen ? (
              <MoriAssistantPanel
                {...(activeMoriAssistantChoice?{assistantId:activeMoriAssistantChoice}:{})}
                assistantSelectionPending={moriActiveLoading}
                {...(moriChatRequest ? { chatRequest: moriChatRequest } : {})}
                onChatRequestConsumed={(nonce) => setMoriChatRequest((curr) => (curr?.nonce === nonce ? null : curr))}
                onActiveAssistantChange={setActiveMoriAssistantId}
                layout={conversationWorkspaceLayout}
                cardsTarget={moriCardsTarget}
                cardsOpen={workspaceCardsPanelOpen}
                onOpenCards={() =>
                  setWorkspacePanelOpenByScope((current) => ({ ...current, [browserScopeId]: true }))
                }
                onCloseCards={() =>
                  setWorkspacePanelOpenByScope((current) => ({ ...current, [browserScopeId]: false }))
                }
                browserFullscreen={taskPanelFullscreenOpen}
                onBrowserEnabledChange={setMoriBrowserEnabled}
                onOpenAssistantBrowser={openAssistantBrowser}
                onWorkspaceChange={setMoriWorkspace}
                cardsControl={!settingsOpen ? renderWorkspaceCardsToggle() : null}
                settingsOpen={settingsOpen}
                onOpenAppSettings={(section) => {
                  setSettingsSection(section);
                  setSettingsOpen(true);
                }}
              />
            ) : null}
            <AnimatePresence>
              {!moriOpen && imageGalleryOpen && imageGalleryQueue.length > 0 ? (
                <SuspensePanel>
                  <LazyImageGalleryFloat
                    key="image-gallery-float"
                    items={imageGalleryQueue}
                    focusKey={imageGalleryFocusKey}
                    avoidCards={Boolean(showWorkspacePanel && workspaceCardsPanelOpen)}
                    onAdvance={advanceImageGallery}
                    onCloseAll={closeImageGallery}
                  />
                </SuspensePanel>
              ) : null}
            </AnimatePresence>
            <ConversationWorkspaceLayout
              layout={conversationWorkspaceLayout}
              inactive={moriOpen}
              topbar={!showLanding && currentProjectPath ? topbarSolid ? "solid" : "clear" : undefined}
              scrollBodyRef={scrollBodyRef}
              header={currentProjectPath ? (
                <header
                  ref={topbarRef}
                  className={["codex-main-topbar", showLanding || topbarSolid ? "is-solid" : "is-clear"]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {/* Keep the titlebar topology stable across landing and conversation states. */}
                  {activeThread ? (
                    <div className="activity-header">
                      <ActivityHeaderProjectInfo
                        projectName={
                          projects.find(
                            (item) =>
                              normalizeProjectPath(item.path) ===
                              normalizeProjectPath(activeThread.workspacePath),
                          )?.name ?? pathToName(activeThread.workspacePath)
                        }
                        projectPath={activeThread.workspacePath}
                        threadCount={
                          threadsByProject.get(normalizeProjectPath(activeThread.workspacePath))?.length ?? 0
                        }
                        threadId={activeThread.id}
                        isCodexLogin={activeThreadIsCodexLogin}
                        autoRetryEnabled={codexAutoRetryEnabled}
                        onAutoRetryChange={setThreadCodexAutoRetry}
                        {...(activeThread.coreKind === "acp" && activeThread.externalSessionId
                          ? {
                              acpSessionId: activeThread.externalSessionId,
                              ...(activeThread.acpAgentId ? { acpAgentId: activeThread.acpAgentId } : {}),
                            }
                          : {})}
                        onError={showAppMessageError}
                      />
                      <h2 title={activeThread.title}>{activeThread.title}</h2>
                      <ThreadNotificationControls
                        key={activeThread.id}
                        threadId={activeThread.id}
                        wechatFollowEnabled={activeThread.wechatFollowEnabled === true}
                        onWechatFollowChange={updateThreadWechatFollow}
                        sessionMessageMute={
                          activeSessionMessageControl
                            ? {
                                muted: activeSessionMessageControl.muted,
                                busy: sessionMessageControlBusy,
                                onChange: updateActiveSessionMessageMuted,
                              }
                            : undefined
                        }
                        onOpenSettings={() => openVoiceSettings("readAloud")}
                      />
                      {(usesChatGptLogin(activeThread)
                        ? (activeThread.codexTitleStep ?? 0) < CODEX_TITLE_LAST_STEP
                        : activeThread.runtimeConfig?.auxiliaryModel) && canRegenerateThreadTitle(
                        activeThread.title,
                        titleGeneratingThreadIds.has(activeThread.id),
                        activeThread.coreKind,
                        activeThread.acpAgentId,
                      ) ? (
                        <button
                          type="button"
                          className="activity-header-regenerate-title"
                          title={t("thread.regenerateTitle")}
                          aria-label={t("thread.regenerateTitle")}
                          onClick={() => {
                            if (!window.eco) {
                              return;
                            }
                            void window.eco.regenerateThreadTitle(activeThread.id).catch((error) => {
                              showAppMessageError(
                                error instanceof Error ? error.message : t("thread.titleGenerationFailed"),
                              );
                            });
                          }}
                        >
                          <RefreshCw size={14} strokeWidth={2} aria-hidden />
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <div className="activity-header is-placeholder" aria-hidden>
                      <h2 />
                    </div>
                  )}
                  <div className="codex-main-topbar-drag-fill" aria-hidden />
                  {renderWorkspaceTopbarActions()}
                </header>
              ) : null}
              belowConversation={terminalPlacement === "side" ? [] : Object.entries(terminalByProject).map(([workspacePath, terminalState]) => {
                if (terminalState.tabs.length === 0) {
                  return null;
                }
                const isCurrentProject = workspacePath === activeWorkspacePath;
                const workspaceLabel =
                  projects.find((item) => item.path === workspacePath)?.name ?? pathToName(workspacePath);
                return (
                  <div
                    key={workspacePath}
                    className="codex-terminal-project-slot"
                    hidden={!isCurrentProject}
                  >
                    <SuspensePanel>
                      <LazyTerminalPanel
                        workspacePath={workspacePath}
                        workspaceLabel={workspaceLabel}
                        state={terminalState}
                        isCurrentProject={isCurrentProject}
                        onStateChange={(next) => updateProjectTerminal(workspacePath, next)}
                        onSessionExit={handleTerminalSessionExit}
                        sessionPresentations={terminalSessionPresentations}
                        {...(isCurrentProject && {
                          injectedSessionId: injectedTerminalSessionId,
                          onInjectedSessionConsumed: () => setInjectedTerminalSessionId(null),
                        })}
                      />
                    </SuspensePanel>
                  </div>
                );
              })}
            >
              <FloatingConversation
                enabled={!moriOpen && taskPanelFullscreenOpen}
                landing={showLanding}
                paneRef={mainPaneRef}
                threadId={activeThread?.id}
                title={activeThread?.title}
                status={floatingConversationStatus}
                overlayHeight={composerInputOverlaysHeight}
                timeline={displayProjection?.timeline}
                requiresApproval={showComposerDockApproval}
                onViewResult={requestActivityFeedForceScroll}
                onRestore={() => {
                  if (showBlockingComposerDockApproval) {
                    composerAnchorRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
                  } else {
                    composerRef.current?.focus();
                  }
                }}
                composer={<AppRenderContent render={renderComposer} />}
              >
                {showLanding ? (
                  <div className="codex-landing">
                    <div className="codex-landing-brand">
                      <img
                        className="codex-landing-logo"
                        src="./splash-icon.png"
                        alt=""
                        width={72}
                        height={72}
                      />
                      <h1 className="codex-hero">
                        {currentProjectPath
                          ? homeProjectPath && isHomeProjectPath(currentProjectPath, homeProjectPath)
                            ? t("app.landing.home")
                            : t("app.landing.project", { project: currentProjectName })
                          : t("app.landing.openProject")}
                      </h1>
                      {taskPanelFullscreenOpen ? <p className="floating-conversation-empty">{t("composer.floating.empty")}</p> : null}
                      {showProjectSkillsPanel && composerSupportsSkills ? (
                        <ComposerSkillsBar
                          availableSkills={projectCoreSkills}
                          skillsNeedingLink={projectAgentsOnly}
                          referencedSkillNames={referencedSkillNames}
                          linking={skillsLinking}
                          {...(skillsLinkResult && { lastLinkResult: skillsLinkResult })}
                          {...(composerCoreKind === "claude" && {
                            onLinkAgents: linkProjectAgentsSkills,
                          })}
                        />
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="codex-feed-stack">
                    {activeThread &&
                    activeSessionMessageControl &&
                    activeSessionCircuitKey !== dismissedSessionCircuitKey &&
                    isSessionMessageCircuitActive(activeSessionMessageControl) ? (
                      <SessionMessageCircuitBanner
                        control={activeSessionMessageControl}
                        busy={sessionMessageControlBusy}
                        onResume={() => void resetActiveSessionMessageCircuit()}
                        onKeepMuted={() => void setActiveSessionMessageMuted(true, true)}
                      />
                    ) : null}
                    {activeThread && <ProjectTopicGoal key={"goal:"+activeThread.id} threadId={activeThread.id}/>}
                    {activeThread && <ThreadShares key={activeThread.id} threadId={activeThread.id}/>}
                    {activeThread ? <PlanExecutionLinks threadId={activeThread.id} excludePlanId={showPlanApproval ? pendingPlan?.referenceId : undefined} onNavigate={threadId => void navigatePlanConversation(threadId)} /> : null}
                    <div
                      className={["activity-feed", !activityFeedBootReady ? "is-booting" : ""]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <div className="activity-messages-shell">
                        {feedWindowLoading ? <div className="feed-history-loading" role="status"><LoaderCircle size={12} className="is-spinning" /><span>{t("feed.window.loading")}</span></div> : null}
                        <div className="activity-feed-top-mask" aria-hidden />
                        <ActivityUserMessageNavigator
                          items={activityUserMessageNavItems}
                          hidden={activityUserMessageNavHidden}
                          {...(activeActivityUserMessageNavId && {
                            activeId: activeActivityUserMessageNavId,
                          })}
                          onJump={jumpToActivityUserMessage}
                        />
                        <div
                          ref={activityMessagesRef}
                          className="activity-messages"
                          role="region"
                          aria-label={activeThread?.title}
                          // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable history supports PageUp/PageDown and Home/End.
                          tabIndex={0}
                          aria-busy={!activityFeedBootReady || feedWindowLoading}
                        >
                          <div
                            ref={activityFeedContentRef}
                            className="activity-feed-content"
                            data-markdown-workspace={activeWorkspacePath}
                          >
                          {activityFeedBootReady ? (
                            <SuspensePanel>
                              <ReadAloudThreadContext value={activeThread?.id ?? ""}>
                              <OpenTtsArtifactContext value={openTtsArtifact}>
                              <TtsArtifactsContext
                                value={activeThread ? (ttsArtifactsByThread[activeThread.id] ?? []) : []}
                              >
                                <LazyActivityLogView
                                  key={activeThread?.id}
                                  {...(activeThread && { thread: activeThread })}
                                  {...(activeThread &&
                                    conversationV2ByThread[activeThread.id] && {
                                      conversationV2: conversationV2ByThread[activeThread.id],
                                    })}
                                  {...(v2RunProjection && { conversationV2Projection: v2RunProjection })}
                                  onRestorePrompt={restorePrompt}
                                  onLoadUserMessageEdit={activityLoadUserMessageEdit}
                                  onRewriteUserMessage={activityRewriteUserMessage}
                                  {...(activeThread &&
                                  (activeThread.coreKind !== "acp" ||
                                    activeThread.acpAgentId === "antigravity")
                                    ? { onForkMessage: activityForkMessage }
                                    : {})}
                                  onRetryFailedRequest={activityRetryFailedRequest}
                                  onSwitchCodexAccount={openConversationModelPicker}
                                  onOpenChatGptSubscriptionAccounts={
                                    openChatGptSubscriptionAccounts
                                  }
                                  onPlannerLayoutChange={handleActivityPlannerLayoutChange}
                                  onComposerAgentSilenceChange={setComposerAgentSilenceVisible}
                                  onFeedEndAnchorChange={handleFeedEndAnchorChange}
                                  feedUserDetached={feedUserDetached || userDetachedFromBottomRef.current}
                                  {...(Object.keys(activityModelByRole).length > 0 && {
                                    modelByRole: activityModelByRole,
                                  })}
                                  agentDisplayNames={activeRuntimeAgentDisplayNames}
                                  agentThemes={activeRuntimeAgentThemes}
                                  {...(taskDrawerOpen &&
                                    selectedSubagentAgentId && { selectedSubagentAgentId })}
                                  onOpenSubagent={openSubagentTaskDrawer}
                                  onOpenImageGenerationTool={openImageGenerationTool}
                                  onOpenImageDisplayTool={openImageDisplayTool}
                                  onOpenImageDisplayArtifact={openImageDisplayArtifact}
                                  onOpenConversation={(threadId) => void navigatePlanConversation(threadId)}
                                  onLoadProjectionDetail={loadConversationV2ProjectionDetail}
                                  thinkingDisplayMode={thinkingDisplayPreferences.mode}
                                  {...(activeSubagentTimings && {
                                    subagentTimings: activeSubagentTimings,
                                  })}
                                  {...(activeSubagentMetrics && {
                                    subagentMetrics: activeSubagentMetrics,
                                  })}
                                />
                              </TtsArtifactsContext>
                              </OpenTtsArtifactContext>
                              </ReadAloudThreadContext>
                            </SuspensePanel>
                          ) : null}
                          <div ref={activityEndRef} className="activity-scroll-anchor" aria-hidden />
                          </div>
                        </div>
                        {activityFeedScrollJump ? (
                          <button
                            type="button"
                            className="activity-feed-scroll-jump is-visible"
                            onClick={handleActivityFeedScrollJump}
                            aria-label={
                              activityFeedScrollJump === "top"
                                ? t("app.scrollTop")
                                : t("app.scrollBottom")
                            }
                            title={
                              activityFeedScrollJump === "top"
                                ? t("app.scrollTop")
                                : t("app.scrollBottom")
                            }
                          >
                            {activityFeedScrollJump === "top" ? (
                              <ChevronUp size={18} />
                            ) : (
                              <ChevronDown size={18} />
                            )}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )}
              </FloatingConversation>
            </ConversationWorkspaceLayout>
            {showWorkspacePanel ? (
              <aside
                ref={workspaceCardsPanelRef}
                id="workspace-cards-panel"
                className={[
                  "workspace-panel",
                  "workspace-panel--floating-cards",
                  workspaceCardsPanelOpen ? "is-open" : "",
                  workspaceCardsDockedLayout ? "is-docked" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                aria-label={t("app.workspacePanel")}
                aria-hidden={!workspaceCardsPanelOpen}
                inert={moriOpen && !workspaceCardsPanelOpen ? true : undefined}
                style={
                  {
                    "--workspace-terminal-height": `${!moriOpen && currentTerminalState?.open ? currentTerminalState.height : 0}px`,
                  } as CSSProperties
                }
              >
                {moriOpen ? (
                  <WorkspaceFloatingCards moriSidebarTarget={setMoriCardsTarget} />
                ) : <WorkspaceFloatingCards
                  {...(activeThread?.workLocation?.worktree && {
                    worktreeControl: (
                      <ThreadWorktreeControl
                        key={activeThread.id}
                        thread={activeThread}
                        workspacePath={currentProjectPath}
                        mode={newThreadDevelopmentMode}
                        busy={isStarting}
                        onModeChange={selectDraftProjectMode}
                        onLocationChange={updateThreadWorkLocation}
                      />
                    ),
                  })}
                  codexBackgroundTerminals={codexBackgroundTerminalsForActiveThread}
                  {...(codexBackgroundTerminalError && {
                    codexBackgroundTerminalError,
                  })}
                  onStopCodexBackgroundTerminal={stopCodexBackgroundTerminal}
                  onCodexBackgroundTerminalError={(message) => showAppMessageErrorRef.current(message)}
                  piBashTasks={piBashTasksForActiveThread}
                  {...(piBashTaskError && { piBashTaskError })}
                  onStopPiBashTask={stopPiBashTask}
                  onPiBashTaskError={(message) => showAppMessageErrorRef.current(message)}
                  claudeBackgroundTasks={claudeBackgroundTasksForActiveThread}
                  {...(claudeBackgroundTaskError && {
                    claudeBackgroundTaskError,
                  })}
                  onStopClaudeBackgroundTask={stopClaudeBackgroundTask}
                  onClaudeBackgroundTaskError={(message) => showAppMessageErrorRef.current(message)}
                  todos={activeThread ? coderTodos : []}
                  hasActiveThread={Boolean(activeThread)}
                  scheduledMessages={
                    activeThread ? scheduledMessages.filter((item) => item.threadId === activeThread.id) : []
                  }
                  scheduleOccurrences={scheduling.snapshot.occurrences}
                  schedulingError={scheduling.error}
                  scheduledMessagesRevealKey={`${activeThread?.id ?? ""}:${scheduledMessagesReveal?.requestId ?? 0}`}
                  onEditScheduledMessage={(definition) => {
                    if (activeThread) setScheduledMessageEditor({ threadId: activeThread.id, definition });
                  }}
                  onRefreshSchedules={scheduling.refresh}
                  onScheduledMessageActionError={(message) => showAppMessageErrorRef.current(message)}
                  agentModelLabels={activeThread?.coreKind === "acp" ? [] : agentModelLabels}
                  {...(composerNeedsProjectSubagentState && {
                    projectSubagents: {
                      view: projectSubagents.view,
                      mainModel: composerPickerModel,
                      issues: projectSubagents.issueLabels,
                      error: projectSubagents.error,
                    },
                  })}
                  showAntigravityBuiltinReference={activeThread?.coreKind === "acp" && activeThread.acpAgentId === "antigravity"}
                  {...(activeThread?.coreKind === "acp" &&
                  activeThread.acpAgentId !== "antigravity" &&
                  grokAgentsSnapshot
                    ? {
                        grokAgentsRoster: {
                          agents: grokAgentsSnapshot.agents,
                          builtins: grokAgentsSnapshot.builtins,
                        },
                      }
                    : {})}
                  subagentRunCards={activeSubagentCards}
                  multiAgentsRuns={activeMultiAgentsRuns}
                  {...(selectedThreadId ? { multiAgentsCurrentThreadId: selectedThreadId } : {})}
                  multiAgentsSourceThreadTitles={multiAgentsSourceThreadTitles}
                  multiAgentsLoadError={multiAgents.error}
                  onNavigateMultiAgentsThread={(id) => void navigatePlanConversation(id)}
                  {...(selectedSubagentAgentId && { selectedSubagentAgentId })}
                  agentDisplayNames={activeRuntimeAgentDisplayNames}
                  agentThemes={activeRuntimeAgentThemes}
                  onOpenSubagent={openSubagentTaskDrawer}
                  {...(composerRuntimeConfig && { composerRuntimeConfig })}
                  subagentEnabled={defaultSubagentAvailability()}
                  canEditComposerConfig={canEditComposerConfig}
                  canEditComposerTools={canEditComposerTools}
                  isSavingSettings={isSavingSettings}
                  mcpServers={mcpSettings.servers}
                  composerMcpSettings={composerMcpSettings}
                  integrationAvailability={integrationAvailability}
                  composerIntegrationSettings={composerIntegrationSettings}
                  skills={composerAvailableSkills}
                  composerSkillsEnabled={composerSkillsEnabled}
                  onToggleComposerSubagent={(role, enabled) => void toggleComposerSubagent(role, enabled)}
                  onToggleComposerMcpServer={(serverKey, enabled) =>
                    void toggleComposerMcpServer(serverKey, enabled)
                  }
                  onToggleComposerIntegration={(id, enabled) => void toggleComposerIntegration(id, enabled)}
                  onToggleComposerSkill={(settingsKey, enabled) =>
                    void toggleComposerSkill(settingsKey, enabled)
                  }
                  onToggleComposerSkills={toggleComposerSkills}
                  {...(approvedPlan && { approvedPlan })}
                  onOpenPlan={openPlanTaskDrawer}
                  onOpenBrowser={(browserId) => openBrowserTaskPanel(browserId)}
                  onCloseBrowser={(browserId) => {
                    void window.eco?.browserCloseInstance?.({ browserId });
                  }}
                  onCloseAllBrowsers={() => {
                    const instances = browserStateStore.getState()?.instances ?? [];
                    void Promise.all(
                      instances.map((instance) =>
                        window.eco?.browserCloseInstance?.({ browserId: instance.id }),
                      ),
                    );
                  }}
                  ttsArtifacts={activeThread ? (ttsArtifactsByThread[activeThread.id] ?? []) : []}
                  onOpenTtsArtifact={openTtsArtifact}
                  imageArtifacts={activeThread ? (imageArtifactsByThread[activeThread.id] ?? []) : []}
                  onOpenImageArtifact={openImageGenerationArtifact}
                  imageDisplayArtifacts={
                    activeThread ? (imageDisplayArtifactsByThread[activeThread.id] ?? []) : []
                  }
                  onOpenImageDisplayArtifact={openImageDisplayArtifact}
                  onDeleteImageDisplayArtifact={deleteImageDisplayArtifact}
                  htmlHostArtifacts={activeThread ? (htmlHostArtifactsByThread[activeThread.id] ?? []) : []}
                  onOpenHtmlHostArtifact={openHtmlHostArtifact}
                  {...(projectWorkspace && activeWorkspacePath === currentProjectPath
                    ? { workspace: projectWorkspace }
                    : {})}
                  {...(activeWorkspacePath && { workspacePath: activeWorkspacePath })}
                  workspaceLabel={currentProjectName}
                  {...(gitStatus && { gitStatus })}
                  gitBusy={gitStatusBusy}
                  gitStatusLoading={gitStatusLoading}
                  onCheckoutGitBranch={handleGitCheckoutBranch}
                  onCreateGitBranch={handleGitCreateBranch}
                  onOpenGitSettings={openGitSettings}
                  {...(composerRuntimeConfig?.auxiliaryModel && {
                    defaultCommitModelSelection: composerRuntimeConfig.auxiliaryModel,
                  })}
                  gitSettings={gitSettings}
                  onSaveCommitModelPreference={saveCommitMessageModelPreference}
                  onManageModelAccounts={() => openProviderSettings("chatgptAccounts")}
                  onCommitSuccess={() => void handleGitCommitSuccess()}
                  onPushSuccess={() => {
                    showAppMessageSuccessRef.current(t("git.pushSucceeded", { project: currentProjectName }));
                  }}
                  onCommitDialogOpenChange={handleCommitDialogOpenChange}
                  onOpenChangesReview={openReviewTaskDrawer}
                  onChangesDiffLoaded={(diff) => void handleChangesDiffLoaded(diff)}
                  onChangesDiffLoadingChange={handleChangesDiffLoadingChange}
                  onChangesDiffError={handleChangesDiffError}
                  onPullSuccess={() => void handleGitPullSuccess()}
                  onPullError={(message) => {
                    showAppMessageErrorRef.current(message);
                  }}
                  onResolveConflictsWithAgent={(conflictFiles) =>
                    void handleGitPullConflictsWithAgent(conflictFiles)
                  }
                  onRefreshGitStatus={(force = false) => refreshGitStatus(undefined, { force })}
                  {...(showPackageScriptsEntry && {
                    onOpenScriptsDialog: () => {
                      void refreshPackageScripts();
                      setScriptsDialogOpen(true);
                    },
                  })}
                />}
              </aside>
            ) : null}
          </div>
          {taskPanelLayoutOpen ? renderTaskPanel() : null}
          <SuspensePanel>
            <LazyBrowserWebviewLayer />
          </SuspensePanel>
          {showPanelChromeGroupB ? renderPanelControlButtons() : null}
          {!moriOpen && !showLanding && !activityFeedBootReady ? (
            <div
              className="codex-main-boot-loading"
              role="status"
              aria-live="polite"
              aria-label={t("feed.opening")}
            >
              <img
                className="codex-main-boot-loading-icon"
                src="./splash-icon.png"
                alt=""
                width={56}
                height={56}
              />
            </div>
          ) : null}
        </div>
      </section>

      {terminalSettingsProject ? (
        <ProjectTerminalSettingsDialog
          key={terminalSettingsProject.path}
          workspacePath={terminalSettingsProject.path}
          projectName={terminalSettingsProject.name}
          onClose={() => setTerminalSettingsProject(undefined)}
        />
      ) : null}

      {scriptsDialogOpen && activeWorkspacePath ? (
        <PackageScriptsDialog
          open={scriptsDialogOpen}
          workspacePath={activeWorkspacePath}
          {...(packageScripts?.packageName && { packageName: packageScripts.packageName })}
          packageManager={packageScripts?.packageManager ?? projectWorkspace?.packageManager ?? "npm"}
          scripts={packageScripts?.scripts ?? []}
          busy={scriptsBusy}
          argsRevision={packageScriptArgsRevision}
          centerServerSyncVisible={centerServerSyncVisible}
          onSyncDomain={syncCenterServerConfigDomain}
          onClose={() => setScriptsDialogOpen(false)}
          onRun={startPackageScript}
          onRefresh={refreshPackageScripts}
        />
      ) : null}

      <FileShareHost />
      {imageLibraryOpen && window.eco && (
        <SuspensePanel>
          <LazyImageLibraryPanel onClose={() => setImageLibraryOpen(false)} onOpenThread={async id => {
            const thread = await window.eco!.getThread(id);
            if (!thread) throw new Error(t("imageLibrary.deletedSource"));
            selectThread(thread);
            setImageLibraryOpen(false);
          }} />
        </SuspensePanel>
      )}
      {projectTodosOpen && window.eco && (
        <SuspensePanel>
          <LazyProjectTodoPanel projects={projects} currentProjectPath={currentProjectPath} threads={threads}
            pinnedThreadIds={pinnedThreadIds}
            draft={projectTodoDraftRef.current} onDraftChange={next => { projectTodoDraftRef.current = next; }}
            onClose={() => setProjectTodosOpen(false)} onCompose={composeProjectTodo} onOpenHandoff={openProjectTodoHandoff} />
        </SuspensePanel>
      )}

      {schedulingOpen && window.eco && (
        <SuspensePanel>
          <LazySchedulingPanel
            settings={settings}
            workflow={workflowSettings}
            snapshot={scheduling.snapshot}
            loading={scheduling.loading}
            loadError={scheduling.error}
            onRefresh={scheduling.refresh}
            workspacePath={currentProjectPath}
            projects={projects}
            defaultProfile={
              composerRuntimeConfig
                ? { coreKind: composerCoreKind, runtimeConfig: composerRuntimeConfig }
                : undefined
            }
            onClose={() => setSchedulingOpen(false)}
            onOpenThread={(id) => {
              void window
                .eco!.getThread(id)
                .then((thread) => {
                  if (!thread) throw new Error(t("scheduling.threadMissing"));
                  selectThread(thread);
                  setSchedulingOpen(false);
                })
                .catch((caught) => setError(errorMessage(caught)));
            }}
          />
        </SuspensePanel>
      )}
      {scheduledMessageEditor &&
        window.eco &&
        (scheduledMessageEditor.newThread || threads.some((thread) => thread.id === scheduledMessageEditor.threadId)) && (
          <SuspensePanel>
            <LazyScheduledMessageDialog
              key={scheduledMessageEditor.definition?.id ?? scheduledMessageEditor.threadId}
              threadId={scheduledMessageEditor.threadId}
              newThread={scheduledMessageEditor.newThread}
              planApproval={scheduledMessageEditor.planApproval}
              usesChatGptLogin={scheduledMessageUsesCodexAccount}
              accountId={scheduledMessageEditor.newThread
                ? codexAccountIdForThread({ coreKind: scheduledMessageEditor.newThread.executionProfile.coreKind, runtimeConfig: scheduledMessageEditor.newThread.executionProfile.runtimeConfig })
                : (() => { const thread = threads.find(item => item.id === scheduledMessageEditor.threadId); return thread ? codexAccountIdForThread(thread) : undefined; })()}
              initialPrompt={scheduledMessageEditor.planPrompt ?? scheduledMessageEditor.draft?.prompt}
              initialAttachments={scheduledMessageEditor.draft?.attachments}
              imageContextKey={scheduledMessageEditor.draft?.contextKey}
              definition={scheduledMessageEditor.definition}
              anchorRef={scheduledMessageEditorOnComposer && !scheduledMessageEditor.planApproval && !scheduledMessageEditor.definition?.planApproval ? composerAnchorRef : undefined}
              triggerRef={composerPlusButtonRef}
              onBack={() => { setScheduledMessageEditor(undefined); setComposerPlusMenuOpen(true); }}
              occurrences={scheduling.snapshot.occurrences}
              onClose={() => setScheduledMessageEditor(undefined)}
              onSaved={async () => {
                const createdThread = scheduledMessageEditor.newThread
                  ? await window.eco!.getThread(scheduledMessageEditor.threadId) : undefined;
                if (scheduledMessageEditor.newThread && !createdThread) throw new Error(t("scheduling.threadMissing"));
                const draft = scheduledMessageEditor.draft;
                if (draft && composerContextKeyRef.current === draft.contextKey &&
                  composerPromptRef.current === draft.prompt && composerAttachmentsRef.current.length === draft.attachments.length &&
                  composerAttachmentsRef.current.every((image, index) => image === draft.attachments[index])) {
                  removeComposerDraft(draft.contextKey);
                  revokeComposerAttachmentPreviews(composerAttachmentsRef.current);
                  composerAttachmentsRef.current = [];
                  setPrompt("");
                  setComposerAttachments([]);
                  setComposerRewindTarget(undefined);
                  setComposerImageNotice(undefined);
                }
                dismissTaskPanel();
                void scheduling.refresh();
                setScheduledMessagesReveal({
                  threadId: scheduledMessageEditor.threadId,
                  requestId: Date.now(),
                });
                setScheduledMessageEditor(undefined);
                if (createdThread) {
                  setThreads(current => current.some(thread => thread.id === createdThread.id)
                    ? current.map(thread => thread.id === createdThread.id ? createdThread : thread) : [createdThread, ...current]);
                  selectThread(createdThread);
                }
              }}
            />
          </SuspensePanel>
        )}
      {settingsOpen && (
        <div className="settings-page" role="dialog" aria-modal="true" aria-label={t("settings.dialog")}>
          <SettingsSidebarNavigation
            groups={settingsNavGroups}
            active={settingsSection}
            search={settingsSearch}
            onSearch={setSettingsSearch}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsSearch("");
            }}
            onSelect={(id, query) => {
              if (id === "voice") openVoiceSettings(voiceSettingsTabForSearch(query, t) ?? voiceSettingsTab);
              else if (id === "aboutMori") openAboutMori(aboutMoriLocationForSearch(query));
              else setSettingsSection(id);
            }}
          />

          <div className="settings-main">
            <div className={settingsSection==="mcp"?"settings-content is-wide":"settings-content"}>
                {settingsSection === "multiAgents" && <MultiAgentsSettingsPanel settings={settings}
                  baseConfig={effectiveComposerRuntimeConfig ?? composerRuntimeConfig}
                  nativeRoster={projectSubagents.error || projectSubagents.pending ? undefined : projectSubagents.view}
                  nativeRosterLoading={projectSubagents.recovering || projectSubagents.pending} />}
              <SuspensePanel>
                {settingsSection === "preferences" && (
                  <LazyNotificationPreferencesPanel
                    settings={notificationSettings}
                    onSave={saveNotificationSettingsSnapshot}
                    localePreference={localePreference}
                    onLocalePreferenceChange={setLocalePreference}
                    onOpenSetup={()=>{setSettingsOpen(false);setFirstRunGuide(true);}}
                    cacheBreakTipsEnabled={promptCacheTipPreferences.enabled}
                    onCacheBreakTipsEnabledChange={(enabled) => setPromptCacheTipPreferences({ enabled })}
                    followUpDeliveryMode={workflowSettings.followUpDeliveryMode ?? "steer"}
                    onFollowUpDeliveryModeChange={saveFollowUpDeliveryMode}
                    defaultBashReviewMode={normalizeBashReviewMode(workflowSettings.defaultBashReviewMode)}
                    onDefaultBashReviewModeChange={saveDefaultBashReviewMode}
                    showBilling={workflowSettings.showBilling !== false}
                    onShowBillingChange={saveShowBilling}
                    composerPredictionsEnabled={workflowSettings.composerPredictionsEnabled !== false}
                    onComposerPredictionsEnabledChange={saveComposerPredictionsEnabled}
                    tokenSpeedMode={tokenSpeedPreferences.mode}
                    onTokenSpeedModeChange={(mode) => setTokenSpeedPreferences({ mode })}
                    thinkingDisplayMode={thinkingDisplayPreferences.mode}
                    onThinkingDisplayModeChange={(mode) => {
                      startTransition(() => {
                        setThinkingDisplayPreferences({ mode });
                      });
                    }}
                  />
                )}

                {settingsSection === "keyboardShortcuts" && <LazyKeyboardShortcutsSettings />}
                {settingsSection === "sidebarTools" && (
                  <SidebarToolsSettingsPanel
                    items={sidebarToolPreferences.items}
                    error={sidebarToolPreferences.error}
                    onChange={(items) => {
                      try {
                        window.localStorage.setItem(sidebarToolsStorageKey, JSON.stringify(items));
                        setSidebarToolPreferences({ items });
                      } catch (error) {
                        setSidebarToolPreferences({ ...sidebarToolPreferences, error: errorMessage(error) });
                      }
                    }}
                  />
                )}

                {settingsSection === "general" && (
                  <LazyGeneralSettingsPanel
                    theme={appTheme}
                    onThemeChange={setAppTheme}
                    typography={typographyPreferences}
                    onTypographyChange={setTypographyPreferences}
                    terminalPlacement={terminalPlacement}
                    onTerminalPlacementChange={setTerminalPlacement}
                  />
                )}

                {settingsSection === "personalization" && (
                  <LazyPersonalizationSettingsPanel
                    settings={personalizationSettings}
                    onSave={savePersonalizationSettingsSnapshot}
                    centerServerSyncVisible={centerServerSyncVisible}
                    onSyncDomain={syncCenterServerConfigDomain}
                  />
                )}

                {settingsSection === "storage" && <LazyStorageSettingsPanel />}
                {settingsSection === "worktrees" && <LazyWorktreeSettingsPanel
                  onLocationChange={updateThreadWorkLocation}
                  onNewThread={async record => {
                    if (!window.eco) throw new Error(t("desktopGlobal.app.desktopApiUnavailable"));
                    await window.eco.inspectWorkspace(record.workspacePath);
                    registerImportedProject(record.workspacePath);
                    const key = composerContextKeyFromParts(undefined, record.workspacePath)!;
                    const saved = await window.eco.getComposerDraft(key);
                    draftWorktreeBindingsRef.current[key] = record.id;
                    const memory = composerContextKeyRef.current === key
                      ? { prompt: composerPromptRef.current, attachments: composerAttachmentsRef.current }
                      : composerDraftsByKeyRef.current[key];
                    await window.eco.saveComposerDraft({ contextKey: key,
                      prompt: memory?.prompt ?? saved?.prompt ?? "",
                      attachments: memory ? toPromptImageAttachments(memory.attachments) : saved?.attachments ?? [],
                      managedWorktreeId: record.id });
                    switchProject(record.workspacePath);
                    setDraftWorktreeError(undefined);
                    setDraftWorktreeReadyKey(key);
                    setNewThreadWorktree(record);
                    setSettingsOpen(false);
                  }}
                  onOpenThread={threadId => {
                    const thread = threads.find(item => item.id === threadId);
                    if (!thread) { setError(t("desktopGlobal.app.threadDeleted")); return; }
                    selectSearchThread(thread);
                    setSettingsOpen(false);
                  }}
                />}
                {settingsSection === "usage" && <LazyUsageSettingsPanel />}

                {settingsSection === "browser" && (
                  <LazyBrowserSettingsPanel
                    settings={browserSettings}
                    onSave={saveBrowserSettingsSnapshot}
                    cloakBrowserFocusNonce={cloakBrowserFocusNonce}
                  />
                )}

                {settingsSection === "computerUse" &&
                  (() => {
                    const computerUseAvailability = integrationAvailability.integrations.find(
                      (item) => item.id === "computerUse",
                    );
                    return (
                      <LazyComputerUseSettingsPanel
                        settings={computerUseSettings}
                        {...(computerUseAvailability ? { availability: computerUseAvailability } : {})}
                        onSave={saveComputerUseSettingsSnapshot}
                        onRunDoctor={runComputerUseDoctor}
                        onCheckPermissionStatus={checkComputerUsePermissionStatus}
                      />
                    );
                  })()}

                {settingsSection === "voice" && (
                  <LazyVoiceSettingsPanel
                    tab={voiceSettingsTab}
                    onTabChange={setVoiceSettingsTab}
                    inputSettings={{
                      snapshot: asrProfiles,
                      busy: asrBusy,
                      ...(asrSettingsLoadError !== undefined ? { loadError: asrSettingsLoadError } : {}),
                      onSave: saveAsrProfile,
                      onInputDeviceChange: saveAsrInputDevice,
                      centerServerSyncVisible,
                      onSyncDomain: syncCenterServerConfigDomain,
                    }}
                    generationSettings={{
                      settings: ttsSettings,
                      onChange: (snapshot) => {
                        setTtsSettings(snapshot);
                        void window.eco?.getIntegrationAvailability().then(setIntegrationAvailability);
                      },
                    }}
                  />
                )}

                {settingsSection === "videoGeneration" && (
                  <LazyVideoSettingsPanel onChange={() => {
                    void window.eco?.getIntegrationAvailability().then(setIntegrationAvailability);
                  }} />
                )}
                {settingsSection === "imageGeneration" && (
                  <LazyImageGenerationSettingsPanel
                    settings={imageGenerationSettings}
                    onManageAccounts={() => {
                      setModelsSettingsTab("openaiAccounts");
                      setSettingsSection("providers");
                    }}
                    onChange={(snapshot) => {
                      setImageGenerationSettings(snapshot);
                      void window.eco?.getIntegrationAvailability().then(setIntegrationAvailability);
                    }}
                    onError={setError}
                  />
                )}

                {settingsSection === "skills" && (
                  <LazySkillsSettingsPanel
                    {...(skillsSnapshot && { snapshot: skillsSnapshot })}
                    loading={isLoadingSkills}
                    onRefresh={() => void refreshSkillsList()}
                    onUninstall={uninstallSkill}
                    onLoadCatalogLeaderboard={loadSkillsCatalogLeaderboard}
                    onSearchCatalog={searchSkillsCatalog}
                    onInstallCatalog={installCatalogSkill}
                  />
                )}

                {settingsSection === "defaultAgent" && (
                  <LazyDefaultAgentSettingsPanel
                    defaultCoreKind={workflowSettings.defaultCoreKind ?? DEFAULT_CORE_KIND}
                    defaultAcpAgentId={workflowSettings.defaultAcpAgentId}
                    antigravityAvailable={coreAvailability?.antigravity?.available}
                    versions={{
                      claude: coreAvailability?.claude.version,
                      codex: coreAvailability?.codex.version,
                      pi: coreAvailability?.pi.version,
                      grok: coreAvailability?.grok.version,
                      antigravity: coreAvailability?.antigravity?.version,
                    }}
                    codexAvailable={coreAvailability?.codex.available !== false}
                    {...(coreAvailability?.codex.reason && {
                      codexUnavailableReason: coreAvailability.codex.reason,
                    })}
                    piAvailable={coreAvailability?.pi.available !== false}
                    {...(coreAvailability?.pi.reason && {
                      piUnavailableReason: coreAvailability.pi.reason,
                    })}
                    grokAvailable={coreAvailability?.grok.available === true}
                    {...(coreAvailability?.grok.reason && {
                      grokUnavailableReason: coreAvailability.grok.reason,
                    })}
                    grokProbeLoading={grokProbeLoading || acpEnableInFlight}
                    busy={isSavingSettings || acpEnableInFlight}
                    onChange={(coreKind, agentId) => {
                      if (agentId === "antigravity") {
                        void selectAntigravityHarness(true);
                        return;
                      }
                      if (coreKind === "acp") {
                        void (async () => {
                          setAcpEnableInFlight(true);
                          try {
                            const availability = await refreshCoreAvailability({ reportError: true });
                            if (availability?.grok.available !== true) {
                              return;
                            }
                            await saveDefaultCoreKind("acp", "grok");
                          } finally {
                            setAcpEnableInFlight(false);
                          }
                        })();
                        return;
                      }
                      void saveDefaultCoreKind(coreKind);
                    }}
                    acpGrokApiKeyConfigured={grokApiKeys.some((key) => key.enabled && (key.oauthExpiresAt === undefined || key.oauthExpiresAt > Date.now()))}
                    onManageGrokApiKeys={() => openProviderSettings("grokApiKeys")}
                    onManageAntigravityAccounts={() => openProviderSettings("antigravityAccounts")}
                  />
                )}

                {settingsSection === "contextWindow" && (
                  <LazyContextWindowSettingsPanel
                    contextWindowLimitTokens={workflowSettings.contextWindowLimitTokens}
                    maxOutputLimitTokens={workflowSettings.maxOutputLimitTokens}
                    onChangeContextWindow={saveContextWindowLimit}
                    onChangeMaxOutput={saveMaxOutputLimit}
                  />
                )}

                {settingsSection === "mcp" && (
                  <LazyMcpSettingsPanel
                    servers={mcpSettings.servers}
                    busy={isSavingSettings}
                    onSave={saveMcpServer}
                    onDelete={deleteMcpServer}
                    onCheck={checkMcpServer}
                    onCancelCheck={cancelMcpServerCheck}
                    onCheckProgress={subscribeMcpServerCheckProgress}
                  />
                )}

                {settingsSection === "centerServer" && (
                  <LazyCenterServerSettingsPanel
                    snapshot={centerServerSettings}
                    busy={isSavingSettings}
                    onSave={saveCenterServerSettings}
                    onTestConnection={testCenterServerConnection}
                    onSignUp={signUpCenterServer}
                    onSignIn={signInCenterServer}
                    onCreatePairing={createCenterServerPairing}
                    onListBindings={listCenterServerBindings}
                    onListPresence={listCenterServerPresence}
                    onRevokeBinding={revokeCenterServerBinding}
                    onConnect={connectCenterServer}
                    onDisconnect={disconnectCenterServer}
                    onRemoveConnection={removeCenterServerConnection}
                    onGetVaultStatus={getCenterServerVaultStatus}
                    onGetSyncStatus={getCenterServerSyncStatus}
                    onUnlockVaultWithPassword={unlockCenterServerVaultWithPassword}
                    onWrapVaultWithPassword={wrapCenterServerVaultWithPassword}
                    onRequestVaultClaim={requestCenterServerVaultClaim}
                    onListPendingVaultClaims={listCenterServerPendingVaultClaims}
                    onApproveVaultClaim={approveCenterServerVaultClaim}
                    onSubmitVaultClaimCode={submitCenterServerVaultClaimCode}
                    onCancelVaultClaim={cancelCenterServerVaultClaim}
                    ecoConnectLink={ecoConnectLink}
                    onEcoConnectLinkDismiss={() => setEcoConnectLink(undefined)}
                    onPrepareSelfHostDeployment={prepareSelfHostDeployment}
                    onSshBookmarksChange={setSshBookmarks}
                  />
                )}

                {settingsSection === "integratedWebSearch" &&
                  (integratedWebSearchSettings ? (
                    <LazyIntegratedWebSearchSettingsPanel
                      settings={integratedWebSearchSettings}
                      busy={isSavingIntegratedWebSearchSettings}
                      onSave={(next) => void saveIntegratedWebSearchSettings(next)}
                      centerServerSyncVisible={centerServerSyncVisible}
                      onSyncDomain={syncCenterServerConfigDomain}
                    />
                  ) : (
                    <p className="settings-empty-hint">{t("settings.integratedWebSearch.loading")}</p>
                  ))}

                {settingsSection === "providers" && (
                  <div className="provider-settings-page">
                    <LazyModelsSettingsPanel
                      settings={settings}
                      defaultCoreKind={workflowSettings.defaultCoreKind}
                      mode="providerSettings"
                      antigravityAvailable={coreAvailability?.antigravity?.available === true}
                      projects={projects}
                      currentProjectPath={currentProjectPath}
                      onOpenConnection={openCenterServerSettings}
                      initialTab={modelsSettingsTab}
                      {...(modelsSettingsChatGptAccountId && {initialChatGptAccountId: modelsSettingsChatGptAccountId})}
                      onInitialChatGptAccountHandled={() => setModelsSettingsChatGptAccountId(undefined)}
                      {...(modelsSettingsProviderId && {initialProviderId: modelsSettingsProviderId})}
                      onInitialProviderHandled={() => setModelsSettingsProviderId(undefined)}
                      busy={isSavingSettings}
                      onSettingsChange={setSettings}
                      onSavingChange={setIsSavingSettings}
                      centerServerSyncVisible={centerServerSyncVisible}
                      onSyncDomain={syncCenterServerConfigDomain}
                    />
                  </div>
                )}

                {settingsSection === "projectSubagents" && (
                  <MoriSubagentsRoleSettings onChange={onMoriSubagentsChanged} revision={moriSubagentRoleRevision}
                    sync={{ visible: centerServerSyncVisible, disabled: isSavingSettings, onSync: syncCenterServerConfigDomain }} />
                )}
                {settingsSection === "aboutMori" && <LazyAboutMoriSettingsPanel location={aboutMoriLocation} />}

                {settingsSection === "orchestrationComponents" &&
                  (settings !== emptySettings ? (
                    <LazyModelsSettingsPanel
                      settings={settings}
                      defaultCoreKind={defaultModelHarness}
                      onDefaultModelHarnessChange={setGlobalModelHarness}
                      mcpServers={mcpSettings.servers}
                      skillsSnapshot={skillsSnapshot}
                      initialTab="compositionParts"
                      mode="agentBuilder"
                      onOpenConnection={() => setSettingsSection("centerServer")}
                      hideCategoryTabs
                      heading={t("settings.orchestrationComponents")}
                      busy={isSavingSettings}
                      {...(effectiveDefaultOrchestrationSelection && {
                        defaultOrchestrationSelection: effectiveDefaultOrchestrationSelection,
                      })}
                      {...(workflowSettings.defaultAuxiliaryModel && {
                        defaultAuxiliaryModel: workflowSettings.defaultAuxiliaryModel,
                      })}
                      {...(workflowSettings.defaultApprovalModel && {
                        defaultApprovalModel: workflowSettings.defaultApprovalModel,
                      })}
                      {...(workflowSettings.defaultVisionModel && {
                        defaultVisionModel: workflowSettings.defaultVisionModel,
                      })}
                      onSettingsChange={setSettings}
                      onSavingChange={setIsSavingSettings}
                      onDefaultOrchestrationSelectionChange={(selection) =>
                        void saveDefaultOrchestrationSelection(selection)
                      }
                      onDefaultAuxiliaryModelChange={(selection) => void saveDefaultAuxiliaryModel(selection)}
                      onDefaultApprovalModelChange={(selection) => void saveDefaultApprovalModel(selection)}
                      onDefaultVisionModelChange={(selection) => void saveDefaultVisionModel(selection)}
                      centerServerSyncVisible={centerServerSyncVisible}
                      onSyncDomain={syncCenterServerConfigDomain}
                    />
                  ) : (
                    <p className="settings-empty-hint">{t("settings.loadingModels")}</p>
                  ))}

                {settingsSection === "git" && (
                  <LazyGitSettingsPanel
                    settings={gitSettings}
                    onSave={saveGitSettingsSnapshot}
                    centerServerSyncVisible={centerServerSyncVisible}
                    onSyncDomain={syncCenterServerConfigDomain}
                  />
                )}
              </SuspensePanel>
            </div>
          </div>
        </div>
      )}

    </main>
  );
  return (
    <>
      {firstRunGuide?<MoriFirstRun theme={resolveAppTheme(appTheme)} onThemeChange={setAppTheme} onLocaleChange={setLocalePreference} onConfigure={configureFirstRun} onFinish={finishSoftwareFirstRun} onModelSettingsChange={setSettings}/>:window.eco?.getFirstRunState&&!firstRunState&&!firstRunReadError?<div className="first-run-neutral" role="status"><LoaderCircle className="spinning" size={18}/>{t("firstRun.loading")}</div>:<AppRenderContent render={renderAppLayout} />}
      {firstRunReadError&&!firstRunGuide?<div className="first-run-state-error" role="alert">{t("firstRun.loadError")} <button type="button" onClick={()=>void readFirstRun()}>{t("firstRun.refresh")}</button></div>:null}
      {!firstRunGuide&&<BrowserSelectionPreview />}
      {!firstRunGuide&&quickConnectionProtocol?<QuickModelConnectionDialog
        defaultProtocol={quickConnectionProtocol}
        onClose={()=>setQuickConnectionProtocol(undefined)}
        onConnected={finishQuickModelConnection}
      />:null}

      {shareThreadId ? (
        <ConversationShareDialog
          key={shareThreadId}
          threadId={shareThreadId}
          onClose={closeShareDialog}
        />
      ) : null}
    </>
  );
}

async function loadConversationV2RendererState(
  conversationId: string,
  isCurrent: () => boolean,
  request: ConversationFeedWindowRequest = { conversationId, skeleton: true },
): Promise<ConversationV2RendererState> {
  const api = window.eco;
  if (!api?.conversationV2FeedWindow) throw new Error("Conversation Feed window API is unavailable.");
  const assertCurrent = () => {
    if (!isCurrent()) throw new DOMException("Feed view was released.", "AbortError");
  };
  assertCurrent();
  const snapshot = await api.conversationV2FeedWindow(request);
  assertCurrent();
  if (snapshot.conversationId !== conversationId) {
    throw new Error("Conversation Feed window belongs to another conversation.");
  }
  const state = boundConversationFeedState({
    ...installConversationV2Bootstrap(snapshot),
    feedWindow: {
      mode: request.skeleton ? "latest" : request.beforeCursor || request.toolRunId || request.beforeFeedCursor || (request.afterFeedCursor && snapshot.hasNewer) ? "history" : "latest",
      request, toolPages: snapshot.toolPages,
      ...(snapshot.skeleton ? { skeleton: true } : {}),
      ...(snapshot.olderFeedCursor ? {olderFeedCursor:snapshot.olderFeedCursor} : {}),
      ...(snapshot.newerFeedCursor ? {newerFeedCursor:snapshot.newerFeedCursor} : {}),
      ...(snapshot.hasNewer !== undefined ? {hasNewer:snapshot.hasNewer} : {}),
    },
  });
  return loadConversationV2ProjectionUpdate(state, api, () => {
    assertCurrent();
    return state;
  }, isCurrent);
}

function conversationV2TodosToCoderTodos(state: ConversationV2RendererState): CoderTodoItem[] {
  const todos: ConversationTodo[] = [...state.todos.values()];
  return todos
    .sort((left, right) => left.position - right.position || left.todoId.localeCompare(right.todoId))
    .map((todo) => ({
      id: todo.todoId,
      threadId: todo.conversationId,
      title: todo.title,
      detail: todo.detail,
      status: todo.status,
      position: todo.position,
      updatedAt: todo.updatedAt,
    }));
}

async function verifyConversationV2DuplicateEffect(
  conversationId: string,
  state: ConversationV2RendererState,
  effect: ConversationSyncEffect,
): Promise<void> {
  const api = window.eco;
  if (!api) {
    throw new Error("Conversation V2 renderer API is unavailable.");
  }
  let page;
  try {
    page = await api.conversationV2Sync({
      conversationId,
      storeEpoch: state.storeEpoch,
      afterSeq: effect.seq - 1,
      throughSeq: effect.seq,
      maxEvents: 1,
      maxBytes: CONVERSATION_V2_DEFAULT_MAX_BYTES,
    });
  } catch (error) {
    const candidate = error as { code?: unknown; message?: unknown } | undefined;
    const isPayloadTooLarge =
      candidate?.code === CONVERSATION_V2_ERROR.payloadTooLarge ||
      (typeof candidate?.message === "string" && candidate.message.includes("exceeds maxBytes"));
    if (!isPayloadTooLarge) throw error;
    page = await api.conversationV2Sync({
      conversationId,
      storeEpoch: state.storeEpoch,
      afterSeq: effect.seq - 1,
      throughSeq: effect.seq,
      maxEvents: 1,
      maxBytes: CONVERSATION_V2_MAX_ALLOWED_BYTES,
    });
  }
  const authoritative = page.effects.find((candidate) => candidate.seq === effect.seq);
  if (
    page.protocolVersion !== 2 ||
    page.conversationId !== conversationId ||
    page.storeEpoch !== state.storeEpoch ||
    !authoritative ||
    authoritative.effectHash !== effect.effectHash
  ) {
    throw new Error(`Conversation V2 renderer duplicate verification failed at sequence ${effect.seq}.`);
  }
}

function readConversationV2SyncEvent(
  event: unknown,
): { conversationId: string; storeEpoch: string; effect: ConversationSyncEffect } | undefined {
  if (typeof event !== "object" || event === null) {
    return undefined;
  }
  const candidate = event as {
    conversationId?: unknown;
    storeEpoch?: unknown;
    effect?: unknown;
  };
  if (
    typeof candidate.conversationId !== "string" ||
    typeof candidate.storeEpoch !== "string" ||
    !candidate.conversationId.trim() ||
    !candidate.storeEpoch.trim() ||
    typeof candidate.effect !== "object" ||
    candidate.effect === null
  ) {
    return undefined;
  }
  const effect = candidate.effect as Partial<ConversationSyncEffect>;
  if (
    typeof effect.seq !== "number" ||
    !Number.isInteger(effect.seq) ||
    effect.seq <= 0 ||
    effect.effectVersion !== 1 ||
    typeof effect.effectHash !== "string" ||
    typeof effect.effect !== "object" ||
    effect.effect === null
  ) {
    return undefined;
  }
  return {
    conversationId: candidate.conversationId,
    storeEpoch: candidate.storeEpoch,
    effect: effect as ConversationSyncEffect,
  };
}

function isThreadLiveEvent(event: unknown): event is ThreadLiveEvent {
  if (typeof event !== "object" || event === null) {
    return false;
  }
  const candidate = event as ThreadLiveEvent;
  return typeof candidate.threadId === "string" && typeof candidate.message === "string";
}

// Construct the shell in its own React work unit, outside App's large hook frame.
// This also avoids copying that frame into every JSX owner stack in development.
function AppRenderContent({ render }: { render: () => ReactNode }) {
  return render();
}

function isActiveThreadStatus(status: ThreadStatus): boolean {
  return status === "running" || status === "queued";
}

function nextThreadCancelling(
  event: { type: string; cancelling?: boolean },
  thread: Pick<ThreadSummary, "status" | "cancelling">,
): boolean | undefined {
  const nextStatus = statusFromLiveEvent(event.type, thread.status);
  if (!isActiveThreadStatus(nextStatus)) {
    return undefined;
  }
  if (event.cancelling === true) {
    return true;
  }
  if (event.cancelling === false) {
    return undefined;
  }
  return thread.cancelling ? true : undefined;
}

function statusFromLiveEvent(type: string, fallback: ThreadStatus): ThreadStatus {
  if (type === "thread.completed") return "completed";
  if (type === "thread.unstarted_turn_discarded") return "failed";
  if (type === "thread.failed") return "failed";
  if (type === "thread.blocked") return "blocked";
  if (type === "thread.awaiting_plan" || type === "thread.execution_failed") return "awaiting_plan";
  if (type === "thread.idle" || type === "thread.stopped" || type === "thread.execution_done") return "idle";
  if (
    type === "thread.running" ||
    type === "thread.started" ||
    type === "thread.queued" ||
    type === "thread.retry"
  ) {
    return "running";
  }
  return fallback;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isWaitForRunError(error: unknown): boolean {
  const message = errorMessage(error);
  return (
    message.includes("Wait for the current run to finish") ||
    message.includes("请等待当前运行结束后再继续") ||
    message.includes("请等待当前运行结束后再修改配置")
  );
}

function removeRecordKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) {
    return record;
  }
  const next = { ...record };
  delete next[key];
  return next;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

installVitePreloadRecovery();
document.documentElement.lang = i18n.resolvedLanguage ?? "zh-CN";
createRoot(document.getElementById("root") as HTMLElement).render(
  <I18nextProvider i18n={i18n}>
    {new URLSearchParams(window.location.search).get("mori") === "ball" ? <MoriAssistantSurface mode="ball" /> : new URLSearchParams(window.location.search).get("mori") === "notice" ? <MoriAssistantSurface mode="notice" /> : new URLSearchParams(window.location.search).get("mori") === "panel" ? <MoriAssistantSurface mode="panel" /> : new URLSearchParams(window.location.search).get("mori") === "tray" ? <MoriTrayChat /> : <App />}
  </I18nextProvider>,
);
