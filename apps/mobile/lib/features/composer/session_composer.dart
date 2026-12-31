import 'dart:async';
import 'dart:convert';
import 'dart:ui';

import 'package:adaptive_platform_ui/adaptive_platform_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/locale/app_error_localizations.dart';
import '../../core/models/asr_models.dart';
import '../../core/models/scheduling_models.dart';
import '../../core/models/thread_models.dart';
import '../../core/models/thread_subagent_settings.dart';
import '../../core/models/acp_host_ui_features.dart';
import '../../core/models/thread_runtime_config.dart';
import '../../core/models/thread_usage_models.dart';
import '../../core/platform/image_clipboard.dart';
import '../../core/platform/mobile_asr_service.dart';
import '../../core/utils/prompt_image_attachment.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/utils/speech_text.dart';
import '../../core/widgets/image_memory_lightbox.dart';
import '../../core/widgets/composer_prompt_editing_controller.dart';
import 'composer_controls.dart';
import 'composer_reference_picker.dart';
import 'composer_plus_menu.dart';
import 'composer_runtime_config_provider.dart';
import 'composer_toolbar_icon.dart';
import 'ios_composer_send_button.dart';
import '../threads/thread_providers.dart';
import '../scheduling/schedule_editor.dart';
import 'voice_recording_composer.dart';

bool shouldCancelMobileAsrOnDispose({
  required bool speechBusy,
  required bool speechFinishing,
}) {
  return speechBusy || speechFinishing;
}

class SessionComposer extends ConsumerStatefulWidget {
  const SessionComposer({
    super.key,
    required this.controller,
    required this.attachments,
    required this.runtimeConfig,
    required this.threadId,
    required this.isRunning,
    this.canStopThread = false,
    this.followUpMode = false,
    this.sendBusy = false,
    this.stopBusy = false,
    required this.hasActivity,
    required this.onPickImage,
    this.onPasteImage,
    this.onPickFile,
    required this.onRemoveAttachment,
    required this.onSend,
    this.onSendWithMode,
    required this.onStop,
    required this.onRuntimeConfigChanged,
    this.inputHint,
    this.prediction,
    this.onAcceptPrediction,
    this.onDismissPrediction,
    this.recoveryNotice,
    this.onRestoreDraft,
    this.billing,
    this.contextSnapshot,
    this.threadStatus,
    this.workspacePath = '',
    this.coreKind,
    this.acpAgentId,
    this.onHarnessChanged,
    this.hostUiFeatures = AcpHostUiFeatures.showAll,
    this.onScheduledThreadCreated,
    this.subagentDraft,
    this.quotaSuggestion,
    this.routeMutationBusy = false,
  });

  final TextEditingController controller;
  final List<PromptImageAttachment> attachments;
  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool isRunning;
  final bool canStopThread;
  final bool followUpMode;
  final bool sendBusy;
  final bool stopBusy;
  final bool hasActivity;
  final Future<bool> Function() onPickImage;
  final ValueChanged<PromptImagePickResult>? onPasteImage;
  final Future<void> Function()? onPickFile;
  final void Function(int index) onRemoveAttachment;
  final VoidCallback onSend;
  final ValueChanged<FollowUpDeliveryMode>? onSendWithMode;
  final VoidCallback onStop;
  final ValueChanged<ThreadRuntimeConfigInput> onRuntimeConfigChanged;
  final String? inputHint;
  final String? prediction;
  final VoidCallback? onAcceptPrediction;
  final VoidCallback? onDismissPrediction;
  final String? recoveryNotice;
  final VoidCallback? onRestoreDraft;
  final ThreadBillingSnapshot? billing;
  final ThreadContextSnapshot? contextSnapshot;
  final String? threadStatus;
  final String workspacePath;
  final String? coreKind;
  final String? acpAgentId;
  final ComposerHarnessChanged? onHarnessChanged;
  final AcpHostUiFeatures hostUiFeatures;
  final ValueChanged<String>? onScheduledThreadCreated;
  final ComposerSubagentDraftScope? subagentDraft;
  final Widget? quotaSuggestion;
  final bool routeMutationBusy;

  @override
  ConsumerState<SessionComposer> createState() => _SessionComposerState();
}

class _SessionComposerState extends ConsumerState<SessionComposer> {
  final _focusNode = FocusNode();
  static const _clipboard = ImageClipboard();

  Future<void> _pasteImage() async {
    final threadId = widget.threadId;
    final controller = widget.controller;
    bool current() =>
        widget.threadId == threadId && widget.controller == controller;
    try {
      final bytes = await _clipboard.readImage(
        maxBytes: kPromptImageUploadMaxBytes,
      );
      if (!mounted || !current()) return;
      if (bytes != null) {
        widget.onPasteImage?.call(promptImageAttachmentFromBytes(bytes));
        return;
      }
    } on PlatformException catch (error) {
      if (!mounted || !current()) return;
      if (error.code == 'too_large') {
        widget.onPasteImage?.call(
          const PromptImagePickResult.fail(PromptImagePickFailure.tooLarge),
        );
        return;
      }
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(context.l10n.activityImageViewErrorReadFailed)),
    );
  }

  Widget _buildContextMenu(BuildContext context, EditableTextState editable) {
    return FutureBuilder<bool>(
      future: _clipboard.hasImage(),
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const SizedBox.shrink();
        }
        if (snapshot.data != true) {
          if (SystemContextMenu.isSupportedByField(editable)) {
            return SystemContextMenu.editableText(editableTextState: editable);
          }
          return AdaptiveTextSelectionToolbar.editableText(
            editableTextState: editable,
          );
        }
        final items = [...editable.contextMenuButtonItems];
        final index = items.indexWhere(
          (item) => item.type == ContextMenuButtonType.paste,
        );
        final paste = ContextMenuButtonItem(
          type: ContextMenuButtonType.paste,
          onPressed: () {
            editable.hideToolbar();
            unawaited(_pasteImage());
          },
        );
        if (index < 0) {
          items.insert(0, paste);
        } else {
          items[index] = paste;
        }
        return AdaptiveTextSelectionToolbar.buttonItems(
          anchors: editable.contextMenuAnchors,
          buttonItems: items,
        );
      },
    );
  }

  final _composerCardKey = GlobalKey();
  ComposerPlusMenuRoute? _plusMenuRoute;
  bool _speechBusy = false;
  bool _speechFinishing = false;
  bool _scheduling = false;
  bool _discardSpeechResult = false;
  bool _acceptingPrediction = false;
  bool _lastHasText = false;
  double _speechAudioLevel = 0;
  StreamSubscription<double>? _speechLevelSubscription;
  MobileAsrService? _speechRecorder;

  @override
  void initState() {
    super.initState();
    _lastHasText = widget.controller.text.isNotEmpty;
    widget.controller.addListener(_handleControllerChanged);
  }

  @override
  void didUpdateWidget(covariant SessionComposer oldWidget) {
    super.didUpdateWidget(oldWidget);
    _plusMenuRoute?.refresh();
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_handleControllerChanged);
      _lastHasText = widget.controller.text.isNotEmpty;
      widget.controller.addListener(_handleControllerChanged);
    }
  }

  void _handleControllerChanged() {
    final hasText = widget.controller.text.isNotEmpty;
    if (hasText &&
        !_lastHasText &&
        !_acceptingPrediction &&
        widget.prediction != null) {
      widget.onDismissPrediction?.call();
    }
    _lastHasText = hasText;
    _plusMenuRoute?.refresh();
    setState(() {});
  }

  void _handleAcceptPrediction() {
    final text = widget.prediction?.trim();
    if (text == null || text.isEmpty) return;
    _acceptingPrediction = true;
    try {
      widget.onAcceptPrediction?.call();
      widget.controller.value = TextEditingValue(
        text: text,
        selection: TextSelection.collapsed(offset: text.length),
      );
    } finally {
      _acceptingPrediction = false;
      _lastHasText = widget.controller.text.isNotEmpty;
    }
    _focusNode.requestFocus();
  }

  bool get _showPrediction {
    final prediction = widget.prediction?.trim();
    if (prediction == null || prediction.isEmpty) return false;
    final value = widget.controller.value;
    final composing =
        value.isComposingRangeValid && !value.composing.isCollapsed;
    return value.text.isEmpty &&
        widget.attachments.isEmpty &&
        !widget.isRunning &&
        !widget.followUpMode &&
        !widget.sendBusy &&
        !composing;
  }

  @override
  void dispose() {
    final route = _plusMenuRoute;
    if (route != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (route.isActive) route.navigator?.removeRoute(route);
      });
    }
    if (shouldCancelMobileAsrOnDispose(
      speechBusy: _speechBusy,
      speechFinishing: _speechFinishing,
    )) {
      unawaited(_speechRecorder?.cancel().catchError((_) {}));
    }
    unawaited(_speechLevelSubscription?.cancel());
    widget.controller.removeListener(_handleControllerChanged);
    _focusNode.dispose();
    super.dispose();
  }

  bool get _hasContent =>
      widget.controller.text.trim().isNotEmpty || widget.attachments.isNotEmpty;

  bool get _canSend {
    if (widget.sendBusy || _scheduling) {
      return false;
    }
    final modelSettings = ref.read(modelSettingsProvider).valueOrNull;
    if (!isThreadRuntimeConfigReady(
      modelSettings,
      widget.runtimeConfig,
      coreKind: widget.coreKind,
      acpAgentId: widget.acpAgentId,
    )) {
      return false;
    }
    if (widget.followUpMode) {
      return _hasContent;
    }
    return !widget.isRunning && _hasContent;
  }

  void _handleSend() {
    if (!_canSend) return;
    _focusNode.unfocus();
    widget.onSend();
  }

  void _handleSendWithMode(FollowUpDeliveryMode mode) {
    if (!_canSend || widget.onSendWithMode == null) return;
    _focusNode.unfocus();
    widget.onSendWithMode?.call(mode);
  }

  Future<void> _togglePlusMenu() async {
    final existing = _plusMenuRoute;
    if (existing != null) {
      existing.close();
      return;
    }
    final route = ComposerPlusMenuRoute(
      anchorKey: _composerCardKey,
      dismissLabel: context.l10n.commonClose,
      reduceMotion: MediaQuery.disableAnimationsOf(context),
      builder: (context) => ComposerPlusMenuPanel(
        runtimeConfig: widget.runtimeConfig,
        threadId: widget.threadId,
        canEdit: !widget.isRunning && !widget.sendBusy,
        canEditTools: !widget.sendBusy,
        subagentDraft: widget.subagentDraft,
        canEditStatelessModels: true,
        onChanged: widget.onRuntimeConfigChanged,
        workspacePath: widget.workspacePath,
        coreKind: widget.coreKind,
        acpAgentId: widget.acpAgentId,
        canSchedule: _canSchedule,
        canReference: widget.controller is ComposerPromptEditingController,
        onPickFile: widget.onPickFile,
      ),
    );
    setState(() => _plusMenuRoute = route);
    final action = await Navigator.of(context).push(route);
    if (!mounted) return;
    setState(() => _plusMenuRoute = null);
    await route.completed;
    if (!mounted) return;
    switch (action) {
      case ComposerPlusMenuAction.plan:
      case ComposerPlusMenuAction.ask:
        if (widget.isRunning) return;
        if (widget.acpAgentId == 'antigravity' &&
            action == ComposerPlusMenuAction.ask) {
          return;
        }
        final mode = action == ComposerPlusMenuAction.plan ? 'plan' : 'ask';
        await persistRuntimeConfig(
          ref,
          threadId: widget.threadId,
          previousConfig: widget.runtimeConfig,
          config: widget.runtimeConfig.copyWith(
            sessionMode: widget.runtimeConfig.sessionMode == mode
                ? 'agent'
                : mode,
          ),
          onChanged: widget.onRuntimeConfigChanged,
          reportFailure: true,
        );
      case ComposerPlusMenuAction.image:
        // A native picker can hide the IME while Flutter still holds focus.
        final controller = widget.controller;
        final wasFocused = _focusNode.hasFocus;
        _focusNode.unfocus();
        final added = await widget.onPickImage();
        if (!added && !wasFocused) return;
        await WidgetsBinding.instance.endOfFrame;
        if (!mounted ||
            widget.controller != controller ||
            _focusNode.context == null ||
            ModalRoute.isCurrentOf(context) != true) {
          return;
        }
        _focusNode.requestFocus();
      case ComposerPlusMenuAction.file:
        await widget.onPickFile?.call();
      case ComposerPlusMenuAction.reference:
        final controller = widget.controller;
        if (controller is ComposerPromptEditingController) {
          controller.startMention();
          _focusNode.requestFocus();
        }
      case ComposerPlusMenuAction.schedule:
        await _handleSchedule();
      case null:
        break;
    }
  }

  Future<void> _handleSchedule() async {
    if (!_canSchedule) return;
    final draft = composerWirePrompt(widget.controller);
    final images = List<PromptImageAttachment>.of(widget.attachments);
    final isNew = widget.threadId.isEmpty;
    final threadId = isNew ? 'thr_${const Uuid().v4()}' : widget.threadId;
    final coreKind = widget.coreKind;
    final acpAgentId = widget.acpAgentId;
    final workspacePath = widget.workspacePath;
    final runtimeConfig = widget.runtimeConfig;
    final isNewAntigravity = _isNewAntigravity;
    final scope = isNew && supportsDraftSubagentCoreKind(coreKind)
        ? widget.subagentDraft
        : null;
    final desktopId = ref.read(desktopRpcProvider)?.desktopDeviceId;
    final selection = scope?.selection;
    bool isCurrentDraft() =>
        mounted &&
        widget.threadId.isEmpty &&
        widget.coreKind == coreKind &&
        widget.acpAgentId == acpAgentId &&
        widget.workspacePath == workspacePath &&
        ref.read(desktopRpcProvider)?.desktopDeviceId == desktopId &&
        (!isNewAntigravity ||
            (widget.runtimeConfig.antigravityAccountId ==
                    runtimeConfig.antigravityAccountId &&
                widget.runtimeConfig.antigravityLoginGeneration ==
                    runtimeConfig.antigravityLoginGeneration)) &&
        (scope == null ||
            (desktopId != null &&
                scope.matches(desktopId, workspacePath, coreKind!) &&
                identical(widget.subagentDraft, scope) &&
                identical(scope.selection, selection)));
    _focusNode.unfocus();
    ThreadRuntimeConfigInput? effectiveConfig;
    if (isNew) {
      setState(() => _scheduling = true);
      try {
        final resolved = await resolveNewThreadSendRuntimeConfig(
          ref,
          runtimeConfig: runtimeConfig,
          workspacePath: workspacePath,
          coreKind: coreKind!,
          acpAgentId: acpAgentId,
        );
        if (!mounted) return;
        if (!isCurrentDraft() ||
            widget.sendBusy ||
            (isNewAntigravity &&
                resolved.antigravityAccountId !=
                    runtimeConfig.antigravityAccountId)) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(context.l10n.composerSubagentDraftReview)),
          );
          return;
        }
        if (resolved.bashReviewMode != runtimeConfig.bashReviewMode) {
          widget.onRuntimeConfigChanged(resolved);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(context.l10n.auxiliaryModelAutoReviewFallback),
            ),
          );
        }
        effectiveConfig = resolved;
      } catch (error) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(localizedAppError(error, context.l10n))),
          );
        }
        return;
      } finally {
        if (mounted) setState(() => _scheduling = false);
      }
    }
    final editor = showScheduleEditor(
      context,
      threadId: threadId,
      initialPrompt: draft,
      initialAttachments: images,
      isCurrentLandingDraft: isNew ? isCurrentDraft : null,
      newThread: isNew
          ? ScheduledMessageNewThread(
              workspacePath: workspacePath,
              coreKind: coreKind!,
              runtimeConfig: effectiveConfig!,
              draftSubagents: selection,
            )
          : null,
    );
    _clearScheduledDraft(draft, images);
    final saved = await editor;
    if (mounted && isNew && saved == true) {
      widget.onScheduledThreadCreated?.call(threadId);
    }
  }

  bool get _isNewAntigravity =>
      widget.threadId.isEmpty &&
      widget.coreKind == 'acp' &&
      widget.acpAgentId == 'antigravity';

  bool get _hasAntigravityAccount =>
      widget.runtimeConfig.antigravityAccountId?.trim().isNotEmpty == true;

  // Scheduling is independent of the active run; due messages join its queue.
  bool get _canSchedule =>
      !widget.sendBusy &&
      !_scheduling &&
      (widget.threadId.isNotEmpty ||
          (widget.workspacePath.trim().isNotEmpty &&
              widget.coreKind != null &&
              widget.onScheduledThreadCreated != null &&
              (!_isNewAntigravity || _hasAntigravityAccount)));

  void _clearScheduledDraft(String draft, List<PromptImageAttachment> images) {
    if (!mounted ||
        composerWirePrompt(widget.controller) != draft ||
        !listEquals(widget.attachments, images)) {
      return;
    }
    widget.controller.clear();
    for (var i = images.length - 1; i >= 0; i--) {
      widget.onRemoveAttachment(i);
    }
  }

  void _handleStop() {
    if (widget.stopBusy) return;
    _focusNode.unfocus();
    widget.onStop();
  }

  Future<void> _handleSpeechInput() async {
    final recorder = ref.read(mobileAsrServiceProvider);
    _speechRecorder = recorder;
    if (_speechBusy) return;

    _focusNode.unfocus();
    _discardSpeechResult = false;
    await _speechLevelSubscription?.cancel();
    _speechLevelSubscription = recorder.audioLevels.listen((level) {
      if (!mounted || !_speechBusy) return;
      setState(() => _speechAudioLevel = level);
    }, onError: (_) {});
    setState(() {
      _speechBusy = true;
      _speechFinishing = false;
      _speechAudioLevel = 0;
    });

    try {
      await recorder.start(
        onMaximumDuration: () =>
            _finishSpeechInput(discard: false, send: false),
      );
    } catch (error) {
      await recorder.cancel();
      await _speechLevelSubscription?.cancel();
      _speechLevelSubscription = null;
      if (!mounted) return;
      setState(() {
        _speechBusy = false;
        _speechAudioLevel = 0;
      });
      await _showSpeechError(error);
    }
  }

  Future<void> _finishSpeechInput({
    required bool discard,
    required bool send,
  }) async {
    if (!_speechBusy || _speechFinishing) return;
    setState(() {
      _speechFinishing = true;
      _discardSpeechResult = discard;
    });
    final recorder = _speechRecorder;
    if (recorder == null) return;
    var recognized = false;
    var shouldSend = false;
    Object? speechError;
    try {
      if (discard) {
        await recorder.cancel();
      } else {
        final text = await recorder.stopAndTranscribe();
        if (text.isEmpty) {
          throw const AsrServiceException('empty_response', '没有识别到语音内容');
        }
        if (!_discardSpeechResult && mounted) {
          final merged = mergeRecognizedSpeechText(
            currentText: widget.controller.text,
            selection: widget.controller.selection,
            recognizedText: text,
          );
          widget.controller.value = TextEditingValue(
            text: merged.text,
            selection: TextSelection.collapsed(offset: merged.selectionOffset),
          );
          recognized = true;
          shouldSend = send;
        }
      }
    } catch (error) {
      if (!discard) speechError = error;
    } finally {
      await _speechLevelSubscription?.cancel();
      _speechLevelSubscription = null;
      if (mounted) {
        setState(() {
          _speechBusy = false;
          _speechFinishing = false;
          _speechAudioLevel = 0;
        });
      }
    }
    if (speechError != null && mounted) {
      await _showSpeechError(speechError);
      return;
    }
    if (!mounted || !recognized) return;
    if (shouldSend) {
      _handleSend();
    } else {
      _focusNode.requestFocus();
    }
  }

  Future<void> _showSpeechError(Object error) {
    return showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(context.l10n.composerVoiceInputFailed),
        content: Text(localizedAppError(error, context.l10n)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(context.l10n.commonClose),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final canEditConfig = !widget.isRunning && !widget.routeMutationBusy;
    final showSpeechInput =
        _speechBusy || ref.watch(desktopRpcProvider) != null;
    final asrModel = ref.watch(asrStatusProvider).valueOrNull?.model;
    if (_speechBusy) {
      return VoiceRecordingComposer(
        audioLevel: _speechAudioLevel,
        finishing: _speechFinishing,
        onCancel: () => _finishSpeechInput(discard: true, send: false),
        onStop: () => _finishSpeechInput(discard: false, send: false),
        onSend: () => _finishSpeechInput(discard: false, send: true),
      );
    }

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(8, 0, 8, 10),
        child: ClipRRect(
          key: _composerCardKey,
          borderRadius: BorderRadius.circular(24),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: ecoColors(context).composerContextBg.withValues(
                  alpha: Theme.of(context).brightness == Brightness.dark
                      ? 0.78
                      : 0.72,
                ),
                borderRadius: BorderRadius.circular(24),
                border: Border.all(
                  width: 0.5,
                  color: Theme.of(context).brightness == Brightness.dark
                      ? ecoColors(context).borderSubtle.withValues(alpha: 0.45)
                      : const Color(0x143C3C43), // ~8% — hairline only
                ),
                boxShadow: [
                  BoxShadow(
                    color: ecoColors(context).shadowScrim.withValues(
                      alpha: Theme.of(context).brightness == Brightness.dark
                          ? 0.35
                          : 0.04,
                    ),
                    blurRadius: Theme.of(context).brightness == Brightness.dark
                        ? 24
                        : 16,
                    offset: const Offset(0, 6),
                  ),
                ],
              ),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(4, 14, 4, 12),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (widget.quotaSuggestion != null) widget.quotaSuggestion!,
                    if (widget.onRestoreDraft != null)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(8, 0, 8, 10),
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: ecoColors(context).dangerSoft,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(
                              color: ecoColors(
                                context,
                              ).danger.withValues(alpha: 0.24),
                            ),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    widget.recoveryNotice?.trim().isNotEmpty ==
                                            true
                                        ? widget.recoveryNotice!.trim()
                                        : context
                                              .l10n
                                              .composerDraftRecoveryPending,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      color: ecoColors(context).danger,
                                      fontSize: 13,
                                      height: 1.3,
                                    ),
                                  ),
                                ),
                                TextButton(
                                  onPressed: widget.onRestoreDraft,
                                  child: Text(
                                    context.l10n.composerRestoreDraft,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    if (widget.attachments.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(8, 0, 8, 12),
                        child: SizedBox(
                          height: 72,
                          child: ListView.separated(
                            scrollDirection: Axis.horizontal,
                            itemCount: widget.attachments.length,
                            separatorBuilder: (_, _) =>
                                const SizedBox(width: 8),
                            itemBuilder: (context, index) =>
                                _PendingImagePreview(
                                  attachment: widget.attachments[index],
                                  index: index,
                                  attachments: widget.attachments,
                                  onRemove: () =>
                                      widget.onRemoveAttachment(index),
                                ),
                          ),
                        ),
                      ),
                    if (widget.controller is ComposerPromptEditingController)
                      ComposerReferencePicker(
                        controller:
                            widget.controller
                                as ComposerPromptEditingController,
                        focusNode: _focusNode,
                        runtimeConfig: widget.runtimeConfig,
                        workspacePath: widget.workspacePath,
                        coreKind: widget.coreKind,
                      ),
                    if (_showPrediction)
                      _ComposerPredictionBar(
                        prediction: widget.prediction!.trim(),
                        onAccept: _handleAcceptPrediction,
                        onDismiss: widget.onDismissPrediction,
                      ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      child: TextField(
                        controller: widget.controller,
                        focusNode: _focusNode,
                        contextMenuBuilder: _buildContextMenu,
                        contentInsertionConfiguration:
                            ContentInsertionConfiguration(
                              allowedMimeTypes: const [
                                'image/png',
                                'image/jpeg',
                                'image/gif',
                                'image/webp',
                              ],
                              onContentInserted: (content) {
                                widget.onPasteImage?.call(
                                  promptImageAttachmentFromBytes(
                                    content.data ?? Uint8List(0),
                                  ),
                                );
                              },
                            ),
                        minLines: 1,
                        maxLines: 6,
                        textInputAction: TextInputAction.send,
                        onSubmitted: _canSend ? (_) => _handleSend() : null,
                        decoration: InputDecoration(
                          hintText:
                              widget.inputHint ??
                              (widget.followUpMode
                                  ? context.l10n.composerRequestChanges
                                  : (widget.hasActivity
                                        ? context.l10n.composerFollowUp
                                        : context.l10n.composerSendHint)),
                          filled: false,
                          fillColor: Colors.transparent,
                          border: InputBorder.none,
                          enabledBorder: InputBorder.none,
                          focusedBorder: InputBorder.none,
                          disabledBorder: InputBorder.none,
                          errorBorder: InputBorder.none,
                          focusedErrorBorder: InputBorder.none,
                          isDense: true,
                          contentPadding: EdgeInsets.zero,
                          hintStyle: TextStyle(
                            color: ecoColors(context).textMuted,
                            fontSize: 17,
                            letterSpacing: -0.2,
                          ),
                        ),
                        style: TextStyle(
                          fontSize: 17,
                          height: 1.35,
                          letterSpacing: -0.2,
                          color: ecoColors(context).textHeading,
                          backgroundColor: Colors.transparent,
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        ComposerToolbarIconButton(
                          onPressed: _togglePlusMenu,
                          tooltip: context.l10n.composerPlusMenu,
                          icon: AnimatedRotation(
                            turns: _plusMenuRoute == null ? 0 : 0.125,
                            duration: Duration(
                              milliseconds:
                                  MediaQuery.disableAnimationsOf(context)
                                  ? 0
                                  : 200,
                            ),
                            child: ComposerToolbarIcon(
                              icon: EcoIcons.add,
                              color: ecoColors(context).textSecondary,
                            ),
                          ),
                        ),
                        if (widget.runtimeConfig.sessionMode == 'plan' ||
                            (widget.acpAgentId != 'antigravity' &&
                                widget.runtimeConfig.sessionMode == 'ask'))
                          ComposerSessionModeTag(
                            mode: widget.runtimeConfig.sessionMode,
                            onClose: !canEditConfig
                                ? null
                                : () => persistRuntimeConfig(
                                    ref,
                                    threadId: widget.threadId,
                                    config: widget.runtimeConfig.copyWith(
                                      sessionMode: 'agent',
                                    ),
                                    onChanged: widget.onRuntimeConfigChanged,
                                  ),
                          ),
                        ComposerBashReviewIconButton(
                          runtimeConfig: widget.runtimeConfig,
                          threadId: widget.threadId,
                          onChanged: widget.onRuntimeConfigChanged,
                        ),
                        Expanded(
                          child: Align(
                            alignment: Alignment.centerRight,
                            child: ComposerRouteSummary(
                              runtimeConfig: widget.runtimeConfig,
                              threadId: widget.threadId,
                              canEdit: canEditConfig,
                              onChanged: widget.onRuntimeConfigChanged,
                              billing: widget.billing,
                              contextSnapshot: widget.contextSnapshot,
                              threadStatus: widget.threadStatus,
                              workspacePath: widget.workspacePath,
                              coreKind: widget.coreKind,
                              acpAgentId: widget.acpAgentId,
                              onHarnessChanged: widget.onHarnessChanged,
                              hostUiFeatures: widget.hostUiFeatures,
                            ),
                          ),
                        ),
                        if (showSpeechInput) ...[
                          ComposerToolbarIconButton(
                            onPressed: _handleSpeechInput,
                            tooltip: _speechBusy
                                ? context.l10n.composerStopVoiceInput
                                : (asrModel?.isNotEmpty == true
                                      ? asrModel!
                                      : context.l10n.composerVoiceInput),
                            color: _speechBusy
                                ? ecoColors(context).accent
                                : null,
                            icon: ComposerToolbarIcon(
                              icon: _speechBusy ? EcoIcons.stop : EcoIcons.mic,
                              color: _speechBusy
                                  ? ecoColors(context).accent
                                  : ecoColors(context).textSecondary,
                            ),
                          ),
                        ],
                        if (widget.followUpMode)
                          _hasContent
                              ? _SendButton(
                                  busy: widget.sendBusy,
                                  onSend: _canSend ? _handleSend : null,
                                  onSchedule: _canSchedule
                                      ? _handleSchedule
                                      : null,
                                  onSendWithMode: widget.onSendWithMode != null
                                      ? _handleSendWithMode
                                      : null,
                                )
                              : _StopButton(
                                  busy: widget.stopBusy,
                                  onStop: _handleStop,
                                )
                        else if (widget.isRunning || widget.canStopThread)
                          _StopButton(
                            busy: widget.stopBusy,
                            onStop: _handleStop,
                          )
                        else
                          _SendButton(
                            busy: widget.sendBusy,
                            onSend: _canSend ? _handleSend : null,
                            onSchedule: _canSchedule ? _handleSchedule : null,
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _ComposerPredictionBar extends StatelessWidget {
  const _ComposerPredictionBar({
    required this.prediction,
    required this.onAccept,
    this.onDismiss,
  });

  final String prediction;
  final VoidCallback onAccept;
  final VoidCallback? onDismiss;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
      child: Material(
        color: eco.textMuted.withValues(alpha: isDark ? 0.14 : 0.08),
        borderRadius: BorderRadius.circular(12),
        child: Row(
          children: [
            Expanded(
              child: Semantics(
                button: true,
                label: '${context.l10n.composerPredictionAccept}: $prediction',
                child: InkWell(
                  key: const ValueKey('composer-prediction-accept'),
                  onTap: onAccept,
                  borderRadius: const BorderRadius.horizontal(
                    left: Radius.circular(12),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 6, 8),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            prediction,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: eco.textSecondary,
                              fontSize: 13.5,
                              height: 1.35,
                              letterSpacing: -0.1,
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Icon(
                          Icons.north_east_rounded,
                          size: 16,
                          color: eco.textMuted,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            if (onDismiss != null)
              Semantics(
                button: true,
                label: context.l10n.composerPredictionDismiss,
                child: InkWell(
                  key: const ValueKey('composer-prediction-dismiss'),
                  onTap: onDismiss,
                  borderRadius: const BorderRadius.horizontal(
                    right: Radius.circular(12),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 10,
                    ),
                    child: Icon(
                      Icons.close_rounded,
                      size: 16,
                      color: eco.textMuted,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _PendingImagePreview extends StatelessWidget {
  const _PendingImagePreview({
    required this.attachment,
    required this.index,
    required this.attachments,
    required this.onRemove,
  });

  final PromptImageAttachment attachment;
  final int index;
  final List<PromptImageAttachment> attachments;
  final VoidCallback onRemove;

  Future<void> _openPreview(BuildContext context) async {
    final images = <Uint8List>[];
    final indexes = <int>[];
    for (var i = 0; i < attachments.length; i++) {
      try {
        images.add(base64Decode(attachments[i].data));
        indexes.add(i);
      } on FormatException {
        // Skip undecodable thumbnails.
      }
    }
    if (images.isEmpty) return;
    final start = indexes.indexOf(index).clamp(0, images.length - 1);
    await showImageMemoryLightbox(context, images: images, initialIndex: start);
  }

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return Semantics(
      button: true,
      label: context.l10n.composerPendingImage(index + 1),
      child: SizedBox.square(
        dimension: 72,
        child: Stack(
          children: [
            Positioned.fill(
              child: Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: () => _openPreview(context),
                  borderRadius: BorderRadius.circular(12),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: eco.composerPillBg,
                        border: Border.all(
                          width: 0.5,
                          color: eco.composerPillBorder.withValues(alpha: 0.5),
                        ),
                      ),
                      child: Image.memory(
                        base64Decode(attachment.data),
                        fit: BoxFit.cover,
                        gaplessPlayback: true,
                        filterQuality: FilterQuality.medium,
                        errorBuilder: (_, _, _) => const Center(
                          child: Icon(Icons.broken_image_outlined),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            if (attachment.uploadProgress != null || attachment.uploadFailed)
              Positioned.fill(
                child: IgnorePointer(
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.45),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Center(
                      child: attachment.uploadFailed
                          ? Icon(
                              Icons.refresh,
                              size: 20,
                              color: Colors.white.withValues(alpha: 0.95),
                            )
                          : Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                SizedBox(
                                  width: 28,
                                  height: 28,
                                  child: CircularProgressIndicator(
                                    value: attachment.uploadProgress,
                                    strokeWidth: 2.5,
                                    color: Colors.white,
                                    backgroundColor: Colors.white24,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  '${((attachment.uploadProgress ?? 0) * 100).clamp(0, 100).round()}%',
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ),
                    ),
                  ),
                ),
              ),
            Positioned(
              top: 4,
              right: 4,
              child: Semantics(
                button: true,
                label: context.l10n.composerRemoveImage(index + 1),
                child: Material(
                  color: Colors.black.withValues(alpha: 0.62),
                  shape: const CircleBorder(),
                  clipBehavior: Clip.antiAlias,
                  child: InkWell(
                    onTap: onRemove,
                    customBorder: const CircleBorder(),
                    child: const SizedBox.square(
                      dimension: 24,
                      child: Icon(
                        EcoIcons.close,
                        size: 14,
                        color: Colors.white,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SendButton extends StatelessWidget {
  const _SendButton({
    required this.busy,
    required this.onSend,
    this.onSendWithMode,
    this.onSchedule,
  });

  final bool busy;
  final VoidCallback? onSend;
  final ValueChanged<FollowUpDeliveryMode>? onSendWithMode;
  final VoidCallback? onSchedule;

  Future<void> _chooseMode(BuildContext context) async {
    if (busy ||
        (onSchedule == null && (onSend == null || onSendWithMode == null))) {
      return;
    }
    HapticFeedback.selectionClick();
    final box = context.findRenderObject() as RenderBox;
    final overlay = Overlay.of(context).context.findRenderObject() as RenderBox;
    final rect = box.localToGlobal(Offset.zero, ancestor: overlay) & box.size;
    final mode = await showMenu<String>(
      context: context,
      position: RelativeRect.fromRect(rect, Offset.zero & overlay.size),
      items: [
        if (onSend != null && onSendWithMode != null)
          PopupMenuItem(
            value: 'queue',
            child: Text(context.l10n.composerSendQueue),
          ),
        if (onSend != null && onSendWithMode != null)
          PopupMenuItem(
            value: 'steer',
            child: Text(context.l10n.composerSendSteer),
          ),
        if (onSchedule != null)
          PopupMenuItem(
            value: 'schedule',
            child: Text(context.l10n.composerSendScheduled),
          ),
      ],
    );
    if (!context.mounted) return;
    switch (mode) {
      case 'queue':
        onSendWithMode?.call(FollowUpDeliveryMode.queue);
      case 'steer':
        onSendWithMode?.call(FollowUpDeliveryMode.steer);
      case 'schedule':
        onSchedule?.call();
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = ecoColors(context);
    final enabled = onSend != null;
    final showBusy = busy && !enabled;
    if (PlatformInfo.isIOS && (onSendWithMode != null || onSchedule != null)) {
      return IOSComposerSendButton(
        size: kComposerToolbarHitSize,
        busy: showBusy,
        backgroundColor: enabled || showBusy
            ? colors.composerSendBg
            : colors.borderSubtle,
        foregroundColor: enabled || showBusy
            ? colors.composerSendText
            : colors.textMuted,
        label: context.l10n.composerSendHint,
        queueLabel: context.l10n.composerSendQueue,
        steerLabel: context.l10n.composerSendSteer,
        scheduleLabel: context.l10n.composerSendScheduled,
        onSend: onSend,
        onSendWithMode: onSendWithMode,
        onSchedule: onSchedule,
      );
    }
    return Material(
      color: enabled || showBusy ? colors.composerSendBg : colors.borderSubtle,
      shape: const CircleBorder(),
      child: Builder(
        builder: (anchorContext) => InkWell(
          onTap: onSend,
          onLongPress: busy || (!enabled && onSchedule == null)
              ? null
              : (onSchedule != null || onSendWithMode != null)
              ? () => _chooseMode(anchorContext)
              : null,
          customBorder: const CircleBorder(),
          child: SizedBox(
            width: kComposerToolbarHitSize,
            height: kComposerToolbarHitSize,
            child: showBusy
                ? Padding(
                    padding: const EdgeInsets.all(10),
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: colors.composerSendText,
                    ),
                  )
                : Icon(
                    EcoIcons.send,
                    size: composerToolbarGlyphSize(EcoIcons.send),
                    color: enabled ? colors.composerSendText : colors.textMuted,
                  ),
          ),
        ),
      ),
    );
  }
}

class _StopButton extends StatelessWidget {
  const _StopButton({required this.busy, required this.onStop});

  final bool busy;
  final VoidCallback onStop;

  @override
  Widget build(BuildContext context) {
    final colors = ecoColors(context);
    return Semantics(
      button: true,
      enabled: !busy,
      label: busy ? context.l10n.threadStopping : context.l10n.threadStop,
      child: Material(
        color: colors.voiceRecordBg,
        shape: const CircleBorder(),
        child: InkWell(
          onTap: busy ? null : onStop,
          customBorder: const CircleBorder(),
          child: SizedBox(
            width: kComposerToolbarHitSize,
            height: kComposerToolbarHitSize,
            child: busy
                ? Padding(
                    padding: const EdgeInsets.all(10),
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: colors.onAccent,
                    ),
                  )
                : Center(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: colors.onAccent,
                        borderRadius: BorderRadius.all(Radius.circular(2.5)),
                      ),
                      child: SizedBox(width: 12, height: 12),
                    ),
                  ),
          ),
        ),
      ),
    );
  }
}
