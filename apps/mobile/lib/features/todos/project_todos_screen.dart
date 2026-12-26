import 'dart:async';

import 'package:adaptive_platform_ui/adaptive_platform_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/project_todo_models.dart';
import '../../core/models/thread_models.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/utils/project_todo_references.dart';
import '../../core/widgets/adaptive_nav_bar.dart';
import '../../core/widgets/app_error_state.dart';
import '../../core/widgets/eco_modal_sheet.dart';
import '../../core/widgets/ios26_native_search_field.dart';
import '../projects/project_providers.dart';
import '../threads/thread_providers.dart';
import '../threads/conversation_action_sheets.dart';
import '../threads/thread_session_route.dart';
import 'todo_editor.dart';
import 'todo_providers.dart';
import 'todo_widgets.dart';

class ProjectTodosScreen extends ConsumerStatefulWidget {
  const ProjectTodosScreen({super.key});
  @override
  ConsumerState<ProjectTodosScreen> createState() => _ProjectTodosScreenState();
}

class _ProjectTodosScreenState extends ConsumerState<ProjectTodosScreen>
    with WidgetsBindingObserver {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  Timer? _searchDebounce;
  String _queryText = '';
  String _project = '';
  bool _completed = false;
  bool _busy = false;
  bool _working = false;
  final _previewData = <String, String>{};
  ProjectTodosQuery get _query =>
      (completed: _completed, projectPath: _project, search: _queryText);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scroll.addListener(_loadMoreIfNeeded);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _searchDebounce?.cancel();
    _scroll.dispose();
    _search.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      ref.invalidate(projectTodosProvider);
    }
  }

  void _message(String text) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  Future<void> _refresh() async {
    final query = _query;
    ref.invalidate(projectTodosProvider);
    await ref.read(projectTodosProvider(query).future);
  }

  void _changeFilter(VoidCallback change) {
    if (_scroll.hasClients) _scroll.jumpTo(0);
    setState(change);
  }

  void _searchChanged(String value) {
    if (_search.text != value) _search.text = value;
    setState(() {});
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 300), () {
      if (!mounted || _queryText == value.trim()) return;
      _changeFilter(() => _queryText = value.trim());
    });
  }

  void _loadMoreIfNeeded() {
    if (!mounted || !_scroll.hasClients || _scroll.position.extentAfter > 400) {
      return;
    }
    final snapshot = ref.read(projectTodosProvider(_query));
    final page = snapshot.valueOrNull;
    if (!snapshot.isLoading && page != null && page.loadMoreError == null) {
      unawaited(ref.read(projectTodosProvider(_query).notifier).loadMore());
    }
  }

  Future<void> _run(Future<void> Function() task) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _working = true;
    });
    try {
      await task();
    } catch (error) {
      if (mounted) _message(todoErrorMessage(error, context.l10n));
      ref.invalidate(projectTodosProvider);
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _working = false;
        });
      }
    }
  }

  Future<void> _edit(Map<String, String> projects, [ProjectTodo? todo]) =>
      _run(() async {
        final rpc = ref.read(desktopRpcProvider);
        final latest = todo == null ? null : await rpc!.getProjectTodo(todo.id);
        if (!mounted ||
            rpc?.desktopDeviceId !=
                ref.read(desktopRpcProvider)?.desktopDeviceId) {
          return;
        }
        setState(() => _working = false);
        final saved = await showTodoEditor(
          context,
          projects: projects,
          todo: latest,
          projectPath: _project.isNotEmpty
              ? _project
              : ref.read(selectedProjectPathProvider).valueOrNull,
        );
        if (saved == true && mounted) _message(context.l10n.todosSaved);
      });

  Future<void> _toggle(ProjectTodo todo) => _run(() async {
    await ref
        .read(desktopRpcProvider)!
        .saveProjectTodo(todo.toSaveJson(completed: !todo.completed));
    ref.invalidate(projectTodosProvider);
  });

  Future<void> _delete(ProjectTodo todo) => _run(() async {
    final rpc = ref.read(desktopRpcProvider)!;
    final desktopId = rpc.desktopDeviceId;
    final revision = await rpc.trashProjectTodo(
      id: todo.id,
      revision: todo.revision,
      deleted: true,
    );
    ref.invalidate(projectTodosProvider);
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        content: Text(context.l10n.todosDeleted),
        duration: const Duration(seconds: 5),
        persist: false,
        behavior: SnackBarBehavior.floating,
        // The shell paints its tab bar over the nested Scaffold, so the root
        // messenger cannot account for either it or this screen's add button.
        margin: EdgeInsets.fromLTRB(
          16,
          0,
          16,
          adaptiveNavOverlayInset(context) + 16 + 56 + 12,
        ),
        action: SnackBarAction(
          label: context.l10n.todosUndo,
          onPressed: () {
            if (!mounted ||
                ref.read(desktopRpcProvider)?.desktopDeviceId != desktopId) {
              return;
            }
            _run(() async {
              await rpc.trashProjectTodo(
                id: todo.id,
                revision: revision,
                deleted: false,
              );
              ref.invalidate(projectTodosProvider);
            });
          },
        ),
      ),
    );
  });

  Future<void> _preview(ProjectTodo todo, ProjectTodoImage image) => _run(
    () async {
      final rpc = ref.read(desktopRpcProvider)!;
      final key =
          '${rpc.desktopDeviceId}:${todo.id}:${todo.revision}:${image.id}';
      final data =
          _previewData[key] ?? await rpc.downloadProjectTodoImage(todo, image);
      if (_previewData.length >= 5) _previewData.clear();
      _previewData[key] = data;
      if (mounted) {
        setState(() => _working = false);
        await showTodoImage(context, data);
      }
    },
  );

  Future<void> _compose(ProjectTodo todo) => _run(() async {
    final rpc = ref.read(desktopRpcProvider)!;
    final threads = await ref.read(threadListProvider.future);
    if (!mounted) return;
    setState(() => _working = false);
    final target = await showEcoModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => _ConversationPicker(
        threads: threads
            .where((t) => t.workspacePath == todo.projectPath)
            .toList(),
      ),
    );
    if (target == null || !mounted) return;
    setState(() => _working = true);
    if (rpc.desktopDeviceId != ref.read(desktopRpcProvider)?.desktopDeviceId) {
      return;
    }
    // Re-read after choosing the destination: the desktop may have edited it.
    final latest = await rpc.getProjectTodo(todo.id);
    if (latest.projectPath != todo.projectPath) {
      throw StateError('Todo changed. Reopen it before saving.');
    }
    await openProjectPath(ref, latest.projectPath);
    if (!mounted) return;
    context.push(
      '/threads/$target',
      extra: ThreadSessionRouteExtra(
        prompt: appendProjectTodoReference('', latest),
      ),
    );
  });

  Future<void> _history(ProjectTodo todo) async {
    final handoff = await showEcoModalBottomSheet<ProjectTodoHandoff>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            ListTile(title: Text(context.l10n.conversationTodoHistory)),
            for (final h in todo.handoffs)
              ListTile(
                leading: Icon(
                  h.messageId == null
                      ? Icons.edit_note
                      : Icons.chat_bubble_outline,
                ),
                title: Text(
                  h.messageId == null
                      ? context.l10n.conversationOpenDraft
                      : context.l10n.conversationOpen,
                ),
                subtitle: Text(
                  '${DateTime.parse(h.composedAt).toLocal()}\n${h.threadId ?? h.contextKey}',
                ),
                onTap: () => Navigator.pop(context, h),
              ),
          ],
        ),
      ),
    );
    if (handoff == null || !mounted) return;
    await _run(() async {
      final threadId =
          handoff.threadId ??
          (handoff.contextKey.startsWith('thread:')
              ? handoff.contextKey.substring(7)
              : null);
      final rpc = ref.read(desktopRpcProvider);
      if (rpc == null) throw StateError('Desktop is not connected');
      final draft = handoff.messageId == null
          ? await rpc.getComposerDraft(handoff.contextKey)
          : null;
      if (!mounted) return;
      if (handoff.messageId == null && draft == null) {
        throw StateError(context.l10n.conversationDraftMissing);
      }
      final extra = draft == null
          ? null
          : ThreadSessionRouteExtra(
              prompt: draft.prompt,
              attachments: draft.attachments,
            );
      if (threadId != null) {
        await openExistingConversation(
          context,
          ref,
          threadId,
          messageId: handoff.messageId,
          draft: extra,
        );
      } else if (handoff.contextKey.startsWith('landing:')) {
        await openProjectPath(ref, handoff.contextKey.substring(8));
        if (mounted) context.push('/threads/new', extra: extra);
      } else {
        throw StateError(
          'Unsupported todo handoff context: ${handoff.contextKey}',
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    final query = _query;
    final provider = projectTodosProvider(query);
    final snapshot = ref.watch(provider);
    final page = snapshot.valueOrNull;
    final projects = <String, String>{
      for (final p in ref.watch(projectListProvider).valueOrNull ?? [])
        p.path: p.name,
    };
    for (final path in page?.projectPaths ?? const <String>[]) {
      projects.putIfAbsent(path, () => todoProjectName({}, path));
    }
    final selected = ref.watch(selectedProjectPathProvider).valueOrNull;
    if (selected != null && selected.isNotEmpty) {
      projects.putIfAbsent(selected, () => todoProjectName({}, selected));
    }
    ref.listen(provider, (_, _) => _previewData.clear());
    final needle = _search.text.trim();
    final navInset = adaptiveNavOverlayInset(context);

    return Scaffold(
      backgroundColor: eco.bgMain,
      appBar: AppBar(
        title: Text(l.todosTitle),
        actions: [
          IconButton(
            tooltip: l.commonRetry,
            onPressed: _busy ? null : () => _run(_refresh),
            icon: const Icon(Icons.refresh_rounded),
          ),
          const SizedBox(width: 8),
        ],
      ),
      floatingActionButton: Padding(
        padding: EdgeInsets.only(bottom: navInset),
        child: FloatingActionButton(
          tooltip: l.todosAdd,
          shape: const CircleBorder(),
          onPressed: _busy ? null : () => _edit(projects),
          child: const Icon(Icons.add_rounded),
        ),
      ),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: LayoutBuilder(
            builder: (context, constraints) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: constraints.maxHeight * .6,
                  ),
                  child: SingleChildScrollView(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(24, 8, 24, 18),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (PlatformInfo.isIOS)
                            IOS26NativeSearchField(
                              placeholder: l.todosSearch,
                              onChanged: _searchChanged,
                            )
                          else
                            TextField(
                              controller: _search,
                              onChanged: _searchChanged,
                              decoration: InputDecoration(
                                hintText: l.todosSearch,
                                prefixIcon: const Icon(Icons.search_rounded),
                                suffixIcon: needle.isEmpty
                                    ? null
                                    : IconButton(
                                        tooltip: l.commonClose,
                                        onPressed: () => _searchChanged(''),
                                        icon: const Icon(Icons.close_rounded),
                                      ),
                                filled: true,
                                fillColor: eco.bgInput,
                                border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(16),
                                  borderSide: BorderSide.none,
                                ),
                              ),
                            ),
                          const SizedBox(height: 14),
                          _filters(projects, page),
                        ],
                      ),
                    ),
                  ),
                ),
                if (_working) const LinearProgressIndicator(minHeight: 2),
                Expanded(
                  child: snapshot.when(
                    skipError: false,
                    data: (page) {
                      WidgetsBinding.instance.addPostFrameCallback((_) {
                        if (mounted && _query == query) _loadMoreIfNeeded();
                      });
                      return RefreshIndicator(
                        onRefresh: _refresh,
                        child: ListView.builder(
                          key: ValueKey(query),
                          controller: _scroll,
                          physics: const AlwaysScrollableScrollPhysics(),
                          keyboardDismissBehavior:
                              ScrollViewKeyboardDismissBehavior.onDrag,
                          padding: EdgeInsets.fromLTRB(
                            20,
                            0,
                            20,
                            navInset + 100,
                          ),
                          itemCount: page.items.isEmpty
                              ? 1
                              : page.items.length +
                                    (page.nextCursor != null ? 1 : 0),
                          itemBuilder: (context, index) {
                            if (page.items.isEmpty) {
                              final filtered =
                                  _queryText.isNotEmpty ||
                                  _project.isNotEmpty ||
                                  _completed;
                              return _EmptyTodos(
                                title: filtered
                                    ? l.todosNoResults
                                    : page.completedCount > 0
                                    ? l.todosNoPending
                                    : l.todosEmpty,
                                message: filtered
                                    ? l.todosNoResultsHint
                                    : l.todosEmptyHint,
                              );
                            }
                            if (index < page.items.length) {
                              final todo = page.items[index];
                              return KeyedSubtree(
                                key: ValueKey(todo.id),
                                child: _card(todo, projects),
                              );
                            }
                            return Padding(
                              padding: const EdgeInsets.symmetric(vertical: 16),
                              child: page.loadMoreError != null
                                  ? Column(
                                      children: [
                                        Text(
                                          todoErrorMessage(
                                            page.loadMoreError!,
                                            l,
                                          ),
                                          textAlign: TextAlign.center,
                                          style: TextStyle(
                                            color: eco.textMuted,
                                          ),
                                        ),
                                        TextButton(
                                          onPressed: () => ref
                                              .read(provider.notifier)
                                              .loadMore(),
                                          child: Text(l.commonRetry),
                                        ),
                                      ],
                                    )
                                  : Center(
                                      child: Semantics(
                                        label: l.commonLoading,
                                        child: const SizedBox(
                                          width: 20,
                                          height: 20,
                                          child: CircularProgressIndicator(
                                            strokeWidth: 2,
                                          ),
                                        ),
                                      ),
                                    ),
                            );
                          },
                        ),
                      );
                    },
                    error: (error, _) => SingleChildScrollView(
                      padding: const EdgeInsets.all(24),
                      child: AppErrorState(
                        title: l.todosLoadFailed,
                        message: todoErrorMessage(error, l),
                        onRetry: _refresh,
                        retryLabel: l.commonRetry,
                      ),
                    ),
                    loading: () =>
                        const Center(child: CircularProgressIndicator()),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _filters(Map<String, String> projects, ProjectTodoPage? page) {
    final l = context.l10n;
    final eco = ecoColors(context);
    return Row(
      children: [
        Expanded(
          flex: 36,
          child: TextButton(
            style: TextButton.styleFrom(
              padding: EdgeInsets.zero,
              foregroundColor: eco.textPrimary,
            ),
            onPressed: _busy
                ? null
                : () async {
                    final path = await pickTodoProject(
                      context,
                      projects,
                      includeAll: true,
                    );
                    if (path != null && mounted) {
                      _changeFilter(() => _project = path);
                    }
                  },
            child: Row(
              children: [
                const Icon(Icons.folder_outlined, size: 18),
                const SizedBox(width: 4),
                Flexible(
                  child: Text(
                    _project.isEmpty
                        ? l.todosAllProjects
                        : todoProjectName(projects, _project),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                const Icon(Icons.expand_more, size: 18),
              ],
            ),
          ),
        ),
        const SizedBox(width: 6),
        Expanded(
          flex: 64,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: eco.textMuted.withValues(alpha: .12),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Padding(
              padding: const EdgeInsets.all(3),
              child: Row(
                children: [
                  for (final completed in [false, true])
                    Expanded(
                      child: Semantics(
                        selected: _completed == completed,
                        child: TextButton(
                          key: ValueKey('todos-category-$completed'),
                          style: TextButton.styleFrom(
                            minimumSize: const Size(0, 34),
                            padding: const EdgeInsets.symmetric(horizontal: 3),
                            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(9),
                            ),
                            backgroundColor: _completed == completed
                                ? eco.cardSurface
                                : null,
                            foregroundColor: _completed == completed
                                ? eco.accent
                                : eco.textPrimary,
                          ),
                          onPressed: _busy
                              ? null
                              : () {
                                  if (_completed != completed) {
                                    _changeFilter(() => _completed = completed);
                                  }
                                },
                          child: Text(
                            '${completed ? l.todosCompleted : l.todosPending}'
                            "${page == null ? '' : ' · ${completed ? page.completedCount : page.pendingCount}'}",
                            textAlign: TextAlign.center,
                            style: const TextStyle(fontSize: 13),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _card(ProjectTodo todo, Map<String, String> projects) {
    final l = context.l10n;
    final composedAt = todo.composedAt == null
        ? null
        : DateTime.parse(todo.composedAt!).toLocal();
    final eco = ecoColors(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Material(
        color: eco.cardSurface,
        borderRadius: BorderRadius.circular(20),
        child: InkWell(
          onTap: _busy ? null : () => _edit(projects, todo),
          borderRadius: BorderRadius.circular(20),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(6, 4, 12, 2),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                IconButton(
                  tooltip: todo.completed
                      ? l.todosMarkPending
                      : l.todosMarkComplete,
                  onPressed: _busy ? null : () => _toggle(todo),
                  icon: Icon(
                    todo.completed
                        ? Icons.check_circle_rounded
                        : Icons.radio_button_unchecked_rounded,
                    color: todo.completed ? eco.success : eco.textMuted,
                  ),
                ),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Padding(
                              padding: const EdgeInsets.only(top: 12),
                              child: Text(
                                todo.text,
                                maxLines: 5,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodyLarge
                                    ?.copyWith(
                                      height: 1.5,
                                      color: todo.completed
                                          ? eco.textMuted
                                          : eco.textPrimary,
                                      decoration: todo.completed
                                          ? TextDecoration.lineThrough
                                          : null,
                                    ),
                              ),
                            ),
                          ),
                          PopupMenuButton<String>(
                            tooltip: l.todosMore,
                            enabled: !_busy,
                            icon: const Icon(Icons.more_horiz_rounded),
                            onSelected: (action) {
                              if (action == 'edit') {
                                _edit(projects, todo);
                              } else {
                                _delete(todo);
                              }
                            },
                            itemBuilder: (_) => [
                              PopupMenuItem(
                                value: 'edit',
                                child: Text(l.todosEdit),
                              ),
                              PopupMenuItem(
                                value: 'delete',
                                child: Text(
                                  l.commonDelete,
                                  style: TextStyle(color: eco.danger),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                      if (todo.images.isNotEmpty) ...[
                        const SizedBox(height: 12),
                        SingleChildScrollView(
                          scrollDirection: Axis.horizontal,
                          child: Row(
                            children: [
                              for (final image in todo.images)
                                Padding(
                                  padding: const EdgeInsets.only(right: 8),
                                  child: TodoThumbnail(
                                    source: image.thumbnail,
                                    onTap: _busy
                                        ? null
                                        : () => _preview(todo, image),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ],
                      const SizedBox(height: 4),
                      Wrap(
                        spacing: 8,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          TodoStatusBadge(status: todo.status),
                          Text(
                            todoProjectName(projects, todo.projectPath),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(color: eco.textMuted),
                          ),
                          if (composedAt != null)
                            Tooltip(
                              message:
                                  '${l.conversationTodoHistory}: $composedAt',
                              child: Text(
                                DateFormat('MM/dd HH:mm').format(composedAt),
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(color: eco.textMuted),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Divider(
                        height: 1,
                        color: eco.textMuted.withValues(alpha: .15),
                      ),
                      Wrap(
                        alignment: WrapAlignment.spaceBetween,
                        children: [
                          TextButton.icon(
                            style: TextButton.styleFrom(
                              padding: EdgeInsets.zero,
                            ),
                            onPressed: _busy ? null : () => _compose(todo),
                            icon: const Icon(
                              Icons.chat_bubble_outline_rounded,
                              size: 17,
                            ),
                            label: Text(l.todosCompose),
                          ),
                          if (todo.handoffs.isNotEmpty)
                            TextButton.icon(
                              style: TextButton.styleFrom(
                                padding: EdgeInsets.zero,
                              ),
                              onPressed: _busy ? null : () => _history(todo),
                              icon: const Icon(Icons.history, size: 17),
                              label: Text(l.conversationTodoHistory),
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
    );
  }
}

class _EmptyTodos extends StatelessWidget {
  const _EmptyTodos({required this.title, required this.message});
  final String title;
  final String message;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 48),
    child: Column(
      children: [
        Container(
          padding: const EdgeInsets.all(22),
          decoration: BoxDecoration(
            color: ecoColors(context).accent.withValues(alpha: .08),
            borderRadius: BorderRadius.circular(28),
          ),
          child: Icon(
            Icons.checklist_rounded,
            size: 40,
            color: ecoColors(context).accent,
          ),
        ),
        const SizedBox(height: 24),
        Text(
          title,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.titleLarge,
        ),
        const SizedBox(height: 12),
        Text(
          message,
          textAlign: TextAlign.center,
          style: TextStyle(color: ecoColors(context).textMuted, height: 1.6),
        ),
      ],
    ),
  );
}

class _ConversationPicker extends StatefulWidget {
  const _ConversationPicker({required this.threads});
  final List<ThreadSummary> threads;
  @override
  State<_ConversationPicker> createState() => _ConversationPickerState();
}

class _ConversationPickerState extends State<_ConversationPicker> {
  String _query = '';
  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final threads =
        widget.threads
            .where(
              (t) => '${t.title} ${t.prompt}'.toLowerCase().contains(
                _query.toLowerCase(),
              ),
            )
            .toList()
          ..sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          0,
          20,
          MediaQuery.viewInsetsOf(context).bottom + 16,
        ),
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * .65,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                l.todosCompose,
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Text(
                l.todosComposeHint,
                style: TextStyle(color: ecoColors(context).textMuted),
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: () => Navigator.pop(context, 'new'),
                icon: const Icon(Icons.add),
                label: Text(l.todosNewConversation),
              ),
              const SizedBox(height: 12),
              TextField(
                decoration: InputDecoration(
                  hintText: l.todosSearchThreads,
                  prefixIcon: const Icon(Icons.search),
                ),
                onChanged: (value) => setState(() => _query = value),
              ),
              const SizedBox(height: 8),
              Expanded(
                child: ListView(
                  children: [
                    for (final thread in threads)
                      ListTile(
                        leading: const Icon(Icons.chat_bubble_outline_rounded),
                        title: Text(
                          thread.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                        onTap: () => Navigator.pop(context, thread.id),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
