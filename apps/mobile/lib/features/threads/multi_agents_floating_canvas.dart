import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_error_localizations.dart';
import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/multi_agents_models.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../composer/composer_stack_card.dart';
import 'multi_agents_ui.dart';
import 'thread_providers.dart';

enum _CanvasVisualTone { running, success, warning, danger, muted }

enum MultiAgentsCanvasNodeKind { hub, task, gate }

class MultiAgentsCanvasSelectedNode {
  const MultiAgentsCanvasSelectedNode({
    required this.kind,
    this.taskId,
  });

  final MultiAgentsCanvasNodeKind kind;
  final String? taskId;

  @override
  bool operator ==(Object other) =>
      other is MultiAgentsCanvasSelectedNode &&
      other.kind == kind &&
      other.taskId == taskId;

  @override
  int get hashCode => Object.hash(kind, taskId);
}

class _CanvasItem {
  const _CanvasItem.staticItem({
    required this.label,
    required this.sub,
    required this.tone,
  }) : task = null,
       member = null,
       displayStatus = null,
       isCurrent = false;

  const _CanvasItem.taskItem({
    required MultiAgentsTask this.task,
    required this.member,
    required this.label,
    required this.sub,
    required this.tone,
    required String this.displayStatus,
    required this.isCurrent,
  });

  final MultiAgentsTask? task;
  final MultiAgentsMember? member;
  final String label;
  final String sub;
  final _CanvasVisualTone tone;
  final String? displayStatus;
  final bool isCurrent;

  bool get isTask => task != null;
}

_CanvasVisualTone _toneForStatus(String status) => switch (status) {
  'running' => _CanvasVisualTone.running,
  'succeeded' || 'completed' => _CanvasVisualTone.success,
  'awaiting_review' || 'awaiting_plan' || 'paused' =>
    _CanvasVisualTone.warning,
  'failed' || 'blocked' || 'stopping' || 'interrupted' =>
    _CanvasVisualTone.danger,
  _ => _CanvasVisualTone.muted,
};

Color _toneColor(EcoColors eco, _CanvasVisualTone tone) => switch (tone) {
  _CanvasVisualTone.running => eco.accent,
  _CanvasVisualTone.success => eco.success,
  _CanvasVisualTone.warning => eco.warnAccent,
  _CanvasVisualTone.danger => eco.danger,
  _CanvasVisualTone.muted => eco.textMuted,
};

/// Controller that allows external surfaces (e.g. session menu) to expand or
/// collapse [MultiAgentsFloatingCanvas].
class MultiAgentsFloatingCanvasController extends ChangeNotifier {
  bool _expanded = false;
  String? _selectedRunId;

  bool get expanded => _expanded;
  String? get selectedRunId => _selectedRunId;

  void open({String? runId}) {
    final changed = !_expanded || (runId != null && runId != _selectedRunId);
    _expanded = true;
    if (runId != null) _selectedRunId = runId;
    if (changed) notifyListeners();
  }

  void collapse() {
    if (!_expanded) return;
    _expanded = false;
    notifyListeners();
  }

  void toggle() {
    _expanded = !_expanded;
    notifyListeners();
  }
}

/// Mobile floating pill + expandable dot-grid workflow canvas for Multi-Agents.
///
/// Collapsed: compact frosted glass capsule docked at the trailing edge below
/// the AppBar (matching [ImageDisplayFloatingGallery]).
/// Expanded: floating rounded window displaying the live node-and-edge topology
/// canvas, inline node inspector, quick session jumps, and run controls.
class MultiAgentsFloatingCanvas extends ConsumerStatefulWidget {
  const MultiAgentsFloatingCanvas({
    super.key,
    required this.threadId,
    required this.snapshot,
    required this.onNavigateThread,
    required this.onOpenFlowSheet,
    this.controller,
    this.bottomInset = 0,
    this.topOffset = 0,
    this.onExpandedChanged,
  });

  final String threadId;
  final MultiAgentsSnapshot snapshot;
  final Future<void> Function(String targetThreadId) onNavigateThread;
  final void Function(String sourceThreadId, {String? initialRunId})
  onOpenFlowSheet;
  final MultiAgentsFloatingCanvasController? controller;
  final double bottomInset;
  final double topOffset;
  final ValueChanged<bool>? onExpandedChanged;

  @override
  ConsumerState<MultiAgentsFloatingCanvas> createState() =>
      _MultiAgentsFloatingCanvasState();
}

class _MultiAgentsFloatingCanvasState
    extends ConsumerState<MultiAgentsFloatingCanvas>
    with SingleTickerProviderStateMixin {
  bool _expanded = false;
  String? _selectedRunId;
  MultiAgentsCanvasSelectedNode? _selectedNode;
  final Map<String, bool> _showCancelledByRun = {};
  bool _controlBusy = false;
  String? _controlError;
  late final AnimationController _pulseController;

  @override
  void initState() {
    super.initState();
    _expanded = widget.controller?.expanded ?? false;
    _selectedRunId = widget.controller?.selectedRunId;
    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    );
    widget.controller?.addListener(_onControllerChanged);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncPulseAnimation();
  }

  @override
  void didUpdateWidget(covariant MultiAgentsFloatingCanvas oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller?.removeListener(_onControllerChanged);
      widget.controller?.addListener(_onControllerChanged);
    }
    if (oldWidget.threadId != widget.threadId) {
      _selectedNode = null;
      _controlError = null;
    }
    _syncPulseAnimation();
  }

  @override
  void dispose() {
    widget.controller?.removeListener(_onControllerChanged);
    _pulseController.dispose();
    super.dispose();
  }

  void _onControllerChanged() {
    final controller = widget.controller;
    if (controller == null || !mounted) return;
    final nextExpanded = controller.expanded;
    final nextRunId = controller.selectedRunId;
    if (nextExpanded != _expanded || nextRunId != _selectedRunId) {
      setState(() {
        _expanded = nextExpanded;
        if (nextRunId != null) _selectedRunId = nextRunId;
      });
      widget.onExpandedChanged?.call(nextExpanded);
    }
  }

  void _setExpanded(bool value) {
    if (_expanded == value) return;
    setState(() {
      _expanded = value;
      if (!value) _selectedNode = null;
    });
    if (value) {
      widget.controller?.open(runId: _selectedRunId);
    } else {
      widget.controller?.collapse();
    }
    widget.onExpandedChanged?.call(value);
  }

  List<MultiAgentsRun> get _runs =>
      widget.snapshot.runsForThread(widget.threadId);

  MultiAgentsRun? _resolveActiveRun(List<MultiAgentsRun> runs) {
    if (runs.isEmpty) return null;
    if (_selectedRunId != null) {
      for (final run in runs) {
        if (run.id == _selectedRunId) return run;
      }
    }
    return runs.lastWhere((run) => !run.isTerminal, orElse: () => runs.last);
  }

  void _syncPulseAnimation() {
    if (!mounted) return;
    final run = _resolveActiveRun(_runs);
    final disableAnimations = MediaQuery.disableAnimationsOf(context);
    final shouldPulse =
        !disableAnimations &&
        run != null &&
        run.status == 'running' &&
        !run.summarizeTasks().needsAttention;
    if (shouldPulse) {
      if (!_pulseController.isAnimating) {
        _pulseController.repeat();
      }
    } else if (_pulseController.isAnimating) {
      _pulseController.stop();
      _pulseController.value = 0;
    }
  }

  Future<void> _controlRun(MultiAgentsRun run, String action) async {
    if (_controlBusy) return;
    if (action == 'stop') {
      final l10n = context.l10n;
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: Text(l10n.multiAgentsStopConfirmTitle),
          content: Text(l10n.multiAgentsStopConfirmBody),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: Text(l10n.commonCancel),
            ),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: ecoColors(dialogContext).danger,
                foregroundColor: Colors.white,
              ),
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: Text(l10n.multiAgentsStopAll),
            ),
          ],
        ),
      );
      if (!mounted || confirmed != true) return;
    }

    setState(() {
      _controlBusy = true;
      _controlError = null;
    });
    try {
      final rpc = ref.read(desktopRpcProvider);
      if (rpc == null) {
        throw StateError('Desktop is not connected');
      }
      await rpc.controlMultiAgentsRun(id: run.id, action: action);
      ref.invalidate(multiAgentsSnapshotProvider);
    } catch (error) {
      if (mounted) {
        setState(() => _controlError = localizedAppError(error, context.l10n));
      }
    } finally {
      if (mounted) setState(() => _controlBusy = false);
    }
  }

  Future<void> _jumpToThread(String targetThreadId) async {
    _setExpanded(false);
    await widget.onNavigateThread(targetThreadId);
  }

  @override
  Widget build(BuildContext context) {
    final runs = _runs;
    final run = _resolveActiveRun(runs);
    if (run == null) return const SizedBox.shrink();

    final eco = ecoColors(context);
    final media = MediaQuery.of(context);
    final top = media.padding.top + kToolbarHeight + 12 + widget.topOffset;
    final bottom = widget.bottomInset + 12;

    if (!_expanded) {
      return Positioned(
        top: top,
        right: 12,
        child: _buildCollapsedPill(context, eco, run),
      );
    }

    return Positioned.fill(
      child: Stack(
        children: [
          Positioned.fill(
            child: GestureDetector(
              key: const ValueKey('multi-agents-floating-scrim'),
              behavior: HitTestBehavior.translucent,
              onTap: () => _setExpanded(false),
              child: const SizedBox.expand(),
            ),
          ),
          Positioned(
            top: media.padding.top + kToolbarHeight + 10,
            left: 12,
            right: 12,
            bottom: bottom,
            child: Align(
              alignment: Alignment.topCenter,
              child: _buildExpandedWindow(context, eco, runs, run),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCollapsedPill(
    BuildContext context,
    EcoColors eco,
    MultiAgentsRun run,
  ) {
    final l10n = context.l10n;
    final summary = run.summarizeTasks();
    final isMemberView = widget.threadId != run.sourceThreadId;
    final headTone = summary.needsAttention && run.status == 'running'
        ? _CanvasVisualTone.danger
        : _toneForStatus(run.status);
    final dotColor = _toneColor(eco, headTone);
    final ratioText = summary.total > 0
        ? '${summary.completed}/${summary.total}'
        : null;

    final toggleButton = Material(
      color: Colors.transparent,
      child: InkWell(
        key: const ValueKey('multi-agents-floating-pill'),
        borderRadius: isMemberView
            ? const BorderRadius.horizontal(right: Radius.circular(999))
            : BorderRadius.circular(999),
        onTap: () {
          HapticFeedback.selectionClick();
          _setExpanded(true);
        },
        child: Padding(
          padding: EdgeInsets.fromLTRB(isMemberView ? 9 : 11, 9, 11, 9),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _PulsingStatusDot(
                color: dotColor,
                controller: _pulseController,
                pulse: headTone == _CanvasVisualTone.running,
              ),
              const SizedBox(width: 7),
              Icon(
                EcoIcons.subagents,
                size: 16,
                color: summary.needsAttention ? eco.danger : eco.accent,
              ),
              if (ratioText != null) ...[
                const SizedBox(width: 5),
                Text(
                  ratioText,
                  style: TextStyle(
                    color: summary.needsAttention
                        ? eco.danger
                        : eco.composerPillText,
                    fontWeight: FontWeight.w700,
                    fontSize: 12.5,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );

    return Material(
      color: Colors.transparent,
      child: ComposerStackCard(
        frosted: true,
        stadium: true,
        padding: EdgeInsets.zero,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (isMemberView) ...[
              Tooltip(
                message: l10n.multiAgentsBackToParent,
                child: Material(
                  color: Colors.transparent,
                  child: InkWell(
                    key: const ValueKey('multi-agents-floating-back-parent'),
                    borderRadius: const BorderRadius.horizontal(
                      left: Radius.circular(999),
                    ),
                    onTap: () {
                      HapticFeedback.selectionClick();
                      unawaited(widget.onNavigateThread(run.sourceThreadId));
                    },
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(11, 9, 8, 9),
                      child: Icon(
                        EcoIcons.home,
                        size: 15,
                        color: eco.textSecondary,
                      ),
                    ),
                  ),
                ),
              ),
              Container(
                width: 0.6,
                height: 16,
                color: eco.borderSubtle.withValues(alpha: 0.7),
              ),
            ],
            toggleButton,
          ],
        ),
      ),
    );
  }

  Widget _buildExpandedWindow(
    BuildContext context,
    EcoColors eco,
    List<MultiAgentsRun> runs,
    MultiAgentsRun run,
  ) {
    final l10n = context.l10n;
    final summary = run.summarizeTasks();
    final isMemberView = widget.threadId != run.sourceThreadId;
    final sourceTitle = widget.snapshot.sourceThreadTitle(run.sourceThreadId);
    final showCancelled = _showCancelledByRun[run.id] ?? false;
    final activeCount = run.tasks.length - summary.cancelled;
    final headTone = summary.needsAttention && run.status == 'running'
        ? _CanvasVisualTone.danger
        : _toneForStatus(run.status);
    final dotColor = _toneColor(eco, headTone);
    final selectedNode = _selectedNode;

    return Container(
      key: const ValueKey('multi-agents-floating-window'),
      constraints: const BoxConstraints(maxWidth: 460),
      decoration: BoxDecoration(
        color: eco.bgElevated,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(
          color: eco.borderSubtle.withValues(alpha: 0.7),
          width: 0.7,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.16),
            blurRadius: 28,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Material(
        color: Colors.transparent,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Header
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 6, 8),
                child: Row(
                  children: [
                    _PulsingStatusDot(
                      color: dotColor,
                      controller: _pulseController,
                      pulse: headTone == _CanvasVisualTone.running,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        run.config.name.isNotEmpty
                            ? run.config.name
                            : l10n.multiAgentsTitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: eco.textHeading,
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (summary.total > 0) ...[
                      const SizedBox(width: 6),
                      Text(
                        '${summary.completed}/${summary.total}',
                        style: TextStyle(
                          color: summary.needsAttention
                              ? eco.danger
                              : eco.textMuted,
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                    const SizedBox(width: 4),
                    IconButton(
                      key: const ValueKey('multi-agents-floating-open-sheet'),
                      visualDensity: VisualDensity.compact,
                      tooltip: l10n.multiAgentsOpenFlowDetails,
                      onPressed: () {
                        _setExpanded(false);
                        widget.onOpenFlowSheet(
                          run.sourceThreadId,
                          initialRunId: run.id,
                        );
                      },
                      icon: Icon(
                        EcoIcons.planMode,
                        size: 17,
                        color: eco.textSecondary,
                      ),
                    ),
                    IconButton(
                      key: const ValueKey('multi-agents-floating-collapse'),
                      visualDensity: VisualDensity.compact,
                      tooltip: l10n.commonCollapse,
                      onPressed: () => _setExpanded(false),
                      icon: Icon(
                        Icons.keyboard_arrow_up_rounded,
                        size: 22,
                        color: eco.textMuted,
                      ),
                    ),
                  ],
                ),
              ),

              if (runs.length > 1)
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        for (var i = 0; i < runs.length; i++) ...[
                          if (i > 0) const SizedBox(width: 6),
                          ChoiceChip(
                            visualDensity: VisualDensity.compact,
                            label: Text(
                              '${runs[i].config.name} #${i + 1}',
                              style: const TextStyle(fontSize: 11.5),
                            ),
                            selected: runs[i].id == run.id,
                            onSelected: (_) => setState(() {
                              _selectedRunId = runs[i].id;
                              _selectedNode = null;
                            }),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),

              if (run.stopFailures.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: eco.dangerSoft,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 9,
                        vertical: 6,
                      ),
                      child: Text(
                        run.stopFailures.map((f) => f.message).join('；'),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(color: eco.danger, fontSize: 11.5),
                      ),
                    ),
                  ),
                ),

              if (_controlError != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: eco.dangerSoft,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 9,
                        vertical: 6,
                      ),
                      child: Text(
                        _controlError!,
                        style: TextStyle(color: eco.danger, fontSize: 11.5),
                      ),
                    ),
                  ),
                ),

              // Workflow dot-grid canvas
              Padding(
                padding: const EdgeInsets.fromLTRB(10, 0, 10, 8),
                child: MultiAgentsWorkflowCanvas(
                  run: run,
                  currentThreadId: widget.threadId,
                  sourceTitle: sourceTitle,
                  showCancelled: showCancelled,
                  selectedNode: selectedNode,
                  maxHeight: 276,
                  onTapHub: () {
                    HapticFeedback.selectionClick();
                    setState(() {
                      const target = MultiAgentsCanvasSelectedNode(
                        kind: MultiAgentsCanvasNodeKind.hub,
                      );
                      _selectedNode = _selectedNode == target ? null : target;
                    });
                  },
                  onTapTask: (task) {
                    HapticFeedback.selectionClick();
                    setState(() {
                      final target = MultiAgentsCanvasSelectedNode(
                        kind: MultiAgentsCanvasNodeKind.task,
                        taskId: task.id,
                      );
                      _selectedNode = _selectedNode == target ? null : target;
                    });
                  },
                  onTapGate: () {
                    HapticFeedback.selectionClick();
                    setState(() {
                      const target = MultiAgentsCanvasSelectedNode(
                        kind: MultiAgentsCanvasNodeKind.gate,
                      );
                      _selectedNode = _selectedNode == target ? null : target;
                    });
                  },
                ),
              ),

              // Selected node inline inspector
              if (selectedNode != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(10, 0, 10, 8),
                  child: _CanvasNodeInspector(
                    node: selectedNode,
                    run: run,
                    currentThreadId: widget.threadId,
                    sourceTitle: sourceTitle,
                    onClose: () => setState(() => _selectedNode = null),
                    onNavigateThread: (targetId) =>
                        unawaited(_jumpToThread(targetId)),
                  ),
                )
              else
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                  child: Text(
                    l10n.multiAgentsTapNodeHint,
                    textAlign: TextAlign.center,
                    style: TextStyle(color: eco.textMuted, fontSize: 11),
                  ),
                ),

              // Compact footer: reassigned toggle + run controls + child back button
              if ((summary.cancelled > 0 && activeCount > 0) ||
                  !run.isTerminal ||
                  isMemberView)
                DecoratedBox(
                  decoration: BoxDecoration(
                    border: Border(
                      top: BorderSide(color: eco.borderSubtle, width: 0.6),
                    ),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 7, 10, 9),
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        if (summary.cancelled > 0 && activeCount > 0)
                          _CanvasFooterChip(
                            key: const ValueKey('ma-canvas-reassigned-toggle'),
                            label: showCancelled
                                ? l10n.multiAgentsHideReassigned
                                : l10n.multiAgentsReassignedCount(
                                    summary.cancelled,
                                  ),
                            dashed: true,
                            onTap: () => setState(
                              () =>
                                  _showCancelledByRun[run.id] = !showCancelled,
                            ),
                          ),
                        if (isMemberView)
                          _CanvasFooterChip(
                            key: const ValueKey('ma-canvas-back-parent'),
                            icon: EcoIcons.back,
                            label: l10n.multiAgentsBackToParent,
                            accent: true,
                            onTap: () =>
                                unawaited(_jumpToThread(run.sourceThreadId)),
                          ),
                        if (!run.isTerminal)
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (run.status != 'stopping') ...[
                                _CanvasFooterChip(
                                  key: ValueKey(
                                    run.isPausedOrInterrupted
                                        ? 'ma-canvas-resume'
                                        : 'ma-canvas-pause',
                                  ),
                                  icon: run.isPausedOrInterrupted
                                      ? EcoIcons.play
                                      : EcoIcons.pause,
                                  label: run.isPausedOrInterrupted
                                      ? l10n.multiAgentsResumeScheduling
                                      : l10n.multiAgentsPauseDispatch,
                                  disabled: _controlBusy,
                                  onTap: () => unawaited(
                                    _controlRun(
                                      run,
                                      run.isPausedOrInterrupted
                                          ? 'resume'
                                          : 'pause',
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 6),
                              ],
                              _CanvasFooterChip(
                                key: const ValueKey('ma-canvas-stop'),
                                icon: Icons.stop_rounded,
                                label: run.status == 'stopping'
                                    ? l10n.multiAgentsRetryStop
                                    : l10n.multiAgentsStopAll,
                                danger: true,
                                disabled: _controlBusy,
                                onTap: () => unawaited(_controlRun(run, 'stop')),
                              ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Reusable dot-grid horizontal workflow topology canvas mirroring Desktop's
/// `MultiAgentsWorkflowCanvas`: Hub (Home) -> parallel task nodes -> Gate.
class MultiAgentsWorkflowCanvas extends StatefulWidget {
  const MultiAgentsWorkflowCanvas({
    super.key,
    required this.run,
    this.currentThreadId,
    this.sourceTitle,
    this.showCancelled = false,
    this.selectedNode,
    this.maxHeight,
    this.onTapHub,
    this.onTapTask,
    this.onTapGate,
  });

  final MultiAgentsRun run;
  final String? currentThreadId;
  final String? sourceTitle;
  final bool showCancelled;
  final MultiAgentsCanvasSelectedNode? selectedNode;
  final double? maxHeight;
  final VoidCallback? onTapHub;
  final ValueChanged<MultiAgentsTask>? onTapTask;
  final VoidCallback? onTapGate;

  @override
  State<MultiAgentsWorkflowCanvas> createState() =>
      _MultiAgentsWorkflowCanvasState();
}

class _MultiAgentsWorkflowCanvasState extends State<MultiAgentsWorkflowCanvas>
    with SingleTickerProviderStateMixin {
  late final AnimationController _dashController;

  @override
  void initState() {
    super.initState();
    _dashController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 800),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncDashAnimation();
  }

  @override
  void didUpdateWidget(covariant MultiAgentsWorkflowCanvas oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncDashAnimation();
  }

  @override
  void dispose() {
    _dashController.dispose();
    super.dispose();
  }

  List<_CanvasItem> _buildItems(BuildContext context) {
    final l10n = context.l10n;
    final run = widget.run;
    final activeTasks = run.tasks
        .where((task) => task.status != 'cancelled')
        .toList(growable: false);
    final visibleTasks = widget.showCancelled
        ? run.tasks
        : activeTasks.isNotEmpty
        ? activeTasks
        : run.tasks;

    if (run.config.mode == 'subagents') {
      return [
        for (final key in run.config.agentKeys)
          _CanvasItem.staticItem(
            label: key,
            sub: l10n.multiAgentsNativeSubagentShort,
            tone: _CanvasVisualTone.running,
          ),
      ];
    }

    if (visibleTasks.isEmpty) {
      if (run.config.members.isNotEmpty) {
        return [
          for (final member in run.config.members)
            _CanvasItem.staticItem(
              label: member.name.isNotEmpty ? member.name : member.id,
              sub: l10n.multiAgentsAwaitingDispatch,
              tone: _CanvasVisualTone.muted,
            ),
        ];
      }
      return [
        _CanvasItem.staticItem(
          label: l10n.multiAgentsStatusPlanning,
          sub: l10n.multiAgentsAwaitingDispatch,
          tone: _CanvasVisualTone.muted,
        ),
      ];
    }

    return [
      for (final task in visibleTasks)
        () {
          final member = run.config.memberById(task.memberId);
          final displayStatus = task.displayStatusForRun(run.status);
          final tone = _toneForStatus(displayStatus);
          final isCurrent =
              widget.currentThreadId != null &&
              task.threadId == widget.currentThreadId;
          final label = (member?.name.isNotEmpty == true)
              ? member!.name
              : task.memberId;
          final sub = task.title.isNotEmpty
              ? task.title
              : multiAgentsStatusLabel(l10n, displayStatus);
          return _CanvasItem.taskItem(
            task: task,
            member: member,
            label: label,
            sub: sub,
            tone: tone,
            displayStatus: displayStatus,
            isCurrent: isCurrent,
          );
        }(),
    ];
  }

  void _syncDashAnimation() {
    if (!mounted) return;
    final items = _buildItems(context);
    final hasRunningEdge = items.any(
      (item) => item.tone == _CanvasVisualTone.running,
    );
    final disableAnimations = MediaQuery.disableAnimationsOf(context);
    if (hasRunningEdge && !disableAnimations) {
      if (!_dashController.isAnimating) {
        _dashController.repeat();
      }
    } else if (_dashController.isAnimating) {
      _dashController.stop();
      _dashController.value = 0;
    }
  }

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final items = _buildItems(context);
    final run = widget.run;
    final isMemberView =
        widget.currentThreadId != null &&
        widget.currentThreadId != run.sourceThreadId;

    final gateTone = switch (run.status) {
      'completed' => _CanvasVisualTone.success,
      'awaiting_review' => _CanvasVisualTone.warning,
      'stopping' || 'interrupted' => _CanvasVisualTone.danger,
      _ => _CanvasVisualTone.muted,
    };

    const nodeH = 44.0;
    const gap = 10.0;
    const padY = 14.0;
    final n = math.max(items.length, 1);
    final totalH = math.max(106.0, n * nodeH + (n - 1) * gap + padY * 2);
    final cy = totalH / 2;
    const hubW = 42.0;
    const hubH = 42.0;
    const gateW = 36.0;
    const gateH = 36.0;
    final startY = (totalH - (n * nodeH + (n - 1) * gap)) / 2;

    final stageBg = Color.alphaBlend(
      eco.textPrimary.withValues(alpha: 0.025),
      eco.bgElevated,
    );
    final dotColor = eco.textPrimary.withValues(alpha: 0.14);

    Widget canvasBody = LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.maxWidth.isFinite && constraints.maxWidth > 0
            ? constraints.maxWidth
            : 320.0;
        const padX = 12.0;
        final usable = math.max(220.0, width - padX * 2);
        final edgeSpan = ((usable - hubW - gateW) * 0.21).clamp(26.0, 52.0);
        final midW = math.max(108.0, usable - hubW - gateW - edgeSpan * 2);
        final lx = padX;
        final mx = lx + hubW + edgeSpan;
        final rx = mx + midW + edgeSpan;

        return SizedBox(
          width: width,
          height: totalH,
          child: Stack(
            children: [
              // Dot grid + Bezier edges
              Positioned.fill(
                child: RepaintBoundary(
                  child: CustomPaint(
                    painter: _WorkflowEdgesPainter(
                      eco: eco,
                      dotColor: dotColor,
                      hubRight: lx + hubW,
                      midLeft: mx,
                      midRight: mx + midW,
                      gateLeft: rx,
                      cy: cy,
                      startY: startY,
                      nodeH: nodeH,
                      gap: gap,
                      tones: [for (final item in items) item.tone],
                      dashAnimation: _dashController,
                    ),
                  ),
                ),
              ),

              // Hub (Home) node
              Positioned(
                left: lx,
                top: cy - hubH / 2,
                width: hubW,
                height: hubH,
                child: _HubNodeBox(
                  key: const ValueKey('ma-canvas-hub'),
                  isCurrent: !isMemberView,
                  isHot:
                      widget.selectedNode?.kind ==
                      MultiAgentsCanvasNodeKind.hub,
                  onTap: widget.onTapHub,
                ),
              ),

              // Center task / member nodes
              for (var i = 0; i < items.length; i++)
                Positioned(
                  left: mx,
                  top: startY + i * (nodeH + gap),
                  width: midW,
                  height: nodeH,
                  child: _TaskNodeBox(
                    key: ValueKey(
                      items[i].task != null
                          ? 'ma-canvas-task-${items[i].task!.id}'
                          : 'ma-canvas-static-$i',
                    ),
                    item: items[i],
                    isHot:
                        items[i].task != null &&
                        widget.selectedNode?.kind ==
                            MultiAgentsCanvasNodeKind.task &&
                        widget.selectedNode?.taskId == items[i].task!.id,
                    onTap: items[i].task != null && widget.onTapTask != null
                        ? () => widget.onTapTask!(items[i].task!)
                        : null,
                  ),
                ),

              // Convergence gate node
              Positioned(
                left: rx,
                top: cy - gateH / 2,
                width: gateW,
                height: gateH,
                child: _GateNodeBox(
                  key: const ValueKey('ma-canvas-gate'),
                  status: run.status,
                  tone: gateTone,
                  isHot:
                      widget.selectedNode?.kind ==
                      MultiAgentsCanvasNodeKind.gate,
                  onTap: widget.onTapGate,
                ),
              ),
            ],
          ),
        );
      },
    );

    if (widget.maxHeight != null) {
      canvasBody = ConstrainedBox(
        constraints: BoxConstraints(maxHeight: widget.maxHeight!),
        child: SingleChildScrollView(child: canvasBody),
      );
    }

    return DecoratedBox(
      key: const ValueKey('multi-agents-workflow-canvas'),
      decoration: BoxDecoration(
        color: stageBg,
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: eco.borderSubtle, width: 0.7),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(12.3),
        child: canvasBody,
      ),
    );
  }
}

class _WorkflowEdgesPainter extends CustomPainter {
  _WorkflowEdgesPainter({
    required this.eco,
    required this.dotColor,
    required this.hubRight,
    required this.midLeft,
    required this.midRight,
    required this.gateLeft,
    required this.cy,
    required this.startY,
    required this.nodeH,
    required this.gap,
    required this.tones,
    required Animation<double> dashAnimation,
  }) : _dashAnimation = dashAnimation,
       super(repaint: dashAnimation);

  final EcoColors eco;
  final Color dotColor;
  final double hubRight;
  final double midLeft;
  final double midRight;
  final double gateLeft;
  final double cy;
  final double startY;
  final double nodeH;
  final double gap;
  final List<_CanvasVisualTone> tones;
  final Animation<double> _dashAnimation;

  @override
  void paint(Canvas canvas, Size size) {
    // 1. Dot grid background (12px pitch)
    const spacing = 12.0;
    final dotPaint = Paint()
      ..color = dotColor
      ..style = PaintingStyle.fill;
    for (double y = spacing / 2; y < size.height; y += spacing) {
      for (double x = spacing / 2; x < size.width; x += spacing) {
        canvas.drawCircle(Offset(x, y), 1.0, dotPaint);
      }
    }

    // 2. Bezier connection edges
    final leftMid = (hubRight + midLeft) / 2;
    final rightMid = (midRight + gateLeft) / 2;

    for (var i = 0; i < tones.length; i++) {
      final tone = tones[i];
      final my = startY + i * (nodeH + gap) + nodeH / 2;

      final leftPath = Path()
        ..moveTo(hubRight, cy)
        ..cubicTo(leftMid, cy, leftMid, my, midLeft, my);
      _paintEdge(canvas, leftPath, tone);

      final mergeTone = switch (tone) {
        _CanvasVisualTone.success => _CanvasVisualTone.success,
        _CanvasVisualTone.danger => _CanvasVisualTone.danger,
        _ => _CanvasVisualTone.muted,
      };
      final rightPath = Path()
        ..moveTo(midRight, my)
        ..cubicTo(rightMid, my, rightMid, cy, gateLeft, cy);
      _paintEdge(canvas, rightPath, mergeTone);
    }
  }

  void _paintEdge(Canvas canvas, Path path, _CanvasVisualTone tone) {
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.75
      ..strokeCap = StrokeCap.round;

    switch (tone) {
      case _CanvasVisualTone.running:
        paint.color = eco.accent;
        const dash = 5.0;
        const gap = 3.5;
        const period = dash + gap;
        // Exact multiple of (dash + gap) so wrap-around is seamless.
        final phase = (_dashAnimation.value * period * 2) % period;
        _drawDashedPath(canvas, path, paint, dash, gap, phase);
      case _CanvasVisualTone.success:
        paint.color = eco.success;
        canvas.drawPath(path, paint);
      case _CanvasVisualTone.warning:
        paint.color = eco.warnAccent;
        _drawDashedPath(canvas, path, paint, 4.0, 3.0, 0);
      case _CanvasVisualTone.danger:
        paint.color = eco.danger;
        canvas.drawPath(path, paint);
      case _CanvasVisualTone.muted:
        paint.color = eco.borderStrong;
        _drawDashedPath(canvas, path, paint, 3.0, 3.5, 0);
    }
  }

  void _drawDashedPath(
    Canvas canvas,
    Path path,
    Paint paint,
    double dashLength,
    double gapLength,
    double phase,
  ) {
    final period = dashLength + gapLength;
    for (final metric in path.computeMetrics()) {
      final length = metric.length;
      if (length <= 0) continue;
      // Start slightly before 0 by (period - phase) so dashes flow smoothly
      // forward from source to target without popping at the origin.
      double distance = -period + (phase % period);
      while (distance < length) {
        final start = math.max(0.0, distance);
        final end = math.min(length, distance + dashLength);
        if (end > start) {
          canvas.drawPath(metric.extractPath(start, end), paint);
        }
        distance += period;
      }
    }
  }

  @override
  bool shouldRepaint(covariant _WorkflowEdgesPainter oldDelegate) {
    return oldDelegate.eco != eco ||
        oldDelegate.dotColor != dotColor ||
        oldDelegate.hubRight != hubRight ||
        oldDelegate.midLeft != midLeft ||
        oldDelegate.midRight != midRight ||
        oldDelegate.gateLeft != gateLeft ||
        oldDelegate.cy != cy ||
        oldDelegate.startY != startY ||
        oldDelegate.tones.length != tones.length ||
        !_sameTones(oldDelegate.tones, tones);
  }

  bool _sameTones(List<_CanvasVisualTone> a, List<_CanvasVisualTone> b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }
}

class _HubNodeBox extends StatelessWidget {
  const _HubNodeBox({
    super.key,
    required this.isCurrent,
    required this.isHot,
    this.onTap,
  });

  final bool isCurrent;
  final bool isHot;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final fill = isCurrent
        ? Color.alphaBlend(eco.accentSoft.withValues(alpha: 0.55), eco.bgElevated)
        : eco.bgElevated;
    final border = (isCurrent || isHot) ? eco.accent : eco.borderStrong;
    final strokeW = (isCurrent || isHot) ? 1.8 : 1.1;

    return Material(
      color: fill,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(11),
        side: BorderSide(color: border, width: strokeW),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(11),
        onTap: onTap,
        child: Center(
          child: Icon(
            EcoIcons.home,
            size: 18,
            color: isCurrent ? eco.accentText : eco.textPrimary,
          ),
        ),
      ),
    );
  }
}

class _TaskNodeBox extends StatelessWidget {
  const _TaskNodeBox({
    super.key,
    required this.item,
    required this.isHot,
    this.onTap,
  });

  final _CanvasItem item;
  final bool isHot;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final dotColor = _toneColor(eco, item.tone);
    final isDashed =
        item.tone == _CanvasVisualTone.muted && !item.isCurrent && !isHot;

    Color fill = eco.bgElevated;
    Color border = eco.borderStrong;
    double strokeW = 1.05;

    switch (item.tone) {
      case _CanvasVisualTone.success:
        border = eco.success;
        strokeW = 1.35;
        if (item.isCurrent) {
          fill = Color.alphaBlend(
            eco.statusAllowBg.withValues(alpha: 0.55),
            eco.bgElevated,
          );
          strokeW = 1.75;
        }
      case _CanvasVisualTone.warning:
        fill = Color.alphaBlend(
          eco.warnAccent.withValues(alpha: 0.10),
          eco.bgElevated,
        );
        border = eco.warnAccent;
        strokeW = 1.35;
      case _CanvasVisualTone.danger:
        fill = Color.alphaBlend(
          eco.dangerSoft.withValues(alpha: 0.60),
          eco.bgElevated,
        );
        border = eco.danger;
        strokeW = 1.35;
      case _CanvasVisualTone.running:
      case _CanvasVisualTone.muted:
        if (item.isCurrent) {
          fill = Color.alphaBlend(
            eco.accentSoft.withValues(alpha: 0.48),
            eco.bgElevated,
          );
          border = eco.accent;
          strokeW = 1.75;
        }
    }

    if (isHot) {
      border = eco.accent;
      strokeW = 1.85;
    }

    Widget content = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      child: Row(
        children: [
          Container(
            width: 7.5,
            height: 7.5,
            decoration: BoxDecoration(color: dotColor, shape: BoxShape.circle),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: eco.textPrimary,
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    height: 1.2,
                  ),
                ),
                const SizedBox(height: 1.5),
                Text(
                  item.sub,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: eco.textMuted,
                    fontSize: 10.5,
                    height: 1.2,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );

    if (isDashed) {
      return Opacity(
        opacity: 0.78,
        child: CustomPaint(
          painter: _DashedRRectPainter(
            color: border,
            strokeWidth: strokeW,
            radius: 10,
          ),
          child: Material(
            color: fill,
            borderRadius: BorderRadius.circular(10),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: onTap,
              child: content,
            ),
          ),
        ),
      );
    }

    return Material(
      color: fill,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(10),
        side: BorderSide(color: border, width: strokeW),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: onTap,
        child: content,
      ),
    );
  }
}

class _GateNodeBox extends StatelessWidget {
  const _GateNodeBox({
    super.key,
    required this.status,
    required this.tone,
    required this.isHot,
    this.onTap,
  });

  final String status;
  final _CanvasVisualTone tone;
  final bool isHot;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final isDashed = tone == _CanvasVisualTone.muted && !isHot;

    final Color fill;
    final Color border;
    final Color iconColor;
    switch (tone) {
      case _CanvasVisualTone.success:
        fill = Color.alphaBlend(
          eco.success.withValues(alpha: 0.14),
          eco.bgElevated,
        );
        border = eco.success;
        iconColor = eco.success;
      case _CanvasVisualTone.warning:
        fill = Color.alphaBlend(
          eco.warnAccent.withValues(alpha: 0.14),
          eco.bgElevated,
        );
        border = eco.warnAccent;
        iconColor = eco.warnAccent;
      case _CanvasVisualTone.danger:
        fill = eco.dangerSoft;
        border = eco.danger;
        iconColor = eco.danger;
      case _CanvasVisualTone.running:
      case _CanvasVisualTone.muted:
        fill = eco.bgElevated;
        border = isHot ? eco.accent : eco.borderStrong;
        iconColor = eco.textMuted;
    }

    final IconData icon;
    if (status == 'stopping' || status == 'interrupted') {
      icon = Icons.priority_high_rounded;
    } else if (status == 'cancelled') {
      icon = Icons.remove_rounded;
    } else {
      icon = EcoIcons.check;
    }

    final inner = Material(
      color: fill,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(10),
        side: isDashed
            ? BorderSide.none
            : BorderSide(color: isHot ? eco.accent : border, width: 1.35),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: onTap,
        child: Center(child: Icon(icon, size: 16, color: iconColor)),
      ),
    );

    if (!isDashed) return inner;

    return CustomPaint(
      foregroundPainter: _DashedRRectPainter(
        color: border,
        strokeWidth: 1.2,
        radius: 10,
      ),
      child: inner,
    );
  }
}

class _DashedRRectPainter extends CustomPainter {
  const _DashedRRectPainter({
    required this.color,
    required this.strokeWidth,
    required this.radius,
  });

  final Color color;
  final double strokeWidth;
  final double radius;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final rrect = RRect.fromRectAndRadius(
      rect.deflate(strokeWidth / 2),
      Radius.circular(radius),
    );
    final path = Path()..addRRect(rrect);
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round;

    const dash = 3.5;
    const gap = 3.0;
    for (final metric in path.computeMetrics()) {
      double distance = 0;
      while (distance < metric.length) {
        final end = math.min(metric.length, distance + dash);
        canvas.drawPath(metric.extractPath(distance, end), paint);
        distance += dash + gap;
      }
    }
  }

  @override
  bool shouldRepaint(covariant _DashedRRectPainter oldDelegate) =>
      oldDelegate.color != color ||
      oldDelegate.strokeWidth != strokeWidth ||
      oldDelegate.radius != radius;
}

class _PulsingStatusDot extends StatelessWidget {
  const _PulsingStatusDot({
    required this.color,
    required this.controller,
    required this.pulse,
  });

  final Color color;
  final AnimationController controller;
  final bool pulse;

  @override
  Widget build(BuildContext context) {
    if (!pulse) {
      return Container(
        width: 7.5,
        height: 7.5,
        decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      );
    }

    return AnimatedBuilder(
      animation: controller,
      builder: (context, child) {
        final t = controller.value;
        final ringScale = 1.0 + t * 1.3;
        final ringOpacity = (1.0 - t).clamp(0.0, 1.0) * 0.45;
        return SizedBox(
          width: 11,
          height: 11,
          child: Stack(
            alignment: Alignment.center,
            children: [
              Transform.scale(
                scale: ringScale,
                child: Container(
                  width: 7.5,
                  height: 7.5,
                  decoration: BoxDecoration(
                    color: color.withValues(alpha: ringOpacity),
                    shape: BoxShape.circle,
                  ),
                ),
              ),
              child!,
            ],
          ),
        );
      },
      child: Container(
        width: 7.5,
        height: 7.5,
        decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      ),
    );
  }
}

class _CanvasNodeInspector extends StatelessWidget {
  const _CanvasNodeInspector({
    required this.node,
    required this.run,
    required this.currentThreadId,
    required this.onClose,
    required this.onNavigateThread,
    this.sourceTitle,
  });

  final MultiAgentsCanvasSelectedNode node;
  final MultiAgentsRun run;
  final String currentThreadId;
  final String? sourceTitle;
  final VoidCallback onClose;
  final ValueChanged<String> onNavigateThread;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final summary = run.summarizeTasks();
    final isMemberView = currentThreadId != run.sourceThreadId;

    Widget body;
    switch (node.kind) {
      case MultiAgentsCanvasNodeKind.hub:
        final title = sourceTitle != null
            ? '${run.config.name} · $sourceTitle'
            : (run.config.name.isNotEmpty
                  ? run.config.name
                  : l10n.multiAgentsMainCoordinator);
        body = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            _inspectorHeader(
              eco,
              title: title,
              status: run.status,
              onClose: onClose,
            ),
            const SizedBox(height: 6),
            Text(
              run.config.mode == 'sessions'
                  ? l10n.multiAgentsSessionSummary(
                      run.config.members.length,
                      run.config.maxConcurrency,
                    )
                  : l10n.multiAgentsNativeSummary(run.config.agentKeys.length),
              style: TextStyle(color: eco.textSecondary, fontSize: 11.5),
            ),
            if (summary.total > 0) ...[
              const SizedBox(height: 3),
              Text(
                l10n.multiAgentsCompletedProgress(
                  summary.completed,
                  summary.total,
                ),
                style: TextStyle(color: eco.textMuted, fontSize: 11.5),
              ),
            ],
            if (run.message != null) ...[
              const SizedBox(height: 6),
              _noteBox(eco, run.message!),
            ],
            if (isMemberView) ...[
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerRight,
                child: _InspectorActionButton(
                  key: const ValueKey('ma-inspector-open-parent'),
                  icon: EcoIcons.back,
                  label: l10n.multiAgentsBackToParent,
                  onTap: () => onNavigateThread(run.sourceThreadId),
                ),
              ),
            ],
          ],
        );

      case MultiAgentsCanvasNodeKind.gate:
        body = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            _inspectorHeader(
              eco,
              title: l10n.multiAgentsConvergenceGate,
              status: run.status,
              onClose: onClose,
            ),
            const SizedBox(height: 6),
            if (run.review != null)
              _noteBox(
                eco,
                '${l10n.multiAgentsReviewLabel}${run.review!}',
                tone: _CanvasVisualTone.success,
              )
            else if (run.stopFailures.isNotEmpty)
              _noteBox(
                eco,
                run.stopFailures
                    .map((f) => '${f.threadId}: ${f.message}')
                    .join('\n'),
                tone: _CanvasVisualTone.danger,
              )
            else
              Text(
                l10n.multiAgentsCompletedProgress(
                  summary.completed,
                  summary.total,
                ),
                style: TextStyle(color: eco.textSecondary, fontSize: 11.5),
              ),
          ],
        );

      case MultiAgentsCanvasNodeKind.task:
        final task = run.tasks
            .where((t) => t.id == node.taskId)
            .firstOrNull;
        if (task == null) return const SizedBox.shrink();
        final member = run.config.memberById(task.memberId);
        final displayStatus = task.displayStatusForRun(run.status);
        final model = task.model ?? member?.mainModel;
        final modelLabel =
            model?.displayLabel ??
            member?.antigravityModelId ??
            member?.grokModelId;
        final isCurrentTask = task.threadId == currentThreadId;
        final harness = member == null
            ? null
            : member.hasRecommendedAccounts
            ? (switch (model?.providerId) {
                'openai' => 'Codex',
                'antigravity' => 'Antigravity',
                'grok' => 'Grok',
                _ => l10n.multiAgentsAutoSelectAccount,
              })
            : member.harnessLabel;

        body = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            _inspectorHeader(
              eco,
              title: task.title.isNotEmpty ? task.title : task.id,
              status: displayStatus,
              onClose: onClose,
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 6,
              runSpacing: 4,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  member?.name.isNotEmpty == true
                      ? member!.name
                      : task.memberId,
                  style: TextStyle(
                    color: eco.textPrimary,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (harness != null)
                  Text(
                    '· $harness',
                    style: TextStyle(color: eco.textMuted, fontSize: 11.5),
                  ),
                if (task.attempt > 0)
                  Text(
                    '· ${l10n.multiAgentsAttemptCount(task.attempt)}',
                    style: TextStyle(color: eco.textMuted, fontSize: 11.5),
                  ),
                if (task.isIntegrated)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(EcoIcons.checkCircle, size: 12, color: eco.success),
                      const SizedBox(width: 3),
                      Text(
                        task.integrationResolution != null
                            ? l10n.multiAgentsManuallyIntegrated
                            : l10n.multiAgentsIntegrated,
                        style: TextStyle(
                          color: eco.success,
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
              ],
            ),
            if (modelLabel != null && modelLabel.isNotEmpty) ...[
              const SizedBox(height: 3),
              Text(
                modelLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: eco.textMuted, fontSize: 11),
              ),
            ],
            if (task.branchName != null) ...[
              const SizedBox(height: 3),
              Text(
                '${l10n.multiAgentsBranchLabel}: ${task.branchName!}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: eco.textMuted,
                  fontSize: 11,
                  fontFamily: 'monospace',
                ),
              ),
            ],
            if (task.error != null) ...[
              const SizedBox(height: 6),
              _noteBox(
                eco,
                task.error!,
                tone: displayStatus == 'awaiting_plan'
                    ? _CanvasVisualTone.warning
                    : _CanvasVisualTone.danger,
              ),
            ],
            if (task.integrationError != null) ...[
              const SizedBox(height: 6),
              _noteBox(
                eco,
                '${l10n.multiAgentsIntegrationConflict}${task.integrationError!}',
                tone: _CanvasVisualTone.danger,
              ),
            ],
            if (task.result != null) ...[
              const SizedBox(height: 6),
              _noteBox(
                eco,
                task.result!,
                tone: _CanvasVisualTone.success,
                maxLines: 3,
              ),
            ],
            const SizedBox(height: 8),
            Row(
              children: [
                Text(
                  isCurrentTask ? l10n.multiAgentsCurrentSession : task.id,
                  style: TextStyle(color: eco.textMuted, fontSize: 11),
                ),
                const Spacer(),
                if (task.threadId != null && !isCurrentTask)
                  _InspectorActionButton(
                    key: ValueKey('ma-inspector-open-task-${task.id}'),
                    icon: Icons.north_east,
                    label: l10n.multiAgentsOpenSession,
                    trailingIcon: true,
                    onTap: () => onNavigateThread(task.threadId!),
                  ),
              ],
            ),
          ],
        );
    }

    return DecoratedBox(
      key: const ValueKey('multi-agents-canvas-inspector'),
      decoration: BoxDecoration(
        color: eco.cardSurface,
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: eco.borderSubtle, width: 0.7),
      ),
      child: Padding(padding: const EdgeInsets.all(10), child: body),
    );
  }

  Widget _inspectorHeader(
    EcoColors eco, {
    required String title,
    required String status,
    required VoidCallback onClose,
  }) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(
          child: Text(
            title,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: eco.textHeading,
              fontSize: 12.5,
              fontWeight: FontWeight.w600,
              height: 1.3,
            ),
          ),
        ),
        const SizedBox(width: 6),
        MultiAgentsStatusBadge(status: status, compact: true),
        const SizedBox(width: 4),
        InkWell(
          borderRadius: BorderRadius.circular(999),
          onTap: onClose,
          child: Padding(
            padding: const EdgeInsets.all(3),
            child: Icon(EcoIcons.close, size: 14, color: eco.textMuted),
          ),
        ),
      ],
    );
  }

  Widget _noteBox(
    EcoColors eco,
    String text, {
    _CanvasVisualTone tone = _CanvasVisualTone.muted,
    int? maxLines,
  }) {
    final Color bg;
    final Color fg;
    switch (tone) {
      case _CanvasVisualTone.danger:
        bg = eco.dangerSoft;
        fg = eco.danger;
      case _CanvasVisualTone.warning:
        bg = eco.statusWarnBg;
        fg = eco.statusWarnText;
      case _CanvasVisualTone.success:
        bg = eco.statusAllowBg;
        fg = eco.statusAllowText;
      case _CanvasVisualTone.running:
      case _CanvasVisualTone.muted:
        bg = eco.composerPillBg;
        fg = eco.textSecondary;
    }

    return DecoratedBox(
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        child: Text(
          text,
          maxLines: maxLines,
          overflow: maxLines != null ? TextOverflow.ellipsis : null,
          style: TextStyle(color: fg, fontSize: 11.5, height: 1.38),
        ),
      ),
    );
  }
}

class _InspectorActionButton extends StatelessWidget {
  const _InspectorActionButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.trailingIcon = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool trailingIcon;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return Material(
      color: eco.accentSoft,
      borderRadius: BorderRadius.circular(9),
      child: InkWell(
        borderRadius: BorderRadius.circular(9),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (!trailingIcon) ...[
                Icon(icon, size: 12.5, color: eco.accentText),
                const SizedBox(width: 4),
              ],
              Text(
                label,
                style: TextStyle(
                  color: eco.accentText,
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              if (trailingIcon) ...[
                const SizedBox(width: 3),
                Icon(icon, size: 12.5, color: eco.accentText),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _CanvasFooterChip extends StatelessWidget {
  const _CanvasFooterChip({
    super.key,
    required this.label,
    required this.onTap,
    this.icon,
    this.danger = false,
    this.accent = false,
    this.dashed = false,
    this.disabled = false,
  });

  final String label;
  final VoidCallback onTap;
  final IconData? icon;
  final bool danger;
  final bool accent;
  final bool dashed;
  final bool disabled;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final fg = danger
        ? eco.danger
        : accent
        ? eco.accentText
        : eco.textSecondary;
    final bg = danger
        ? eco.dangerSoft
        : accent
        ? eco.accentSoft
        : eco.composerPillBg;

    final inner = Material(
      color: bg,
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: disabled ? null : onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) ...[
                Icon(icon, size: 12.5, color: fg),
                const SizedBox(width: 4),
              ],
              Text(
                label,
                style: TextStyle(
                  color: fg,
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
      ),
    );

    if (!dashed) return Opacity(opacity: disabled ? 0.5 : 1, child: inner);

    return CustomPaint(
      foregroundPainter: _DashedRRectPainter(
        color: eco.borderStrong,
        strokeWidth: 0.9,
        radius: 8,
      ),
      child: inner,
    );
  }
}
