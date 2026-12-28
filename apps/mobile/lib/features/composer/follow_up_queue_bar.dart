import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui';

import 'package:flutter/material.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/thread_models.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/utils/composer_references.dart';
import '../../core/utils/thread_follow_up_merge.dart';
import '../../core/utils/thread_follow_up_ui.dart';
import 'composer_context_menu.dart';

class FollowUpQueueBar extends StatefulWidget {
  const FollowUpQueueBar({
    super.key,
    required this.followUps,
    required this.cancelBusyId,
    required this.escalateBusyId,
    this.editingFollowUpId,
    this.moveToTodoBusyId,
    this.mergeBusy = false,
    this.splitBusyId,
    required this.queuePaused,
    required this.pauseBusy,
    required this.onEscalate,
    required this.onEdit,
    required this.onDelete,
    required this.onMoveToTodo,
    this.onMerge,
    this.onSplit,
    this.onMergeSelectingChange,
    required this.onReorder,
    required this.onTogglePause,
  });

  final List<ThreadPendingFollowUp> followUps;
  final String? cancelBusyId;
  final String? escalateBusyId;
  final String? editingFollowUpId;
  final String? moveToTodoBusyId;
  final bool mergeBusy;
  final String? splitBusyId;
  final bool queuePaused;
  final bool pauseBusy;
  final Future<void> Function(ThreadPendingFollowUp followUp) onEscalate;
  final void Function(ThreadPendingFollowUp followUp) onEdit;
  final Future<void> Function(ThreadPendingFollowUp followUp) onDelete;
  final Future<void> Function(ThreadPendingFollowUp followUp) onMoveToTodo;
  final Future<bool> Function({
    required List<String> followUpIds,
    String? note,
    required bool escalate,
  })?
  onMerge;
  final Future<void> Function(
    ThreadPendingFollowUp followUp, {
    String? removeItemId,
  })?
  onSplit;
  final void Function(bool selecting)? onMergeSelectingChange;
  final Future<void> Function(int oldIndex, int newIndex) onReorder;
  final Future<void> Function(bool paused) onTogglePause;

  @override
  State<FollowUpQueueBar> createState() => _FollowUpQueueBarState();
}

class _FollowUpQueueBarState extends State<FollowUpQueueBar> {
  bool _selecting = false;
  final Set<String> _selectedIds = <String>{};
  final Set<String> _expandedBundleIds = <String>{};
  final TextEditingController _noteController = TextEditingController();

  @override
  void dispose() {
    if (_selecting) {
      widget.onMergeSelectingChange?.call(false);
    }
    _noteController.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant FollowUpQueueBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldThreadId = oldWidget.followUps.isNotEmpty
        ? oldWidget.followUps.first.threadId
        : null;
    final newThreadId = widget.followUps.isNotEmpty
        ? widget.followUps.first.threadId
        : null;
    if (oldThreadId != newThreadId) {
      _expandedBundleIds.clear();
      if (_selecting) _exitSelecting(notify: true);
      return;
    }
    if (_selecting) {
      if (widget.followUps.length < 2 || widget.editingFollowUpId != null) {
        _exitSelecting(notify: true);
      } else {
        final valid = widget.followUps.map((f) => f.id).toSet();
        _selectedIds.removeWhere((id) => !valid.contains(id));
      }
    }
  }

  void _enterSelecting() {
    if (widget.onMerge == null ||
        widget.followUps.length < 2 ||
        widget.editingFollowUpId != null ||
        widget.mergeBusy) {
      return;
    }
    setState(() {
      _selecting = true;
      _selectedIds
        ..clear()
        ..addAll(widget.followUps.map((f) => f.id));
      _noteController.clear();
    });
    widget.onMergeSelectingChange?.call(true);
  }

  void _exitSelecting({bool notify = true}) {
    final wasSelecting = _selecting;
    setState(() {
      _selecting = false;
      _selectedIds.clear();
      _noteController.clear();
    });
    if (notify && wasSelecting) {
      widget.onMergeSelectingChange?.call(false);
    }
  }

  void _toggleSelected(String id) {
    if (widget.mergeBusy) return;
    setState(() {
      if (!_selectedIds.add(id)) {
        _selectedIds.remove(id);
      }
    });
  }

  Future<void> _submitMerge({required bool escalate}) async {
    final onMerge = widget.onMerge;
    if (onMerge == null || widget.mergeBusy) return;
    final orderedIds = widget.followUps
        .where((item) => _selectedIds.contains(item.id))
        .map((item) => item.id)
        .toList();
    if (orderedIds.length < 2) return;
    final note = _noteController.text.trim();
    final ok = await onMerge(
      followUpIds: orderedIds,
      note: note.isEmpty ? null : note,
      escalate: escalate,
    );
    if (ok && mounted) {
      _exitSelecting(notify: false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final editingPaused = widget.editingFollowUpId != null;
    final showPauseHint = widget.queuePaused || editingPaused;
    final canMerge =
        widget.onMerge != null &&
        widget.followUps.length >= 2 &&
        !editingPaused;
    final selectedCount = widget.followUps
        .where((item) => _selectedIds.contains(item.id))
        .length;
    final pauseHint = editingPaused
        ? context.l10n.followUpQueuePausedEditing
        : widget.queuePaused
        ? context.l10n.followUpQueuePaused
        : context.l10n.followUpQueueActive(widget.followUps.length);

    final inkColor = eco.textPrimary;
    final inkContrast = isDark ? const Color(0xFF111317) : Colors.white;
    final neutralPillBg = inkColor.withValues(alpha: isDark ? 0.10 : 0.06);

    final extraExpandedRows = widget.followUps.fold<int>(0, (sum, item) {
      if (!_expandedBundleIds.contains(item.id)) return sum;
      final env = parseMergedFollowUpEnvelope(item.prompt);
      return sum + (env?.items.length ?? 0);
    });
    final noteHeight = _selecting ? 42.0 : 0.0;
    final estimatedHeight = math.min(
      _selecting || extraExpandedRows > 0 ? 276.0 : 196.0,
      30.0 +
          12.0 +
          noteHeight +
          (widget.followUps.length * 36.0) +
          (extraExpandedRows * 30.0) +
          (math.max(0, widget.followUps.length - 1) * 5.0),
    );

    return Transform.translate(
      offset: const Offset(0, 18),
      transformHitTests: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 30),
        child: ClipRRect(
          borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: eco.composerContextBg.withValues(
                  alpha: isDark ? 0.58 : 0.52,
                ),
                borderRadius: const BorderRadius.vertical(
                  top: Radius.circular(16),
                ),
                border: Border.all(
                  width: 0.5,
                  color: _selecting
                      ? inkColor.withValues(alpha: isDark ? 0.24 : 0.18)
                      : isDark
                      ? eco.borderSubtle.withValues(alpha: 0.42)
                      : const Color(0x143C3C43),
                ),
                boxShadow: [
                  BoxShadow(
                    color: eco.shadowScrim.withValues(
                      alpha: isDark ? 0.16 : 0.04,
                    ),
                    blurRadius: 24,
                    offset: const Offset(0, 8),
                  ),
                ],
              ),
              child: SizedBox(
                height: estimatedHeight,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(14, 8, 10, 0),
                      child: _selecting
                          ? Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    context.l10n.followUpMergeSelected(
                                      selectedCount,
                                      widget.followUps.length,
                                    ),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context)
                                        .textTheme
                                        .bodySmall
                                        ?.copyWith(
                                          color: inkColor,
                                          fontWeight: FontWeight.w500,
                                          fontSize: 11.5,
                                        ),
                                  ),
                                ),
                                TextButton(
                                  onPressed: widget.mergeBusy
                                      ? null
                                      : () => _exitSelecting(notify: true),
                                  style: TextButton.styleFrom(
                                    minimumSize: Size.zero,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 4,
                                    ),
                                    tapTargetSize:
                                        MaterialTapTargetSize.shrinkWrap,
                                    foregroundColor: eco.composerPillText
                                        .withValues(alpha: 0.8),
                                  ),
                                  child: Text(
                                    context.l10n.commonCancel,
                                    style: const TextStyle(fontSize: 11),
                                  ),
                                ),
                                const SizedBox(width: 4),
                                TextButton(
                                  onPressed:
                                      widget.mergeBusy || selectedCount < 2
                                      ? null
                                      : () => _submitMerge(escalate: false),
                                  style: TextButton.styleFrom(
                                    minimumSize: Size.zero,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 9,
                                      vertical: 4,
                                    ),
                                    tapTargetSize:
                                        MaterialTapTargetSize.shrinkWrap,
                                    backgroundColor: neutralPillBg,
                                    foregroundColor: inkColor,
                                    shape: const StadiumBorder(),
                                  ),
                                  child: Text(
                                    context.l10n.followUpMergeQueue,
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 5),
                                TextButton(
                                  onPressed:
                                      widget.mergeBusy || selectedCount < 2
                                      ? null
                                      : () => _submitMerge(escalate: true),
                                  style: TextButton.styleFrom(
                                    minimumSize: Size.zero,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 9,
                                      vertical: 4,
                                    ),
                                    tapTargetSize:
                                        MaterialTapTargetSize.shrinkWrap,
                                    backgroundColor: inkColor,
                                    foregroundColor: inkContrast,
                                    shape: const StadiumBorder(),
                                  ),
                                  child: Text(
                                    context.l10n.followUpGuide,
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ),
                              ],
                            )
                          : Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    pauseHint,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context)
                                        .textTheme
                                        .bodySmall
                                        ?.copyWith(
                                          color: eco.composerPillText
                                              .withValues(
                                                alpha: showPauseHint
                                                    ? 0.72
                                                    : 0.52,
                                              ),
                                          fontSize: 11,
                                          height: 1.3,
                                        ),
                                  ),
                                ),
                                if (canMerge) ...[
                                  TextButton(
                                    onPressed: widget.mergeBusy
                                        ? null
                                        : _enterSelecting,
                                    style: TextButton.styleFrom(
                                      minimumSize: Size.zero,
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 8,
                                        vertical: 4,
                                      ),
                                      tapTargetSize:
                                          MaterialTapTargetSize.shrinkWrap,
                                      backgroundColor: neutralPillBg,
                                      foregroundColor: inkColor,
                                      shape: const StadiumBorder(),
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        const Icon(Icons.merge_rounded, size: 12),
                                        const SizedBox(width: 3),
                                        Text(
                                          context.l10n.followUpMerge,
                                          style: const TextStyle(
                                            fontSize: 11,
                                            fontWeight: FontWeight.w500,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 4),
                                ],
                                TextButton(
                                  onPressed: widget.pauseBusy
                                      ? null
                                      : () => widget.onTogglePause(
                                          !widget.queuePaused,
                                        ),
                                  style: TextButton.styleFrom(
                                    minimumSize: Size.zero,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 4,
                                    ),
                                    tapTargetSize:
                                        MaterialTapTargetSize.shrinkWrap,
                                    foregroundColor: eco.composerPillText
                                        .withValues(alpha: 0.88),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(
                                        widget.queuePaused
                                            ? EcoIcons.play
                                            : EcoIcons.pause,
                                        size: 12,
                                      ),
                                      const SizedBox(width: 4),
                                      Text(
                                        widget.queuePaused
                                            ? context.l10n.followUpQueueResume
                                            : context.l10n.followUpQueuePause,
                                        style: const TextStyle(fontSize: 11),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                    ),
                    Expanded(
                      child: ReorderableListView.builder(
                        shrinkWrap: true,
                        padding: const EdgeInsets.fromLTRB(12, 4, 12, 6),
                        buildDefaultDragHandles: false,
                        itemCount: widget.followUps.length,
                        onReorderItem: (oldIndex, newIndex) {
                          if (widget.editingFollowUpId != null || _selecting) {
                            return;
                          }
                          widget.onReorder(oldIndex, newIndex);
                        },
                        itemBuilder: (context, index) {
                          final item = widget.followUps[index];
                          final isSelected = _selectedIds.contains(item.id);
                          final isBundleExpanded = _expandedBundleIds.contains(
                            item.id,
                          );
                          return Column(
                            key: ValueKey(item.id),
                            children: [
                              if (index > 0)
                                Divider(height: 5, color: eco.borderSubtle),
                              _FollowUpQueueItem(
                                followUp: item,
                                isEditing: item.id == widget.editingFollowUpId,
                                selecting: _selecting,
                                selected: isSelected,
                                bundleExpanded: isBundleExpanded,
                                onToggleSelect: () => _toggleSelected(item.id),
                                onToggleBundleExpand: () => setState(() {
                                  if (!_expandedBundleIds.add(item.id)) {
                                    _expandedBundleIds.remove(item.id);
                                  }
                                }),
                                queuePaused: widget.queuePaused,
                                cancelBusyId: widget.cancelBusyId,
                                escalateBusyId: widget.escalateBusyId,
                                moveToTodoBusyId: widget.moveToTodoBusyId,
                                splitBusyId: widget.splitBusyId,
                                mergeBusy: widget.mergeBusy,
                                onEscalate: widget.onEscalate,
                                onEdit: widget.onEdit,
                                onDelete: widget.onDelete,
                                onMoveToTodo: widget.onMoveToTodo,
                                onSplit: widget.onSplit,
                                dragHandle: _selecting
                                    ? _SelectCheckBox(
                                        checked: isSelected,
                                        inkColor: inkColor,
                                        inkContrast: inkContrast,
                                      )
                                    : item.id == widget.editingFollowUpId
                                    ? Padding(
                                        padding: const EdgeInsets.symmetric(
                                          vertical: 5,
                                        ),
                                        child: Icon(
                                          EcoIcons.followUp,
                                          size: 16,
                                          color: inkColor.withValues(
                                            alpha: 0.85,
                                          ),
                                        ),
                                      )
                                    : ReorderableDragStartListener(
                                        index: index,
                                        child: _FollowUpDragHandle(
                                          color: eco.composerPillText
                                              .withValues(alpha: 0.82),
                                        ),
                                      ),
                              ),
                            ],
                          );
                        },
                      ),
                    ),
                    if (_selecting)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
                        child: Container(
                          height: 30,
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                          decoration: BoxDecoration(
                            color: eco.bgElevated.withValues(alpha: 0.85),
                            borderRadius: BorderRadius.circular(9),
                            border: Border.all(
                              width: 0.5,
                              color: eco.borderSubtle,
                            ),
                          ),
                          alignment: Alignment.centerLeft,
                          child: TextField(
                            controller: _noteController,
                            enabled: !widget.mergeBusy,
                            style: TextStyle(fontSize: 12, color: inkColor),
                            decoration: InputDecoration(
                              isDense: true,
                              border: InputBorder.none,
                              hintText: context.l10n.followUpMergeNotePlaceholder,
                              hintStyle: TextStyle(
                                fontSize: 11.5,
                                color: eco.textMuted,
                              ),
                            ),
                          ),
                        ),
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

class _SelectCheckBox extends StatelessWidget {
  const _SelectCheckBox({
    required this.checked,
    required this.inkColor,
    required this.inkContrast,
  });

  final bool checked;
  final Color inkColor;
  final Color inkContrast;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 16,
      height: 16,
      decoration: BoxDecoration(
        color: checked ? inkColor : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
        border: Border.all(
          width: 1.5,
          color: checked ? inkColor : inkColor.withValues(alpha: 0.3),
        ),
      ),
      child: checked ? Icon(Icons.check, size: 11, color: inkContrast) : null,
    );
  }
}

class _FollowUpDragHandle extends StatelessWidget {
  const _FollowUpDragHandle({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: context.l10n.followUpReorder,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Icon(Icons.drag_indicator_rounded, size: 16, color: color),
      ),
    );
  }
}

class _FollowUpQueueItem extends StatefulWidget {
  const _FollowUpQueueItem({
    required this.followUp,
    required this.isEditing,
    required this.selecting,
    required this.selected,
    required this.bundleExpanded,
    required this.onToggleSelect,
    required this.onToggleBundleExpand,
    required this.queuePaused,
    required this.cancelBusyId,
    required this.escalateBusyId,
    required this.onEscalate,
    required this.onEdit,
    required this.onDelete,
    required this.onMoveToTodo,
    required this.onSplit,
    required this.dragHandle,
    required this.moveToTodoBusyId,
    required this.splitBusyId,
    required this.mergeBusy,
  });

  final ThreadPendingFollowUp followUp;
  final bool isEditing;
  final bool selecting;
  final bool selected;
  final bool bundleExpanded;
  final VoidCallback onToggleSelect;
  final VoidCallback onToggleBundleExpand;
  final bool queuePaused;
  final String? cancelBusyId;
  final String? escalateBusyId;
  final Future<void> Function(ThreadPendingFollowUp followUp) onEscalate;
  final void Function(ThreadPendingFollowUp followUp) onEdit;
  final Future<void> Function(ThreadPendingFollowUp followUp) onDelete;
  final Future<void> Function(ThreadPendingFollowUp followUp) onMoveToTodo;
  final Future<void> Function(
    ThreadPendingFollowUp followUp, {
    String? removeItemId,
  })?
  onSplit;
  final Widget dragHandle;
  final String? moveToTodoBusyId;
  final String? splitBusyId;
  final bool mergeBusy;

  @override
  State<_FollowUpQueueItem> createState() => _FollowUpQueueItemState();
}

class _FollowUpQueueItemState extends State<_FollowUpQueueItem> {
  final _menuKey = GlobalKey();

  bool get _actionBusy =>
      widget.isEditing ||
      widget.mergeBusy ||
      widget.moveToTodoBusyId == widget.followUp.id ||
      widget.splitBusyId == widget.followUp.id ||
      widget.cancelBusyId == widget.followUp.id ||
      widget.escalateBusyId == widget.followUp.id;

  bool get _canEscalate => canEscalateFollowUp(
    priority: widget.followUp.priority,
    queuePaused: widget.queuePaused,
  );

  void _showMenu({required bool isBundle}) {
    if (_actionBusy) return;

    final entries = <ComposerContextMenuEntry>[
      if (isBundle && widget.onSplit != null)
        ComposerContextMenuEntry(
          value: 'split',
          icon: Icons.call_split_rounded,
          label: context.l10n.followUpMergeSplitFull,
        ),
      if (_canEscalate)
        ComposerContextMenuEntry(
          value: 'escalate',
          icon: EcoIcons.indent,
          label: widget.escalateBusyId == widget.followUp.id
              ? context.l10n.commonProcessing
              : context.l10n.followUpGuide,
          enabled: !_actionBusy,
        ),
      if (!isBundle)
        ComposerContextMenuEntry(
          value: 'edit',
          icon: EcoIcons.edit,
          label: context.l10n.followUpEdit,
        ),
      if (!isBundle)
        ComposerContextMenuEntry(
          value: 'todo',
          icon: Icons.playlist_add_rounded,
          label: context.l10n.followUpToTodo,
          enabled: !_actionBusy,
        ),
      ComposerContextMenuEntry(
        value: 'delete',
        icon: EcoIcons.delete,
        label: widget.cancelBusyId == widget.followUp.id
            ? context.l10n.followUpDeleting
            : context.l10n.commonDelete,
        enabled: !_actionBusy,
        danger: true,
      ),
    ];

    showComposerContextMenu(
      context: context,
      anchorKey: _menuKey,
      entries: entries,
      onSelected: (value) {
        if (_actionBusy) return;
        switch (value) {
          case 'split':
            widget.onSplit?.call(widget.followUp);
          case 'escalate':
            if (_canEscalate) widget.onEscalate(widget.followUp);
          case 'edit':
            widget.onEdit(widget.followUp);
          case 'todo':
            widget.onMoveToTodo(widget.followUp);
          case 'delete':
            widget.onDelete(widget.followUp);
        }
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final attachments = widget.followUp.attachments;
    final merged = parseMergedFollowUpEnvelope(widget.followUp.prompt);
    final inkColor = eco.textPrimary;
    final textStyle = Theme.of(context).textTheme.bodySmall?.copyWith(
      color: eco.composerPillText,
      fontSize: 13,
      height: 1.25,
    );

    final rowBg = widget.selecting
        ? (widget.selected
              ? inkColor.withValues(alpha: 0.06)
              : Colors.transparent)
        : widget.isEditing
        ? inkColor.withValues(alpha: 0.07)
        : Colors.transparent;

    final opacity = widget.selecting && !widget.selected ? 0.44 : 1.0;

    if (merged != null) {
      final imageSlices = sliceMergedFollowUpAttachments(
        merged.items,
        attachments,
      );
      final summary = formatMergedFollowUpSummary(merged);
      return Opacity(
        opacity: opacity,
        child: Container(
          decoration: BoxDecoration(
            color: inkColor.withValues(alpha: 0.04),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              width: 0.5,
              color: inkColor.withValues(alpha: 0.14),
            ),
          ),
          child: Column(
            children: [
              InkWell(
                onTap: widget.selecting
                    ? widget.onToggleSelect
                    : widget.onToggleBundleExpand,
                borderRadius: BorderRadius.circular(10),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 4,
                  ),
                  child: Row(
                    children: [
                      widget.dragHandle,
                      const SizedBox(width: 4),
                      Icon(
                        widget.bundleExpanded
                            ? Icons.keyboard_arrow_down_rounded
                            : Icons.keyboard_arrow_right_rounded,
                        size: 14,
                        color: eco.textMuted,
                      ),
                      const SizedBox(width: 4),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 1.5,
                        ),
                        decoration: BoxDecoration(
                          color: eco.bgElevated,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(
                            width: 0.5,
                            color: eco.borderSubtle,
                          ),
                        ),
                        child: Text(
                          context.l10n.followUpMergeBadge(merged.items.length),
                          style: TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w600,
                            color: inkColor,
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          summary,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: textStyle?.copyWith(
                            fontSize: 12,
                            color: eco.textMuted,
                          ),
                        ),
                      ),
                      if (!widget.selecting)
                        GestureDetector(
                          key: _menuKey,
                          onTap: _actionBusy
                              ? null
                              : () => _showMenu(isBundle: true),
                          behavior: HitTestBehavior.opaque,
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(6, 4, 2, 4),
                            child: Icon(
                              EcoIcons.more,
                              size: 14,
                              color: _actionBusy
                                  ? eco.composerPillText.withValues(alpha: 0.4)
                                  : eco.composerPillText,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              if (widget.bundleExpanded)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.fromLTRB(24, 4, 6, 6),
                  decoration: BoxDecoration(
                    border: Border(
                      top: BorderSide(
                        width: 0.5,
                        color: eco.borderSubtle,
                      ),
                    ),
                  ),
                  child: Column(
                    children: [
                      for (var i = 0; i < merged.items.length; i++)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 2),
                          child: Row(
                            children: [
                              Container(
                                width: 16,
                                height: 16,
                                alignment: Alignment.center,
                                decoration: BoxDecoration(
                                  color: inkColor.withValues(alpha: 0.08),
                                  borderRadius: BorderRadius.circular(4),
                                ),
                                child: Text(
                                  '${i + 1}',
                                  style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w600,
                                    color: eco.textMuted,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  composerPromptDisplayText(
                                            merged.items[i].prompt,
                                          ).trim().isNotEmpty
                                      ? composerPromptDisplayText(
                                          merged.items[i].prompt,
                                        ).trim()
                                      : context.l10n.followUpImages(
                                          merged.items[i].imageCount,
                                        ),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: textStyle?.copyWith(fontSize: 12),
                                ),
                              ),
                              if (imageSlices[i].isNotEmpty &&
                                  imageSlices[i].first.data.isNotEmpty) ...[
                                const SizedBox(width: 5),
                                SizedBox(
                                  width: 20,
                                  height: 20,
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(4),
                                    child: Image.memory(
                                      base64Decode(imageSlices[i].first.data),
                                      fit: BoxFit.cover,
                                      gaplessPlayback: true,
                                      errorBuilder: (_, _, _) =>
                                          const SizedBox.shrink(),
                                    ),
                                  ),
                                ),
                              ],
                              if (!widget.selecting && widget.onSplit != null)
                                GestureDetector(
                                  onTap: _actionBusy
                                      ? null
                                      : () => widget.onSplit?.call(
                                          widget.followUp,
                                          removeItemId: merged.items[i].id,
                                        ),
                                  behavior: HitTestBehavior.opaque,
                                  child: Padding(
                                    padding: const EdgeInsets.all(4),
                                    child: Icon(
                                      Icons.close_rounded,
                                      size: 13,
                                      color: eco.textMuted,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      );
    }

    return Opacity(
      opacity: opacity,
      child: Semantics(
        label: widget.isEditing
            ? context.l10n.followUpEditing
            : context.l10n.followUpQueuedGuidance,
        child: Material(
          color: rowBg,
          borderRadius: BorderRadius.circular(10),
          child: InkWell(
            onTap: widget.selecting
                ? widget.onToggleSelect
                : _actionBusy
                ? null
                : () => widget.onEdit(widget.followUp),
            borderRadius: BorderRadius.circular(10),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
              child: Row(
                children: [
                  widget.dragHandle,
                  const SizedBox(width: 6),
                  if (attachments.isNotEmpty &&
                      attachments.first.data.isNotEmpty) ...[
                    SizedBox(
                      width: 30,
                      height: 30,
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(7),
                        child: Image.memory(
                          base64Decode(attachments.first.data),
                          fit: BoxFit.cover,
                          gaplessPlayback: true,
                          errorBuilder: (_, _, _) => const SizedBox.shrink(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 7),
                  ],
                  Expanded(
                    child: Text(
                      formatThreadFollowUpPreview(widget.followUp, context.l10n),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: textStyle,
                    ),
                  ),
                  if (!widget.selecting)
                    widget.isEditing
                        ? Container(
                            margin: const EdgeInsets.only(left: 8),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 3,
                            ),
                            decoration: BoxDecoration(
                              color: inkColor.withValues(alpha: 0.10),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              context.l10n.followUpEditing,
                              style: textStyle?.copyWith(
                                fontSize: 11,
                                color: inkColor,
                              ),
                            ),
                          )
                        : GestureDetector(
                            key: _menuKey,
                            onTap: _actionBusy
                                ? null
                                : () => _showMenu(isBundle: false),
                            behavior: HitTestBehavior.opaque,
                            child: Padding(
                              padding: const EdgeInsets.fromLTRB(8, 5, 2, 5),
                              child: Icon(
                                EcoIcons.more,
                                size: 14,
                                color: _actionBusy
                                    ? eco.composerPillText.withValues(alpha: 0.4)
                                    : eco.composerPillText,
                              ),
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
