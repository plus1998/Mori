import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/locale/app_error_localizations.dart';
import '../../core/models/multi_agents_models.dart';
import '../../core/models/project_models.dart';
import '../../core/models/eco_types.dart';
import '../../core/providers/app_providers.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/adaptive_nav_bar.dart';
import '../../core/widgets/adaptive_toolbar_icon.dart';
import '../projects/project_list_widgets.dart';
import '../projects/project_menu_sheets.dart';
import '../projects/project_providers.dart';
import '../scheduling/schedule_editor.dart';
import 'thread_menu_sheets.dart';
import 'thread_attention_sheet.dart';
import 'thread_providers.dart';
import 'thread_search_sheet.dart';
import '../scheduling/scheduling_screen.dart';
import 'thread_session_app_bar.dart';
import 'session_content_boot_loading.dart';

class ThreadsScreen extends ConsumerStatefulWidget {
  const ThreadsScreen({super.key});

  @override
  ConsumerState<ThreadsScreen> createState() => _ThreadsScreenState();
}

class _ThreadsScreenState extends ConsumerState<ThreadsScreen> {
  bool _attentionSheetOpen = false;
  bool _newThreadOpening = false;
  bool _searchOpening = false;

  @override
  Widget build(BuildContext context) {
    final projectsAsync = ref.watch(displayProjectsProvider);
    final pinnedPaths = ref.watch(pinnedProjectPathsProvider);
    final pinnedThreadIds = ref.watch(pinnedThreadIdsProvider).toSet();
    final threadsByProject = ref.watch(threadsByProjectProvider);
    final multiAgentsSnapshot =
        ref.watch(multiAgentsSnapshotProvider).valueOrNull ??
        MultiAgentsSnapshot.empty;
    final threadPageMetadata = ref.watch(threadListPageMetadataProvider);
    final attention = ref.watch(threadAttentionProvider);
    final attentionItems =
        attention.valueOrNull ?? const <ThreadAttentionItem>[];
    ref.watch(collapsedProjectPathsProvider);
    final collapsedNotifier = ref.read(collapsedProjectPathsProvider.notifier);

    // A failed background sync should leave the existing list usable.
    void reportSyncError(
      AsyncValue<Object?>? previous,
      AsyncValue<Object?> next,
    ) {
      if (!next.hasValue ||
          !next.hasError ||
          next.isLoading ||
          previous?.error == next.error ||
          !projectsAsync.hasValue ||
          ModalRoute.of(context)?.isCurrent != true) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(localizedAppError(next.error!, context.l10n))),
      );
    }

    ref.listen(threadListProvider, reportSyncError);
    ref.listen(projectWorkspaceContextProvider, reportSyncError);
    ref.listen(displayProjectsProvider, (previous, next) {
      next.whenData(collapsedNotifier.applyProjectDefaults);
    });
    projectsAsync.whenData(collapsedNotifier.applyProjectDefaults);

    final frostCanvas = ecoColors(context).bgMain;
    final projectsBooting = projectsAsync.isLoading && !projectsAsync.hasValue;

    // Keep an exit available while the selected PC is still connecting.
    if (projectsBooting) {
      final hint = directErrorMessage(
        ref.watch(connectionStatusProvider).valueOrNull?.lastError,
        context.l10n,
      );
      return Scaffold(
        body: Stack(
          fit: StackFit.expand,
          children: [
            SessionContentBootLoading(
              semanticLabel: context.l10n.commonLoading,
              continueFromLaunchSplash: false,
            ),
            Align(
              alignment: Alignment.bottomCenter,
              child: SafeArea(
                minimum: const EdgeInsets.all(16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (hint != null) Text(hint, textAlign: TextAlign.center),
                    TextButton.icon(
                      onPressed: () => context.go('/connect'),
                      icon: const Icon(EcoIcons.desktop),
                      label: Text(context.l10n.toolbarSwitchPc),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      );
    }

    return Scaffold(
      backgroundColor: Colors.transparent,
      extendBodyBehindAppBar: true,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        forceMaterialTransparency: true,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        leadingWidth: 64,
        leading: Padding(
          padding: const EdgeInsets.only(left: 12),
          child: AdaptiveToolbarIcon(
            tooltip: context.l10n.toolbarOpenProject,
            icon: EcoIcons.folderOpen,
            size: sessionToolbarButtonSize,
            onPressed: () => showOpenProjectSheet(context: context, ref: ref),
          ),
        ),
        title: const _ThreadsConnectionTitle(),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 12),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AdaptiveToolbarIcon(
                  tooltip: context.l10n.schedulingTitle,
                  icon: EcoIcons.schedule,
                  size: sessionToolbarButtonSize,
                  onPressed: () => showSchedulingScreen(context),
                ),
                const SizedBox(width: sessionToolbarButtonGap),
                AdaptiveToolbarIcon(
                  tooltip: context.l10n.toolbarSearch,
                  icon: EcoIcons.search,
                  size: sessionToolbarButtonSize,
                  onPressed: _searchOpening
                      ? null
                      : () => _openSearch(context, ref),
                ),
                const SizedBox(width: sessionToolbarButtonGap),
                _ThreadAttentionButton(
                  count: attentionItems.length,
                  loading: attention.isLoading || projectsAsync.isLoading,
                  onPressed: _attentionSheetOpen
                      ? null
                      : () => _openAttention(context),
                ),
              ],
            ),
          ),
        ],
      ),
      // Body MediaQuery.padding.top is inflated to clear the AppBar — must measure
      // under [Scaffold], not from [State.context] (parent of this Scaffold).
      body: Builder(
        builder: (bodyContext) {
          final listTopPad = sessionAppBarChromeHeight(bodyContext);
          final listBottomPad = adaptiveNavOverlayInset(bodyContext);
          return Stack(
            fit: StackFit.expand,
            children: [
              projectsAsync.when(
                data: (projects) {
                  if (projects.isEmpty) {
                    return const SafeArea(child: ProjectListEmptyState());
                  }
                  return RefreshIndicator(
                    // Align pull-to-refresh with content under the frosted AppBar.
                    edgeOffset: listTopPad,
                    onRefresh: () => refreshProjectsAndThreads(ref),
                    child: ListView.builder(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: EdgeInsets.only(
                        top: listTopPad,
                        bottom: listBottomPad,
                      ),
                      itemCount: projects.length,
                      findChildIndexCallback: (key) {
                        final index = projects.indexWhere(
                          (project) => ValueKey(project.path) == key,
                        );
                        return index < 0 ? null : index;
                      },
                      itemBuilder: (context, index) {
                        final project = projects[index];
                        final threads =
                            threadsByProject[normalizeProjectPath(
                              project.path,
                            )] ??
                            const [];
                        final pageMetadata = threadPageMetadata.entries
                            .where(
                              (entry) =>
                                  normalizeProjectPath(entry.key) ==
                                  normalizeProjectPath(project.path),
                            )
                            .firstOrNull
                            ?.value;
                        final isCollapsed = collapsedNotifier
                            .isProjectCollapsed(project);

                        final isPinned =
                            !project.isHome &&
                            pinnedPaths.any(
                              (path) =>
                                  normalizeProjectPath(path) ==
                                  normalizeProjectPath(project.path),
                            );

                        return ProjectSectionCard(
                          key: ValueKey(project.path),
                          project: project,
                          threads: threads,
                          multiAgentsSnapshot: multiAgentsSnapshot,
                          hasMoreThreads: pageMetadata?.hasMore ?? false,
                          totalThreadCount:
                              pageMetadata?.totalCount ?? threads.length,
                          onLoadMoreThreads: () => ref
                              .read(threadListProvider.notifier)
                              .loadMore(project.path),
                          isCollapsed: isCollapsed,
                          isPinned: isPinned,
                          pinnedThreadIds: pinnedThreadIds,
                          onHeaderTap: () =>
                              _onProjectHeaderTap(ref, project: project),
                          onHeaderLongPress: project.isHome
                              ? null
                              : () => showProjectActionSheet(
                                  context: context,
                                  ref: ref,
                                  project: project,
                                ),
                          onNewThread: () =>
                              _openNewThread(context, ref, project.path),
                          onThreadTap: (thread) =>
                              context.push('/threads/${thread.id}'),
                          onThreadLongPress: (thread) => showThreadActionSheet(
                            context: context,
                            ref: ref,
                            thread: thread,
                          ),
                        );
                      },
                    ),
                  );
                },
                loading: () => SessionContentBootLoading(
                  semanticLabel: context.l10n.commonLoading,
                  continueFromLaunchSplash: false,
                ),
                error: (error, _) => SafeArea(
                  child: ProjectListErrorState(
                    error: error,
                    onRetry: () => refreshProjectsAndThreads(ref),
                  ),
                ),
              ),
              SessionTopFrostOverlay(canvasColor: frostCanvas),
            ],
          );
        },
      ),
    );
  }

  Future<void> _openNewThread(
    BuildContext context,
    WidgetRef ref,
    String projectPath,
  ) async {
    if (_newThreadOpening) return;
    _newThreadOpening = true;
    try {
      await ref.read(selectedProjectPathProvider.notifier).select(projectPath);
      if (context.mounted) context.push('/threads/new');
    } finally {
      _newThreadOpening = false;
    }
  }

  Future<void> _openSearch(BuildContext context, WidgetRef ref) async {
    if (_searchOpening) return;
    setState(() => _searchOpening = true);
    try {
      // Open the sheet immediately; the thread list loads inside it so the
      // tap always gets a visible response instead of waiting on the RPC.
      final projects =
          ref.read(displayProjectsProvider).valueOrNull ?? const [];
      final initialThreads =
          ref.read(threadListProvider).valueOrNull ?? const [];
      final selection = await showThreadSearchSheet(
        context: context,
        projects: projects,
        initialThreads: initialThreads,
        loadThreads: () =>
            ref.read(threadListProvider.notifier).listAllForSearch(),
        loadSchedules: () async {
          final rpc = ref.read(desktopRpcProvider);
          if (rpc == null) throw StateError('Desktop is not connected');
          return (await rpc.listSchedules()).schedules;
        },
        loadProjectTerms: () async {
          final rpc = ref.read(desktopRpcProvider);
          if (rpc == null) throw StateError('Desktop is not connected');
          final terms = <String, List<String>>{};
          for (var start = 0; start < projects.length; start += 1000) {
            terms.addAll(
              await rpc.projectSearchTerms(
                projects
                    .skip(start)
                    .take(1000)
                    .map((p) => {'path': p.path, 'name': p.name})
                    .toList(),
              ),
            );
          }
          return terms;
        },
      );
      if (selection == null || !context.mounted) return;

      if (selection.schedule != null) {
        await showScheduleEditor(context, definition: selection.schedule!);
        return;
      }
      final thread = selection.thread;
      if (thread != null) {
        context.push('/threads/${thread.id}');
        return;
      }

      final project = selection.project;
      if (project == null) return;
      await openProjectPath(ref, project.path);
    } catch (error) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(localizedAppError(error, context.l10n))),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _searchOpening = false);
      }
    }
  }

  Future<void> _openAttention(BuildContext context) async {
    if (_attentionSheetOpen) return;
    setState(() => _attentionSheetOpen = true);
    try {
      ref.invalidate(threadAttentionProvider);
      final item = await showThreadAttentionSheet(context: context);
      if (item != null && context.mounted) {
        await context.push('/threads/${item.threadId}');
        if (mounted) ref.invalidate(threadAttentionProvider);
      }
    } finally {
      if (mounted) {
        setState(() => _attentionSheetOpen = false);
      }
    }
  }

  Future<void> _onProjectHeaderTap(
    WidgetRef ref, {
    required EcoProject project,
  }) async {
    await ref.read(collapsedProjectPathsProvider.notifier).toggle(project.path);
    await ref.read(selectedProjectPathProvider.notifier).select(project.path);
  }
}

class _ThreadAttentionButton extends StatelessWidget {
  const _ThreadAttentionButton({
    required this.count,
    required this.loading,
    required this.onPressed,
  });

  final int count;
  final bool loading;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    if (loading) {
      return SizedBox.square(
        dimension: sessionToolbarButtonSize,
        child: Center(
          child: SizedBox.square(
            dimension: 16,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: ecoColors(context).accent,
            ),
          ),
        ),
      );
    }

    return Stack(
      clipBehavior: Clip.none,
      children: [
        AdaptiveToolbarIcon(
          tooltip: context.l10n.threadAttentionTitle,
          icon: EcoIcons.notifications,
          size: sessionToolbarButtonSize,
          onPressed: onPressed,
        ),
        if (count > 0)
          Positioned(
            top: 4,
            right: 4,
            child: Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(
                color: ecoColors(context).danger,
                shape: BoxShape.circle,
                border: Border.all(
                  color: ecoColors(context).bgMain,
                  width: 1.5,
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _ThreadsConnectionTitle extends ConsumerWidget {
  const _ThreadsConnectionTitle();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final desktopId = ref.watch(selectedDesktopIdProvider);
    final title = Text(
      context.l10n.threadsTitle,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
    );
    if (desktopId == null) return title;
    final direct =
        desktopId == ref.watch(ecoCenterClientProvider).directDesktopId;
    final online =
        ref.watch(connectionStatusProvider).valueOrNull?.state ==
        EcoConnectionState.connected;
    final colors = ecoColors(context);
    return FittedBox(
      fit: BoxFit.scaleDown,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          title,
          const SizedBox(height: 2),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 6,
                height: 6,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: online ? colors.success : colors.textMuted,
                ),
              ),
              const SizedBox(width: 5),
              Text(
                direct ? 'Tailscale' : 'Supabase',
                style: TextStyle(
                  fontSize: 12,
                  height: 1.15,
                  fontWeight: FontWeight.w500,
                  color: colors.textSecondary,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
