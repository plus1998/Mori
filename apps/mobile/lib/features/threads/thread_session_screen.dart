import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/locale/app_error_localizations.dart';
import '../../core/models/app_error.dart';
import '../../core/models/conversation_v2_models.dart';
import '../../core/models/git_models.dart';
import '../../core/models/image_display_models.dart';
import '../../core/models/image_view_models.dart';
import '../../core/models/multi_agents_models.dart';
import '../../core/models/project_models.dart';
import '../../core/models/plan_execution.dart';
import '../../core/models/scheduling_models.dart';
import '../../core/models/project_orchestration_settings.dart';
import '../../core/models/thread_runtime_config.dart';
import '../../core/models/thread_models.dart';
import '../../core/models/thread_subagent_settings.dart';
import '../../core/models/acp_host_ui_features.dart';
import '../../core/models/acp_models.dart';
import '../../core/models/account_quota_pool_models.dart';
import '../../core/models/account_quota_pool_switch.dart';
import '../../core/providers/app_providers.dart';
import '../../core/providers/image_display_thumbnail_provider.dart';
import '../../core/providers/thinking_display_provider.dart';
import '../../core/storage/composer_model_preferences.dart';
import '../../core/widgets/activity_feed_auto_read_listener.dart';
import '../../core/widgets/composer_prompt_editing_controller.dart';
import '../files/file_preview_page.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/utils/conversation_v2_hash.dart';
import '../../core/utils/composer_references.dart';
import '../../core/utils/prompt_image_attachment.dart';
import '../../core/utils/prompt_image_upload.dart';
import '../../core/utils/thread_follow_up_ui.dart';
import '../../core/utils/thread_status.dart';
import '../../core/platform/session_wake_lock.dart';
import '../../core/widgets/eco_modal_sheet.dart';
import '../../core/widgets/prompt_image_lightbox.dart';
import '../../core/widgets/paced_stream_text.dart';
import '../approvals/approval_sheets.dart';
import '../approvals/bash_approval_panel.dart';
import '../approvals/plan_approval_panel.dart';
import '../composer/composer_dock_shell.dart';
import '../composer/composer_controls.dart';
import '../composer/composer_stack_card.dart';
import '../composer/composer_runtime_config_provider.dart';
import '../composer/follow_up_queue_bar.dart';
import '../composer/session_composer.dart';
import '../composer/account_quota_pool_suggestion.dart';
import 'account_quota_pool_page.dart';
import 'account_quota_pool_provider.dart';
import '../composer/workspace_changes_pill.dart';
import '../projects/project_providers.dart';
import '../scheduling/schedule_editor.dart';
import 'activity_feed.dart';
import 'activity_feed_scroll_coordinator.dart';
import 'composer_prediction_provider.dart';
import 'conversation_v2_activity_feed.dart';
import '../../core/sync/conversation_v2_session.dart';
import 'conversation_v2_projection.dart';
import 'conversation_action_sheets.dart';
import 'multi_agents_floating_canvas.dart';
import 'multi_agents_ui.dart';
import 'projection_activity_feed.dart';
import 'image_display_provider.dart';
import 'image_display_floating_gallery.dart';
import 'interrupted_codex_continue.dart';
import 'thread_menu_sheets.dart';
import 'thread_session_layout.dart';
import 'thread_providers.dart';
import 'thread_session_app_bar.dart';
import 'thread_session_route.dart';
import 'session_content_boot_loading.dart';

class ThreadSessionScreen extends ConsumerStatefulWidget {
  const ThreadSessionScreen({
    super.key,
    required this.threadId,
    this.initialDraft,
    this.initialMessageId,
  });

  final String threadId;
  final ThreadSessionRouteExtra? initialDraft;
  final String? initialMessageId;

  @override
  ConsumerState<ThreadSessionScreen> createState() =>
      _ThreadSessionScreenState();
}

class _ThreadSessionScreenState extends ConsumerState<ThreadSessionScreen>
    with WidgetsBindingObserver {
  final _promptController = ComposerPromptEditingController();
  final _scrollController = ScrollController();
  late final ActivityFeedScrollCoordinator _scrollCoordinator =
      ActivityFeedScrollCoordinator(_scrollController);
  final _attachments = <PromptImageAttachment>[];
  final _picker = ImagePicker();
  final _imageDisplayGalleryController =
      ImageDisplayFloatingGalleryController();
  final _multiAgentsFloatingController = MultiAgentsFloatingCanvasController();
  bool _multiAgentsCanvasExpanded = false;
  bool _bashApprovalBusy = false;
  bool _planActionBusy = false;
  bool _clarificationBusy = false;
  bool _followUpBusy = false;
  bool _sendBusy = false;
  bool _stopBusy = false;
  bool _starting = false;
  bool _accountSwitchBusy = false;
  var _coreKind = 'claude';
  String? _acpAgentId;
  String? _runtimeConfigScope;
  int _landingConfigEpoch = 0;
  Future<void> _defaultHarnessSave = Future.value();
  String? _editingFollowUpId;
  String? _followUpCancelBusyId;
  String? _followUpToTodoBusyId;
  bool _followUpMergeBusy = false;
  String? _followUpSplitBusyId;
  String? _followUpEscalateBusyId;
  bool _followUpQueuePauseBusy = false;
  double _lastKeyboardInset = 0;
  String? _deferredComposerRestoreRevision;

  bool get _isLanding => widget.threadId == threadSessionNewPathSegment;

  @override
  void initState() {
    super.initState();
    _promptController.text = widget.initialDraft?.prompt ?? '';
    _attachments.addAll(widget.initialDraft?.attachments ?? const []);
    WidgetsBinding.instance.addObserver(this);
    _promptController.addListener(() {
      if (_isLanding && mounted) setState(() {});
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (_isLanding) {
        unawaited(_initLandingRuntimeConfig());
        return;
      }
      final thread = ref.read(threadSessionProvider(widget.threadId)).thread;
      ref.read(runtimeConfigProvider.notifier).state = thread?.runtimeConfig;
    });
  }

  @override
  void didUpdateWidget(covariant ThreadSessionScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.threadId != widget.threadId) {
      _clearSubagentDraft();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (_isLanding) {
          _runtimeConfigScope = null;
          unawaited(_initLandingRuntimeConfig());
          return;
        }
        final thread = ref.read(threadSessionProvider(widget.threadId)).thread;
        if (oldWidget.threadId == threadSessionNewPathSegment) {
          // Landing → live session handoff: keep composer controllers; seed already
          // applied. Pull runtime config from the new session when available.
          if (thread?.runtimeConfig != null) {
            ref.read(runtimeConfigProvider.notifier).state =
                thread!.runtimeConfig;
          }
          return;
        }
        ref.read(runtimeConfigProvider.notifier).state = thread?.runtimeConfig;
      });
    }
  }

  @override
  void didChangeMetrics() {
    if (!mounted || _isLanding) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _isLanding) return;
      final inset = MediaQuery.viewInsetsOf(context).bottom;
      if (inset > _lastKeyboardInset &&
          !_scrollCoordinator.userDetachedFromBottom) {
        _scrollCoordinator.scrollToEnd();
      }
      _lastKeyboardInset = inset;
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      if (!_isLanding) {
        unawaited(_refreshFollowUps());
        final notifier = ref.read(
          threadSessionProvider(widget.threadId).notifier,
        );
        unawaited(notifier.refreshComposerRestore());
        unawaited(notifier.recoverProjection());
        unawaited(notifier.ensureThreadLoaded());
        final workspacePath =
            ref
                .read(threadSessionProvider(widget.threadId))
                .thread
                ?.workspacePath ??
            '';
        if (workspacePath.isNotEmpty) {
          refreshWorkspaceChanges(ref, workspacePath);
        }
      }
      _syncSessionWakeLock();
      return;
    }
    if (state == AppLifecycleState.resumed && !_isLanding) {
      final thread = ref.read(threadSessionProvider(widget.threadId)).thread;
      if (usesChatGptLogin(
        coreKind: thread?.coreKind,
        runtimeConfig: thread?.runtimeConfig,
      )) {
        unawaited(
          ref
              .read(composerPredictionProvider(widget.threadId).notifier)
              .syncFromDesktop(),
        );
      }
    }
    if (state == AppLifecycleState.inactive ||
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        state == AppLifecycleState.detached) {
      unawaited(sessionWakeLock.disable());
    }
  }

  @override
  void deactivate() {
    if (_editingFollowUpId != null) {
      final rpc = ref.read(desktopRpcProvider);
      if (rpc != null) {
        unawaited(rpc.followUpSetEditing(threadId: widget.threadId));
      }
      _editingFollowUpId = null;
    }
    unawaited(ref.read(ecoTtsServiceProvider).stop());
    unawaited(sessionWakeLock.disable());
    super.deactivate();
  }

  @override
  void dispose() {
    _clearSubagentDraft();
    WidgetsBinding.instance.removeObserver(this);
    unawaited(sessionWakeLock.disable());
    _imageDisplayGalleryController.dispose();
    _multiAgentsFloatingController.dispose();
    _promptController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<ImageViewReadData> _loadImageDisplayArtifactBytes(
    String artifactId, {
    ImageDisplayThumbnailQuality? thumbnailQuality,
    void Function(int receivedBytes, int totalBytes)? onProgress,
  }) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) {
      throw const ImageViewReadException(
        ImageViewReadFailureCode.bridgeUnavailable,
      );
    }
    return thumbnailQuality != null
        ? rpc.readImageDisplayThumbnail(artifactId, quality: thumbnailQuality)
        : rpc.readImageDisplay(artifactId, onProgress: onProgress);
  }

  void _revealImageDisplayGallery(String artifactId) {
    _multiAgentsFloatingController.collapse();
    _imageDisplayGalleryController.reveal(artifactId: artifactId);
  }

  /// Legacy lifecycle clock: `thread.*` events own queued/approval transitions.
  bool _isRunning(ThreadSummary? thread) {
    if (thread == null) return false;
    return thread.status == 'running' || thread.status == 'queued';
  }

  /// Whether the V2 stream is trustworthy enough to own the run state.
  bool _v2OwnsRunState(ConversationV2SessionState v2) {
    return v2.syncState == ConversationV2SyncState.catchingUp ||
        v2.syncState == ConversationV2SyncState.live;
  }

  /// Joins the two clocks the session state arrives on.
  ///
  /// The Feed renders from the V2 event stream while the running status arrives
  /// on the legacy `thread.*` channel, and the two are applied independently.
  /// Leaving the running state early makes the composer switch back to send
  /// while the Feed is still printing the answer, so the session may only leave
  /// it once both agree: the lifecycle reports a terminal status *and* V2 has no
  /// active run (whose `run.completed` is emitted after the final message in the
  /// same ordered stream).
  bool _isSessionRunning(
    ThreadSummary? thread, [
    ConversationV2SessionState? v2,
  ]) {
    final ConversationV2SessionState v2State =
        v2 ?? ref.read(conversationV2SessionProvider(widget.threadId));
    return resolveSessionRunning(
      lifecycleRunning: _isRunning(thread),
      v2StreamTrusted: _v2OwnsRunState(v2State),
      runs: v2State.runs,
    );
  }

  bool _shouldKeepScreenAwake(ThreadSummary? thread) {
    // Landing send (_starting) must also keep the screen on until handoff.
    return _starting || (!_isLanding && _isSessionRunning(thread));
  }

  void _syncSessionWakeLock([ThreadSummary? thread]) {
    final current =
        thread ??
        (_isLanding
            ? null
            : ref.read(threadSessionProvider(widget.threadId)).thread);
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    final foreground =
        lifecycle == null || lifecycle == AppLifecycleState.resumed;
    unawaited(
      sessionWakeLock.sync(foreground && _shouldKeepScreenAwake(current)),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_isLanding) {
      _syncSessionWakeLock(null);
      return _buildLanding(context);
    }

    ref.listen<ThreadRuntimeConfig?>(
      threadSessionProvider(
        widget.threadId,
      ).select((state) => state.thread?.runtimeConfig),
      (previous, next) {
        if (next != null && next != previous) {
          ref.read(runtimeConfigProvider.notifier).state = next;
          if (previous == null || quotaPoolRouteIdentity(previous) != quotaPoolRouteIdentity(next)) {
            ref.invalidate(accountQuotaPoolSnapshotProvider(AccountQuotaPoolRequest(threadId: widget.threadId)));
          }
        }
      },
    );
    // Session policy and the selected Harness are authoritative on the paired
    // desktop. A stream token is not a policy change; invalidate only on real
    // route/lifecycle changes or an actual switch receipt.
    ref.listen(threadSessionProvider(widget.threadId).select((state) => (
      coreKind: state.thread?.coreKind,
      acpAgentId: state.thread?.acpAgentId,
      status: state.thread?.status,
      cancelling: state.thread?.cancelling,
    )), (previous, next) {
      if (previous != next) {
        ref.invalidate(accountQuotaPoolSnapshotProvider(AccountQuotaPoolRequest(threadId: widget.threadId)));
      }
    });
    final session = ref.watch(
      threadSessionProvider(widget.threadId).select(
        (state) => (
          loading: state.loading,
          error: state.error,
          thread: state.thread,
          titleGenerating: state.titleGenerating,
          pendingPlan: state.pendingPlan,
          pendingBash: state.pendingBash,
          pendingClarification: state.pendingClarification,
          followUps: state.followUps,
          billing: state.billing,
          contextSnapshot: state.contextSnapshot,
          composerRestore: state.composerRestore,
          runProjection: state.runProjection,
          projectionReady: isProjectionFeedReady(state.runProjection),
          projectionSettled: state.projectionSettled,
          projectionSynchronizing: state.projectionSynchronizing,
        ),
      ),
    );
    final conversationV2 = ref.watch(
      conversationV2SessionProvider(widget.threadId).select(
        (state) => (
          syncState: state.syncState,
          pendingBash: state.pendingBash,
          pendingPlan: state.pendingPlan,
          pendingClarification: state.pendingClarification,
          error: state.error,
          projectionExtras: state.projectionExtras,
          v2Running: resolveSessionRunning(
            lifecycleRunning: false,
            v2StreamTrusted: _v2OwnsRunState(state),
            runs: state.runs,
          ),
        ),
      ),
    );
    final conversationV2ContentReady =
        conversationV2.syncState != ConversationV2SyncState.uninitialized &&
        conversationV2.syncState != ConversationV2SyncState.bootstrapping;
    final runtimeConfig =
        ref.watch(runtimeConfigProvider) ??
        session.thread?.runtimeConfig ??
        buildDefaultRuntimeConfig();
    final thread = session.thread;
    final workspacePath = thread?.workspacePath ?? '';
    final projectName = workspacePath.isEmpty
        ? null
        : (ref
                  .watch(projectWorkspaceContextProvider)
                  .valueOrNull
                  ?.projectNames[normalizeProjectPath(workspacePath)] ??
              workspaceDisplayName(workspacePath));
    final landingHero = landingHeroText(
      workspacePath: workspacePath.isEmpty ? null : workspacePath,
      projectName: projectName,
      l10n: context.l10n,
    );
    final gitStatusAsync = workspacePath.isNotEmpty && !session.loading
        ? ref.watch(gitStatusProvider(workspacePath))
        : const AsyncValue<GitWorkingTreeStatus?>.data(null);
    final gitStatus = gitStatusAsync.valueOrNull;
    final workspaceChanges = ref.watch(
      workspacePillSummaryProvider(workspacePath),
    );
    final changesLoading = ref.watch(
      workspacePillLoadingProvider(workspacePath),
    );
    final isRunning = _isRunning(thread) || conversationV2.v2Running;
    _syncSessionWakeLock(thread);
    final stopping = _stopBusy || (thread?.cancelling == true);
    final sessionContentBooting = isSessionContentBooting(
      hasError: session.error != null && !conversationV2ContentReady,
      projectionReady: session.projectionReady || conversationV2ContentReady,
      projectionSettled:
          session.projectionSettled || conversationV2ContentReady,
      projectionSynchronizing:
          session.projectionSynchronizing && !conversationV2ContentReady,
      loading: session.loading && !conversationV2ContentReady,
      thread: thread,
    );
    final showLanding =
        !sessionContentBooting &&
        !session.loading &&
        session.error == null &&
        !isRunning &&
        !session.projectionReady &&
        !conversationV2ContentReady;
    final followUpMode = shouldComposerUseFollowUpQueue(
      // `isRunning` is the joined clock: while a V2 run is still active the
      // composer must keep queueing instead of starting a new turn, even if the
      // lifecycle status already reported its terminal value.
      status: isRunning ? 'running' : thread?.status,
      editingFollowUpId: _editingFollowUpId,
      followUpQueuePaused: thread?.followUpQueuePaused ?? false,
    );
    // The V2 controller reads actionable requests from the desktop's current
    // pending registry. A bootstrap/history summary cannot resurrect one.
    final useConversationV2Interactions =
        conversationV2.syncState != ConversationV2SyncState.uninitialized;
    final pendingBash = useConversationV2Interactions
        ? conversationV2.pendingBash
        : session.pendingBash;
    final pendingPlan = useConversationV2Interactions
        ? conversationV2.pendingPlan
        : session.pendingPlan;
    final pendingClarification = useConversationV2Interactions
        ? conversationV2.pendingClarification
        : session.pendingClarification;
    final isAwaitingPlan = thread != null && pendingPlan?.threadId == thread.id;
    final canStopThread = isRunning || isAwaitingPlan;
    final planFailureMessage = isAwaitingPlan
        ? extractPlanFailureMessage(thread.message)
        : null;
    final showBashApproval =
        pendingBash != null && pendingBash.threadId == thread?.id;
    final showPlanApproval =
        pendingPlan != null && pendingPlan.threadId == thread?.id;
    final showClarification =
        pendingClarification != null &&
        pendingClarification.threadId == thread?.id;
    final queuedFollowUps = queuedThreadFollowUps(session.followUps);

    ref.listen(threadSessionProvider(widget.threadId), (previous, next) {
      if (next.loading) return;
      final previousProjection = previous?.runProjection;
      final nextProjection = next.runProjection;
      final projectionBecameReady =
          !isProjectionFeedReady(previousProjection) &&
          isProjectionFeedReady(nextProjection);
      if (projectionBecameReady) {
        ref
            .read(threadSessionRevealedProvider.notifier)
            .update((revealed) => {...revealed, widget.threadId});
        _scrollCoordinator.forceScrollToEnd();
      }
      final restore = next.composerRestore;
      if (restore != null &&
          restore.revision.isNotEmpty &&
          previous?.composerRestore?.revision != restore.revision) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) unawaited(_applyComposerRestore(restore));
        });
      }
      final prevThread = previous?.thread;
      final nextThread = next.thread;
      if (prevThread != null &&
          nextThread != null &&
          isThreadBusy(prevThread) &&
          !isThreadBusy(nextThread)) {
        final path = nextThread.workspacePath;
        if (path.isNotEmpty) {
          refreshWorkspaceChanges(ref, path);
        }
      }
      if (_stopBusy) {
        final liveThread = next.thread;
        if (liveThread == null ||
            (!_isSessionRunning(liveThread) && liveThread.cancelling != true)) {
          setState(() => _stopBusy = false);
        }
      }
      if (nextThread?.status == 'running' && prevThread?.status != 'running') {
        final provider = composerPredictionProvider(widget.threadId);
        if (ref.exists(provider)) {
          ref.read(provider.notifier).clearLocal();
        }
      }
    });

    final isCodexLoginThread = usesChatGptLogin(
      coreKind: thread?.coreKind,
      runtimeConfig: thread?.runtimeConfig,
    );
    final composerPredictionsEnabled =
        ref
            .watch(workflowSettingsProvider)
            .valueOrNull
            ?.composerPredictionsEnabled ??
        true;
    final threadPrediction = isCodexLoginThread
        ? ref.watch(composerPredictionProvider(widget.threadId))
        : null;
    final activeComposerPrediction =
        composerPredictionsEnabled &&
            isCodexLoginThread &&
            !isRunning &&
            !isAwaitingPlan &&
            !followUpMode &&
            !showBashApproval &&
            !showPlanApproval &&
            !showClarification &&
            _editingFollowUpId == null
        ? threadPrediction?.suggestion
        : null;

    final hasWorkspaceChanges = workspaceChanges?.hasChanges ?? false;
    final hasFloatingComposerContent =
        hasWorkspaceChanges ||
        queuedFollowUps.isNotEmpty ||
        _editingFollowUpId != null;

    final imageDisplayArtifacts =
        ref
            .watch(threadImageDisplayArtifactsProvider(widget.threadId))
            .valueOrNull ??
        const [];
    final thumbnailQuality = ref.watch(imageDisplayThumbnailQualityProvider);
    final floatingComposer =
        hasFloatingComposerContent || conversationV2.error != null
        ? Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (conversationV2.error != null)
                Padding(
                  padding: composerStackOuterPadding,
                  child: Semantics(
                    liveRegion: true,
                    child: Container(
                      key: const ValueKey('thread-sync-error-notice'),
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      decoration: BoxDecoration(
                        color: ecoColors(context).bgElevated,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: ecoColors(context).borderSubtle,
                        ),
                      ),
                      child: Text(
                        localizedAppError(conversationV2.error!, context.l10n),
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: ecoColors(context).textSecondary,
                          height: 1.4,
                        ),
                      ),
                    ),
                  ),
                ),
              if (hasWorkspaceChanges)
                WorkspaceChangesPill(
                  summary: workspaceChanges,
                  busy: changesLoading,
                  onTap: workspacePath.isNotEmpty
                      ? () {
                          refreshWorkspaceChanges(ref, workspacePath);
                          showWorkspaceDiffReviewSheet(
                            context: context,
                            ref: ref,
                            workspacePath: workspacePath,
                          );
                        }
                      : null,
                ),
              if (queuedFollowUps.isNotEmpty)
                FollowUpQueueBar(
                  followUps: queuedFollowUps,
                  editingFollowUpId: _editingFollowUpId,
                  queuePaused: thread?.followUpQueuePaused ?? false,
                  pauseBusy: _followUpQueuePauseBusy,
                  cancelBusyId: _followUpCancelBusyId,
                  moveToTodoBusyId: _followUpToTodoBusyId,
                  mergeBusy: _followUpMergeBusy,
                  splitBusyId: _followUpSplitBusyId,
                  onMoveToTodo: _moveFollowUpToTodo,
                  onMerge: _mergeFollowUps,
                  onSplit: _splitFollowUp,
                  onMergeSelectingChange: _setFollowUpMergeSelecting,
                  escalateBusyId: _followUpEscalateBusyId,
                  onEscalate: (followUp) => _escalateFollowUp(followUp),
                  onEdit: _startEditingFollowUp,
                  onDelete: (followUp) => _deleteFollowUp(followUp),
                  onReorder: (oldIndex, newIndex) =>
                      _reorderFollowUps(queuedFollowUps, oldIndex, newIndex),
                  onTogglePause: _toggleFollowUpQueuePaused,
                ),
            ],
          )
        : null;

    final multiAgentsAsync = ref.watch(multiAgentsSnapshotProvider);
    final multiAgentsSnapshot =
        multiAgentsAsync.valueOrNull ?? MultiAgentsSnapshot.empty;
    final hasMultiAgentsFloating =
        multiAgentsSnapshot.runsForThread(widget.threadId).isNotEmpty;
    final hasFloatingOverlays =
        hasMultiAgentsFloating || imageDisplayArtifacts.isNotEmpty;

    return PopScope(
      onPopInvokedWithResult: (didPop, result) {
        if (didPop) {
          ref.read(ecoTtsServiceProvider).stop();
        }
      },
      child: Scaffold(
        resizeToAvoidBottomInset: false,
        extendBodyBehindAppBar: true,
        backgroundColor: ecoColors(context).bgFeed,
        appBar: buildThreadSessionAppBar(
          context,
          ref,
          title: thread?.title ?? '',
          prompt: thread?.prompt ?? '',
          workspacePath: workspacePath,
          threadId: widget.threadId,
          projectName: projectName,
          runtimeConfig: runtimeConfig,
          isRunning: isRunning,
          onOpenAccountQuotaPool: () => _openAccountQuotaPool(
            AccountQuotaPoolRequest(threadId: widget.threadId),
          ),
          titleGenerating: session.titleGenerating,
          gitStatus: gitStatus,
          onRevealImageDisplay: imageDisplayArtifacts.isEmpty
              ? null
              : () =>
                    _revealImageDisplayGallery(imageDisplayArtifacts.last.id),
        ),
        body: ThreadSessionConversationLayout(
          floatingComposer: floatingComposer,
          floatingOverlayBuilder: !hasFloatingOverlays
              ? null
              : (controlsBottomInset) {
                  final multiAgentsOverlay = hasMultiAgentsFloating
                      ? MultiAgentsFloatingCanvas(
                          threadId: widget.threadId,
                          snapshot: multiAgentsSnapshot,
                          controller: _multiAgentsFloatingController,
                          bottomInset: controlsBottomInset,
                          onExpandedChanged: (expanded) {
                            if (expanded) {
                              _imageDisplayGalleryController.collapse();
                            }
                            if (mounted &&
                                _multiAgentsCanvasExpanded != expanded) {
                              setState(
                                () => _multiAgentsCanvasExpanded = expanded,
                              );
                            }
                          },
                          onNavigateThread: _navigateToMultiAgentsThread,
                          onOpenFlowSheet:
                              (sourceThreadId, {initialRunId}) => unawaited(
                                showMultiAgentsFlowSheet(
                                  context,
                                  sourceThreadId: sourceThreadId,
                                  currentThreadId: widget.threadId,
                                  initialRunId: initialRunId,
                                  onNavigateThread:
                                      _navigateToMultiAgentsThread,
                                ),
                              ),
                        )
                      : null;
                  final imageOverlay = imageDisplayArtifacts.isNotEmpty
                      ? ImageDisplayFloatingGallery(
                          artifacts: imageDisplayArtifacts,
                          controller: _imageDisplayGalleryController,
                          bottomInset: controlsBottomInset,
                          topOffset: hasMultiAgentsFloating ? 48 : 0,
                          thumbnailQuality: thumbnailQuality,
                          onExpandedChanged: (expanded) {
                            if (expanded) {
                              _multiAgentsFloatingController.collapse();
                            }
                          },
                          loadThumbnail: (id) => _loadImageDisplayArtifactBytes(
                            id,
                            thumbnailQuality: thumbnailQuality,
                          ),
                          loadBytes: _loadImageDisplayArtifactBytes,
                          onDeleteArtifact: (id) async {
                            final rpc = ref.read(desktopRpcProvider);
                            if (rpc == null) {
                              throw StateError('Desktop is not connected');
                            }
                            try {
                              await rpc.deleteImageDisplayArtifact(id);
                            } finally {
                              ref.invalidate(
                                threadImageDisplayArtifactsProvider(
                                  widget.threadId,
                                ),
                              );
                            }
                          },
                        )
                      : null;
                  if (multiAgentsOverlay != null && imageOverlay == null) {
                    return multiAgentsOverlay;
                  }
                  if (imageOverlay != null && multiAgentsOverlay == null) {
                    return imageOverlay;
                  }
                  return Positioned.fill(
                    child: Stack(
                      clipBehavior: Clip.none,
                      children: _multiAgentsCanvasExpanded
                          ? [imageOverlay!, multiAgentsOverlay!]
                          : [multiAgentsOverlay!, imageOverlay!],
                    ),
                  );
                },
          foreground: sessionContentBooting
              ? SessionContentBootLoading(
                  semanticLabel: context.l10n.feedOpening,
                  continueFromLaunchSplash: false,
                )
              : null,
          feedBuilder: (context, feedBottomInset, controlsBottomInset) =>
              session.error != null && !conversationV2ContentReady
              ? Center(
                  child: Text(localizedAppError(session.error!, context.l10n)),
                )
              : showLanding
              ? Padding(
                  padding: EdgeInsets.fromLTRB(
                    32,
                    sessionContentTopPadding(context),
                    32,
                    32 + feedBottomInset,
                  ),
                  child: Align(
                    alignment: Alignment.center,
                    child: Text(
                      landingHero,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.headlineSmall
                          ?.copyWith(fontWeight: FontWeight.w600, height: 1.35),
                    ),
                  ),
                )
              : _ThreadSessionFeedPane(
                  threadId: widget.threadId,
                  targetMessageId: widget.initialMessageId,
                  scrollController: _scrollController,
                  scrollCoordinator: _scrollCoordinator,
                  isRunning: isRunning,
                  stopping: stopping,
                  extraTopPadding: 0,
                  feedBottomInset: feedBottomInset,
                  controlsBottomInset: controlsBottomInset,
                  onOpenImageDisplayArtifact: _revealImageDisplayGallery,
                ),
          composer: IgnorePointer(
            ignoring: sessionContentBooting,
            child: Opacity(
              opacity: sessionContentBooting ? 0 : 1,
              child: ComposerKeyboardInset(
                child: ComposerDockShell(
                  child: AnimatedSwitcher(
                    duration: const Duration(milliseconds: 280),
                    switchInCurve: Curves.easeOutCubic,
                    switchOutCurve: Curves.easeInCubic,
                    transitionBuilder: (child, animation) {
                      return FadeTransition(
                        opacity: animation,
                        child: ScaleTransition(
                          scale: Tween<double>(begin: 0.96, end: 1).animate(
                            CurvedAnimation(
                              parent: animation,
                              curve: Curves.easeOutCubic,
                            ),
                          ),
                          alignment: Alignment.bottomCenter,
                          child: child,
                        ),
                      );
                    },
                    child: showBashApproval
                        ? BashApprovalPanel(
                            key: ValueKey('bash-${pendingBash.toolUseId}'),
                            request: pendingBash,
                            busy: _bashApprovalBusy,
                            onResolve: ({required decision, feedback}) async {
                              setState(() => _bashApprovalBusy = true);
                              try {
                                if (useConversationV2Interactions) {
                                  await ref
                                      .read(
                                        conversationV2SessionProvider(
                                          widget.threadId,
                                        ).notifier,
                                      )
                                      .resolveBash(
                                        pendingBash.toolUseId,
                                        decision,
                                        feedback: feedback,
                                      );
                                } else {
                                  await ref
                                      .read(
                                        threadSessionProvider(
                                          widget.threadId,
                                        ).notifier,
                                      )
                                      .resolveBash(
                                        pendingBash.toolUseId,
                                        decision,
                                        feedback: feedback,
                                      );
                                }
                              } catch (error) {
                                if (context.mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(
                                        localizedAppError(error, context.l10n),
                                      ),
                                    ),
                                  );
                                }
                              } finally {
                                if (mounted) {
                                  setState(() => _bashApprovalBusy = false);
                                }
                              }
                            },
                            onSkip: () async {
                              setState(() => _bashApprovalBusy = true);
                              try {
                                if (useConversationV2Interactions) {
                                  await ref
                                      .read(
                                        conversationV2SessionProvider(
                                          widget.threadId,
                                        ).notifier,
                                      )
                                      .resolveBash(
                                        pendingBash.toolUseId,
                                        'denied',
                                      );
                                } else {
                                  await ref
                                      .read(
                                        threadSessionProvider(
                                          widget.threadId,
                                        ).notifier,
                                      )
                                      .resolveBash(
                                        pendingBash.toolUseId,
                                        'denied',
                                      );
                                }
                              } catch (error) {
                                if (context.mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(
                                        localizedAppError(error, context.l10n),
                                      ),
                                    ),
                                  );
                                }
                              } finally {
                                if (mounted) {
                                  setState(() => _bashApprovalBusy = false);
                                }
                              }
                            },
                          )
                        : showPlanApproval
                        ? PlanApprovalPanel(
                            key: ValueKey('plan-${pendingPlan.threadId}'),
                            plan: pendingPlan,
                            busy: _planActionBusy,
                            modelControl: thread?.coreKind == 'acp'
                                ? ComposerAcpModelControl(
                                    runtimeConfig: runtimeConfig,
                                    threadId: widget.threadId,
                                    canEdit: !_planActionBusy,
                                    acpAgentId: thread?.acpAgentId,
                                    onChanged: (config) =>
                                        ref
                                                .read(
                                                  runtimeConfigProvider
                                                      .notifier,
                                                )
                                                .state =
                                            config,
                                  )
                                : ComposerDirectMainModelControl(
                                    runtimeConfig: runtimeConfig,
                                    threadId: widget.threadId,
                                    workspacePath: workspacePath,
                                    coreKind: thread?.coreKind,
                                    canEdit: !_planActionBusy,
                                    onChanged: (config) =>
                                        ref
                                                .read(
                                                  runtimeConfigProvider
                                                      .notifier,
                                                )
                                                .state =
                                            config,
                                  ),
                            failureMessage: planFailureMessage,
                            delegationAgents:
                                const [
                                  'claude',
                                  'codex',
                                  'pi',
                                ].contains(thread?.coreKind)
                                ? listPlanDelegationAgents(
                                    thread
                                        ?.runtimeConfig
                                        ?.resolvedOrchestrationSnapshot,
                                  )
                                : const [],
                            onApproveWithSubagent: (target) => _runPlanAction(
                              () => _handlePlanApproval(
                                approve: true,
                                executionTarget: target,
                              ),
                            ),
                            multiAgentsConfigs: multiAgentsSnapshot.configs,
                            multiAgentsLoadError: multiAgentsAsync.hasError
                                ? localizedAppError(
                                    multiAgentsAsync.error!,
                                    context.l10n,
                                  )
                                : null,
                            onApproveWithMultiAgents:
                                const [
                                  'claude',
                                  'codex',
                                  'pi',
                                ].contains(thread?.coreKind)
                                ? (target) => _runPlanAction(
                                    () => _handlePlanApproval(
                                      approve: true,
                                      executionTarget: target,
                                    ),
                                  )
                                : null,
                            onScheduleExecution: () => _runPlanAction(
                              () => _schedulePlanExecution(pendingPlan),
                            ),
                            onStartNewSession: () => _runPlanAction(
                              () => _startPlanExecution(pendingPlan),
                            ),
                            onApprove: () => _runPlanAction(
                              () => _handlePlanApproval(approve: true),
                            ),
                            onDismiss: () => _runPlanAction(
                              () => _handlePlanApproval(approve: false),
                            ),
                          )
                        : showClarification
                        ? ClarificationDockPanel(
                            key: ValueKey(
                              'clarification-${pendingClarification.toolUseId}',
                            ),
                            request: pendingClarification,
                            busy: _clarificationBusy,
                            onSubmit: (selections, {customInputIndices}) =>
                                _submitClarification(
                                  pendingClarification,
                                  selections,
                                  customInputIndices: customInputIndices,
                                ),
                            onDismiss: () =>
                                _dismissClarification(pendingClarification),
                          )
                        : SessionComposer(
                            key: const ValueKey('session-composer'),
                            quotaSuggestion: thread == null || sessionContentBooting
                                ? null
                                : _quotaSuggestion(
                                    AccountQuotaPoolRequest(threadId: widget.threadId),
                                    busy: isRunning || _sendBusy || _followUpBusy,
                                  ),
                            controller: _promptController,
                            attachments: _attachments,
                            runtimeConfig: runtimeConfig,
                            threadId: widget.threadId,
                            isRunning: isRunning,
                            canStopThread: canStopThread,
                            followUpMode: followUpMode,
                            sendBusy: _followUpBusy || _sendBusy || _accountSwitchBusy,
                            routeMutationBusy: _accountSwitchBusy,
                            stopBusy: stopping,
                            hasActivity:
                                session.projectionReady ||
                                conversationV2ContentReady,
                            inputHint: _editingFollowUpId != null
                                ? context.l10n.threadEditGuidanceHint
                                : (showLanding
                                      ? composerLandingPlaceholder(context.l10n)
                                      : null),
                            prediction: activeComposerPrediction,
                            onAcceptPrediction: activeComposerPrediction != null
                                ? () => ref
                                      .read(
                                        composerPredictionProvider(
                                          widget.threadId,
                                        ).notifier,
                                      )
                                      .dismiss(cancelInFlight: false)
                                : null,
                            onDismissPrediction: activeComposerPrediction != null
                                ? () => ref
                                      .read(
                                        composerPredictionProvider(
                                          widget.threadId,
                                        ).notifier,
                                      )
                                      .dismiss()
                                : null,
                            recoveryNotice:
                                session.composerRestore != null &&
                                    _deferredComposerRestoreRevision ==
                                        session.composerRestore!.revision
                                ? session.composerRestore!.reason
                                : null,
                            onRestoreDraft:
                                session.composerRestore != null &&
                                    _deferredComposerRestoreRevision ==
                                        session.composerRestore!.revision
                                ? () => _applyComposerRestore(
                                    session.composerRestore!,
                                    overwrite: true,
                                  )
                                : null,
                            billing: conversationV2ContentReady
                                ? conversationV2.projectionExtras?.billing
                                : session.billing,
                            contextSnapshot: conversationV2ContentReady
                                ? conversationV2.projectionExtras?.context
                                : session.contextSnapshot,
                            threadStatus: thread?.status,
                            workspacePath: workspacePath,
                            coreKind: thread?.coreKind,
                            acpAgentId: thread?.acpAgentId,
                            hostUiFeatures:
                                thread?.hostUiFeatures ??
                                AcpHostUiFeatures.showAll,
                            onPickImage: _pickImage,
                            onPasteImage: _addImage,
                            onPickFile: _pickFile,
                            onRemoveAttachment: (index) =>
                                setState(() => _attachments.removeAt(index)),
                            onSend: () => _sendMessage(runtimeConfig),
                            onSendWithMode: _editingFollowUpId == null
                                ? (mode) => _sendMessage(
                                    runtimeConfig,
                                    deliveryMode: mode,
                                  )
                                : null,
                            onStop: () => _stopThread(),
                            onRuntimeConfigChanged: (config) {
                              ref.read(runtimeConfigProvider.notifier).state =
                                  config;
                            },
                          ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  ComposerSubagentDraftScope? _subagentDraft;

  void _clearSubagentDraft() {
    _subagentDraft?.invalidate();
    _subagentDraft = null;
  }

  ComposerSubagentDraftScope? _landingSubagentDraft(
    String? host,
    String workspace,
  ) {
    final existing = _subagentDraft;
    if (host == null &&
        existing?.workspacePath == workspace &&
        existing?.coreKind == _coreKind) {
      return existing;
    }
    if (host == null ||
        workspace.isEmpty ||
        !supportsDraftSubagentCoreKind(_coreKind)) {
      _clearSubagentDraft();
      return null;
    }
    if (existing?.matches(host, workspace, _coreKind) == true) return existing;
    _clearSubagentDraft();
    return _subagentDraft = ComposerSubagentDraftScope(
      hostId: host,
      workspacePath: workspace,
      coreKind: _coreKind,
    );
  }

  Widget _buildLanding(BuildContext context) {
    ref.listen(selectedDesktopIdProvider, (previous, next) {
      if (previous != null && previous != next) {
        _clearSubagentDraft();
        ref.read(runtimeConfigProvider.notifier).state = null;
        _runtimeConfigScope = null;
        unawaited(_initLandingRuntimeConfig());
      }
    });

    final workspacePath =
        ref.watch(selectedProjectPathProvider).valueOrNull ?? '';
    ref.listen(selectedProjectPathProvider, (previous, next) {
      if (previous?.valueOrNull != next.valueOrNull) {
        _clearSubagentDraft();
        ref.read(runtimeConfigProvider.notifier).state = null;
        _runtimeConfigScope = null;
        unawaited(_initLandingRuntimeConfig());
      }
    });
    final subagentDraft = _landingSubagentDraft(
      ref.watch(desktopRpcProvider)?.desktopDeviceId,
      workspacePath,
    );
    final modelSettings = ref.watch(modelSettingsProvider);
    final workflow = ref.watch(workflowSettingsProvider);
    final mcpSettings = ref.watch(mcpSettingsProvider);
    final projectOrchestration = workspacePath.isEmpty
        ? const AsyncValue<ProjectOrchestrationSettingsSnapshot?>.data(null)
        : ref.watch(projectOrchestrationSettingsProvider(workspacePath));
    final draftRuntimeConfig =
        ref.watch(runtimeConfigProvider) ??
        (projectOrchestration.hasValue
            ? buildDefaultRuntimeConfig(
                modelSettings: modelSettings.valueOrNull,
                workflow: workflow.valueOrNull,
                mcpServers: mcpSettings.valueOrNull?.servers,
                orchestrationSelection:
                    projectOrchestration.valueOrNull?.orchestrationSelection,
                coreKind: _coreKind,
                acpAgentId: _coreKind == 'acp' ? _acpAgentId : null,
              )
            : ThreadRuntimeConfig(
                subagentEnabled: defaultSubagentAvailability(),
                sessionMode: 'agent',
                bashReviewMode: normalizeBashReviewMode(
                  workflow.valueOrNull?.defaultBashReviewMode,
                ),
              ));
    final runtimeConfig =
        ref
            .watch(
              newThreadComposerRuntimeConfigProvider((
                runtimeConfig: draftRuntimeConfig,
                workspacePath: workspacePath,
              )),
            )
            .valueOrNull ??
        draftRuntimeConfig;
    final gitStatusAsync = workspacePath.isNotEmpty
        ? ref.watch(gitStatusProvider(workspacePath))
        : const AsyncValue<GitWorkingTreeStatus?>.data(null);
    final gitStatus = gitStatusAsync.valueOrNull;
    final workspaceChanges = ref.watch(
      workspacePillSummaryProvider(workspacePath),
    );
    final changesLoading = ref.watch(
      workspacePillLoadingProvider(workspacePath),
    );
    final projectsAsync = ref.watch(projectListProvider);
    final projectPath = normalizeProjectPath(workspacePath);
    EcoProject? project;
    for (final item in projectsAsync.valueOrNull ?? const <EcoProject>[]) {
      if (item.path == projectPath) {
        project = item;
        break;
      }
    }

    return Scaffold(
      resizeToAvoidBottomInset: false,
      extendBodyBehindAppBar: true,
      backgroundColor: ecoColors(context).bgFeed,
      appBar: buildThreadSessionAppBar(
        context,
        ref,
        title: context.l10n.threadNew,
        workspacePath: workspacePath,
        projectName: project?.name,
        runtimeConfig: runtimeConfig,
        isRunning: _starting,
        onOpenAccountQuotaPool: () => _openAccountQuotaPool(
          AccountQuotaPoolRequest(coreKind: _coreKind, acpAgentId: _acpAgentId,
              runtimeConfig: runtimeConfig),
        ),
        gitStatus: gitStatus,
        showNewThreadAction: false,
      ),
      body: ref.watch(runtimeConfigProvider) == null
          ? const Center(child: CircularProgressIndicator())
          : ThreadSessionLandingLayout(
              prompt: landingHeroText(
                workspacePath: workspacePath,
                isHomeProject: project?.isHome ?? false,
                projectName: project?.name,
                l10n: context.l10n,
              ),
              composer: ComposerKeyboardInset(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    WorkspaceChangesPill(
                      summary: workspaceChanges,
                      busy: changesLoading,
                      onTap: workspacePath.isNotEmpty
                          ? () {
                              refreshWorkspaceChanges(ref, workspacePath);
                              showWorkspaceDiffReviewSheet(
                                context: context,
                                ref: ref,
                                workspacePath: workspacePath,
                              );
                            }
                          : null,
                    ),
                    ComposerDockShell(
                      child: SessionComposer(
                        quotaSuggestion: _quotaSuggestion(
                          AccountQuotaPoolRequest(coreKind: _coreKind,
                              acpAgentId: _acpAgentId, runtimeConfig: runtimeConfig),
                          busy: _starting,
                        ),
                        controller: _promptController,
                        attachments: _attachments,
                        runtimeConfig: runtimeConfig,
                        threadId: '',
                        subagentDraft: subagentDraft,
                        isRunning: false,
                        sendBusy: _starting || _accountSwitchBusy,
                        routeMutationBusy: _accountSwitchBusy,
                        hasActivity: false,
                        inputHint: composerLandingPlaceholder(context.l10n),
                        workspacePath: workspacePath,
                        coreKind: _coreKind,
                        acpAgentId: _coreKind == 'acp' ? _acpAgentId : null,
                        onHarnessChanged: _handleLandingHarnessChanged,
                        onPickImage: _pickImage,
                        onPasteImage: _addImage,
                        onPickFile: _pickFile,
                        onRemoveAttachment: (index) =>
                            setState(() => _attachments.removeAt(index)),
                        onSend: _startNewThread,
                        onScheduledThreadCreated: (threadId) {
                          _clearSubagentDraft();
                          unawaited(
                            ref.read(threadListProvider.notifier).refresh(),
                          );
                          ref.invalidate(projectWorkspaceContextProvider);
                          context.go('/threads/$threadId');
                        },
                        onStop: () {},
                        onRuntimeConfigChanged: (config) {
                          final previous = ref.read(runtimeConfigProvider);
                          ref.read(runtimeConfigProvider.notifier).state =
                              config;
                          if (_coreKind == 'acp' &&
                              _acpAgentId == 'antigravity' &&
                              config.antigravityAccountId !=
                                  previous?.antigravityAccountId &&
                              config.antigravityAccountId?.trim().isNotEmpty ==
                                  true) {
                            unawaited(
                              _saveDefaultHarness(
                                'acp',
                                acpAgentId: 'antigravity',
                                antigravityAccountId: config
                                    .antigravityAccountId!
                                    .trim(),
                              ),
                            );
                          }
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
    );
  }

  Widget _quotaSuggestion(
    AccountQuotaPoolRequest request, {
    required bool busy,
  }) {
    return AccountQuotaPoolSuggestion(
      request: request,
      busy: busy || _accountSwitchBusy,
      onSwitch: (target) =>
          _switchQuotaPoolAccount(request, target, recommendation: true),
    );
  }

  Future<void> _openAccountQuotaPool(AccountQuotaPoolRequest request) =>
      showAccountQuotaPool(
        context: context,
        request: request,
        onSwitch: (target) => _switchQuotaPoolAccount(request, target),
      );

  /// Re-read the paired desktop's actual pool, permission and selected route
  /// at the user action. Only display success after the existing native
  /// mutation acknowledges this exact thread and account. Drafts remain drafts.
  Future<bool> _switchQuotaPoolAccount(
    AccountQuotaPoolRequest request,
    AccountQuotaPoolSwitchTarget target, {
    bool recommendation = false,
  }) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null ||
        _accountSwitchBusy ||
        _starting ||
        _sendBusy ||
        _followUpBusy ||
        _stopBusy ||
        _planActionBusy ||
        _clarificationBusy ||
        _bashApprovalBusy) {
      return false;
    }
    final id = widget.threadId;
    final draft = _isLanding;
    final epoch = _landingConfigEpoch;
    final workspace = draft
        ? ref.read(selectedProjectPathProvider).valueOrNull ?? ''
        : '';
    final originalDraft = ref.read(runtimeConfigProvider);
    if (draft &&
        (request.coreKind != _coreKind ||
            request.acpAgentId != _acpAgentId ||
            originalDraft == null ||
            request.runtimeConfig == null ||
            quotaPoolRouteIdentity(request.runtimeConfig!) !=
                quotaPoolRouteIdentity(originalDraft))) {
      return false;
    }
    bool current() =>
        mounted &&
        widget.threadId == id &&
        ref.read(desktopRpcProvider)?.desktopDeviceId == rpc.desktopDeviceId &&
        (!draft ||
            (_landingConfigEpoch == epoch &&
                identical(ref.read(runtimeConfigProvider), originalDraft) &&
                (ref.read(selectedProjectPathProvider).valueOrNull ?? '') ==
                    workspace));
    if (!draft && _isSessionRunning(ref.read(threadSessionProvider(id)).thread)) {
      return false;
    }
    setState(() => _accountSwitchBusy = true);
    try {
      final snapshot = await rpc.mobileQuotaPoolSnapshot(request);
      if (!current() ||
          !snapshot.allows(target, recommendation: recommendation)) {
        return false;
      }
      final live = draft ? null : await rpc.getThread(id);
      if (!current() ||
          (!draft &&
              (live == null ||
                  live.id != id ||
                  live.cancelling ||
                  const {'running', 'queued'}.contains(live.status) ||
                  (live.status == 'awaiting_plan' && !(target.provider == 'codex' &&
                    live.runtimeConfig != null && quotaPoolIsCodexLogin(live.runtimeConfig!,live.coreKind)))))) {
        return false;
      }
      final source = draft ? originalDraft : live!.runtimeConfig;
      if (source == null) return false;
      final sourceCore = draft ? _coreKind : live!.coreKind;
      final sourceAcp = draft ? _acpAgentId : live!.acpAgentId;
      final route = quotaPoolTargetHarness(target.provider);
      final sameCodexLogin =
          target.provider == 'codex' &&
          quotaPoolIsCodexLogin(source, sourceCore);
      final settings = await ref.read(modelSettingsProvider.future);
      final workflow = await ref.read(workflowSettingsProvider.future);
      if (!current()) return false;
      ThreadRuntimeConfig? next;
      if (target.provider == 'codex') {
        final savedSelection =
            source.orchestrationSelection ??
            source.resolvedOrchestrationSnapshot?.selection;
        final projectPath = draft ? workspace : live!.workspacePath;
        final project = projectPath.isEmpty
            ? null
            : await ref.read(
                projectOrchestrationSettingsProvider(projectPath).future,
              );
        final selection = sameCodexLogin
            ? savedSelection
            : project?.orchestrationSelection ??
                  workflow?.defaultOrchestrationSelection;
        OrchestrationModelRef? base =
            selection?.mainModel ??
            (sameCodexLogin
                ? source.resolvedOrchestrationSnapshot?.mainAgent.modelRef
                : null) ??
            settings?.mainAgentConfigs
                .where((agent) => agent.id == selection?.mainAgentConfigId)
                .firstOrNull
                ?.modelRef;
        if (base?.providerId != 'openai') base = null;
        var loginModel = base == null
            ? null
            : codexModelForQuotaPoolAccount(base, target.accountId);
        if (loginModel == null) {
          var catalog = await rpc.listCodexAccountModels();
          if (catalog.isEmpty) catalog = await rpc.refreshCodexAccountModels();
          loginModel = chooseActualCodexPoolModel(catalog, target.accountId);
        }
        if (loginModel == null) return false;
        final selectionWithModel =
            (selection ??
                    const OrchestrationSelection(
                      mainAgentConfigId: '',
                      mainPrompt: BuiltinMainAgentPromptSelection(),
                      subagents: NoneSubagentSelection(),
                    ))
                .copyWith(mainModel: loginModel);
        // Preserve the existing login model/config for same-Harness switching.
        // A different Harness uses its normal project/global selection builder.
        final baseConfig = sameCodexLogin
            ? source
            : buildDefaultRuntimeConfig(
                modelSettings: settings,
                workflow: workflow,
                mcpServers: ref.read(mcpSettingsProvider).valueOrNull?.servers,
                orchestrationSelection: selectionWithModel,
                coreKind: 'codex',
              ).copyWith(
                sessionMode: source.sessionMode,
                bashReviewMode: source.bashReviewMode,
                mcpServersEnabled: source.mcpServersEnabled,
                integrationsEnabled: source.integrationsEnabled,
                skillsEnabled: source.skillsEnabled,
                auxiliaryModel: source.auxiliaryModel,
                approvalModel: source.approvalModel,
                visionModel: source.visionModel,
              );
        next = quotaPoolCodexRuntimeConfig(
          config: baseConfig,
          selection: selectionWithModel,
          model: loginModel,
          preserveCodexOverride: sameCodexLogin,
        );
      } else if (target.provider == 'antigravity') {
        final preferred = sourceCore == 'acp' && sourceAcp == 'antigravity'
            ? source.antigravityModelId
            : null;
        final catalog = await rpc.listAntigravityAccountCatalog(
          target.accountId,
          modelId: preferred,
        );
        final modelId = verifiedPoolAcpModel(catalog.models, preferred);
        if (modelId == null) return false;
        final level =
            preferred == modelId &&
                catalog.thinkingLevels.containsKey(
                  source.antigravityThinkingLevel,
                )
            ? source.antigravityThinkingLevel
            : catalog.currentThinkingLevel;
        next =
            buildAcpRuntimeConfig(
              workflow: workflow,
              acpAgentId: 'antigravity',
              antigravityAccountId: target.accountId,
              antigravityModelId: modelId,
              antigravityThinkingLevel: level,
              sessionMode: source.sessionMode,
              bashReviewMode: source.bashReviewMode,
              subagentEnabled: source.subagentEnabled,
              auxiliaryModel: source.auxiliaryModel,
              approvalModel: source.approvalModel,
              visionModel: source.visionModel,
              mcpServersEnabled: source.mcpServersEnabled,
              integrationsEnabled: source.integrationsEnabled,
            ).copyWith(
              skillsEnabled: source.skillsEnabled,
              antigravityLoginGeneration: target.version,
            );
      } else if (target.provider == 'grok') {
        final catalog = await rpc.listGrokAccountModels(target.accountId);
        final preferred = sourceCore == 'acp' && sourceAcp != 'antigravity'
            ? source.grokModelId
            : null;
        final modelId = verifiedPoolAcpModel(catalog, preferred);
        if (modelId == null) return false;
        next = buildAcpRuntimeConfig(
          workflow: workflow,
          acpAgentId: 'grok',
          grokAccountId: target.accountId,
          grokModelId: modelId,
          sessionMode: source.sessionMode,
          bashReviewMode: source.bashReviewMode,
          subagentEnabled: source.subagentEnabled,
          auxiliaryModel: source.auxiliaryModel,
          approvalModel: source.approvalModel,
          visionModel: source.visionModel,
          mcpServersEnabled: source.mcpServersEnabled,
          integrationsEnabled: source.integrationsEnabled,
        ).copyWith(skillsEnabled: source.skillsEnabled);
      }
      if (!current() || next == null) return false;
      // Revalidate after catalog loading: revocation, changed pool/current
      // account and a new active run must not be overwritten by stale UI.
      final checked = await rpc.mobileQuotaPoolSnapshot(request);
      if (!current() || !checked.allows(target, recommendation: recommendation)) {
        return false;
      }
      if (draft) {
        // This is just an unsent conversation. Never start a task or update
        // another conversation/default implicitly from a recommendation.
        ++_landingConfigEpoch;
        ref.read(runtimeConfigProvider.notifier).state = next;
        setState(() {
          _coreKind = route.coreKind;
          _acpAgentId = route.acpAgentId;
        });
        return true;
      }
      final latestThread = await rpc.getThread(id);
      if (!current() ||
          latestThread == null ||
          latestThread.id != id ||
          latestThread.coreKind != live!.coreKind ||
          latestThread.acpAgentId != live.acpAgentId ||
          latestThread.cancelling ||
          const {'running','queued'}.contains(latestThread.status) ||
          (latestThread.status=='awaiting_plan' && !sameCodexLogin) ||
          jsonEncode(latestThread.runtimeConfig?.toJson()) !=
              jsonEncode(source.toJson())) {
        return false;
      }
      final saved = sameCodexLogin
          ? await rpc.updateRuntimeConfig(threadId: id, runtimeConfig: next)
          : await rpc.switchThreadHarness(
              threadId: id,
              coreKind: route.coreKind,
              acpAgentId: route.acpAgentId,
              runtimeConfig: next,
            );
      if (!current() ||
          !quotaPoolSwitchReceiptMatches(
            saved,
            id,
            target.provider,
            target.accountId,
          )) {
        return false;
      }
      ref.read(threadSessionProvider(id).notifier).applyThreadSummary(saved);
      ref.read(runtimeConfigProvider.notifier).state = saved.runtimeConfig;
      ref.invalidate(accountQuotaPoolSnapshotProvider(request));
      return true;
    } catch (_) {
      // The sheet/prompt presents translated retry guidance. A failed or
      // uncertain reply never mutates the local route as if it succeeded.
      return false;
    } finally {
      if (mounted) setState(() => _accountSwitchBusy = false);
    }
  }

  Future<void> _initLandingRuntimeConfig() async {
    final currentDesktopId = ref.read(selectedDesktopIdProvider);
    final workspacePath = await ref.read(selectedProjectPathProvider.future);
    final scope = '$currentDesktopId:${workspacePath ?? ''}';
    final existing = ref.read(runtimeConfigProvider);
    if (existing != null && _runtimeConfigScope == scope) return;

    _runtimeConfigScope = scope;
    final epoch = ++_landingConfigEpoch;
    final modelSettings = await ref.read(modelSettingsProvider.future);
    final workflow = await ref.read(workflowSettingsProvider.future);
    final mcpSettings = await ref.read(mcpSettingsProvider.future);
    final projectOrchestration = workspacePath == null || workspacePath.isEmpty
        ? null
        : await ref.read(
            projectOrchestrationSettingsProvider(workspacePath).future,
          );
    if (!mounted || _runtimeConfigScope != scope) return;
    _coreKind = workflow?.defaultCoreKind ?? 'claude';
    _acpAgentId = _coreKind == 'acp' ? workflow?.defaultAcpAgentId : null;
    var defaults = buildDefaultRuntimeConfig(
      modelSettings: modelSettings,
      workflow: workflow,
      mcpServers: mcpSettings?.servers,
      orchestrationSelection: projectOrchestration?.orchestrationSelection,
      coreKind: _coreKind,
      acpAgentId: _acpAgentId,
    );
    if (_coreKind == 'acp' &&
        _acpAgentId == 'antigravity' &&
        (defaults.antigravityAccountId?.trim().isEmpty ?? true)) {
      final accountId = await _resolveFirstConnectedAntigravityAccountId();
      if (!mounted || epoch != _landingConfigEpoch) return;
      if (accountId != null) {
        defaults = defaults.copyWith(antigravityAccountId: accountId);
      }
    }
    final restored = await _restoreLandingModel(
      defaults,
      desktopId: currentDesktopId,
      workspacePath: workspacePath ?? '',
      coreKind: _coreKind,
      modelSettings: modelSettings,
    );
    if (!mounted || epoch != _landingConfigEpoch) return;
    ref.read(runtimeConfigProvider.notifier).state = restored;
  }

  Future<String?> _resolveFirstConnectedAntigravityAccountId() async {
    try {
      final accounts = await ref.read(antigravityAccountsProvider.future);
      for (final account in accounts) {
        if (account.connected) {
          return account.id;
        }
      }
    } catch (_) {
      // Account list errors are surfaced when opening the Antigravity picker.
    }
    return null;
  }

  Future<ThreadRuntimeConfigInput> _restoreLandingModel(
    ThreadRuntimeConfigInput defaults, {
    required String? desktopId,
    required String workspacePath,
    required String coreKind,
    required ModelSettingsSnapshot? modelSettings,
  }) async {
    var restored = defaults;
    try {
      restored = await ComposerModelPreferenceScope(
        desktopId: desktopId ?? '',
        workspacePath: workspacePath,
        coreKind: coreKind,
      ).restore(defaults);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
    return clearIncompatibleDraftMainModel(
      restored,
      coreKind: coreKind,
      settings: modelSettings,
    );
  }

  Future<ThreadRuntimeConfigInput?> _handleLandingHarnessChanged(
    String coreKind,
    String? acpAgentId,
  ) async {
    final epoch = ++_landingConfigEpoch;
    final current = ref.read(runtimeConfigProvider);
    final modelSettings = ref.read(modelSettingsProvider).valueOrNull;
    final workflow = ref.read(workflowSettingsProvider).valueOrNull;
    final mcpSettings = ref.read(mcpSettingsProvider).valueOrNull;
    final workspacePath = ref.read(selectedProjectPathProvider).valueOrNull;
    final projectOrchestration = workspacePath == null || workspacePath.isEmpty
        ? null
        : ref
              .read(projectOrchestrationSettingsProvider(workspacePath))
              .valueOrNull;
    final normalizedAcpAgentId = coreKind == 'acp'
        ? (acpAgentId == 'antigravity' ? 'antigravity' : 'grok')
        : null;
    String? antigravityAccountId;
    if (coreKind == 'acp' && normalizedAcpAgentId == 'antigravity') {
      final currentAccountId = current?.antigravityAccountId?.trim();
      final workflowAccountId = workflow?.defaultAntigravityAccountId?.trim();
      antigravityAccountId =
          (currentAccountId != null && currentAccountId.isNotEmpty)
          ? currentAccountId
          : (workflowAccountId != null && workflowAccountId.isNotEmpty)
          ? workflowAccountId
          : await _resolveFirstConnectedAntigravityAccountId();
      if (!mounted || epoch != _landingConfigEpoch) return null;
    }
    final keepAntigravitySelection =
        antigravityAccountId != null &&
        current?.antigravityAccountId?.trim() == antigravityAccountId;
    final next = coreKind == 'acp'
        ? buildAcpRuntimeConfig(
            workflow: workflow,
            acpAgentId: normalizedAcpAgentId,
            grokModelId: current?.grokModelId,
            grokAccountId: normalizedAcpAgentId == 'grok' ? current?.grokAccountId : null,
            antigravityAccountId: antigravityAccountId,
            antigravityModelId: keepAntigravitySelection
                ? current?.antigravityModelId
                : null,
            antigravityThinkingLevel: keepAntigravitySelection
                ? current?.antigravityThinkingLevel
                : null,
            sessionMode: normalizedAcpAgentId == 'antigravity'
                ? (current?.sessionMode == 'plan' ? 'plan' : 'agent')
                : current?.sessionMode,
            bashReviewMode: current?.bashReviewMode,
            subagentEnabled: current?.subagentEnabled,
            auxiliaryModel: current?.auxiliaryModel,
            approvalModel: current?.approvalModel,
            visionModel: current?.visionModel,
            mcpServersEnabled: current?.mcpServersEnabled,
            integrationsEnabled: current?.integrationsEnabled,
          )
        : buildDefaultRuntimeConfig(
            modelSettings: modelSettings,
            workflow: workflow,
            mcpServers: mcpSettings?.servers,
            orchestrationSelection:
                projectOrchestration?.orchestrationSelection,
            coreKind: coreKind,
          );
    final restored = await _restoreLandingModel(
      next,
      desktopId: ref.read(selectedDesktopIdProvider),
      workspacePath: workspacePath ?? '',
      coreKind: coreKind,
      modelSettings: modelSettings,
    );
    if (!mounted || epoch != _landingConfigEpoch) return null;
    ref.read(runtimeConfigProvider.notifier).state = restored;
    setState(() {
      _coreKind = coreKind;
      _acpAgentId = normalizedAcpAgentId;
    });
    unawaited(
      _saveDefaultHarness(
        coreKind,
        acpAgentId: normalizedAcpAgentId,
        antigravityAccountId: normalizedAcpAgentId == 'antigravity'
            ? restored.antigravityAccountId
            : null,
      ),
    );
    return restored;
  }

  Future<void> _saveDefaultHarness(
    String coreKind, {
    String? acpAgentId,
    String? antigravityAccountId,
  }) {
    final desktopId = ref.read(selectedDesktopIdProvider);
    return _defaultHarnessSave = _defaultHarnessSave.then((_) async {
      if (!mounted || ref.read(selectedDesktopIdProvider) != desktopId) return;
      await _persistDefaultHarness(coreKind, acpAgentId, antigravityAccountId);
    });
  }

  Future<void> _persistDefaultHarness(
    String coreKind,
    String? acpAgentId,
    String? antigravityAccountId,
  ) async {
    final rpc = ref.read(desktopRpcProvider);
    final workflow = ref.read(workflowSettingsProvider).valueOrNull;
    if (rpc == null || workflow == null) return;
    try {
      await rpc.saveWorkflowSettings(
        WorkflowSettingsSnapshot(
          sessionMode: workflow.sessionMode,
          defaultCoreKind: coreKind,
          defaultAcpAgentId: acpAgentId ?? workflow.defaultAcpAgentId,
          defaultAntigravityAccountId:
              antigravityAccountId ?? workflow.defaultAntigravityAccountId,
          acpGrokModelId: workflow.acpGrokModelId,
          showBilling: workflow.showBilling,
          composerPredictionsEnabled: workflow.composerPredictionsEnabled,
          defaultBashReviewMode: workflow.defaultBashReviewMode,
          contextWindowLimitTokens: workflow.contextWindowLimitTokens,
          maxOutputLimitTokens: workflow.maxOutputLimitTokens,
          defaultOrchestrationSelection: workflow.defaultOrchestrationSelection,
          defaultAuxiliaryModel: workflow.defaultAuxiliaryModel,
          defaultApprovalModel: workflow.defaultApprovalModel,
          defaultVisionModel: workflow.defaultVisionModel,
          mcpServersEnabled: workflow.mcpServersEnabled,
          integrationsEnabled: workflow.integrationsEnabled,
        ),
      );
      if (mounted && ref.read(desktopRpcProvider) == rpc) {
        ref.invalidate(workflowSettingsProvider);
      }
    } catch (_) {
      // The local selection still applies to this new thread.
    }
  }

  // Sending already dismisses the keyboard on tap. A late acknowledgement
  // must not unfocus the next edit or clear text typed while awaiting the PC.
  void _finishSubmittedDraft(
    String submittedPrompt,
    List<PromptImageAttachment>? submittedImages,
  ) {
    if (!mounted) return;
    if (_promptController.prompt == submittedPrompt) _promptController.clear();
    if (submittedImages != null) {
      setState(() => _attachments.removeWhere(submittedImages.contains));
    }
  }

  Future<void> _startNewThread() async {
    final submittedPrompt = _promptController.prompt;
    final prompt = submittedPrompt.trim();
    if (prompt.isEmpty && _attachments.isEmpty) return;
    if (_starting || _accountSwitchBusy) return;

    final rpc = ref.read(desktopRpcProvider);
    final workspacePath = ref.read(selectedProjectPathProvider).valueOrNull;
    final runtimeConfig = ref.read(runtimeConfigProvider);
    final modelSettings = ref.read(modelSettingsProvider).valueOrNull;
    if (rpc == null || workspacePath == null || workspacePath.isEmpty) return;
    if (runtimeConfig == null) return;
    final coreKind = _coreKind;
    final draft = _landingSubagentDraft(rpc.desktopDeviceId, workspacePath);
    final draftSubagents = draft?.selection;
    if (!isThreadRuntimeConfigReady(
      modelSettings,
      runtimeConfig,
      coreKind: _coreKind,
      acpAgentId: _coreKind == 'acp' ? _acpAgentId : null,
    )) {
      if (mounted) {
        final message = _coreKind == 'acp' && _acpAgentId == 'antigravity'
            ? context.l10n.composerMainModelPickerSelectAccount
            : context.l10n.commonNotConfigured;
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(message)));
      }
      return;
    }

    setState(() => _starting = true);
    try {
      final sendRuntimeConfig = await resolveNewThreadSendRuntimeConfig(
        ref,
        runtimeConfig: runtimeConfig,
        workspacePath: workspacePath,
        coreKind: coreKind,
        acpAgentId: coreKind == 'acp' ? _acpAgentId : null,
      );
      if (sendRuntimeConfig.bashReviewMode != runtimeConfig.bashReviewMode) {
        ref.read(runtimeConfigProvider.notifier).state = sendRuntimeConfig;
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(context.l10n.auxiliaryModelAutoReviewFallback),
            ),
          );
        }
      }
      final stagedAttachments = _attachments.isEmpty
          ? null
          : await stagePromptImageAttachments(
              rpc: rpc,
              contextKey: composerDraftContextKey(workspacePath: workspacePath),
              attachments: List.of(_attachments),
              onUpdate: (next) {
                if (!mounted) return;
                setState(() {
                  _attachments
                    ..clear()
                    ..addAll(next);
                });
              },
            );
      final planId = widget.initialDraft?.planExecutionId;
      final hasPlanReference =
          planId != null &&
          parseComposerPrompt(
            prompt,
          ).any((part) => part.kind == 'plan' && part.id == planId);
      if (!mounted ||
          (draftSubagents != null &&
              (!draft!.isActive ||
                  draft.hostId !=
                      ref.read(desktopRpcProvider)?.desktopDeviceId ||
                  workspacePath !=
                      ref.read(selectedProjectPathProvider).valueOrNull ||
                  coreKind != _coreKind))) {
        return;
      }
      final thread = await rpc.startThread(
        workspacePath: workspacePath,
        prompt: prompt,
        coreKind: coreKind,
        draftSubagents: draftSubagents,
        planExecutionId: hasPlanReference ? planId : null,
        attachments: stagedAttachments,
        runtimeConfig: sendRuntimeConfig,
      );
      ref.read(threadSessionSeedProvider.notifier).state = thread;
      ref.read(threadListProvider.notifier).upsertThread(thread);
      ref.invalidate(projectWorkspaceContextProvider);
      if (identical(_subagentDraft, draft)) _clearSubagentDraft();
      _finishSubmittedDraft(submittedPrompt, stagedAttachments);
      if (mounted) {
        context.go(
          '/threads/${thread.id}',
          extra: const ThreadSessionRouteExtra(handoff: true),
        );
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(localizedAppError(error, context.l10n))),
        );
      }
    } finally {
      if (mounted) setState(() => _starting = false);
    }
  }

  Future<bool> _pickImage() async {
    final file = await _picker.pickImage(source: ImageSource.gallery);
    if (file == null) return false;
    return _addImage(await promptImageAttachmentFromXFile(file));
  }

  bool _addImage(PromptImagePickResult picked) {
    if (!mounted) return false;
    final attachment = picked.attachment;
    if (attachment == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            picked.failure == PromptImagePickFailure.tooLarge
                ? context.l10n.composerImageTooLarge
                : context.l10n.composerUnsupportedImage,
          ),
        ),
      );
      return false;
    }
    setState(() {
      _attachments.add(attachment);
    });
    return true;
  }

  Future<void> _pickFile() async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    try {
      final result = await FilePicker.pickFiles(
        type: FileType.any,
        allowMultiple: false,
        withData: false,
      );
      if (result == null || result.files.isEmpty) return;
      final selected = result.files.single;
      final sourcePath = selected.path?.trim();
      if (sourcePath == null || sourcePath.isEmpty) {
        throw StateError(
          'The selected file did not provide a temporary local path.',
        );
      }
      final uploaded = await rpc.uploadComposerFile(
        sourcePath: sourcePath,
        fileName: selected.name,
      );
      if (!mounted) return;
      final current = _promptController.value;
      final separator = current.text.trim().isEmpty ? '' : '\n';
      final insertion = '$separator${uploaded.path}';
      final offset = current.selection.isValid
          ? current.selection.end
          : current.text.length;
      final nextText = current.text.replaceRange(offset, offset, insertion);
      _promptController.value = current.copyWith(
        text: nextText,
        selection: TextSelection.collapsed(offset: offset + insertion.length),
        composing: TextRange.empty,
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(context.l10n.composerFilePickFailed(error.toString())),
        ),
      );
    }
  }

  Future<void> _submitClarification(
    ClarificationRequest request,
    List<List<String>> selections, {
    List<int>? customInputIndices,
  }) async {
    if (_clarificationBusy) return;
    setState(() => _clarificationBusy = true);
    try {
      final v2 = ref.read(conversationV2SessionProvider(widget.threadId));
      if (v2.syncState != ConversationV2SyncState.uninitialized) {
        await ref
            .read(conversationV2SessionProvider(widget.threadId).notifier)
            .submitClarification(
              request.toolUseId,
              selections,
              customInputIndices: customInputIndices,
            );
      } else {
        await ref
            .read(threadSessionProvider(widget.threadId).notifier)
            .submitClarification(
              request.toolUseId,
              selections,
              customInputIndices: customInputIndices,
            );
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _clarificationBusy = false);
      }
    }
  }

  Future<void> _dismissClarification(ClarificationRequest request) async {
    if (_clarificationBusy) return;
    setState(() => _clarificationBusy = true);
    try {
      final v2 = ref.read(conversationV2SessionProvider(widget.threadId));
      if (v2.syncState != ConversationV2SyncState.uninitialized) {
        await ref
            .read(conversationV2SessionProvider(widget.threadId).notifier)
            .dismissClarification(request.toolUseId);
      } else {
        await ref
            .read(threadSessionProvider(widget.threadId).notifier)
            .dismissClarification(request.toolUseId);
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _clarificationBusy = false);
      }
    }
  }

  Future<void> _startEditingFollowUp(ThreadPendingFollowUp followUp) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    setState(() => _followUpBusy = true);
    try {
      await rpc.followUpSetEditing(
        threadId: followUp.threadId,
        followUpId: followUp.id,
      );
      if (!mounted) {
        await rpc.followUpSetEditing(threadId: followUp.threadId);
        return;
      }
      setState(() {
        _editingFollowUpId = followUp.id;
        _promptController.text = followUp.prompt;
        _attachments
          ..clear()
          ..addAll(followUp.attachments);
      });
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _followUpBusy = false);
      }
    }
  }

  Future<void> _cancelEditingFollowUp() async {
    final rpc = ref.read(desktopRpcProvider);
    if (_editingFollowUpId != null && rpc != null) {
      try {
        await rpc.followUpSetEditing(threadId: widget.threadId);
      } catch (error) {
        if (mounted) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(error.toString())));
        }
        rethrow;
      }
    }
    if (!mounted) return;
    setState(() {
      _editingFollowUpId = null;
      _promptController.clear();
      _attachments.clear();
    });
  }

  Future<void> _refreshFollowUps() async {
    await ref
        .read(threadSessionProvider(widget.threadId).notifier)
        .refreshPending();
  }

  Future<void> _reorderFollowUps(
    List<ThreadPendingFollowUp> followUps,
    int oldIndex,
    int newIndex,
  ) async {
    if (newIndex > oldIndex) newIndex -= 1;
    if (oldIndex == newIndex) return;
    final reordered = List<ThreadPendingFollowUp>.of(followUps);
    reordered.insert(newIndex, reordered.removeAt(oldIndex));
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    try {
      await rpc.followUpReorder(
        threadId: widget.threadId,
        followUpIds: reordered.map((followUp) => followUp.id).toList(),
      );
      await _refreshFollowUps();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  Future<void> _deleteFollowUp(ThreadPendingFollowUp followUp) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    setState(() => _followUpCancelBusyId = followUp.id);
    try {
      await rpc.followUpCancel(
        threadId: widget.threadId,
        followUpId: followUp.id,
      );
      if (_editingFollowUpId == followUp.id) {
        await _cancelEditingFollowUp();
      }
      await _refreshFollowUps();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _followUpCancelBusyId = null);
      }
    }
  }

  Future<void> _moveFollowUpToTodo(ThreadPendingFollowUp followUp) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null || _followUpToTodoBusyId != null) return;
    setState(() => _followUpToTodoBusyId = followUp.id);
    try {
      await rpc.followUpToTodo(
        threadId: followUp.threadId,
        followUpId: followUp.id,
      );
      if (_editingFollowUpId == followUp.id) await _cancelEditingFollowUp();
      await _refreshFollowUps();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.l10n.followUpMovedToTodo)),
        );
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _followUpToTodoBusyId = null);
    }
  }

  Future<void> _setFollowUpMergeSelecting(bool selecting) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    try {
      await rpc.followUpSetEditing(
        threadId: widget.threadId,
        holdQueue: selecting,
      );
    } catch (_) {
      // Non-fatal: desktop server TTL and lock guard against races.
    }
  }

  Future<bool> _mergeFollowUps({
    required List<String> followUpIds,
    String? note,
    required bool escalate,
  }) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null || _followUpMergeBusy) return false;
    setState(() => _followUpMergeBusy = true);
    try {
      await rpc.followUpMerge(
        threadId: widget.threadId,
        followUpIds: followUpIds,
        note: note,
        escalate: escalate,
      );
      if (_editingFollowUpId != null &&
          followUpIds.contains(_editingFollowUpId)) {
        await _cancelEditingFollowUp();
      }
      await _refreshFollowUps();
      return true;
    } catch (error) {
      await _refreshFollowUps();
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
      return false;
    } finally {
      if (mounted) setState(() => _followUpMergeBusy = false);
    }
  }

  Future<void> _splitFollowUp(
    ThreadPendingFollowUp followUp, {
    String? removeItemId,
  }) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null || _followUpSplitBusyId != null) return;
    setState(() => _followUpSplitBusyId = followUp.id);
    try {
      await rpc.followUpSplit(
        threadId: followUp.threadId,
        followUpId: followUp.id,
        removeItemId: removeItemId,
      );
      await _refreshFollowUps();
    } catch (error) {
      await _refreshFollowUps();
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _followUpSplitBusyId = null);
    }
  }

  Future<void> _escalateFollowUp(ThreadPendingFollowUp followUp) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    // An already-escalated row is stuck while the queue is paused, so Guide there
    // means "send this one now" (mirrors canEscalateFollowUp).
    final queuePaused =
        ref
            .read(threadSessionProvider(widget.threadId))
            .thread
            ?.followUpQueuePaused ??
        false;
    if (followUp.priority == 'escalated' && !queuePaused) return;
    setState(() => _followUpEscalateBusyId = followUp.id);
    try {
      await rpc.followUpEscalate(
        threadId: widget.threadId,
        followUpId: followUp.id,
      );
      if (_editingFollowUpId == followUp.id) {
        await _cancelEditingFollowUp();
      }
      await _refreshFollowUps();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _followUpEscalateBusyId = null);
      }
    }
  }

  Future<void> _toggleFollowUpQueuePaused(bool paused) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    setState(() => _followUpQueuePauseBusy = true);
    final session = ref.read(threadSessionProvider(widget.threadId).notifier);
    final pauseRevision = session.followUpQueuePauseRevision;
    try {
      final thread = await rpc.followUpSetQueuePaused(
        threadId: widget.threadId,
        paused: paused,
      );
      if (!mounted) return;
      session.applyFollowUpQueuePaused(
        thread.followUpQueuePaused,
        expectedRevision: pauseRevision,
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _followUpQueuePauseBusy = false);
      }
    }
  }

  Future<void> _applyComposerRestore(
    ComposerRestore restore, {
    bool overwrite = false,
  }) async {
    if (!overwrite &&
        (_promptController.text.isNotEmpty || _attachments.isNotEmpty)) {
      if (_deferredComposerRestoreRevision != restore.revision) {
        setState(() => _deferredComposerRestoreRevision = restore.revision);
      }
      return;
    }
    setState(() {
      _deferredComposerRestoreRevision = null;
      _promptController.text = restore.prompt;
      _promptController.selection = TextSelection.collapsed(
        offset: _promptController.text.length,
      );
      _attachments
        ..clear()
        ..addAll(restore.attachments);
    });
    if (restore.reason?.trim().isNotEmpty == true) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(restore.reason!.trim())));
    }
    try {
      await ref
          .read(threadSessionProvider(widget.threadId).notifier)
          .acknowledgeComposerRestore(restore.revision);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(error.toString())));
    }
  }

  Future<void> _sendMessage(
    ThreadRuntimeConfigInput runtimeConfig, {
    FollowUpDeliveryMode? deliveryMode,
  }) async {
    if (_accountSwitchBusy) return;
    final submittedPrompt = _promptController.prompt;
    final prompt = submittedPrompt.trim();
    if (prompt.isEmpty && _attachments.isEmpty) return;
    if (_sendBusy || _followUpBusy) return;
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) return;
    final thread = ref.read(threadSessionProvider(widget.threadId)).thread;
    final followUpMode = shouldComposerUseFollowUpQueue(
      status: _isSessionRunning(thread) ? 'running' : thread?.status,
      editingFollowUpId: _editingFollowUpId,
      followUpQueuePaused: thread?.followUpQueuePaused ?? false,
    );

    try {
      if (followUpMode) {
        setState(() => _followUpBusy = true);
        final stagedAttachments = _attachments.isEmpty
            ? null
            : await stagePromptImageAttachments(
                rpc: rpc,
                contextKey: composerDraftContextKey(threadId: widget.threadId),
                attachments: List.of(_attachments),
                onUpdate: (next) {
                  if (!mounted) return;
                  setState(() {
                    _attachments
                      ..clear()
                      ..addAll(next);
                  });
                },
              );
        if (_editingFollowUpId != null) {
          await rpc.followUpUpdate(
            threadId: widget.threadId,
            followUpId: _editingFollowUpId!,
            prompt: prompt,
            attachments: stagedAttachments,
          );
          await _cancelEditingFollowUp();
        } else {
          await rpc.followUpEnqueue(
            threadId: widget.threadId,
            prompt: prompt,
            attachments: stagedAttachments,
            deliveryMode: deliveryMode,
          );
          _finishSubmittedDraft(submittedPrompt, stagedAttachments);
        }
        await _refreshFollowUps();
      } else {
        setState(() => _sendBusy = true);
        try {
          var sendRuntimeConfig = downgradeApprovalDependentFeatures(
            await ref.read(
              effectiveComposerRuntimeConfigProvider((
                runtimeConfig: runtimeConfig,
                workspacePath: thread?.workspacePath ?? '',
              )).future,
            ),
          );
          if (thread?.coreKind == 'acp' &&
              thread?.acpAgentId == 'antigravity' &&
              (sendRuntimeConfig.antigravityModelId?.trim().isEmpty ?? true)) {
            final models =
                ref
                    .read(antigravityModelsProvider(widget.threadId))
                    .valueOrNull ??
                const <AcpModelOption>[];
            final resolved = resolveAcpSelectedModel(models, null);
            if (resolved.id != null) {
              sendRuntimeConfig = sendRuntimeConfig.copyWith(
                antigravityModelId: resolved.id,
              );
            }
          }
          if (sendRuntimeConfig.bashReviewMode !=
              runtimeConfig.bashReviewMode) {
            ref.read(runtimeConfigProvider.notifier).state = sendRuntimeConfig;
            if (mounted) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(context.l10n.auxiliaryModelAutoReviewFallback),
                ),
              );
            }
          }
          final stagedAttachments = _attachments.isEmpty
              ? null
              : await stagePromptImageAttachments(
                  rpc: rpc,
                  contextKey: composerDraftContextKey(
                    threadId: widget.threadId,
                  ),
                  attachments: List.of(_attachments),
                  onUpdate: (next) {
                    if (!mounted) return;
                    setState(() {
                      _attachments
                        ..clear()
                        ..addAll(next);
                    });
                  },
                );
          final v2Controller = ref.read(
            conversationV2SessionProvider(widget.threadId).notifier,
          );
          final principalId = ref.read(remotePrincipalProvider)?.trim() ?? '';
          if (principalId.isEmpty || !v2Controller.enabled) {
            throw StateError(
              'Conversation V2 is unavailable; refusing legacy continuation.',
            );
          }
          final updatedThread = await rpc.updateRuntimeConfig(
            threadId: widget.threadId,
            runtimeConfig: sendRuntimeConfig,
          );
          ref
              .read(threadSessionProvider(widget.threadId).notifier)
              .applyThreadSummary(updatedThread);
          if (updatedThread.runtimeConfig != null) {
            ref.read(runtimeConfigProvider.notifier).state =
                updatedThread.runtimeConfig;
          }
          await v2Controller.sendMessage(
            principalId: principalId,
            text: prompt,
            attachments: stagedAttachments
                ?.map((attachment) => attachment.toWireJson())
                .toList(),
          );
          _finishSubmittedDraft(submittedPrompt, stagedAttachments);
        } finally {
          if (mounted) {
            setState(() => _sendBusy = false);
          }
        }
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted && followUpMode) {
        setState(() => _followUpBusy = false);
      }
    }
  }

  Future<void> _stopThread() async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null || _stopBusy) return;
    setState(() => _stopBusy = true);
    try {
      await rpc.cancelThread(widget.threadId);
      if (!mounted) return;
      final live = ref.read(threadSessionProvider(widget.threadId)).thread;
      if (live == null || (!live.cancelling && !_isSessionRunning(live))) {
        setState(() => _stopBusy = false);
      }
    } catch (error) {
      if (mounted) {
        setState(() => _stopBusy = false);
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  Future<void> _runPlanAction(Future<void> Function() action) async {
    if (_planActionBusy) return;
    setState(() => _planActionBusy = true);
    try {
      await action();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(localizedAppError(error, context.l10n))),
        );
      }
    } finally {
      if (mounted) setState(() => _planActionBusy = false);
    }
  }

  Future<void> _schedulePlanExecution(ThreadPendingPlan plan) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) throw StateError('Desktop is not connected.');
    final head = await rpc.conversationV2Head(plan.threadId);
    final current = await rpc.getPendingPlan(plan.threadId);
    if (current == null ||
        current.referenceId != plan.referenceId ||
        current.plan != plan.plan ||
        current.analysis != plan.analysis ||
        current.userPrompt != plan.userPrompt) {
      if (mounted) throw StateError(context.l10n.approvalPlanChanged);
      return;
    }
    if (!mounted) return;
    await showScheduleEditor(
      context,
      threadId: plan.threadId,
      initialPrompt: plan.plan,
      planApproval: ScheduledPlanApproval(
        expectedHistoryRevision: head.historyRevision,
      ),
    );
  }

  Future<void> _startPlanExecution(ThreadPendingPlan plan) async {
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null) throw StateError('Desktop is not connected.');
    final current = await rpc.getPendingPlan(plan.threadId);
    final source = await rpc.getThread(plan.threadId);
    if (!mounted) return;
    if (current?.referenceId == null ||
        current!.version == null ||
        current.referenceId != plan.referenceId ||
        current.plan != plan.plan ||
        current.analysis != plan.analysis ||
        current.userPrompt != plan.userPrompt ||
        source == null) {
      throw StateError(context.l10n.approvalPlanChanged);
    }
    final prompt = composerReferenceToken(
      kind: 'plan',
      id: current.referenceId!,
      label: context.l10n.approvalPlanReferenceLabel(current.version!),
      detail: source.title,
    );
    await ref
        .read(selectedProjectPathProvider.notifier)
        .select(current.workspacePath);
    if (!mounted) return;
    context.push(
      '/threads/new',
      extra: ThreadSessionRouteExtra(
        prompt: prompt,
        planExecutionId: current.referenceId,
      ),
    );
  }

  Future<void> _handlePlanApproval({
    required bool approve,
    PlanExecutionTarget? executionTarget,
  }) async {
    final v2 = ref.read(conversationV2SessionProvider(widget.threadId));
    if (v2.syncState != ConversationV2SyncState.uninitialized) {
      final notifier = ref.read(
        conversationV2SessionProvider(widget.threadId).notifier,
      );
      if (approve) {
        await notifier.approvePlan(executionTarget: executionTarget);
      } else {
        await notifier.dismissPlan();
      }
    } else {
      final notifier = ref.read(
        threadSessionProvider(widget.threadId).notifier,
      );
      if (approve) {
        await notifier.approvePlan(executionTarget: executionTarget);
      } else {
        await notifier.dismissPlan();
      }
    }
  }

  Future<void> _navigateToMultiAgentsThread(String targetThreadId) async {
    if (targetThreadId == widget.threadId) return;
    try {
      await openExistingConversation(context, ref, targetThreadId);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(localizedAppError(error, context.l10n))),
        );
      }
    }
  }
}

class _ThreadSessionFeedPane extends ConsumerWidget {
  const _ThreadSessionFeedPane({
    required this.threadId,
    this.targetMessageId,
    required this.scrollController,
    required this.scrollCoordinator,
    required this.isRunning,
    required this.stopping,
    this.extraTopPadding = 0,
    required this.feedBottomInset,
    required this.controlsBottomInset,
    this.onOpenImageDisplayArtifact,
  });

  final String threadId;
  final String? targetMessageId;
  final ScrollController scrollController;
  final ActivityFeedScrollCoordinator scrollCoordinator;
  final bool isRunning;
  final bool stopping;
  final double extraTopPadding;
  final double feedBottomInset;
  final double controlsBottomInset;
  final ValueChanged<String>? onOpenImageDisplayArtifact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Stack(
      clipBehavior: Clip.hardEdge,
      children: [
        _ActivityFeedView(
          threadId: threadId,
          targetMessageId: targetMessageId,
          scrollController: scrollController,
          scrollCoordinator: scrollCoordinator,
          isRunning: isRunning,
          stopping: stopping,
          extraTopPadding: extraTopPadding,
          feedBottomInset: feedBottomInset,
          controlsBottomInset: controlsBottomInset,
          onOpenImageDisplayArtifact: onOpenImageDisplayArtifact,
        ),
      ],
    );
  }
}

final _threadFeedCachesProvider = Provider.autoDispose
    .family<_ThreadFeedCaches, String>((ref, _) => _ThreadFeedCaches());

class _ThreadFeedCaches {
  final projection = ConversationV2ProjectionCache();
  final feed = ProjectionActivityFeedCache();
}

class _ActivityFeedView extends ConsumerWidget {
  const _ActivityFeedView({
    required this.threadId,
    this.targetMessageId,
    required this.scrollController,
    required this.scrollCoordinator,
    required this.isRunning,
    required this.stopping,
    this.extraTopPadding = 0,
    required this.feedBottomInset,
    required this.controlsBottomInset,
    this.onOpenImageDisplayArtifact,
  });

  final String threadId;
  final String? targetMessageId;
  final ScrollController scrollController;
  final ActivityFeedScrollCoordinator scrollCoordinator;
  final bool isRunning;
  final bool stopping;
  final double extraTopPadding;
  final double feedBottomInset;
  final double controlsBottomInset;
  final ValueChanged<String>? onOpenImageDisplayArtifact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final threadPrompt = ref.watch(
      threadSessionProvider(threadId).select((state) => state.thread?.prompt),
    );
    final threadStatus = ref.watch(
      threadSessionProvider(threadId).select((state) => state.thread?.status),
    );
    final threadCoreKind = ref.watch(
      threadSessionProvider(threadId).select((state) => state.thread?.coreKind),
    );
    final conversationV2 = ref.watch(conversationV2SessionProvider(threadId));
    final caches = ref.watch(_threadFeedCachesProvider(threadId));
    final modelSettings = ref.watch(modelSettingsProvider).valueOrNull;
    final runtimeConfig = ref.watch(
      threadSessionProvider(
        threadId,
      ).select((state) => state.thread?.runtimeConfig),
    );
    final snapshot = runtimeConfig == null
        ? null
        : resolveThreadOrchestrationSnapshot(modelSettings, runtimeConfig);
    final themeSource = SubagentThemeSource.fromSnapshot(snapshot);
    final thinkingDisplayMode = ref.watch(thinkingDisplayModeProvider);
    final v2Projection = buildConversationV2Projection(
      conversationId: threadId,
      messages: conversationV2.messages,
      runs: conversationV2.runs,
      tools: conversationV2.tools,
      agents: conversationV2.agents,
      details: conversationV2.details,
      projectionExtras: conversationV2.projectionExtras,
      hasEarlier: conversationV2.hasOlder,
      historyRevision: conversationV2.historyRevision,
      storeEpoch: conversationV2.storeEpoch,
      cache: conversationV2.storeEpoch == null ? null : caches.projection,
    );
    // Once the V2 controller has started, its state owns the ordered message
    // window even when that window is empty or failed. Falling back based on
    // entry count would hide migration/sync failures behind the legacy
    // projection and could display stale or incomplete history as current.
    final feedEntries = buildActivityFeed(
      threadPrompt: threadPrompt,
      threadId: threadId,
      runProjection: v2Projection,
      subagentSessions:
          conversationV2.projectionExtras?.subagentTimings ?? const [],
      l10n: context.l10n,
      thinkingDisplayMode: thinkingDisplayMode,
      conversationLive: isRunning,
      presentationCache: caches.feed,
    );
    final displayFeedEntries = resolveThreadSessionDisplayFeedEntries(
      feedEntries: feedEntries,
      threadId: threadId,
      threadPrompt: threadPrompt,
      isRunning: isRunning,
    );
    final continueTarget = resolveInterruptedCodexContinueTarget(
      coreKind: threadCoreKind,
      threadStatus: threadStatus,
      isRunning: isRunning,
      projection: v2Projection,
      entries: displayFeedEntries,
    );

    if (displayFeedEntries.isEmpty) {
      final emptyStateText = conversationV2.error != null
          ? localizedAppError(conversationV2.error!, context.l10n)
          : isRunning
          ? (stopping
                ? context.l10n.threadStopping
                : context.l10n.threadProjectionLoading)
          : context.l10n.threadProjectionUnavailable;
      return Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: Text(
            emptyStateText,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: ecoColors(context).textMuted,
            ),
            textAlign: TextAlign.center,
          ),
        ),
      );
    }

    final feed = ActivityFeedAutoReadListener(
      threadId: threadId,
      running: isRunning,
      ready: conversationV2.syncState == ConversationV2SyncState.live,
      entries: displayFeedEntries,
      child: ActivityFeedList(
        entries: displayFeedEntries,
        targetMessageId: targetMessageId,
        scrollController: scrollController,
        scrollCoordinator: scrollCoordinator,
        themeSource: themeSource,
        thinkingDefaultExpanded: thinkingDisplayMode.defaultExpanded,
        stopping: stopping,
        running: isRunning && conversationV2.error == null,
        showMessageCopyAndTime: isThreadStoppedForMessageMeta(
          isRunning ? 'running' : (threadStatus ?? 'idle'),
        ),
        scrollJumpBottomInset: controlsBottomInset,
        padding: EdgeInsets.fromLTRB(
          threadSessionFeedHorizontalPadding,
          sessionContentTopPadding(context) + extraTopPadding,
          threadSessionFeedHorizontalPadding,
          feedBottomInset,
        ),
        onOpenAgentDetail: (entry) => unawaited(
          _openConversationV2AgentDetail(context, ref, threadId, entry),
        ),
        loadToolDetail: (entry) =>
            _loadConversationV2ToolDetail(context, ref, threadId, entry),
        loadToolDetailPage: (entry, {String? cursor}) =>
            _loadConversationV2ToolDetailPage(
              context,
              ref,
              threadId,
              entry,
              cursor: cursor,
            ),
        loadTurnDetail: (entry) =>
            _loadConversationV2TurnDetail(ref, threadId, entry),
        loadImageView: (entry) => _loadImageViewForEntry(ref, entry),
        loadPromptImage: (attachment) =>
            _loadPromptImageForThread(ref, threadId, attachment),
        onOpenImageDisplayArtifact: onOpenImageDisplayArtifact,
        onForkUserMessage:
            !isRunning &&
                !stopping &&
                const ['claude', 'codex', 'pi'].contains(threadCoreKind)
            ? (target, clientCommandId) async {
                final rpc = ref.read(desktopRpcProvider);
                if (rpc == null) throw StateError('Desktop is not connected');
                final principal = ref.read(remotePrincipalProvider);
                if (principal == null || principal.isEmpty) {
                  throw StateError('A signed-in principal is required');
                }
                final fork = await rpc.forkThreadFromMessage(
                  principalId: principal,
                  clientCommandId: clientCommandId,
                  threadId: threadId,
                  activityLineId: target.activityLineId,
                  expectedHistoryRevision: conversationV2.historyRevision,
                );
                ref.read(threadListProvider.notifier).upsertThread(fork.thread);
                if (context.mounted) {
                  context.push(
                    '/threads/${fork.thread.id}',
                    extra: ThreadSessionRouteExtra(
                      prompt: fork.prompt,
                      attachments: fork.attachments,
                    ),
                  );
                }
              }
            : null,
        onLoadUserMessageEdit: (activityLineId) async {
          final rpc = ref.read(desktopRpcProvider);
          if (rpc == null) {
            throw const AppErrorCodeException(
              AppErrorCode.threadProjectionNoPcSelected,
            );
          }
          return rpc.getUserMessageEdit(
            threadId: threadId,
            activityLineId: activityLineId,
          );
        },
        onRewriteUserMessage:
            ({
              required activityLineId,
              required prompt,
              required attachments,
              required expectedHistoryRevision,
            }) async {
              final rpc = ref.read(desktopRpcProvider);
              if (rpc == null) {
                throw const AppErrorCodeException(
                  AppErrorCode.threadProjectionNoPcSelected,
                );
              }
              final staged = attachments.isEmpty
                  ? attachments
                  : await stagePromptImageAttachments(
                      rpc: rpc,
                      contextKey: composerDraftContextKey(threadId: threadId),
                      attachments: attachments,
                      onUpdate: (_) {},
                    );
              final principalId = ref.read(remotePrincipalProvider)?.trim();
              if (principalId == null || principalId.isEmpty) {
                throw StateError(
                  'A signed-in principal is required to rewrite conversation history.',
                );
              }
              final wireAttachments = staged
                  .map((attachment) => attachment.toWireJson())
                  .toList();
              final thread = await rpc.rewriteThreadFromMessage(
                principalId: principalId,
                clientCommandId:
                    'history_rewrite_${conversationV2StableHash({'threadId': threadId, 'activityLineId': activityLineId, 'prompt': prompt, 'attachments': wireAttachments, 'expectedHistoryRevision': expectedHistoryRevision})}',
                threadId: threadId,
                activityLineId: activityLineId,
                prompt: prompt,
                attachments: staged,
                expectedHistoryRevision: expectedHistoryRevision,
              );
              await ref
                  .read(threadSessionProvider(threadId).notifier)
                  .acceptRewrittenThread(thread);
            },
        resolveFailedRequestAction: threadCoreKind == 'codex'
            ? (entry) => continueTarget?.failureId != entry.id
                  ? null
                  : ActivityFeedFailedRequestAction(
                      label: context.l10n.activityContinue,
                      run: () => _continueInterruptedCodexTurn(
                        ref,
                        threadId,
                        conversationV2.historyRevision,
                        continueTarget!,
                      ),
                    )
            : null,
        onRetryFailedRequest:
            _mobileSupportsOneClickRequestRetry(
                  threadCoreKind,
                  displayFeedEntries,
                ) &&
                displayFeedEntries.any(
                  (entry) => entry.kind == ActivityFeedKind.user,
                )
            ? (entry) async {
                final user = _latestRetryUserPrompt(displayFeedEntries, entry);
                if (user == null || user.text.trim().isEmpty) {
                  throw StateError('找不到可重试的用户消息。');
                }
                final rpc = ref.read(desktopRpcProvider);
                if (rpc == null) {
                  throw const AppErrorCodeException(
                    AppErrorCode.threadProjectionNoPcSelected,
                  );
                }
                final principalId = ref.read(remotePrincipalProvider)?.trim();
                if (principalId == null || principalId.isEmpty) {
                  throw StateError(
                    'A signed-in principal is required to retry a conversation request.',
                  );
                }
                final activityLineId = user.activityLineId?.trim();
                final prompt = user.text.trim();
                final hasImages = user.attachments.isNotEmpty;
                final expectedHistoryRevision = conversationV2.historyRevision;
                if (threadCoreKind == 'claude') {
                  final rewindTarget = user.rewindTarget;
                  final userMessageId = rewindTarget?.userMessageId?.trim();
                  if (rewindTarget == null ||
                      rewindTarget.activityLineId.trim().isEmpty ||
                      userMessageId == null ||
                      userMessageId.isEmpty) {
                    throw StateError('Claude 重试缺少可验证的 provider userMessageId。');
                  }
                  final staged = user.attachments.isEmpty
                      ? user.attachments
                      : await stagePromptImageAttachments(
                          rpc: rpc,
                          contextKey: composerDraftContextKey(
                            threadId: threadId,
                          ),
                          attachments: user.attachments,
                          onUpdate: (_) {},
                        );
                  final wireAttachments = staged
                      .map((attachment) => attachment.toWireJson())
                      .toList();
                  final thread = await rpc.rewriteThreadFromMessage(
                    principalId: principalId,
                    clientCommandId:
                        'history_rewrite_${conversationV2StableHash({'threadId': threadId, 'activityLineId': rewindTarget.activityLineId, 'userMessageId': userMessageId, 'prompt': prompt, 'attachments': wireAttachments, 'expectedHistoryRevision': expectedHistoryRevision})}',
                    threadId: threadId,
                    activityLineId: rewindTarget.activityLineId,
                    prompt: prompt,
                    attachments: staged,
                    expectedHistoryRevision: expectedHistoryRevision,
                  );
                  await ref
                      .read(threadSessionProvider(threadId).notifier)
                      .acceptRewrittenThread(thread);
                  return;
                }
                final thread = await rpc.retryThreadFromMessage(
                  principalId: principalId,
                  clientCommandId:
                      'history_retry_${conversationV2StableHash({'threadId': threadId, 'activityLineId': activityLineId, 'prompt': prompt, 'hasImages': hasImages, 'expectedHistoryRevision': expectedHistoryRevision})}',
                  threadId: threadId,
                  activityLineId: activityLineId,
                  prompt: prompt,
                  hasImages: hasImages,
                  expectedHistoryRevision: expectedHistoryRevision,
                );
                await ref
                    .read(threadSessionProvider(threadId).notifier)
                    .acceptRetriedThread(thread);
              }
            : null,
        hasEarlier: conversationV2.hasOlder,
        historyPageToken: conversationV2.historyCursor,
        onLoadEarlierError: (error) =>
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text(localizedAppError(error, context.l10n))),
            ),
        onLoadEarlier: () => ref
            .read(conversationV2SessionProvider(threadId).notifier)
            .loadOlder(),
      ),
    );
    return ConversationFileLinks(
      threadId: threadId,
      rpc: ref.watch(desktopRpcProvider),
      child: BatchedStreamUpdates(child: feed),
    );
  }
}

bool _mobileSupportsOneClickRequestRetry(
  String? coreKind,
  List<ActivityFeedEntry> entries,
) {
  if (coreKind == 'acp') return true;
  if (coreKind != 'claude') return false;
  final userEntries = entries
      .where((entry) => entry.kind == ActivityFeedKind.user)
      .toList(growable: false);
  return userEntries.isNotEmpty &&
      userEntries.every((entry) {
        final target = entry.rewindTarget;
        return target != null &&
            target.activityLineId.trim().isNotEmpty &&
            target.userMessageId?.trim().isNotEmpty == true;
      });
}

Future<void> _continueInterruptedCodexTurn(
  WidgetRef ref,
  String threadId,
  int expectedHistoryRevision,
  InterruptedCodexContinueTarget target,
) async {
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) {
    throw const AppErrorCodeException(
      AppErrorCode.threadProjectionNoPcSelected,
    );
  }
  final principalId = ref.read(remotePrincipalProvider)?.trim();
  if (principalId == null || principalId.isEmpty) {
    throw StateError(
      'A signed-in principal is required to continue a conversation.',
    );
  }
  final user = target.user;
  final thread = await rpc.retryThreadFromMessage(
    principalId: principalId,
    clientCommandId:
        'codex_continue_${DateTime.now().toUtc().microsecondsSinceEpoch}_${conversationV2StableHash({'threadId': threadId, 'activityLineId': user.activityLineId, 'sourceAttemptId': target.sourceAttemptId, 'expectedHistoryRevision': expectedHistoryRevision})}',
    threadId: threadId,
    activityLineId: user.activityLineId,
    // This identifies the recorded prompt. The continuation flag makes the
    // desktop send empty Codex input and skip recording another user message.
    prompt: user.text.trim(),
    hasImages: user.attachments.isNotEmpty,
    continueInterrupted: true,
    sourceAttemptId: target.sourceAttemptId,
    expectedHistoryRevision: expectedHistoryRevision,
  );
  await ref
      .read(threadSessionProvider(threadId).notifier)
      .acceptRetriedThread(thread);
}

ActivityFeedEntry? _latestRetryUserPrompt(
  List<ActivityFeedEntry> entries,
  ActivityFeedEntry failure,
) {
  ActivityFeedEntry? latest;
  final failureSequence = failure.sequence;
  for (final entry in entries) {
    if (entry.kind != ActivityFeedKind.user) continue;
    if (failureSequence > 0 && entry.sequence > failureSequence) continue;
    latest = entry;
  }
  if (latest != null) return latest;
  for (final entry in entries.reversed) {
    if (entry.kind == ActivityFeedKind.user) return entry;
  }
  return null;
}

Future<void> _openConversationV2AgentDetail(
  BuildContext context,
  WidgetRef ref,
  String threadId,
  ActivityFeedEntry entry,
) async {
  final agentId = entry.agentId?.trim();
  final runId = entry.runAttemptId?.trim();
  if (agentId == null || agentId.isEmpty || runId == null || runId.isEmpty) {
    return;
  }
  final future = ref
      .read(conversationV2SessionProvider(threadId).notifier)
      .loadAllDetails(runId, agentId: agentId);
  if (!context.mounted) return;
  await showEcoModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    enableDrag: false,
    backgroundColor: Colors.transparent,
    builder: (context) => _ConversationV2AgentDetailSheet(
      threadId: threadId,
      agentId: agentId,
      runId: runId,
      title: entry.taskName ?? entry.subagentRole ?? agentId,
      future: future,
      loadPromptImage: (attachment) =>
          _loadPromptImageForThread(ref, threadId, attachment),
    ),
  );
}

Future<void> _loadConversationV2TurnDetail(
  WidgetRef ref,
  String threadId,
  ActivityFeedEntry entry,
) async {
  final runId = entry.runAttemptId?.trim();
  if (runId == null || runId.isEmpty) return;
  // Turn rows already contain the V2 tool summaries. Fetching the bounded
  // detail page here warms the cache for the child disclosures without
  // reviving the legacy projection as a second source of truth.
  await ref
      .read(conversationV2SessionProvider(threadId).notifier)
      .loadDetails(runId);
}

class _ConversationV2AgentDetailSheet extends StatefulWidget {
  const _ConversationV2AgentDetailSheet({
    required this.threadId,
    required this.agentId,
    required this.runId,
    required this.title,
    required this.future,
    required this.loadPromptImage,
  });

  final String threadId;
  final String agentId;
  final String runId;
  final String title;
  final Future<ConversationV2DetailPage> future;
  final PromptImageOriginalLoader loadPromptImage;

  @override
  State<_ConversationV2AgentDetailSheet> createState() =>
      _ConversationV2AgentDetailSheetState();
}

class _ConversationV2AgentDetailSheetState
    extends State<_ConversationV2AgentDetailSheet> {
  final _scrollController = ScrollController();
  late final _scrollCoordinator = ActivityFeedScrollCoordinator(
    _scrollController,
  );

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.bottomCenter,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.82,
        ),
        child: ClipRRect(
          borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
          child: ColoredBox(
            color: ecoColors(context).bgFeed,
            child: Padding(
              padding: EdgeInsets.only(
                bottom: MediaQuery.viewPaddingOf(context).bottom + 8,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  ListTile(
                    leading: Icon(
                      EcoIcons.agent,
                      color: ecoColors(context).textSecondary,
                    ),
                    title: Text(widget.title),
                    trailing: IconButton(
                      tooltip: context.l10n.commonClose,
                      icon: Icon(
                        Icons.close_rounded,
                        color: ecoColors(context).textMuted,
                      ),
                      onPressed: () => Navigator.of(context).maybePop(),
                    ),
                  ),
                  Divider(height: 1, color: ecoColors(context).borderSubtle),
                  Expanded(
                    child: FutureBuilder<ConversationV2DetailPage>(
                      future: widget.future,
                      builder: (context, snapshot) {
                        if (snapshot.connectionState != ConnectionState.done) {
                          return const Center(
                            child: CircularProgressIndicator(),
                          );
                        }
                        if (snapshot.hasError) {
                          return Center(
                            child: Text(context.l10n.threadDetailsFailed),
                          );
                        }
                        final page = snapshot.data;
                        if (page == null) {
                          return Center(
                            child: Text(context.l10n.threadNoDetailsResponse),
                          );
                        }
                        final entries = buildConversationV2ToolDetailFeed(
                          page,
                          runId: widget.runId,
                        );
                        if (entries.isEmpty) {
                          return Center(
                            child: Text(context.l10n.threadZeroDetails),
                          );
                        }
                        return ActivityFeedList(
                          entries: entries,
                          loadPromptImage: widget.loadPromptImage,
                          scrollController: _scrollController,
                          scrollCoordinator: _scrollCoordinator,
                          padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                          showScrollJumpButton: false,
                          showMessageCopyAndTime: false,
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

Future<Uint8List> _loadPromptImageForThread(
  WidgetRef ref,
  String threadId,
  PromptImageAttachment attachment,
) async {
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) {
    throw const ImageViewReadException(
      ImageViewReadFailureCode.bridgeUnavailable,
    );
  }
  return rpc.downloadPromptImage(
    contextKey: composerDraftContextKey(threadId: threadId),
    contentRef: attachment.contentRef!,
    mediaType: attachment.mediaType,
  );
}

Future<ImageViewReadData> _loadImageViewForEntry(
  WidgetRef ref,
  ActivityFeedEntry entry,
) {
  final imageView = entry.imageView;
  final path = imageView?.path.trim();
  if (path == null || path.isEmpty) {
    return Future.error(
      const ImageViewReadException(ImageViewReadFailureCode.invalidResponse),
    );
  }
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) {
    return Future.error(
      const ImageViewReadException(ImageViewReadFailureCode.bridgeUnavailable),
    );
  }
  if (path.startsWith('artifact:')) {
    return rpc.readImageDisplay(path.substring('artifact:'.length));
  }
  return rpc.readImageView(path);
}

Future<List<ActivityFeedEntry>> _loadConversationV2ToolDetail(
  BuildContext context,
  WidgetRef ref,
  String threadId,
  ActivityFeedEntry entry,
) async {
  final runId = entry.runAttemptId?.trim();
  final toolCallId = entry.toolUseId?.trim();
  if (runId == null ||
      runId.isEmpty ||
      toolCallId == null ||
      toolCallId.isEmpty) {
    return const [];
  }
  final page = await ref
      .read(conversationV2SessionProvider(threadId).notifier)
      .loadDetails(runId, toolCallId: toolCallId);
  if (!context.mounted) return const [];
  return buildConversationV2ToolDetailFeed(
    page,
    runId: runId,
    toolCallId: toolCallId,
  );
}

Future<ActivityFeedToolDetailPage> _loadConversationV2ToolDetailPage(
  BuildContext context,
  WidgetRef ref,
  String threadId,
  ActivityFeedEntry entry, {
  String? cursor,
}) async {
  final runId = entry.runAttemptId?.trim();
  final toolCallId = entry.toolUseId?.trim();
  if (runId == null ||
      runId.isEmpty ||
      toolCallId == null ||
      toolCallId.isEmpty) {
    return const ActivityFeedToolDetailPage(entries: [], hasMore: false);
  }
  final page = await ref
      .read(conversationV2SessionProvider(threadId).notifier)
      .loadDetails(runId, cursor: cursor, toolCallId: toolCallId);
  if (!context.mounted) {
    return const ActivityFeedToolDetailPage(entries: [], hasMore: false);
  }
  return ActivityFeedToolDetailPage(
    entries: buildConversationV2ToolDetailFeed(
      page,
      runId: runId,
      toolCallId: toolCallId,
    ),
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
  );
}
