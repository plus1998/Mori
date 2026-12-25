import 'package:eco_mobile/core/models/multi_agents_models.dart';
import 'package:eco_mobile/core/models/plan_execution.dart';
import 'package:eco_mobile/core/models/project_models.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/approvals/plan_approval_panel.dart';
import 'package:eco_mobile/features/projects/project_list_widgets.dart';
import 'package:eco_mobile/features/threads/multi_agents_floating_canvas.dart';
import 'package:eco_mobile/features/threads/multi_agents_ui.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('ACP members distinguish Antigravity from Grok', () {
    final member = MultiAgentsMember.fromJson({
      'coreKind': 'acp',
      'runtimeConfig': {'antigravityModelId': 'gemini-test'},
    });
    expect(member.harnessLabel, 'Antigravity · ACP');
    expect(member.antigravityModelId, 'gemini-test');
    expect(
      MultiAgentsMember.fromJson({'coreKind': 'acp'}).harnessLabel,
      'Grok · ACP',
    );
  });

  final parentThread = ThreadSummary.fromJson({
    'id': 'thr_parent',
    'title': 'Implement mobile Multi-Agents',
    'prompt': 'Build mobile Multi-Agents',
    'workspacePath': '/repo',
    'status': 'running',
    'createdAt': '2026-12-01T00:00:00.000Z',
    'updatedAt': '2026-12-01T00:01:00.000Z',
  });
  final child1 = ThreadSummary.fromJson({
    'id': 'thr_child_1',
    'title': 'Wire RPC snapshot',
    'prompt': 'Task T1',
    'workspacePath': '/repo',
    'status': 'completed',
    'createdAt': '2026-12-01T00:01:00.000Z',
    'updatedAt': '2026-12-01T00:02:00.000Z',
  });
  final child2 = ThreadSummary.fromJson({
    'id': 'thr_child_2',
    'title': 'Build flow bottom sheet',
    'prompt': 'Task T2',
    'workspacePath': '/repo',
    'status': 'failed',
    'createdAt': '2026-12-01T00:01:30.000Z',
    'updatedAt': '2026-12-01T00:02:30.000Z',
  });

  final snapshot = MultiAgentsSnapshot.fromJson({
    'configs': [
      {
        'id': 'cfg_team',
        'name': 'Fullstack Team',
        'mode': 'sessions',
        'maxConcurrency': 3,
        'agentKeys': [],
        'members': [
          {
            'id': 'm1',
            'name': 'Protocol Dev',
            'responsibility': 'RPC layer',
            'coreKind': 'codex',
            'runtimeConfig': {
              'orchestrationSelection': {
                'mainModel': {
                  'providerId': 'openai',
                  'modelId': 'gpt-5.6-sol',
                },
              },
            },
          },
          {
            'id': 'm2',
            'name': 'Flutter Dev',
            'responsibility': 'Mobile UI',
            'coreKind': 'claude',
            'runtimeConfig': {
              'orchestrationSelection': {
                'mainModel': {
                  'providerId': 'anthropic',
                  'modelId': 'claude-sonnet-4.6',
                },
              },
            },
          },
        ],
      },
    ],
    'runs': [
      {
        'id': 'run_1',
        'sourceThreadId': 'thr_parent',
        'workspacePath': '/repo',
        'status': 'running',
        'revision': 2,
        'createdAt': '2026-12-01T00:01:00.000Z',
        'plan': {'version': 2},
        'config': {
          'id': 'cfg_team',
          'name': 'Fullstack Team',
          'mode': 'sessions',
          'maxConcurrency': 3,
          'agentKeys': [],
          'members': [
            {
              'id': 'm1',
              'name': 'Protocol Dev',
              'responsibility': 'RPC layer',
              'coreKind': 'codex',
              'runtimeConfig': {},
            },
            {
              'id': 'm2',
              'name': 'Flutter Dev',
              'responsibility': 'Mobile UI',
              'coreKind': 'claude',
              'runtimeConfig': {},
            },
          ],
        },
        'tasks': [
          {
            'id': 'T1',
            'memberId': 'm1',
            'title': 'Wire RPC snapshot',
            'instructions': 'Implement getMultiAgentsSnapshot',
            'scope': ['apps/mobile/lib/core/network/desktop_rpc.dart'],
            'dependsOn': [],
            'acceptance': 'RPC tests pass',
            'status': 'succeeded',
            'attempt': 1,
            'threadId': 'thr_child_1',
            'resultCommit': 'abc123',
            'integratedCommit': 'abc123',
            'result': 'All RPC methods wired and tested.',
          },
          {
            'id': 'T2',
            'memberId': 'm2',
            'title': 'Build flow bottom sheet',
            'instructions': 'Build bottom sheet and banners',
            'scope': ['apps/mobile/lib/features/threads/multi_agents_ui.dart'],
            'dependsOn': ['T1'],
            'acceptance': 'Widget tests pass',
            'status': 'failed',
            'attempt': 2,
            'threadId': 'thr_child_2',
            'error': 'RenderFlex overflow on small viewport',
          },
        ],
      },
    ],
    'groups': [
      {
        'source': {
          'id': 'thr_parent',
          'title': 'Implement mobile Multi-Agents',
          'prompt': 'Build mobile Multi-Agents',
          'workspacePath': '/repo',
          'status': 'running',
          'createdAt': '2026-12-01T00:00:00.000Z',
          'updatedAt': '2026-12-01T00:01:00.000Z',
        },
        'children': [
          {
            'id': 'thr_child_1',
            'title': 'Wire RPC snapshot',
            'prompt': 'Task T1',
            'workspacePath': '/repo',
            'status': 'completed',
            'createdAt': '2026-12-01T00:01:00.000Z',
            'updatedAt': '2026-12-01T00:02:00.000Z',
          },
          {
            'id': 'thr_child_2',
            'title': 'Build flow bottom sheet',
            'prompt': 'Task T2',
            'workspacePath': '/repo',
            'status': 'failed',
            'createdAt': '2026-12-01T00:01:30.000Z',
            'updatedAt': '2026-12-01T00:02:30.000Z',
          },
        ],
      },
    ],
  });

  test('groupProjectThreads nests children under root and expands on demand', () {
    final collapsed = groupProjectThreads(
      visible: [child2, parentThread, child1],
      all: [parentThread, child1, child2],
      snapshot: snapshot,
      expandedGroupIds: const {},
    );
    expect(collapsed, hasLength(1));
    expect(collapsed.single.thread.id, 'thr_parent');
    expect(collapsed.single.childCount, 2);
    expect(collapsed.single.multiRun?.id, 'run_1');

    final expanded = groupProjectThreads(
      visible: [parentThread, child1, child2],
      all: [parentThread, child1, child2],
      snapshot: snapshot,
      expandedGroupIds: const {'thr_parent'},
    );
    expect(expanded.map((row) => (row.thread.id, row.depth)).toList(), [
      ('thr_parent', 0),
      ('thr_child_1', 1),
      ('thr_child_2', 1),
    ]);
    expect(expanded[1].memberName, 'Protocol Dev');
    expect(expanded[2].memberName, 'Flutter Dev');
    expect(expanded[2].isLastChild, isTrue);
  });

  test('parseMultiAgentsTaskPrompt parses member dispatch envelope', () {
    const prompt =
        '你是 Multi-Agents 成员 Flutter Dev，职责：负责移动端 UI。仅执行主代理派发的任务，不向其他成员派发任务，不调用主代理的管理工具。\n'
        '<user_request>\n实现 Multi-Agents\n</user_request>\n'
        '用户补充要求：保持紧凑\n'
        '任务 T2：Build flow bottom sheet\n'
        '详细指令内容\n'
        '范围：["apps/mobile/lib/features/threads/multi_agents_ui.dart"]\n'
        '验收标准：单测通过\n'
        '依赖结果：["T1"]\n'
        '在当前隔离工作树执行。不要切换或重置分支，不要操作其他成员或主会话的目录。完成后调用 mori_context.multi_agents_report，result 包含变更、测试证据和未解决事项，然后结束本轮。宿主会回收实际运行状态，主代理统一验收。';

    final parsed = parseMultiAgentsTaskPrompt(prompt);
    expect(parsed, isNotNull);
    expect(parsed!.memberName, 'Flutter Dev');
    expect(parsed.taskId, 'T2');
    expect(parsed.title, 'Build flow bottom sheet');
    expect(parseMultiAgentsTaskPrompt('Regular user message'), isNull);
  });

  test('PlanExecutionTarget.multiAgents serializes expected wire payload', () {
    const target = PlanExecutionTarget.multiAgents(
      'cfg_team',
      additionalMessage: '  Focus on narrow screens  ',
    );
    expect(target.toJson(), {
      'kind': 'multi_agents',
      'configId': 'cfg_team',
      'additionalMessage': 'Focus on narrow screens',
    });
  });

  testWidgets(
    'ProjectSectionCard expands and collapses Multi-Agents children via pill',
    (tester) async {
      final tappedThreads = <String>[];
      await tester.pumpWidget(
        _TestHost(
          child: ListView(
            children: [
              ProjectSectionCard(
                project: const EcoProject(
                  path: '/repo',
                  name: 'eco-coding',
                  isHome: false,
                ),
                threads: [parentThread, child1, child2],
                multiAgentsSnapshot: snapshot,
                hasMoreThreads: false,
                totalThreadCount: 3,
                onLoadMoreThreads: () async {},
                isCollapsed: false,
                isPinned: false,
                pinnedThreadIds: const {},
                onHeaderTap: () {},
                onNewThread: () {},
                onThreadTap: (thread) => tappedThreads.add(thread.id),
              ),
            ],
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.text('Implement mobile Multi-Agents'), findsOneWidget);
      expect(find.text('1/2 · Running · Needs attention'), findsOneWidget);
      expect(find.text('Wire RPC snapshot'), findsNothing);

      // Tapping the toggle pill expands children without opening parent thread.
      await tester.tap(find.byKey(const ValueKey('ma-group-toggle-thr_parent')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(tappedThreads, isEmpty);
      expect(find.text('Wire RPC snapshot'), findsOneWidget);
      expect(find.text('Build flow bottom sheet'), findsOneWidget);
      expect(find.text('Protocol Dev'), findsOneWidget);
      expect(find.text('Flutter Dev'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('ma-child-thread-thr_child_2')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(tappedThreads, ['thr_child_2']);

      // Tapping the toggle pill again collapses children.
      await tester.tap(find.byKey(const ValueKey('ma-group-toggle-thr_parent')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Wire RPC snapshot'), findsNothing);
    },
  );

  testWidgets(
    'MultiAgents parent banner opens flow sheet, controls run, and navigates to member',
    (tester) async {
      final rpc = _FakeMultiAgentsRpc(snapshot);
      final navigated = <String>[];
      await tester.pumpWidget(
        _TestHost(
          overrides: [
            desktopRpcProvider.overrideWithValue(rpc),
            multiAgentsSnapshotProvider.overrideWith((ref) async => snapshot),
          ],
          child: Builder(
            builder: (context) => MultiAgentsSessionBanner(
              threadId: 'thr_parent',
              snapshot: snapshot,
              onOpenFlowSheet: (sourceId, {initialRunId}) {
                showMultiAgentsFlowSheet(
                  context,
                  sourceThreadId: sourceId,
                  currentThreadId: 'thr_parent',
                  initialRunId: initialRunId,
                  onNavigateThread: (targetId) async =>
                      navigated.add(targetId),
                );
              },
              onNavigateThread: (targetId) async => navigated.add(targetId),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Fullstack Team'), findsOneWidget);
      expect(find.text('1/2 · Needs attention'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('multi-agents-parent-banner')));
      await tester.pumpAndSettle();

      expect(find.text('Multi-Agents workflow'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('multi-agents-workflow-canvas')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('ma-canvas-task-T1')), findsOneWidget);
      expect(find.byKey(const ValueKey('ma-canvas-task-T2')), findsOneWidget);
      expect(find.byKey(const ValueKey('ma-task-card-T1')), findsOneWidget);

      // Filter to issues only.
      await tester.tap(find.text('Issues (1)'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('ma-task-card-T1')), findsNothing);
      expect(find.byKey(const ValueKey('ma-task-card-T2')), findsOneWidget);
      expect(
        find.text('RenderFlex overflow on small viewport'),
        findsOneWidget,
      );

      // Pause dispatch calls RPC.
      await tester.tap(find.byKey(const ValueKey('ma-control-pause')));
      await tester.pumpAndSettle();
      expect(rpc.controlCalls, [('run_1', 'pause')]);

      // Jump to member session.
      await tester.tap(find.byKey(const ValueKey('ma-jump-T2')));
      await tester.pumpAndSettle();
      expect(navigated, ['thr_child_2']);
    },
  );

  testWidgets(
    'Child session strip jumps back to parent and opens team sheet',
    (tester) async {
      final navigated = <String>[];
      String? openedSource;
      await tester.pumpWidget(
        _TestHost(
          child: MultiAgentsSessionBanner(
            threadId: 'thr_child_2',
            snapshot: snapshot,
            onOpenFlowSheet: (sourceId, {initialRunId}) =>
                openedSource = sourceId,
            onNavigateThread: (targetId) async => navigated.add(targetId),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.text('Main session · Implement mobile Multi-Agents'),
        findsOneWidget,
      );
      expect(find.text('Members 2/2'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('multi-agents-back-parent')));
      await tester.pumpAndSettle();
      expect(navigated, ['thr_parent']);

      await tester.tap(find.byKey(const ValueKey('multi-agents-open-team')));
      await tester.pumpAndSettle();
      expect(openedSource, 'thr_parent');
    },
  );

  testWidgets('MultiAgentsTaskPromptCard collapses and expands full prompt', (
    tester,
  ) async {
    await tester.pumpWidget(
      const _TestHost(
        child: MultiAgentsTaskPromptCard(
          task: MultiAgentsTaskPromptDisplay(
            memberName: 'Flutter Dev',
            taskId: 'T2',
            title: 'Build flow bottom sheet',
          ),
          prompt: 'FULL DISPATCH BODY LINE',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Build flow bottom sheet'), findsOneWidget);
    expect(find.text('FULL DISPATCH BODY LINE'), findsNothing);

    await tester.tap(find.text('Show full dispatch instructions'));
    await tester.pumpAndSettle();
    expect(find.text('FULL DISPATCH BODY LINE'), findsOneWidget);

    await tester.tap(find.text('Hide full dispatch instructions'));
    await tester.pumpAndSettle();
    expect(find.text('FULL DISPATCH BODY LINE'), findsNothing);
  });

  testWidgets('PlanApprovalPanel launches Multi-Agents config picker', (
    tester,
  ) async {
    PlanExecutionTarget? pickedTarget;
    await tester.pumpWidget(
      _TestHost(
        child: Align(
          alignment: Alignment.bottomCenter,
          child: PlanApprovalPanel(
            plan: const ThreadPendingPlan(
              threadId: 'thr_parent',
              userPrompt: 'Build mobile Multi-Agents',
              analysis: '',
              plan: '1. Implement Multi-Agents',
              workspacePath: '/repo',
              worktreePath: '/repo',
            ),
            busy: false,
            onApprove: () async {},
            onDismiss: () async {},
            multiAgentsConfigs: snapshot.configs,
            onApproveWithMultiAgents: (target) async => pickedTarget = target,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('plan-approval-multi-agents')));
    await tester.pumpAndSettle();
    expect(find.text('Choose Multi-Agents team'), findsOneWidget);
    expect(find.text('Fullstack Team'), findsOneWidget);

    await tester.enterText(
      find.byKey(const Key('plan-execution-multi-agents-message')),
      'Keep layout compact',
    );
    await tester.tap(find.byKey(const ValueKey('plan-execution-ma-cfg_team')));
    await tester.pumpAndSettle();

    expect(pickedTarget?.kind, 'multi_agents');
    expect(pickedTarget?.configId, 'cfg_team');
    expect(pickedTarget?.additionalMessage, 'Keep layout compact');
  });

  test('MultiAgentsTask displayStatusForRun and summarizeTasks mirror desktop', () {
    final run = MultiAgentsRun.fromJson({
      'id': 'run_sum',
      'sourceThreadId': 'thr_parent',
      'workspacePath': '/repo',
      'status': 'running',
      'revision': 3,
      'createdAt': '2026-12-01T00:01:00.000Z',
      'config': {
        'id': 'cfg_team',
        'name': 'Team',
        'mode': 'sessions',
        'maxConcurrency': 2,
        'agentKeys': [],
        'members': [],
      },
      'stop': {
        'includeSource': false,
        'requestsIssued': false,
        'failures': [
          {'threadId': 'thr_x', 'message': 'Stop timed out'},
        ],
      },
      'tasks': [
        {
          'id': 'T0',
          'memberId': 'm1',
          'title': 'Old cancelled task',
          'instructions': '',
          'scope': [],
          'dependsOn': [],
          'acceptance': '',
          'status': 'cancelled',
          'attempt': 1,
        },
        {
          'id': 'T1',
          'memberId': 'm1',
          'title': 'Awaiting user plan',
          'instructions': '',
          'scope': [],
          'dependsOn': [],
          'acceptance': '',
          'status': 'running',
          'busyState': 'awaiting_user',
          'branchName': 'ma/t1',
          'attempt': 1,
        },
        {
          'id': 'T2',
          'memberId': 'm2',
          'title': 'Finished task',
          'instructions': '',
          'scope': [],
          'dependsOn': [],
          'acceptance': '',
          'status': 'succeeded',
          'attempt': 1,
        },
      ],
    });

    expect(run.tasks[1].displayStatusForRun(run.status), 'awaiting_plan');
    expect(run.tasks[1].branchName, 'ma/t1');
    expect(run.tasks[2].displayStatusForRun('completed'), 'completed');
    expect(run.stopFailures.single.message, 'Stop timed out');

    final summary = run.summarizeTasks();
    expect(summary.completed, 1);
    expect(summary.total, 2);
    expect(summary.cancelled, 1);
    expect(summary.needsAttention, isTrue);
  });

  testWidgets(
    'MultiAgentsFloatingCanvas expands dot-grid canvas, inspects nodes, controls run, and jumps to session',
    (tester) async {
      final rpc = _FakeMultiAgentsRpc(snapshot);
      final navigated = <String>[];
      String? openedSheetSource;
      await tester.pumpWidget(
        _TestHost(
          overrides: [
            desktopRpcProvider.overrideWithValue(rpc),
            multiAgentsSnapshotProvider.overrideWith((ref) async => snapshot),
          ],
          child: Stack(
            children: [
              MultiAgentsFloatingCanvas(
                threadId: 'thr_parent',
                snapshot: snapshot,
                onNavigateThread: (targetId) async => navigated.add(targetId),
                onOpenFlowSheet: (sourceId, {initialRunId}) =>
                    openedSheetSource = sourceId,
              ),
            ],
          ),
        ),
      );
      await tester.pump();

      // Collapsed pill shows progress ratio and no expanded window.
      expect(
        find.byKey(const ValueKey('multi-agents-floating-pill')),
        findsOneWidget,
      );
      expect(find.text('1/2'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('multi-agents-floating-window')),
        findsNothing,
      );

      // Tapping pill opens the floating workflow canvas window.
      await tester.tap(find.byKey(const ValueKey('multi-agents-floating-pill')));
      await tester.pump();
      expect(
        find.byKey(const ValueKey('multi-agents-floating-window')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('multi-agents-workflow-canvas')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('ma-canvas-hub')), findsOneWidget);
      expect(find.byKey(const ValueKey('ma-canvas-task-T1')), findsOneWidget);
      expect(find.byKey(const ValueKey('ma-canvas-task-T2')), findsOneWidget);
      expect(find.byKey(const ValueKey('ma-canvas-gate')), findsOneWidget);

      // Tapping a task node opens the inline inspector with error & session jump.
      await tester.tap(find.byKey(const ValueKey('ma-canvas-task-T2')));
      await tester.pump();
      expect(
        find.byKey(const ValueKey('multi-agents-canvas-inspector')),
        findsOneWidget,
      );
      expect(
        find.text('RenderFlex overflow on small viewport'),
        findsOneWidget,
      );

      // Pause dispatch from floating canvas footer.
      await tester.tap(find.byKey(const ValueKey('ma-canvas-pause')));
      await tester.pump();
      expect(rpc.controlCalls, [('run_1', 'pause')]);

      // Jump to member session collapses the floating window and navigates.
      await tester.tap(find.byKey(const ValueKey('ma-inspector-open-task-T2')));
      await tester.pump();
      expect(navigated, ['thr_child_2']);
      expect(
        find.byKey(const ValueKey('multi-agents-floating-window')),
        findsNothing,
      );

      // Re-open and tap details button to open full sheet.
      await tester.tap(find.byKey(const ValueKey('multi-agents-floating-pill')));
      await tester.pump();
      await tester.tap(
        find.byKey(const ValueKey('multi-agents-floating-open-sheet')),
      );
      await tester.pump();
      expect(openedSheetSource, 'thr_parent');
    },
  );

  testWidgets(
    'MultiAgentsFloatingCanvas shows quick back-to-parent action in child sessions',
    (tester) async {
      final navigated = <String>[];
      await tester.pumpWidget(
        _TestHost(
          child: Stack(
            children: [
              MultiAgentsFloatingCanvas(
                threadId: 'thr_child_2',
                snapshot: snapshot,
                onNavigateThread: (targetId) async => navigated.add(targetId),
                onOpenFlowSheet: (_, {initialRunId}) {},
              ),
            ],
          ),
        ),
      );
      await tester.pump();

      expect(
        find.byKey(const ValueKey('multi-agents-floating-back-parent')),
        findsOneWidget,
      );
      await tester.tap(
        find.byKey(const ValueKey('multi-agents-floating-back-parent')),
      );
      await tester.pump();
      expect(navigated, ['thr_parent']);
    },
  );
}

class _TestHost extends StatelessWidget {
  const _TestHost({required this.child, this.overrides = const []});

  final Widget child;
  final List<Override> overrides;

  @override
  Widget build(BuildContext context) {
    return ProviderScope(
      overrides: overrides,
      child: MaterialApp(
        locale: const Locale('en'),
        theme: buildEcoDarkTheme(),
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(body: child),
      ),
    );
  }
}

class _FakeMultiAgentsRpc extends DesktopRpc {
  _FakeMultiAgentsRpc(this.snapshot)
    : super(EcoCenterClient(store: CredentialStore()), 'desktop_1');

  final MultiAgentsSnapshot snapshot;
  final controlCalls = <(String, String)>[];

  @override
  Future<MultiAgentsSnapshot> getMultiAgentsSnapshot() async => snapshot;

  @override
  Future<MultiAgentsRun> controlMultiAgentsRun({
    required String id,
    required String action,
  }) async {
    controlCalls.add((id, action));
    return snapshot.runs.first;
  }
}
