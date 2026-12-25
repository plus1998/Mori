import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_error_localizations.dart';
import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/multi_agents_models.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/eco_action_sheet.dart';
import '../../core/widgets/eco_pressable.dart';
import '../../l10n/generated/app_localizations.dart';
import 'multi_agents_floating_canvas.dart';
import 'thread_providers.dart';

String multiAgentsStatusLabel(AppLocalizations l10n, String status) =>
    switch (status) {
      'planning' => l10n.multiAgentsStatusPlanning,
      'running' => l10n.multiAgentsStatusRunning,
      'awaiting_review' => l10n.multiAgentsStatusAwaitingReview,
      'awaiting_plan' => l10n.multiAgentsStatusAwaitingPlan,
      'completed' => l10n.multiAgentsStatusCompleted,
      'paused' => l10n.multiAgentsStatusPaused,
      'stopping' => l10n.multiAgentsStatusStopping,
      'cancelled' => l10n.multiAgentsStatusCancelled,
      'interrupted' => l10n.multiAgentsStatusInterrupted,
      'queued' => l10n.multiAgentsStatusQueued,
      'succeeded' => l10n.multiAgentsStatusSucceeded,
      'failed' => l10n.multiAgentsStatusFailed,
      'blocked' => l10n.multiAgentsStatusBlocked,
      _ => status,
    };

({Color dot, Color bg, Color fg}) multiAgentsStatusColors(
  EcoColors eco,
  String status,
) => switch (status) {
  'running' => (dot: eco.accent, bg: eco.accentSoft, fg: eco.accentText),
  'completed' || 'succeeded' => (
    dot: eco.success,
    bg: eco.statusAllowBg,
    fg: eco.statusAllowText,
  ),
  'awaiting_review' || 'awaiting_plan' || 'paused' => (
    dot: eco.warnAccent,
    bg: eco.statusWarnBg,
    fg: eco.statusWarnText,
  ),
  'failed' || 'blocked' || 'stopping' || 'interrupted' => (
    dot: eco.danger,
    bg: eco.dangerSoft,
    fg: eco.danger,
  ),
  _ => (dot: eco.textMuted, bg: eco.composerPillBg, fg: eco.textSecondary),
};

/// Compact status pill used in banners, child rows, and flow cards.
class MultiAgentsStatusBadge extends StatelessWidget {
  const MultiAgentsStatusBadge({
    super.key,
    required this.status,
    this.compact = false,
  });

  final String status;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final colors = multiAgentsStatusColors(eco, status);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: colors.bg,
        borderRadius: BorderRadius.circular(7),
      ),
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: compact ? 6 : 8,
          vertical: compact ? 1.5 : 2.5,
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 5.5,
              height: 5.5,
              decoration: BoxDecoration(
                color: colors.dot,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 5),
            Text(
              multiAgentsStatusLabel(context.l10n, status),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: colors.fg,
                fontSize: compact ? 10.5 : 11,
                fontWeight: FontWeight.w600,
                height: 1.25,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Top floating strip right below the session AppBar.
///
/// Renders either:
/// - Parent session progress banner (tapping opens the workflow sheet), or
/// - Member child session dual-action navigation strip (back to parent + open team sheet).
class MultiAgentsSessionBanner extends StatelessWidget {
  const MultiAgentsSessionBanner({
    super.key,
    required this.threadId,
    required this.snapshot,
    required this.onOpenFlowSheet,
    required this.onNavigateThread,
  });

  final String threadId;
  final MultiAgentsSnapshot snapshot;
  final void Function(String sourceThreadId, {String? initialRunId})
  onOpenFlowSheet;
  final Future<void> Function(String targetThreadId) onNavigateThread;

  @override
  Widget build(BuildContext context) {
    final runs = snapshot.runsForSourceThread(threadId);
    if (runs.isNotEmpty) {
      final activeRun = runs.lastWhere(
        (run) => !run.isTerminal,
        orElse: () => runs.last,
      );
      return _ParentSessionStrip(
        run: activeRun,
        runCount: runs.length,
        onTap: () => onOpenFlowSheet(threadId, initialRunId: activeRun.id),
      );
    }

    final memberCtx = snapshot.memberContextForThread(threadId);
    if (memberCtx != null) {
      final run = memberCtx.run;
      final index = run.tasks.indexWhere((t) => t.threadId == threadId);
      final parentTitle = memberCtx.sourceThread?.title.trim().isNotEmpty == true
          ? memberCtx.sourceThread!.title.trim()
          : run.config.name;
      return _ChildSessionNavStrip(
        parentTitle: parentTitle,
        memberIndex: index >= 0 ? index + 1 : 1,
        memberTotal: run.tasks.length,
        onBackToParent: () => unawaited(onNavigateThread(run.sourceThreadId)),
        onOpenTeam: () =>
            onOpenFlowSheet(run.sourceThreadId, initialRunId: run.id),
      );
    }

    return const SizedBox.shrink();
  }
}

class _ParentSessionStrip extends StatelessWidget {
  const _ParentSessionStrip({
    required this.run,
    required this.runCount,
    required this.onTap,
  });

  final MultiAgentsRun run;
  final int runCount;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final total = run.tasks.length;
    final succeeded = run.succeededCount;
    final progress = total > 0 ? (succeeded / total).clamp(0.0, 1.0) : 0.0;
    final hasIssue = run.hasIssues && !run.isTerminal;

    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
      child: EcoPressable(
        key: const ValueKey('multi-agents-parent-banner'),
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(14),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: eco.cardSurface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: hasIssue
                  ? eco.danger.withValues(alpha: 0.45)
                  : eco.borderSubtle,
              width: 0.6,
            ),
            boxShadow: [
              BoxShadow(
                color: eco.shadowScrim.withValues(alpha: 0.10),
                blurRadius: 10,
                offset: const Offset(0, 3),
              ),
            ],
          ),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
            child: Row(
              children: [
                Container(
                  width: 28,
                  height: 28,
                  decoration: BoxDecoration(
                    color: hasIssue ? eco.dangerSoft : eco.accentSoft,
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: Icon(
                    EcoIcons.subagents,
                    size: 15,
                    color: hasIssue ? eco.danger : eco.accentText,
                  ),
                ),
                const SizedBox(width: 9),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              run.config.name.isNotEmpty
                                  ? run.config.name
                                  : l10n.multiAgentsTitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: eco.textPrimary,
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          MultiAgentsStatusBadge(
                            status: run.status,
                            compact: true,
                          ),
                          if (runCount > 1) ...[
                            const SizedBox(width: 4),
                            Text(
                              '×$runCount',
                              style: TextStyle(
                                color: eco.textMuted,
                                fontSize: 11,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ],
                      ),
                      if (total > 0) ...[
                        const SizedBox(height: 5),
                        Row(
                          children: [
                            Expanded(
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(99),
                                child: LinearProgressIndicator(
                                  value: progress,
                                  minHeight: 3.5,
                                  backgroundColor: eco.composerPillBg,
                                  color: hasIssue ? eco.danger : eco.accent,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Text(
                              hasIssue
                                  ? '$succeeded/$total · ${l10n.multiAgentsNeedsAttention}'
                                  : '$succeeded/$total',
                              style: TextStyle(
                                color: hasIssue ? eco.danger : eco.textMuted,
                                fontSize: 11,
                                fontWeight: hasIssue
                                    ? FontWeight.w600
                                    : FontWeight.w500,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 6),
                Icon(EcoIcons.chevronRight, size: 16, color: eco.textMuted),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ChildSessionNavStrip extends StatelessWidget {
  const _ChildSessionNavStrip({
    required this.parentTitle,
    required this.memberIndex,
    required this.memberTotal,
    required this.onBackToParent,
    required this.onOpenTeam,
  });

  final String parentTitle;
  final int memberIndex;
  final int memberTotal;
  final VoidCallback onBackToParent;
  final VoidCallback onOpenTeam;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
      child: DecoratedBox(
        key: const ValueKey('multi-agents-child-nav-strip'),
        decoration: BoxDecoration(
          color: eco.cardSurface,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: eco.borderSubtle, width: 0.6),
          boxShadow: [
            BoxShadow(
              color: eco.shadowScrim.withValues(alpha: 0.09),
              blurRadius: 10,
              offset: const Offset(0, 3),
            ),
          ],
        ),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: Material(
                  color: Colors.transparent,
                  child: InkWell(
                    key: const ValueKey('multi-agents-back-parent'),
                    borderRadius: const BorderRadius.horizontal(
                      left: Radius.circular(14),
                    ),
                    onTap: () {
                      HapticFeedback.selectionClick();
                      onBackToParent();
                    },
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 9,
                      ),
                      child: Row(
                        children: [
                          Icon(
                            EcoIcons.back,
                            size: 15,
                            color: eco.textSecondary,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              '${l10n.multiAgentsBackToParent} · $parentTitle',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: eco.textPrimary,
                                fontSize: 12.5,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              VerticalDivider(
                width: 1,
                thickness: 0.6,
                indent: 7,
                endIndent: 7,
                color: eco.borderSubtle,
              ),
              Material(
                color: Colors.transparent,
                child: InkWell(
                  key: const ValueKey('multi-agents-open-team'),
                  borderRadius: const BorderRadius.horizontal(
                    right: Radius.circular(14),
                  ),
                  onTap: () {
                    HapticFeedback.selectionClick();
                    onOpenTeam();
                  },
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 11,
                      vertical: 9,
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          EcoIcons.subagents,
                          size: 14,
                          color: eco.accentText,
                        ),
                        const SizedBox(width: 5),
                        Text(
                          l10n.multiAgentsMembersBadge(
                            memberIndex,
                            memberTotal,
                          ),
                          style: TextStyle(
                            color: eco.accentText,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(width: 2),
                        Icon(
                          EcoIcons.chevronRight,
                          size: 14,
                          color: eco.accentText,
                        ),
                      ],
                    ),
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

enum _TaskFilter { all, active, issues, done }

Future<void> showMultiAgentsFlowSheet(
  BuildContext context, {
  required String sourceThreadId,
  required String currentThreadId,
  required Future<void> Function(String targetThreadId) onNavigateThread,
  String? initialRunId,
}) {
  return showEcoActionSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (sheetContext) => _MultiAgentsFlowSheet(
      sourceThreadId: sourceThreadId,
      currentThreadId: currentThreadId,
      initialRunId: initialRunId,
      onNavigateThread: (targetId) async {
        if (Navigator.of(sheetContext).canPop()) {
          Navigator.of(sheetContext).pop();
        }
        await onNavigateThread(targetId);
      },
    ),
  );
}

class _MultiAgentsFlowSheet extends ConsumerStatefulWidget {
  const _MultiAgentsFlowSheet({
    required this.sourceThreadId,
    required this.currentThreadId,
    required this.onNavigateThread,
    this.initialRunId,
  });

  final String sourceThreadId;
  final String currentThreadId;
  final String? initialRunId;
  final Future<void> Function(String targetThreadId) onNavigateThread;

  @override
  ConsumerState<_MultiAgentsFlowSheet> createState() =>
      _MultiAgentsFlowSheetState();
}

class _MultiAgentsFlowSheetState extends ConsumerState<_MultiAgentsFlowSheet> {
  String? _selectedRunId;
  _TaskFilter _filter = _TaskFilter.all;
  String? _highlightedTaskId;
  Timer? _highlightTimer;
  bool _controlBusy = false;
  String? _controlError;
  final Set<String> _expandedAccordions = {};

  @override
  void initState() {
    super.initState();
    _selectedRunId = widget.initialRunId;
  }

  @override
  void dispose() {
    _highlightTimer?.cancel();
    super.dispose();
  }

  void _highlightDependency(String taskId) {
    _highlightTimer?.cancel();
    setState(() {
      _filter = _TaskFilter.all;
      _highlightedTaskId = taskId;
    });
    _highlightTimer = Timer(const Duration(milliseconds: 1600), () {
      if (mounted) setState(() => _highlightedTaskId = null);
    });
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

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final snapshotAsync = ref.watch(multiAgentsSnapshotProvider);
    final snapshot = snapshotAsync.valueOrNull ?? MultiAgentsSnapshot.empty;
    final runs = snapshot.runsForSourceThread(widget.sourceThreadId);
    final run = runs.isEmpty
        ? null
        : runs.where((r) => r.id == _selectedRunId).firstOrNull ??
              runs.lastWhere((r) => !r.isTerminal, orElse: () => runs.last);

    final subtitle = run == null
        ? null
        : '${run.config.name} · ${run.planVersion != null ? l10n.multiAgentsPlanVersion(run.planVersion!) : l10n.multiAgentsAgentRequest}';

    return EcoSheetScaffold(
      title: l10n.multiAgentsFlowTitle,
      subtitle: subtitle,
      maxHeightFactor: 0.84,
      bottomPadding: 0,
      child: snapshotAsync.isLoading && runs.isEmpty
          ? const SizedBox(
              height: 180,
              child: Center(child: CircularProgressIndicator()),
            )
          : snapshotAsync.hasError && runs.isEmpty
          ? Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    '${l10n.multiAgentsLoadFailed}: ${localizedAppError(snapshotAsync.error!, l10n)}',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: eco.danger),
                  ),
                  const SizedBox(height: 12),
                  TextButton(
                    onPressed: () =>
                        ref.invalidate(multiAgentsSnapshotProvider),
                    child: Text(l10n.commonRetry),
                  ),
                ],
              ),
            )
          : run == null
          ? Padding(
              padding: const EdgeInsets.all(24),
              child: Center(
                child: Text(
                  l10n.commonUnavailable,
                  style: TextStyle(color: eco.textMuted),
                ),
              ),
            )
          : Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(14, 4, 14, 16),
                    children: [
                      if (runs.length > 1) ...[
                        SingleChildScrollView(
                          scrollDirection: Axis.horizontal,
                          child: Row(
                            children: [
                              for (var i = 0; i < runs.length; i++) ...[
                                if (i > 0) const SizedBox(width: 6),
                                ChoiceChip(
                                  label: Text(
                                    '${runs[i].config.name} #${i + 1}',
                                  ),
                                  selected: runs[i].id == run.id,
                                  onSelected: (_) => setState(
                                    () => _selectedRunId = runs[i].id,
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                        const SizedBox(height: 10),
                      ],
                      if (_controlError != null) ...[
                        _InlineErrorBanner(message: _controlError!),
                        const SizedBox(height: 10),
                      ],
                      _RunSummaryCard(
                        run: run,
                        isChildThread:
                            widget.currentThreadId != widget.sourceThreadId,
                        onOpenParent: () =>
                            widget.onNavigateThread(widget.sourceThreadId),
                      ),
                      const SizedBox(height: 10),
                      MultiAgentsWorkflowCanvas(
                        run: run,
                        currentThreadId: widget.currentThreadId,
                        sourceTitle: snapshot.sourceThreadTitle(
                          run.sourceThreadId,
                        ),
                        showCancelled: true,
                        maxHeight: 196,
                        onTapHub:
                            widget.currentThreadId != widget.sourceThreadId
                            ? () =>
                                  widget.onNavigateThread(widget.sourceThreadId)
                            : null,
                        onTapTask: (task) => _highlightDependency(task.id),
                      ),
                      if (run.tasks.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        _TaskFilterBar(
                          run: run,
                          selected: _filter,
                          onSelected: (next) => setState(() => _filter = next),
                        ),
                        const SizedBox(height: 10),
                        for (final task in _filteredTasks(run.tasks))
                          _TaskFlowCard(
                            key: ValueKey('ma-task-card-${task.id}'),
                            runStatus: run.status,
                            task: task,
                            member: run.config.memberById(task.memberId),
                            isCurrentThread:
                                task.threadId == widget.currentThreadId,
                            isHighlighted: _highlightedTaskId == task.id,
                            expandedAccordions: _expandedAccordions,
                            onToggleAccordion: (key) => setState(() {
                              if (!_expandedAccordions.add(key)) {
                                _expandedAccordions.remove(key);
                              }
                            }),
                            onDependencyTap: _highlightDependency,
                            onNavigateThread: task.threadId == null
                                ? null
                                : () => widget.onNavigateThread(task.threadId!),
                          ),
                      ],
                    ],
                  ),
                ),
                if (!run.isTerminal)
                  _RunFooterControls(
                    run: run,
                    busy: _controlBusy,
                    onPause: () => _controlRun(run, 'pause'),
                    onResume: () => _controlRun(run, 'resume'),
                    onStop: () => _controlRun(run, 'stop'),
                  ),
              ],
            ),
    );
  }

  List<MultiAgentsTask> _filteredTasks(List<MultiAgentsTask> tasks) =>
      switch (_filter) {
        _TaskFilter.all => tasks,
        _TaskFilter.active =>
          tasks
              .where((t) => t.status == 'running' || t.status == 'queued')
              .toList(growable: false),
        _TaskFilter.issues =>
          tasks.where((t) => t.hasIssue).toList(growable: false),
        _TaskFilter.done =>
          tasks.where((t) => t.status == 'succeeded').toList(growable: false),
      };
}

class _RunSummaryCard extends StatelessWidget {
  const _RunSummaryCard({
    required this.run,
    required this.isChildThread,
    required this.onOpenParent,
  });

  final MultiAgentsRun run;
  final bool isChildThread;
  final VoidCallback onOpenParent;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final total = run.tasks.length;
    final succeeded = run.succeededCount;
    final progress = total > 0 ? (succeeded / total).clamp(0.0, 1.0) : 0.0;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: eco.cardSurface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: eco.borderSubtle, width: 0.6),
      ),
      child: Padding(
        padding: const EdgeInsets.all(13),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                MultiAgentsStatusBadge(status: run.status),
                const Spacer(),
                if (total > 0)
                  Text(
                    l10n.multiAgentsCompletedProgress(succeeded, total),
                    style: TextStyle(
                      color: eco.textSecondary,
                      fontSize: 12,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
              ],
            ),
            if (total > 0) ...[
              const SizedBox(height: 9),
              ClipRRect(
                borderRadius: BorderRadius.circular(99),
                child: LinearProgressIndicator(
                  value: progress,
                  minHeight: 4,
                  backgroundColor: eco.composerPillBg,
                  color: run.hasIssues && !run.isTerminal
                      ? eco.danger
                      : eco.accent,
                ),
              ),
            ],
            if (run.message != null) ...[
              const SizedBox(height: 8),
              Text(
                run.message!,
                style: TextStyle(
                  color: eco.textSecondary,
                  fontSize: 12,
                  height: 1.4,
                ),
              ),
            ],
            if (run.status == 'planning') ...[
              const SizedBox(height: 8),
              Text(
                l10n.multiAgentsWaitingForTasks,
                style: TextStyle(color: eco.textMuted, fontSize: 12),
              ),
            ],
            if (run.config.mode == 'subagents' &&
                run.config.agentKeys.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                l10n.multiAgentsNativeProgress(
                  run.config.agentKeys.join(', '),
                ),
                style: TextStyle(color: eco.textSecondary, fontSize: 12),
              ),
            ],
            if (run.review != null) ...[
              const SizedBox(height: 9),
              Divider(height: 1, color: eco.borderSubtle),
              const SizedBox(height: 9),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(EcoIcons.checkCircle, size: 15, color: eco.success),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      '${l10n.multiAgentsReviewLabel}${run.review!}',
                      style: TextStyle(
                        color: eco.textSecondary,
                        fontSize: 12,
                        height: 1.4,
                      ),
                    ),
                  ),
                ],
              ),
            ],
            if (isChildThread) ...[
              const SizedBox(height: 10),
              Align(
                alignment: Alignment.centerRight,
                child: _JumpPillButton(
                  label: l10n.multiAgentsBackToParent,
                  onTap: onOpenParent,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _TaskFilterBar extends StatelessWidget {
  const _TaskFilterBar({
    required this.run,
    required this.selected,
    required this.onSelected,
  });

  final MultiAgentsRun run;
  final _TaskFilter selected;
  final ValueChanged<_TaskFilter> onSelected;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final activeCount = run.tasks
        .where((t) => t.status == 'running' || t.status == 'queued')
        .length;
    final issueCount = run.tasks.where((t) => t.hasIssue).length;
    final doneCount = run.succeededCount;

    final items = [
      (filter: _TaskFilter.all, label: l10n.multiAgentsFilterAll(run.tasks.length)),
      if (activeCount > 0)
        (filter: _TaskFilter.active, label: l10n.multiAgentsFilterActive(activeCount)),
      if (issueCount > 0)
        (filter: _TaskFilter.issues, label: l10n.multiAgentsFilterIssues(issueCount)),
      if (doneCount > 0)
        (filter: _TaskFilter.done, label: l10n.multiAgentsFilterDone(doneCount)),
    ];

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (var i = 0; i < items.length; i++) ...[
            if (i > 0) const SizedBox(width: 6),
            Material(
              color: selected == items[i].filter
                  ? eco.accent
                  : eco.cardSurface,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(999),
                side: BorderSide(
                  color: selected == items[i].filter
                      ? eco.accent
                      : eco.borderSubtle,
                  width: 0.6,
                ),
              ),
              child: InkWell(
                borderRadius: BorderRadius.circular(999),
                onTap: () => onSelected(items[i].filter),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 11,
                    vertical: 5,
                  ),
                  child: Text(
                    items[i].label,
                    style: TextStyle(
                      color: selected == items[i].filter
                          ? eco.onAccent
                          : eco.textSecondary,
                      fontSize: 11.5,
                      fontWeight: selected == items[i].filter
                          ? FontWeight.w600
                          : FontWeight.w500,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _TaskFlowCard extends StatelessWidget {
  const _TaskFlowCard({
    super.key,
    required this.runStatus,
    required this.task,
    required this.member,
    required this.isCurrentThread,
    required this.isHighlighted,
    required this.expandedAccordions,
    required this.onToggleAccordion,
    required this.onDependencyTap,
    required this.onNavigateThread,
  });

  final String runStatus;
  final MultiAgentsTask task;
  final MultiAgentsMember? member;
  final bool isCurrentThread;
  final bool isHighlighted;
  final Set<String> expandedAccordions;
  final ValueChanged<String> onToggleAccordion;
  final ValueChanged<String> onDependencyTap;
  final VoidCallback? onNavigateThread;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final model = task.model ?? member?.mainModel;
    final modelLabel =
        model?.displayLabel ?? member?.antigravityModelId ?? member?.grokModelId;
    final specKey = '${task.id}:spec';
    final historyKey = '${task.id}:history';
    final resultKey = '${task.id}:result';

    return Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 220),
        decoration: BoxDecoration(
          color: eco.cardSurface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: isHighlighted || isCurrentThread
                ? eco.accent
                : eco.borderSubtle,
            width: isHighlighted ? 1.4 : 0.6,
          ),
          boxShadow: isHighlighted
              ? [
                  BoxShadow(
                    color: eco.accentSoft,
                    blurRadius: 10,
                    spreadRadius: 1,
                  ),
                ]
              : null,
        ),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  DecoratedBox(
                    decoration: BoxDecoration(
                      color: eco.composerPillBg,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 6,
                        vertical: 2,
                      ),
                      child: Text(
                        task.id,
                        style: TextStyle(
                          color: eco.textMuted,
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      task.title,
                      style: TextStyle(
                        color: eco.textPrimary,
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                        height: 1.35,
                      ),
                    ),
                  ),
                  if (isCurrentThread) ...[
                    const SizedBox(width: 8),
                    DecoratedBox(
                      decoration: BoxDecoration(
                        color: eco.composerPillBg,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 4,
                        ),
                        child: Text(
                          l10n.multiAgentsCurrentSession,
                          style: TextStyle(
                            color: eco.textMuted,
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                  ] else if (onNavigateThread != null) ...[
                    const SizedBox(width: 8),
                    _JumpPillButton(
                      key: ValueKey('ma-jump-${task.id}'),
                      label: l10n.multiAgentsOpenSession,
                      onTap: onNavigateThread!,
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 7,
                runSpacing: 5,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  MultiAgentsStatusBadge(
                    status: task.displayStatusForRun(runStatus),
                    compact: true,
                  ),
                  if (member != null && member!.name.isNotEmpty)
                    Text(
                      member!.name,
                      style: TextStyle(
                        color: eco.textSecondary,
                        fontSize: 11.5,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  if (member != null)
                    Text(
                      '· ${member!.harnessLabel}',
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
                        Icon(
                          EcoIcons.checkCircle,
                          size: 12,
                          color: eco.success,
                        ),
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
              if (modelLabel != null || task.dependsOn.isNotEmpty) ...[
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (modelLabel != null)
                      Text(
                        modelLabel,
                        style: TextStyle(color: eco.textMuted, fontSize: 11),
                      ),
                    if (task.dependsOn.isNotEmpty) ...[
                      Text(
                        '${modelLabel != null ? '· ' : ''}${l10n.multiAgentsDependencies}:',
                        style: TextStyle(color: eco.textMuted, fontSize: 11),
                      ),
                      for (final dep in task.dependsOn)
                        InkWell(
                          borderRadius: BorderRadius.circular(6),
                          onTap: () => onDependencyTap(dep),
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              color: eco.composerPillBg,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 2,
                              ),
                              child: Text(
                                dep,
                                style: TextStyle(
                                  color: eco.accentText,
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ],
                ),
              ],
              if (task.error != null) ...[
                const SizedBox(height: 8),
                _InlineErrorBanner(message: task.error!),
              ],
              if (task.integrationError != null) ...[
                const SizedBox(height: 8),
                _InlineErrorBanner(
                  message:
                      '${l10n.multiAgentsIntegrationConflict}${task.integrationError!}',
                ),
              ],
              if (task.integrationResolution != null) ...[
                const SizedBox(height: 6),
                Text(
                  '${l10n.multiAgentsManualIntegration}${task.integrationResolution!.review}',
                  style: TextStyle(color: eco.textMuted, fontSize: 11.5),
                ),
              ],
              const SizedBox(height: 8),
              Divider(height: 1, color: eco.borderSubtle),
              const SizedBox(height: 6),
              _AccordionSection(
                title: l10n.multiAgentsTaskCriteria,
                expanded: expandedAccordions.contains(specKey),
                onToggle: () => onToggleAccordion(specKey),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (task.instructions.isNotEmpty)
                      Text(
                        task.instructions,
                        style: TextStyle(
                          color: eco.textSecondary,
                          fontSize: 11.5,
                          height: 1.45,
                        ),
                      ),
                    if (task.scope.isNotEmpty) ...[
                      const SizedBox(height: 5),
                      Text(
                        '${l10n.multiAgentsScopeLabel}${task.scope.join('、')}',
                        style: TextStyle(
                          color: eco.textMuted,
                          fontSize: 11.5,
                          height: 1.4,
                        ),
                      ),
                    ],
                    if (task.acceptance.isNotEmpty) ...[
                      const SizedBox(height: 5),
                      Text(
                        '${l10n.multiAgentsAcceptanceLabel}${task.acceptance}',
                        style: TextStyle(
                          color: eco.textMuted,
                          fontSize: 11.5,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              if (task.history.isNotEmpty) ...[
                const SizedBox(height: 4),
                _AccordionSection(
                  title: l10n.multiAgentsPreviousAttempts(task.history.length),
                  expanded: expandedAccordions.contains(historyKey),
                  onToggle: () => onToggleAccordion(historyKey),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (var i = 0; i < task.history.length; i++) ...[
                        if (i > 0) const SizedBox(height: 6),
                        Text(
                          '${l10n.multiAgentsAttemptCount(task.history[i].attempt)} · ${multiAgentsStatusLabel(l10n, task.history[i].status)}',
                          style: TextStyle(
                            color: eco.textPrimary,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        if ((task.history[i].error ?? task.history[i].result) !=
                            null)
                          Text(
                            (task.history[i].error ?? task.history[i].result)!,
                            style: TextStyle(
                              color: eco.textSecondary,
                              fontSize: 11.5,
                              height: 1.4,
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
              ],
              if (task.result != null) ...[
                const SizedBox(height: 4),
                _AccordionSection(
                  title: l10n.multiAgentsExecutionResult,
                  expanded: expandedAccordions.contains(resultKey),
                  onToggle: () => onToggleAccordion(resultKey),
                  child: SelectableText(
                    task.result!,
                    style: TextStyle(
                      color: eco.textSecondary,
                      fontSize: 11.5,
                      height: 1.45,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _AccordionSection extends StatelessWidget {
  const _AccordionSection({
    required this.title,
    required this.expanded,
    required this.onToggle,
    required this.child,
  });

  final String title;
  final bool expanded;
  final VoidCallback onToggle;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          borderRadius: BorderRadius.circular(6),
          onTap: onToggle,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AnimatedRotation(
                  turns: expanded ? 0.25 : 0,
                  duration: const Duration(milliseconds: 160),
                  child: Icon(
                    EcoIcons.chevronRight,
                    size: 13,
                    color: eco.textMuted,
                  ),
                ),
                const SizedBox(width: 4),
                Text(
                  title,
                  style: TextStyle(
                    color: eco.textSecondary,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
        ),
        if (expanded) ...[
          const SizedBox(height: 4),
          DecoratedBox(
            decoration: BoxDecoration(
              color: eco.composerPillBg,
              borderRadius: BorderRadius.circular(9),
            ),
            child: Padding(padding: const EdgeInsets.all(9), child: child),
          ),
        ],
      ],
    );
  }
}

class _JumpPillButton extends StatelessWidget {
  const _JumpPillButton({super.key, required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return Material(
      color: eco.composerPillBg,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(9),
        side: BorderSide(color: eco.borderSubtle, width: 0.6),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(9),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4.5),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                label,
                style: TextStyle(
                  color: eco.accentText,
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(width: 3),
              Icon(Icons.north_east, size: 12, color: eco.accentText),
            ],
          ),
        ),
      ),
    );
  }
}

class _InlineErrorBanner extends StatelessWidget {
  const _InlineErrorBanner({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: eco.dangerSoft,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
        child: Text(
          message,
          style: TextStyle(color: eco.danger, fontSize: 11.5, height: 1.4),
        ),
      ),
    );
  }
}

class _RunFooterControls extends StatelessWidget {
  const _RunFooterControls({
    required this.run,
    required this.busy,
    required this.onPause,
    required this.onResume,
    required this.onStop,
  });

  final MultiAgentsRun run;
  final bool busy;
  final VoidCallback onPause;
  final VoidCallback onResume;
  final VoidCallback onStop;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final stopping = run.status == 'stopping';
    final paused = run.isPausedOrInterrupted;

    return SafeArea(
      top: false,
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: eco.borderSubtle, width: 0.6)),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
          child: Row(
            children: [
              if (!stopping) ...[
                Expanded(
                  child: OutlinedButton.icon(
                    key: ValueKey(
                      paused ? 'ma-control-resume' : 'ma-control-pause',
                    ),
                    onPressed: busy ? null : (paused ? onResume : onPause),
                    icon: Icon(paused ? EcoIcons.play : EcoIcons.pause, size: 15),
                    label: Text(
                      paused
                          ? l10n.multiAgentsResumeScheduling
                          : l10n.multiAgentsPauseDispatch,
                    ),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: eco.textPrimary,
                      side: BorderSide(color: eco.borderSubtle),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                      minimumSize: const Size(0, 40),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
              ],
              Expanded(
                child: FilledButton.icon(
                  key: const ValueKey('ma-control-stop'),
                  onPressed: busy ? null : onStop,
                  icon: const Icon(Icons.stop_rounded, size: 16),
                  label: Text(
                    stopping
                        ? l10n.multiAgentsRetryStop
                        : l10n.multiAgentsStopAll,
                  ),
                  style: FilledButton.styleFrom(
                    backgroundColor: eco.dangerSoft,
                    foregroundColor: eco.danger,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    minimumSize: const Size(0, 40),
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

/// Collapsible Feed card for system-dispatched Multi-Agents member task prompts
/// (mirrors desktop's `MultiAgentsTaskPromptCard`).
class MultiAgentsTaskPromptCard extends StatefulWidget {
  const MultiAgentsTaskPromptCard({
    super.key,
    required this.task,
    required this.prompt,
  });

  final MultiAgentsTaskPromptDisplay task;
  final String prompt;

  @override
  State<MultiAgentsTaskPromptCard> createState() =>
      _MultiAgentsTaskPromptCardState();
}

class _MultiAgentsTaskPromptCardState extends State<MultiAgentsTaskPromptCard> {
  bool _expanded = false;

  Future<void> _copyPrompt() async {
    await Clipboard.setData(ClipboardData(text: widget.prompt));
    if (mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(context.l10n.activityMessageCopied)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    return Padding(
      padding: const EdgeInsets.fromLTRB(0, 6, 0, 14),
      child: DecoratedBox(
        key: const ValueKey('multi-agents-task-prompt-card'),
        decoration: BoxDecoration(
          color: eco.cardSurface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: eco.borderSubtle, width: 0.6),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: () => setState(() => _expanded = !_expanded),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: 30,
                          height: 30,
                          decoration: BoxDecoration(
                            color: eco.accentSoft,
                            borderRadius: BorderRadius.circular(9),
                          ),
                          child: Icon(
                            EcoIcons.branch,
                            size: 16,
                            color: eco.accentText,
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Wrap(
                                spacing: 6,
                                runSpacing: 4,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  Text(
                                    l10n.multiAgentsTaskPromptTitle,
                                    style: TextStyle(
                                      color: eco.textMuted,
                                      fontSize: 11,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                  DecoratedBox(
                                    decoration: BoxDecoration(
                                      color: eco.composerPillBg,
                                      borderRadius: BorderRadius.circular(5),
                                    ),
                                    child: Padding(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 6,
                                        vertical: 1.5,
                                      ),
                                      child: Text(
                                        widget.task.memberName,
                                        style: TextStyle(
                                          color: eco.textSecondary,
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                    ),
                                  ),
                                  Text(
                                    widget.task.taskId,
                                    style: TextStyle(
                                      color: eco.textMuted,
                                      fontSize: 10.5,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 4),
                              Text(
                                widget.task.title,
                                style: TextStyle(
                                  color: eco.textPrimary,
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  height: 1.35,
                                ),
                              ),
                              const SizedBox(height: 5),
                              Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(
                                    _expanded
                                        ? l10n.multiAgentsTaskPromptHide
                                        : l10n.multiAgentsTaskPromptShow,
                                    style: TextStyle(
                                      color: eco.accentText,
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                  const SizedBox(width: 3),
                                  AnimatedRotation(
                                    turns: _expanded ? 0.5 : 0,
                                    duration: const Duration(milliseconds: 160),
                                    child: Icon(
                                      EcoIcons.expandDown,
                                      size: 14,
                                      color: eco.accentText,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              if (_expanded)
                DecoratedBox(
                  decoration: BoxDecoration(
                    color: eco.codeBg,
                    border: Border(
                      top: BorderSide(color: eco.borderSubtle, width: 0.6),
                    ),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        SelectableText(
                          widget.prompt,
                          style: TextStyle(
                            color: eco.textSecondary,
                            fontFamily: 'monospace',
                            fontSize: 11.5,
                            height: 1.5,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton.icon(
                            onPressed: _copyPrompt,
                            icon: const Icon(EcoIcons.copy, size: 14),
                            label: Text(l10n.imageCopy),
                            style: TextButton.styleFrom(
                              visualDensity: VisualDensity.compact,
                            ),
                          ),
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
