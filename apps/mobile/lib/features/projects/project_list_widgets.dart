import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/locale/app_error_localizations.dart';
import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/multi_agents_models.dart';
import '../../core/models/project_models.dart';
import '../../core/models/thread_models.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/utils/relative_time.dart';
import '../../core/utils/thread_status.dart';
import '../../core/widgets/eco_grouped_list.dart';
import '../../core/widgets/eco_pressable.dart';
import '../threads/multi_agents_ui.dart';

class ProjectListErrorState extends StatelessWidget {
  const ProjectListErrorState({
    super.key,
    required this.error,
    required this.onRetry,
  });

  final Object error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 48, vertical: 56),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              EcoIcons.error,
              size: 40,
              color: eco.textMuted.withValues(alpha: 0.45),
            ),
            const SizedBox(height: 20),
            Text(
              context.l10n.threadsLoadFailedTitle,
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w600,
                color: eco.textSecondary,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              localizedAppError(error, context.l10n),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: eco.textMuted,
                height: 1.45,
              ),
            ),
            const SizedBox(height: 24),
            TextButton.icon(
              onPressed: onRetry,
              icon: Icon(EcoIcons.refresh, size: 18, color: eco.accent),
              label: Text(context.l10n.commonRetry),
            ),
          ],
        ),
      ),
    );
  }
}

class ProjectListEmptyState extends StatelessWidget {
  const ProjectListEmptyState({super.key});

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 48, vertical: 56),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              EcoIcons.folderOpen,
              size: 40,
              color: eco.textMuted.withValues(alpha: 0.45),
            ),
            const SizedBox(height: 20),
            Text(
              context.l10n.projectNoProjects,
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w600,
                color: eco.textSecondary,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              context.l10n.projectNoProjectsHint,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: eco.textMuted,
                height: 1.45,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class ProjectSectionCard extends StatefulWidget {
  const ProjectSectionCard({
    super.key,
    required this.project,
    required this.threads,
    this.multiAgentsSnapshot = MultiAgentsSnapshot.empty,
    required this.hasMoreThreads,
    required this.totalThreadCount,
    required this.onLoadMoreThreads,
    required this.isCollapsed,
    required this.isPinned,
    required this.pinnedThreadIds,
    required this.onHeaderTap,
    this.onHeaderLongPress,
    required this.onNewThread,
    required this.onThreadTap,
    this.onThreadLongPress,
  });

  final EcoProject project;
  final List<ThreadSummary> threads;
  final MultiAgentsSnapshot multiAgentsSnapshot;
  final bool hasMoreThreads;
  final int totalThreadCount;
  final Future<void> Function() onLoadMoreThreads;
  final bool isCollapsed;
  final bool isPinned;
  final Set<String> pinnedThreadIds;
  final VoidCallback onHeaderTap;
  final VoidCallback? onHeaderLongPress;
  final VoidCallback onNewThread;
  final void Function(ThreadSummary thread) onThreadTap;
  final void Function(ThreadSummary thread)? onThreadLongPress;

  @override
  State<ProjectSectionCard> createState() => _ProjectSectionCardState();
}

class _ProjectSectionCardState extends State<ProjectSectionCard> {
  var _threadsExpanded = false;
  final _expandedGroups = <String>{};

  @override
  void didUpdateWidget(covariant ProjectSectionCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.project.path != widget.project.path) {
      _threadsExpanded = false;
      _expandedGroups.clear();
    }
  }

  void _toggleGroup(String parentId) {
    HapticFeedback.selectionClick();
    setState(() {
      if (!_expandedGroups.add(parentId)) {
        _expandedGroups.remove(parentId);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final project = widget.project;
    final threads = widget.threads;
    final isCollapsed = widget.isCollapsed;
    final slice = sliceProjectThreads(threads, expanded: _threadsExpanded);
    final groupedRows = groupProjectThreads(
      visible: slice.visible,
      all: threads,
      snapshot: widget.multiAgentsSnapshot,
      expandedGroupIds: _expandedGroups,
    );
    final hasMore = slice.hasMore || widget.hasMoreThreads;
    final hiddenCount = widget.totalThreadCount - slice.visible.length;
    final moreCount = hiddenCount > 0
        ? hiddenCount
        : threads.length - slice.visible.length;

    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _ProjectHeader(
            project: project,
            threadCount: widget.totalThreadCount,
            isCollapsed: isCollapsed,
            isPinned: widget.isPinned,
            onTap: widget.onHeaderTap,
            onLongPress: widget.onHeaderLongPress,
            onNewThread: widget.onNewThread,
          ),
          AnimatedSize(
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: isCollapsed
                ? const SizedBox(width: double.infinity)
                : Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: EcoGroupedSurface(
                      child: groupedRows.isEmpty
                          ? Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: 14,
                              ),
                              child: Text(
                                context.l10n.threadNoSessions,
                                style: Theme.of(context).textTheme.bodyMedium
                                    ?.copyWith(color: eco.textMuted),
                              ),
                            )
                          : Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                ...groupedRows.asMap().entries.map((entry) {
                                  final row = entry.value;
                                  final thread = row.thread;
                                  final isLast =
                                      entry.key == groupedRows.length - 1 &&
                                      !hasMore;
                                  final nextIsChild =
                                      entry.key + 1 < groupedRows.length &&
                                      groupedRows[entry.key + 1].depth > 0;
                                  return Column(
                                    children: [
                                      if (row.depth > 0)
                                        _ProjectChildThreadRow(
                                          row: row,
                                          onTap: () =>
                                              widget.onThreadTap(thread),
                                          onLongPress:
                                              widget.onThreadLongPress == null
                                              ? null
                                              : () => widget.onThreadLongPress!(
                                                  thread,
                                                ),
                                        )
                                      else
                                        ProjectThreadRow(
                                          thread: thread,
                                          isPinned: widget.pinnedThreadIds
                                              .contains(thread.id),
                                          childCount: row.childCount,
                                          multiRun: row.multiRun,
                                          isGroupExpanded: _expandedGroups
                                              .contains(thread.id),
                                          onToggleGroup: row.childCount > 0
                                              ? () => _toggleGroup(thread.id)
                                              : null,
                                          onTap: () =>
                                              widget.onThreadTap(thread),
                                          onLongPress:
                                              widget.onThreadLongPress == null
                                              ? null
                                              : () => widget.onThreadLongPress!(
                                                  thread,
                                                ),
                                        ),
                                      if (!isLast)
                                        EcoGroupedDivider(
                                          indent:
                                              row.depth > 0 && nextIsChild
                                              ? 38
                                              : 16,
                                          soft: true,
                                        ),
                                    ],
                                  );
                                }),
                                if (hasMore)
                                  EcoGroupedTile(
                                    onTap: _threadsMoreLoading
                                        ? null
                                        : _onMoreThreads,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 16,
                                      vertical: 12,
                                    ),
                                    child: _threadsMoreLoading
                                        ? const Center(
                                            child: SizedBox.square(
                                              dimension: 16,
                                              child: CircularProgressIndicator(
                                                strokeWidth: 2,
                                              ),
                                            ),
                                          )
                                        : Text(
                                            context.l10n.projectMoreThreads(
                                              moreCount,
                                            ),
                                            style: Theme.of(context)
                                                .textTheme
                                                .bodyMedium
                                                ?.copyWith(
                                                  color: eco.textSecondary,
                                                  fontWeight: FontWeight.w500,
                                                ),
                                          ),
                                  ),
                              ],
                            ),
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  bool _threadsMoreLoading = false;

  Future<void> _onMoreThreads() async {
    if (!widget.hasMoreThreads) {
      if (mounted) {
        setState(() => _threadsExpanded = true);
      }
      return;
    }
    await _loadMoreThreads();
  }

  Future<void> _loadMoreThreads() async {
    if (_threadsMoreLoading) return;
    setState(() => _threadsMoreLoading = true);
    try {
      await widget.onLoadMoreThreads();
      if (mounted) {
        setState(() => _threadsExpanded = true);
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(localizedAppError(error, context.l10n))),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _threadsMoreLoading = false);
      }
    }
  }
}

class _ProjectHeader extends StatelessWidget {
  const _ProjectHeader({
    required this.project,
    required this.threadCount,
    required this.isCollapsed,
    required this.isPinned,
    required this.onTap,
    this.onLongPress,
    required this.onNewThread,
  });

  final EcoProject project;
  final int threadCount;
  final bool isCollapsed;
  final bool isPinned;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;
  final VoidCallback onNewThread;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);

    return Padding(
      padding: const EdgeInsets.fromLTRB(ecoGroupedHorizontalInset, 12, 8, 0),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Expanded(
            child: EcoPressable(
              onTap: onTap,
              onLongPress: onLongPress,
              borderRadius: BorderRadius.circular(10),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 4),
                child: Row(
                  children: [
                    Icon(
                      project.isHome
                          ? EcoIcons.home
                          : isCollapsed
                          ? EcoIcons.folder
                          : EcoIcons.folderOpen,
                      size: 18,
                      color: eco.textSecondary,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              if (isPinned) ...[
                                Icon(
                                  EcoIcons.pin,
                                  size: 12,
                                  color: eco.textMuted,
                                ),
                                const SizedBox(width: 5),
                              ],
                              Flexible(
                                child: Text(
                                  project.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.titleSmall
                                      ?.copyWith(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w600,
                                        letterSpacing: 0.1,
                                        color: eco.textMuted,
                                      ),
                                ),
                              ),
                              const SizedBox(width: 4),
                              AnimatedRotation(
                                turns: isCollapsed ? 0 : 0.25,
                                duration: const Duration(milliseconds: 220),
                                curve: Curves.easeOutCubic,
                                child: Icon(
                                  EcoIcons.chevronRight,
                                  size: 14,
                                  color: eco.textMuted.withValues(alpha: 0.7),
                                ),
                              ),
                              if (isCollapsed && threadCount > 0) ...[
                                const SizedBox(width: 6),
                                Text(
                                  '$threadCount',
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(
                                        color: eco.textMuted,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      ),
                                ),
                              ],
                            ],
                          ),
                          if (_projectHeaderSubtitle(project) case final subtitle
                              when subtitle.isNotEmpty) ...[
                            const SizedBox(height: 2),
                            Text(
                              subtitle,
                              maxLines: 1,
                              softWrap: false,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(
                                    color: eco.textMuted.withValues(
                                      alpha: 0.75,
                                    ),
                                    fontSize: 11,
                                    fontFeatures: const [
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          EcoPressable(
            onTap: onNewThread,
            borderRadius: BorderRadius.circular(16),
            child: Padding(
              padding: const EdgeInsets.all(10),
              child: Icon(EcoIcons.newThread, size: 20, color: eco.textSecondary),
            ),
          ),
        ],
      ),
    );
  }
}

/// Single muted subtitle under the project name: path (and branch when present).
String _projectHeaderSubtitle(EcoProject project) {
  String clean(String value) =>
      value.replaceAll(RegExp(r'[\r\n\u2028\u2029]+'), ' ').trim();

  final branch = shouldShowProjectBranch(project.branch)
      ? clean(project.branch!)
      : null;
  if (project.isHome) return branch ?? '';

  final path = clean(project.path);
  if (branch == null || branch.isEmpty) return path;
  return '$path · $branch';
}

class ProjectThreadRow extends StatelessWidget {
  const ProjectThreadRow({
    super.key,
    required this.thread,
    required this.isPinned,
    required this.onTap,
    this.onLongPress,
    this.childCount = 0,
    this.multiRun,
    this.isGroupExpanded = false,
    this.onToggleGroup,
  });

  final ThreadSummary thread;
  final bool isPinned;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;
  final int childCount;
  final MultiAgentsRun? multiRun;
  final bool isGroupExpanded;
  final VoidCallback? onToggleGroup;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final title = thread.title;
    final showStatus = hasThreadStatusIndicator(thread);
    final timeLabel = formatRelativeTime(
      threadStatusTime(thread),
      l10n,
    );
    final showGroupPill = childCount > 0 || multiRun != null;

    return EcoGroupedTile(
      onTap: onTap,
      onLongPress: onLongPress,
      padding: const EdgeInsets.fromLTRB(16, 12, 14, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        if (isPinned) ...[
                          Icon(EcoIcons.pin, size: 11, color: eco.textMuted),
                          const SizedBox(width: 5),
                        ],
                        Expanded(
                          child: Text(
                            title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodyLarge
                                ?.copyWith(
                                  fontSize: 17,
                                  fontWeight: FontWeight.w400,
                                ),
                          ),
                        ),
                      ],
                    ),
                    if (!showGroupPill &&
                        thread.message.isNotEmpty &&
                        showStatus) ...[
                      const SizedBox(height: 3),
                      Text(
                        thread.message,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: eco.textMuted,
                          height: 1.3,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 12),
              ThreadStatusIndicator(thread: thread, timeLabel: timeLabel),
            ],
          ),
          if (showGroupPill) ...[
            const SizedBox(height: 6),
            _MultiAgentsGroupPill(
              threadId: thread.id,
              childCount: childCount,
              multiRun: multiRun,
              expanded: isGroupExpanded,
              onTap: onToggleGroup,
            ),
          ],
        ],
      ),
    );
  }
}

class _MultiAgentsGroupPill extends StatelessWidget {
  const _MultiAgentsGroupPill({
    required this.threadId,
    required this.childCount,
    required this.multiRun,
    required this.expanded,
    required this.onTap,
  });

  final String threadId;
  final int childCount;
  final MultiAgentsRun? multiRun;
  final bool expanded;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final run = multiRun;
    final hasIssue = run != null && run.hasIssues && !run.isTerminal;
    final isDone = run != null && run.status == 'completed';

    final bg = hasIssue
        ? eco.dangerSoft
        : isDone
        ? eco.statusAllowBg
        : eco.composerPillBg;
    final border = hasIssue
        ? eco.danger.withValues(alpha: 0.35)
        : isDone
        ? eco.statusAllowBorder
        : eco.composerPillBorder;
    final fg = hasIssue
        ? eco.danger
        : isDone
        ? eco.statusAllowText
        : eco.textSecondary;

    final label = run != null
        ? [
            if (run.tasks.isNotEmpty)
              '${run.succeededCount}/${run.tasks.length}',
            multiAgentsStatusLabel(l10n, run.status),
            if (hasIssue) l10n.multiAgentsNeedsAttention,
          ].join(' · ')
        : l10n.multiAgentsExecutionSessionsCount(childCount);

    return Material(
      color: bg,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(999),
        side: BorderSide(color: border, width: 0.6),
      ),
      child: InkWell(
        key: ValueKey('ma-group-toggle-$threadId'),
        borderRadius: BorderRadius.circular(999),
        onTap: onTap,
        child: Padding(
          padding: EdgeInsets.fromLTRB(onTap != null ? 7 : 9, 3.5, 9, 3.5),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (onTap != null) ...[
                AnimatedRotation(
                  turns: expanded ? 0.25 : 0,
                  duration: const Duration(milliseconds: 180),
                  child: Icon(EcoIcons.chevronRight, size: 13, color: fg),
                ),
                const SizedBox(width: 4),
              ],
              Icon(EcoIcons.subagents, size: 13, color: fg),
              const SizedBox(width: 5),
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: fg,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w500,
                    height: 1.2,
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

class _ProjectChildThreadRow extends StatelessWidget {
  const _ProjectChildThreadRow({
    required this.row,
    required this.onTap,
    this.onLongPress,
  });

  final GroupedProjectThreadRow row;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final thread = row.thread;
    final task = row.memberTask;
    final status = task?.status ?? thread.status;
    final statusColors = multiAgentsStatusColors(eco, status);
    final busy = status == 'running' || isThreadBusy(thread);
    final statusLabel = task != null
        ? multiAgentsStatusLabel(l10n, task.status)
        : formatRelativeTime(threadStatusTime(thread), l10n);

    return ColoredBox(
      color: eco.textPrimary.withValues(alpha: 0.03),
      child: CustomPaint(
        painter: _ChildTreeLinePainter(
          color: eco.borderSubtle,
          isLast: row.isLastChild,
        ),
        child: EcoGroupedTile(
          key: ValueKey('ma-child-thread-${thread.id}'),
          onTap: onTap,
          onLongPress: onLongPress,
          padding: const EdgeInsets.fromLTRB(38, 9, 14, 9),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 6,
                    height: 6,
                    decoration: BoxDecoration(
                      color: statusColors.dot,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 7),
                  Expanded(
                    child: Text(
                      thread.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        fontSize: 14,
                        fontWeight: FontWeight.w400,
                        color: eco.textPrimary,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  if (busy)
                    SizedBox(
                      width: 13,
                      height: 13,
                      child: CircularProgressIndicator(
                        strokeWidth: 1.5,
                        color: eco.accent,
                      ),
                    )
                  else
                    Text(
                      statusLabel,
                      style: TextStyle(
                        color: task?.hasIssue == true
                            ? eco.danger
                            : task?.status == 'succeeded'
                            ? eco.statusAllowText
                            : eco.textMuted,
                        fontSize: 11,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                ],
              ),
              if (row.memberName != null ||
                  row.memberHarness != null ||
                  task?.isIntegrated == true ||
                  task?.hasIssue == true) ...[
                const SizedBox(height: 4),
                Wrap(
                  spacing: 6,
                  runSpacing: 2,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (row.memberName != null && row.memberName!.isNotEmpty)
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
                            row.memberName!,
                            style: TextStyle(
                              color: eco.textSecondary,
                              fontSize: 10.5,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                      ),
                    if (row.memberHarness != null)
                      Text(
                        row.memberHarness!,
                        style: TextStyle(color: eco.textMuted, fontSize: 11),
                      ),
                    if (task?.isIntegrated == true)
                      Text(
                        '· ${l10n.multiAgentsIntegrated}',
                        style: TextStyle(
                          color: eco.statusAllowText,
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    if (task?.hasIssue == true)
                      Text(
                        '· ${l10n.multiAgentsNeedsAttention}',
                        style: TextStyle(
                          color: eco.danger,
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ChildTreeLinePainter extends CustomPainter {
  const _ChildTreeLinePainter({required this.color, required this.isLast});

  final Color color;
  final bool isLast;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 1.2
      ..style = PaintingStyle.stroke;
    const x = 22.0;
    final midY = size.height / 2;
    canvas.drawLine(Offset(x, 0), Offset(x, isLast ? midY : size.height), paint);
    canvas.drawLine(Offset(x, midY), Offset(x + 10, midY), paint);
  }

  @override
  bool shouldRepaint(covariant _ChildTreeLinePainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.isLast != isLast;
}

class ThreadStatusIndicator extends StatelessWidget {
  const ThreadStatusIndicator({
    super.key,
    required this.thread,
    required this.timeLabel,
  });

  final ThreadSummary thread;
  final String timeLabel;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    if (isThreadWaitingForApproval(thread)) {
      return Text(
        context.l10n.projectAwaitingApproval,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: eco.statusAllowText,
          fontWeight: FontWeight.w500,
          letterSpacing: 0.1,
        ),
      );
    }

    if (isThreadBusy(thread)) {
      return SizedBox(
        width: 14,
        height: 14,
        child: CircularProgressIndicator(
          strokeWidth: 1.5,
          color: eco.textMuted.withValues(alpha: 0.55),
        ),
      );
    }

    if (thread.status == 'failed' || thread.status == 'blocked') {
      return Container(
        width: 6,
        height: 6,
        decoration: BoxDecoration(
          color: threadStatusDotColor(thread.status, eco),
          shape: BoxShape.circle,
        ),
      );
    }

    if (timeLabel.isEmpty) return const SizedBox.shrink();

    return Text(
      timeLabel,
      style: Theme.of(context).textTheme.labelSmall?.copyWith(
        color: eco.textMuted,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
  }
}
