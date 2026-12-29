import 'dart:async';
import 'dart:ui' show SemanticsAction;

import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/composer/composer_plus_menu.dart';
import 'package:eco_mobile/core/models/acp_host_ui_features.dart';
import 'package:eco_mobile/core/models/acp_models.dart';
import 'package:eco_mobile/core/models/git_models.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/models/thread_subagent_settings.dart';
import 'package:eco_mobile/core/models/thread_usage_models.dart';
import 'package:eco_mobile/core/models/integration_models.dart';
import 'package:eco_mobile/core/models/mcp_models.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/providers/desktop_bind_ready.dart';
import 'package:eco_mobile/core/theme/eco_icons.dart';
import 'package:eco_mobile/core/widgets/eco_action_sheet.dart';
import 'package:eco_mobile/core/widgets/eco_model_cascade.dart';
import 'package:eco_mobile/features/composer/composer_context_ring.dart';
import 'package:eco_mobile/features/composer/composer_controls.dart';
import 'package:eco_mobile/features/composer/composer_subagent_settings.dart';
import 'package:eco_mobile/features/composer/composer_quota_bars.dart';
import 'package:eco_mobile/features/composer/composer_thinking_slider.dart';
import 'package:eco_mobile/features/composer/composer_toolbar_icon.dart';
import 'package:eco_mobile/features/composer/session_composer.dart';
import 'package:eco_mobile/features/scheduling/schedule_editor.dart';
import 'package:eco_mobile/features/threads/antigravity_quota_page.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  test('composer core options include the Grok ACP runtime', () {
    final acp = composerCoreKindOptions.where(
      (option) => option.value == 'acp',
    );

    expect(acp, hasLength(1));
    expect(acp.single.label, 'Grok');
    expect(acp.single.badge, 'ACP');
  });

  const runtimeConfig = ThreadRuntimeConfig(
    subagentEnabled: {},
    sessionMode: 'agent',
    bashReviewMode: 'always',
    mainAgentModelOverride: MainAgentModelOverride(
      providerId: 'anthropic',
      modelId: 'anthropic/claude-sonnet-4',
    ),
  );
  const billing = ThreadBillingSnapshot(
    plannerTokenCostUsd: 0.2,
    ecoCostUsd: 0.1,
    savedUsd: 0,
    savedPct: 0,
    pricingResolved: true,
    plannerModelLabel: 'gpt-5.5 · OpenAI',
    inputTokens: 100,
    cacheReadTokens: 300,
    cacheCreationTokens: 100,
  );
  const modelProvider = ModelProviderView(
    id: 'provider-1',
    name: 'OpenAI',
    defaultModel: 'gpt-5.6-sol',
    enabled: true,
  );
  const templateModel = OrchestrationModelRef(
    providerId: 'provider-1',
    modelId: 'gpt-5.6-sol',
    thinkingEffort: 'high',
    candidateModelId: 'candidate-sol',
  );
  const altTemplateModel = OrchestrationModelRef(
    providerId: 'provider-1',
    modelId: 'gpt-5.6-fast',
    thinkingEffort: 'medium',
    candidateModelId: 'candidate-fast',
  );
  const resolvedSnapshot = ResolvedOrchestrationSnapshot(
    selection: OrchestrationSelection(
      mainAgentConfigId: 'main-1',
      mainPrompt: BuiltinMainAgentPromptSelection(),
      subagents: NoneSubagentSelection(),
    ),
    mainAgentConfigName: 'Coding',
    mainPromptDisplayName: 'Built in',
    mainAgent: MainAgentConfig(
      agentKey: 'main',
      name: 'Coding',
      systemPromptPreset: 'core_native',
      prompt: '',
      modelRef: templateModel,
      tools: ToolPolicy(),
    ),
    agents: [],
    strategy: OrchestrationStrategy(kind: 'autonomous'),
    resolvedAt: '2026-08-01T00:00:00.000Z',
  );
  const modelRuntimeConfig = ThreadRuntimeConfig(
    resolvedOrchestrationSnapshot: resolvedSnapshot,
    orchestrationSelection: OrchestrationSelection(
      mainAgentConfigId: 'main-1',
      mainPrompt: BuiltinMainAgentPromptSelection(),
      subagents: NoneSubagentSelection(),
    ),
    subagentEnabled: {},
    sessionMode: 'agent',
    bashReviewMode: 'always',
  );
  const modelSettings = ModelSettingsSnapshot(
    mainAgentConfigs: [
      MainAgentConfigResource(
        id: 'main-1',
        name: 'Coding',
        agentKey: 'main',
        modelRef: templateModel,
        tools: ToolPolicy(),
      ),
      MainAgentConfigResource(
        id: 'main-2',
        name: 'Research',
        agentKey: 'main',
        modelRef: altTemplateModel,
        tools: ToolPolicy(),
      ),
    ],
    mainAgentPrompts: [
      MainAgentPromptResource(
        id: 'prompt-1',
        name: 'Strict style',
        mode: 'custom_append',
        prompt: 'Be concise.',
      ),
    ],
    providers: [modelProvider],
  );
  const candidates = [
    CandidateModelView(
      id: 'candidate-sol',
      providerId: 'provider-1',
      modelId: 'gpt-5.6-sol',
      displayName: 'Solution',
      resolvedSupportsReasoning: true,
    ),
    CandidateModelView(
      id: 'candidate-fast',
      providerId: 'provider-1',
      modelId: 'gpt-5.6-fast',
      displayName: 'Fast',
      resolvedSupportsReasoning: true,
    ),
  ];

  testWidgets('composer shows billing beside usage controls and opens sheet', (
    tester,
  ) async {
    await tester.pumpWidget(
      _TestApp(
        child: ComposerRouteSummary(
          runtimeConfig: runtimeConfig,
          threadId: 'thread-1',
          canEdit: true,
          onChanged: (_) {},
          billing: billing,
          threadStatus: 'idle',
          contextSnapshot: const ThreadContextSnapshot(
            occupied: 20,
            limit: 100,
            occupancyPct: 20,
            limitsResolved: true,
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.byType(ComposerContextRing), findsOneWidget);

    await tester.tap(find.byType(ComposerContextRing));
    await tester.pumpAndSettle();

    expect(find.text('Context'), findsWidgets);
    expect(find.text('Billing'), findsWidgets);

    await tester.tap(find.text('Billing').last);
    await tester.pumpAndSettle();

    expect(find.text(r'$0.100'), findsOneWidget);
    expect(find.text('COST COMPARISON'), findsNothing);
    expect(find.text('Estimated at claude-sonnet-4 rates'), findsNothing);
    expect(find.text('gpt-5.5'), findsNothing);
    expect(find.text('Savings'), findsNothing);
    expect(find.text('Cache hit rate'), findsOneWidget);
    expect(find.text('60%'), findsOneWidget);
  });

  testWidgets('composer shows cost comparison only when savings are positive', (
    tester,
  ) async {
    const savedBilling = ThreadBillingSnapshot(
      plannerTokenCostUsd: 0.2,
      ecoCostUsd: 0.1,
      savedUsd: 0.1,
      savedPct: 50,
      pricingResolved: true,
      plannerModelLabel: 'gpt-5.5 · OpenAI',
    );
    await tester.pumpWidget(
      _TestApp(
        child: ComposerRouteSummary(
          runtimeConfig: runtimeConfig,
          threadId: 'thread-1',
          canEdit: true,
          onChanged: (_) {},
          billing: savedBilling,
          threadStatus: 'idle',
          contextSnapshot: const ThreadContextSnapshot(
            occupied: 20,
            limit: 100,
            occupancyPct: 20,
            limitsResolved: true,
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byType(ComposerContextRing));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Billing').last);
    await tester.pumpAndSettle();

    expect(find.text('COST COMPARISON'), findsOneWidget);
    expect(find.text('Estimated at claude-sonnet-4 rates'), findsOneWidget);
    expect(find.text('Savings'), findsOneWidget);
  });

  testWidgets('composer hides context controls without a context snapshot', (
    tester,
  ) async {
    await tester.pumpWidget(
      _TestApp(
        child: ComposerRouteSummary(
          runtimeConfig: runtimeConfig,
          threadId: 'thread-1',
          canEdit: true,
          onChanged: (_) {},
          billing: billing,
        ),
      ),
    );
    await tester.pump();

    expect(find.byType(ComposerContextRing), findsNothing);
  });

  testWidgets(
    'composer hides context ring when host UI features hide both columns',
    (tester) async {
      await tester.pumpWidget(
        _TestApp(
          child: ComposerRouteSummary(
            runtimeConfig: runtimeConfig,
            threadId: 'thread-1',
            canEdit: true,
            onChanged: (_) {},
            billing: billing,
            contextSnapshot: const ThreadContextSnapshot(
              occupied: 20,
              limit: 100,
              occupancyPct: 20,
              limitsResolved: true,
            ),
            hostUiFeatures: const AcpHostUiFeatures(
              contextUsage: 'hide',
              billing: 'hide',
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.byType(ComposerContextRing), findsNothing);
    },
  );

  testWidgets('Antigravity shows its window with no category breakdown', (
    tester,
  ) async {
    await tester.pumpWidget(
      _TestApp(
        child: ComposerRouteSummary(
          runtimeConfig: runtimeConfig,
          threadId: 'agy',
          coreKind: 'acp',
          acpAgentId: 'antigravity',
          canEdit: true,
          onChanged: (_) {},
          contextSnapshot: ThreadContextSnapshot.fromJson({
            'source': 'antigravity',
            'occupied': 10862,
            'limit': 1048576,
            'occupancyPct': 1,
            'limitsResolved': true,
            'segments': [],
          }),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byType(ComposerContextRing));
    await tester.pumpAndSettle();
    expect(find.textContaining('10.9K / 1.0M'), findsOneWidget);
    expect(find.text('Composition'), findsNothing);
  });

  testWidgets('composer toolbar no longer shows orchestration control', (
    tester,
  ) async {
    await tester.pumpWidget(
      _TestApp(
        child: ComposerRouteSummary(
          runtimeConfig: runtimeConfig,
          threadId: 'thread-1',
          canEdit: false,
          onChanged: (_) {},
        ),
      ),
    );
    await tester.pump();

    expect(find.byIcon(EcoIcons.orchestration), findsNothing);
  });

  testWidgets(
    'composer model label sits left of context and switches model and effort',
    (tester) async {
      final changes = <ThreadRuntimeConfigInput>[];
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          candidates: candidates,
          child: ComposerRouteSummary(
            runtimeConfig: modelRuntimeConfig,
            threadId: 'thread-1',
            canEdit: true,
            contextSnapshot: const ThreadContextSnapshot(
              occupied: 20,
              limit: 100,
              occupancyPct: 20,
              limitsResolved: true,
            ),
            onChanged: changes.add,
          ),
        ),
      );
      await tester.pumpAndSettle();

      final modelLabel = find.text('5.6 Sol');
      final effortLabel = find.text('High');
      final contextRing = find.byType(ComposerContextRing);
      expect(modelLabel, findsOneWidget);
      expect(effortLabel, findsOneWidget);
      expect(find.byIcon(EcoIcons.expandDown), findsNothing);
      expect(
        tester.getCenter(modelLabel).dx,
        lessThan(tester.getCenter(effortLabel).dx),
      );
      expect(
        tester.getCenter(modelLabel).dy,
        closeTo(tester.getCenter(effortLabel).dy, 1),
      );
      expect(
        tester.getSize(find.byType(ComposerDirectMainModelControl)).height,
        kComposerToolbarHitSize,
      );
      expect(
        tester.getCenter(modelLabel).dx,
        lessThan(tester.getCenter(contextRing).dx),
      );

      await tester.tap(modelLabel);
      await tester.pumpAndSettle();
      expect(find.text('Model'), findsOneWidget);
      expect(find.text('Reasoning'), findsOneWidget);
      for (final duplicate in [
        'Profile',
        'Main agent',
        'Advanced',
        'Prompt',
        'SubAgents',
        'Aux',
        'Auxiliary model',
        'Approval model',
        'Vision',
        'Vision model',
      ]) {
        expect(find.text(duplicate), findsNothing);
      }
      expect(find.text('High'), findsWidgets);
      expect(find.text('Fast'), findsOneWidget);
      expect(find.text('5.6 Sol'), findsWidgets);

      await tester.tap(find.text('Fast'));
      await tester.pumpAndSettle();
      expect(changes, hasLength(1));
      expect(
        changes.single.orchestrationSelection?.mainModel?.modelId,
        'gpt-5.6-fast',
      );
      expect(changes.single.mainAgentModelOverride, isNull);

      final slider = find.byType(Slider);
      final sliderRect = tester.getRect(slider);
      await tester.tapAt(
        Offset(sliderRect.left + sliderRect.width * 0.2, sliderRect.center.dy),
      );
      await tester.pumpAndSettle();
      expect(changes, hasLength(2));
      expect(
        changes.last.orchestrationSelection?.mainModel?.modelId,
        'gpt-5.6-fast',
      );
      expect(
        changes.last.orchestrationSelection?.mainModel?.thinkingEffort,
        'low',
      );
    },
  );

  testWidgets(
    'new Codex composer keeps the directly selected model and effort',
    (tester) async {
      final changes = <ThreadRuntimeConfigInput>[];
      Widget composer(ThreadRuntimeConfigInput config) => _TestApp(
        modelSettings: modelSettings,
        candidates: candidates,
        overrides: [
          selectedDesktopIdProvider.overrideWith((ref) => 'desktop_1'),
          workflowSettingsProvider.overrideWith((ref) async => null),
        ],
        child: ComposerRouteSummary(
          runtimeConfig: config,
          threadId: '',
          workspacePath: '/repo',
          coreKind: 'codex',
          canEdit: true,
          onChanged: changes.add,
        ),
      );
      await tester.pumpWidget(composer(modelRuntimeConfig));
      await tester.pumpAndSettle();
      await tester.tap(find.text('5.6 Sol'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fast'));
      await tester.pumpAndSettle();
      final sliderRect = tester.getRect(find.byType(Slider));
      await tester.tapAt(
        Offset(sliderRect.left + sliderRect.width * 0.2, sliderRect.center.dy),
      );
      await tester.pumpAndSettle();

      // Reconstruct the composer from the direct runtime selection.
      await tester.pumpWidget(const SizedBox.shrink());
      final restored = changes.last;
      expect(
        restored.orchestrationSelection?.mainModel?.modelId,
        'gpt-5.6-fast',
      );
      expect(restored.orchestrationSelection?.mainModel?.thinkingEffort, 'low');
      await tester.pumpWidget(composer(restored));
      await tester.pumpAndSettle();
      expect(find.text('5.6 Fast'), findsOneWidget);
      expect(find.text('Low'), findsOneWidget);
      expect(find.text('5.6 Sol'), findsNothing);
    },
  );

  for (final newThread in [false, true]) {
    testWidgets('long press transfers text and images for newThread=$newThread', (
      tester,
    ) async {
      final controller = TextEditingController(text: 'Schedule this idea');
      addTearDown(controller.dispose);
      final images = [
        PromptImageAttachment(
          id: 'draft-image',
          mediaType: 'image/png',
          data:
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nGkAAAAASUVORK5CYII=',
        ),
      ];
      var sends = 0;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          overrides: newThread ? _scheduleWorkspaceOverrides() : const [],
          child: StatefulBuilder(
            builder: (context, rebuild) => SessionComposer(
              controller: controller,
              attachments: images,
              runtimeConfig: modelRuntimeConfig,
              threadId: newThread ? '' : 'thread-1',
              workspacePath: '/workspace',
              coreKind: 'claude',
              onScheduledThreadCreated: (_) =>
                  fail('Cancel must not create a thread'),
              isRunning: false,
              hasActivity: true,
              onPickImage: () async => false,
              onRemoveAttachment: (i) => rebuild(() => images.removeAt(i)),
              onSend: () => sends++,
              onStop: () {},
              onRuntimeConfigChanged: (_) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.longPress(find.byIcon(EcoIcons.send));
      await tester.pumpAndSettle();
      expect(find.text('Schedule send'), findsOneWidget);
      expect(find.byType(CloseButton), findsNothing);
      expect(controller.text, 'Schedule this idea');
      expect(images, hasLength(1));
      // Dismissing the menu must not consume the draft.
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      expect(controller.text, 'Schedule this idea');
      expect(images, hasLength(1));
      await tester.longPress(find.byIcon(EcoIcons.send));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Schedule send'));
      await tester.pumpAndSettle();
      expect(
        find.widgetWithText(TextField, 'Schedule this idea'),
        findsOneWidget,
      );
      expect(find.byTooltip('Remove image 1'), findsOneWidget);
      final editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      expect(editor.newThread?.workspacePath, newThread ? '/workspace' : null);
      expect(editor.newThread?.coreKind, newThread ? 'claude' : null);
      expect(editor.threadId, newThread ? startsWith('thr_') : 'thread-1');
      expect(sends, 0);
      expect(controller.text, isEmpty);
      expect(images, isEmpty);
      await tester.tap(find.byType(CloseButton));
      await tester.pumpAndSettle();
      expect(controller.text, isEmpty);
      expect(images, isEmpty);
      expect(sends, 0);
    });
  }

  testWidgets(
    'empty new conversation can long press to compose its first scheduled message',
    (tester) async {
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      var sends = 0;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          overrides: _scheduleWorkspaceOverrides(),
          child: SessionComposer(
            controller: controller,
            attachments: const [],
            runtimeConfig: modelRuntimeConfig,
            threadId: '',
            workspacePath: '/workspace',
            coreKind: 'claude',
            isRunning: false,
            hasActivity: false,
            onPickImage: () async => false,
            onRemoveAttachment: (_) {},
            onSend: () => sends++,
            onStop: () {},
            onRuntimeConfigChanged: (_) {},
            onScheduledThreadCreated: (_) => fail('Not saved'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.send));
      expect(sends, 0);
      await tester.longPress(find.byIcon(EcoIcons.send));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Schedule send'));
      await tester.pumpAndSettle();
      expect(find.byType(ScheduleEditor), findsOneWidget);
      expect(
        tester.widget<ScheduleEditor>(find.byType(ScheduleEditor)).newThread,
        isNotNull,
      );
      expect(sends, 0);
    },
  );

  testWidgets('send tap uses default; long press selects only this message', (
    tester,
  ) async {
    final controller = TextEditingController(text: 'next message');
    addTearDown(controller.dispose);
    var defaultSends = 0;
    final modes = <FollowUpDeliveryMode>[];
    var busy = false;
    late StateSetter rebuild;
    await tester.pumpWidget(
      _TestApp(
        modelSettings: modelSettings,
        child: StatefulBuilder(
          builder: (context, setState) {
            rebuild = setState;
            return SessionComposer(
              controller: controller,
              attachments: const [],
              runtimeConfig: modelRuntimeConfig,
              threadId: 'thread-1',
              isRunning: true,
              followUpMode: true,
              sendBusy: busy,
              hasActivity: true,
              onPickImage: () async => false,
              onRemoveAttachment: (_) {},
              onSend: () => defaultSends++,
              onSendWithMode: modes.add,
              onStop: () {},
              onRuntimeConfigChanged: (_) {},
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    final send = find.byIcon(EcoIcons.send);
    await tester.tap(send);
    expect(defaultSends, 1);

    await tester.longPress(send);
    await tester.pumpAndSettle();
    expect(defaultSends, 1);
    expect(modes, isEmpty);
    await tester.tap(find.text('Queue'));
    await tester.pumpAndSettle();
    expect(modes, [FollowUpDeliveryMode.queue]);

    await tester.longPress(send);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Guide direction'));
    await tester.pumpAndSettle();
    expect(modes, [FollowUpDeliveryMode.queue, FollowUpDeliveryMode.steer]);

    await tester.longPress(send);
    await tester.pumpAndSettle();
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();
    expect(modes, hasLength(2));
    expect(controller.text, 'next message');
    await tester.tap(send);
    expect(defaultSends, 2);

    rebuild(() => busy = true);
    await tester.pump();
    await tester.longPress(find.byType(CircularProgressIndicator).last);
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Queue'), findsNothing);
    expect(defaultSends, 2);
    expect(modes, hasLength(2));
    rebuild(() => busy = false);
    controller.clear();
    await tester.pumpAndSettle();
    expect(find.byIcon(EcoIcons.send), findsNothing);
    expect(
      find.byWidgetPredicate(
        (widget) => widget is Semantics && widget.properties.label == 'Stop',
      ),
      findsOneWidget,
    );
  });

  testWidgets(
    'runtime config switches model and prompt without offering retired agent combinations',
    (tester) async {
      final changes = <ThreadRuntimeConfigInput>[];
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      var config = modelRuntimeConfig;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          candidates: candidates,
          child: StatefulBuilder(
            builder: (context, setState) => Align(
              alignment: Alignment.bottomCenter,
              child: SessionComposer(
                controller: controller,
                attachments: const [],
                runtimeConfig: config,
                threadId: 'thread-1',
                isRunning: false,
                hasActivity: true,
                onPickImage: () async => false,
                onRemoveAttachment: (_) {},
                onSend: () {},
                onStop: () {},
                onRuntimeConfigChanged: (next) {
                  changes.add(next);
                  setState(() => config = next);
                },
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Runtime config'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Main model'));
      await tester.pumpAndSettle();
      expect(find.text('Fast'), findsOneWidget);
      await tester.tap(find.text('Fast'));
      await tester.pumpAndSettle();
      expect(changes, isNotEmpty);
      expect(changes.last.orchestrationSelection?.mainAgentConfigId, '');
      expect(
        changes.last.orchestrationSelection?.mainModel?.modelId,
        'gpt-5.6-fast',
      );
      expect(changes.last.mainAgentModelOverride, isNull);
      await tester.tapAt(const Offset(10, 10));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Prompt'));
      await tester.pumpAndSettle();
      expect(find.text('Strict style'), findsOneWidget);
      await tester.tap(find.text('Strict style'));
      await tester.pumpAndSettle();
      final prompt = changes.last.orchestrationSelection?.mainPrompt;
      expect(prompt, isA<CustomAppendMainAgentPromptSelection>());
      expect(
        (prompt as CustomAppendMainAgentPromptSelection).promptId,
        'prompt-1',
      );

      expect(find.text('SubAgents'), findsNothing);
      expect(find.text('Coding Subagents'), findsNothing);
      expect(changes.last.orchestrationSelection?.subagents.mode, 'none');
    },
  );

  testWidgets(
    'composer route category sheet shows locked skills mcp or subagents',
    (tester) async {
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          candidates: candidates,
          child: Builder(
            builder: (context) {
              return TextButton(
                onPressed: () {
                  showComposerRouteCategorySheet(
                    context: context,
                    runtimeConfig: modelRuntimeConfig,
                    threadId: 'thread-1',
                    canEdit: true,
                    onChanged: (_) {},
                    workspacePath: '',
                    category: ComposerRouteCategory.mcp,
                  );
                },
                child: const Text('Open MCP'),
              );
            },
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.text('Open MCP'));
      await tester.pumpAndSettle();

      expect(find.text('MCP'), findsWidgets);
      expect(find.text('Skills'), findsNothing);
      expect(find.text('SubAgents'), findsNothing);
      expect(find.text('Orchestration'), findsNothing);
      expect(find.text('Profile'), findsNothing);
    },
  );

  testWidgets(
    'Subagents shows cached roles read-only while the desktop is disconnected',
    (tester) async {
      final current = ThreadRuntimeConfig.fromJson({
        ...modelRuntimeConfig.toJson(),
        'subagentEnabled': {'coder': false},
        'resolvedOrchestrationSnapshot': {
          ...resolvedSnapshot.toJson(),
          'agents': [
            {
              'agentKey': 'custom-review',
              'displayName': 'Session A checker',
              'enabled': true,
              'modelRef': {'providerId': 'p1', 'modelId': 'session-a-model'},
            },
            {
              'agentKey': 'old-disabled',
              'displayName': 'Disabled role',
              'enabled': false,
            },
          ],
        },
      });
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: Builder(
            builder: (context) => TextButton(
              onPressed: () => showComposerRouteCategorySheet(
                context: context,
                threadId: 'session-a',
                workspacePath: '',
                runtimeConfig: current,
                canEdit: true,
                onChanged: (_) => fail('No legacy writes'),
                category: ComposerRouteCategory.subagents,
              ),
              child: const Text('Open session roles'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open session roles'));
      await tester.pumpAndSettle();
      expect(find.text('Session A checker'), findsOneWidget);
      expect(find.text('session-a-model'), findsOneWidget);
      expect(find.text('Disabled role'), findsNothing);
      expect(find.text('Coding Subagents'), findsNothing);
      expect(find.byType(Switch), findsNothing);
      expect(
        find.text('Connect to the desktop to change Subagents.'),
        findsOneWidget,
      );
      expect(find.text('Last reported roles (read-only).'), findsOneWidget);
    },
  );

  testWidgets('composer integrations enforce availability and update runtime', (
    tester,
  ) async {
    final changes = <ThreadRuntimeConfigInput>[];
    final rpc = _AntigravityModelRpc(
      ThreadSummary.fromJson({'id': 'thread-1'}),
    );
    await tester.pumpWidget(
      _TestApp(
        overrides: [
          desktopRpcProvider.overrideWithValue(rpc),
          workflowSettingsProvider.overrideWith((ref) async => null),
          mcpSettingsProvider.overrideWith((ref) async => null),
        ],
        integrationAvailability: const IntegrationAvailabilitySnapshot(
          integrations: [
            IntegrationAvailabilityItem(
              id: 'browser',
              enabled: true,
              available: true,
            ),
            IntegrationAvailabilityItem(
              id: 'computerUse',
              enabled: false,
              available: true,
            ),
            IntegrationAvailabilityItem(
              id: 'imageGeneration',
              enabled: true,
              available: false,
              reason: 'API key missing',
            ),
          ],
        ),
        child: Builder(
          builder: (context) => TextButton(
            onPressed: () {
              showComposerRouteCategorySheet(
                context: context,
                runtimeConfig: modelRuntimeConfig,
                threadId: 'thread-1',
                canEdit: true,
                onChanged: changes.add,
                workspacePath: '',
                category: ComposerRouteCategory.integrations,
              );
            },
            child: const Text('Open integrations'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open integrations'));
    await tester.pumpAndSettle();

    expect(find.text('Browser'), findsOneWidget);
    expect(find.text('Computer Use'), findsOneWidget);
    expect(find.text('Creative Drawing'), findsOneWidget);
    expect(find.text('Image creation'), findsNothing);
    final tiles = tester
        .widgetList<EcoSheetSwitchTile>(find.byType(EcoSheetSwitchTile))
        .toList();
    expect(tiles, hasLength(3));
    expect(tiles[0].enabled, isTrue);
    expect(tiles[1].enabled, isTrue);
    expect(tiles[2].enabled, isFalse);

    await tester.tap(
      find.descendant(
        of: find.byType(EcoSheetSwitchTile).first,
        matching: find.byType(Switch),
      ),
    );
    await tester.pumpAndSettle();
    expect(changes.last.integrationsEnabled, const {'browser': true});
    expect(rpc.lastToolToggle, (
      kind: 'integration',
      key: 'browser',
      enabled: true,
    ));
  });

  testWidgets(
    'composer reports integration sync failures instead of an empty list',
    (tester) async {
      await tester.pumpWidget(
        _TestApp(
          integrationAvailabilityError: StateError('command not registered'),
          child: Builder(
            builder: (context) => TextButton(
              onPressed: () {
                showComposerRouteCategorySheet(
                  context: context,
                  runtimeConfig: modelRuntimeConfig,
                  threadId: 'thread-1',
                  canEdit: true,
                  onChanged: (_) {},
                  workspacePath: '',
                  category: ComposerRouteCategory.integrations,
                );
              },
              child: const Text('Open integrations'),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Open integrations'));
      await tester.pumpAndSettle();

      expect(
        find.text('Failed to load integrations from Desktop'),
        findsOneWidget,
      );
      expect(find.text('Retry'), findsOneWidget);
      expect(
        find.text('No integrations are available from Desktop'),
        findsNothing,
      );
    },
  );

  Widget menuComposer(
    TextEditingController controller, {
    ThreadRuntimeConfigInput config = modelRuntimeConfig,
    ValueChanged<ThreadRuntimeConfigInput>? onChanged,
    bool running = false,
    bool followUpMode = false,
    bool sendBusy = false,
    String threadId = 'thread-1',
    String? coreKind,
    String? acpAgentId,
    ComposerSubagentDraftScope? subagentDraft,
    Future<bool> Function()? onPickImage,
    VoidCallback? onSend,
    ValueChanged<String>? onScheduledThreadCreated,
  }) => Align(
    alignment: Alignment.bottomCenter,
    child: SessionComposer(
      controller: controller,
      attachments: const [],
      runtimeConfig: config,
      threadId: threadId,
      workspacePath: '/workspace',
      coreKind: coreKind,
      acpAgentId: acpAgentId,
      subagentDraft: subagentDraft,
      isRunning: running,
      followUpMode: followUpMode,
      sendBusy: sendBusy,
      hasActivity: threadId.isNotEmpty,
      onPickImage: onPickImage ?? () async => false,
      onRemoveAttachment: (_) {},
      onSend: onSend ?? () {},
      onStop: () {},
      onRuntimeConfigChanged: onChanged ?? (_) {},
      onScheduledThreadCreated: onScheduledThreadCreated,
    ),
  );

  testWidgets(
    'image picker restores keyboard and draft caret after returning',
    (tester) async {
      final controller = TextEditingController(text: '继续输入');
      addTearDown(controller.dispose);
      const caret = TextSelection.collapsed(offset: 2);
      controller.selection = caret;
      late Completer<bool> result;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: menuComposer(controller, onPickImage: () => result.future),
        ),
      );
      await tester.pumpAndSettle();
      final focus = tester.widget<TextField>(find.byType(TextField)).focusNode!;
      for (final added in [false, true, true, false]) {
        final shouldFocus = added || focus.hasFocus;
        result = Completer<bool>();
        await tester.tap(find.byIcon(EcoIcons.add));
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text('Image'));
        await tester.tap(find.text('Image'));
        await tester.pumpAndSettle();
        expect(focus.hasFocus, isFalse);
        expect(tester.testTextInput.isVisible, isFalse);
        result.complete(added);
        await tester.pumpAndSettle();
        expect(focus.hasFocus, shouldFocus);
        expect(tester.testTextInput.isVisible, shouldFocus);
        expect(controller.selection, caret);
        expect(controller.text, '继续输入');
      }
    },
  );

  testWidgets(
    'running sessions can toggle MCP and integrations while skills stay locked',
    (tester) async {
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      final rpc = _AntigravityModelRpc(
        ThreadSummary.fromJson({'id': 'thread-1', 'status': 'running'}),
      );
      await tester.pumpWidget(
        _TestApp(
          overrides: [
            desktopRpcProvider.overrideWithValue(rpc),
            workflowSettingsProvider.overrideWith((ref) async => null),
            mcpSettingsProvider.overrideWith(
              (ref) async => const McpSettingsSnapshot(
                servers: [
                  McpServerConfigView(
                    id: 'test',
                    name: 'Test',
                    transport: 'stdio',
                    enabled: true,
                  ),
                ],
              ),
            ),
          ],
          integrationAvailability: const IntegrationAvailabilitySnapshot(
            integrations: [
              IntegrationAvailabilityItem(
                id: 'tts',
                enabled: true,
                available: true,
              ),
            ],
          ),
          child: menuComposer(controller, running: true),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      for (final label in ['MCP Servers', 'Integrations', 'Skills']) {
        await tester.ensureVisible(find.text(label));
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
        final sheet = tester.widget<ComposerRouteSheet>(
          find.byType(ComposerRouteSheet),
        );
        expect(sheet.canEdit, label != 'Skills');
        if (label != 'Skills') {
          await tester.tap(
            find.descendant(
              of: find.byType(EcoSheetSwitchTile),
              matching: find.byType(Switch),
            ),
          );
          await tester.pumpAndSettle();
          expect(
            rpc.lastToolToggle,
            label == 'MCP Servers'
                ? (kind: 'mcp', key: 'test', enabled: true)
                : (kind: 'integration', key: 'tts', enabled: true),
          );
        }
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
      }
    },
  );

  testWidgets(
    'plus menu matches the card and navigates runtime configuration',
    (tester) async {
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      var config = modelRuntimeConfig;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: StatefulBuilder(
            builder: (context, setState) => menuComposer(
              controller,
              config: config,
              onChanged: (next) => setState(() => config = next),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final card = tester.getRect(
        find
            .descendant(
              of: find.byType(SessionComposer),
              matching: find.byType(ClipRRect),
            )
            .first,
      );
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      final panel = find.byKey(const ValueKey('composer-plus-panel'));
      final rect = tester.getRect(panel);
      expect(rect.width, closeTo(card.width, 0.1));
      expect(rect.left, closeTo(card.left, 0.1));
      expect(rect.bottom, closeTo(card.top - 10, 0.1));
      expect(rect.height, lessThanOrEqualTo(420));
      await tester.tap(find.text('Runtime config'));
      await tester.pumpAndSettle();
      expect(find.text('Main model'), findsOneWidget);
      expect(find.text('Prompt'), findsOneWidget);
      expect(find.text('Auxiliary model'), findsOneWidget);
      expect(find.text('Approval model'), findsOneWidget);
      expect(find.text('Vision model'), findsOneWidget);
      await tester.tap(find.text('Prompt'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Strict style'));
      await tester.pumpAndSettle();
      expect(find.text('Strict style'), findsOneWidget);
      expect(
        config.orchestrationSelection?.mainPrompt,
        isA<CustomAppendMainAgentPromptSelection>(),
      );
      expect(find.text('SubAgents'), findsNothing);
      expect(find.text('Integrations'), findsNothing);
      expect(find.text('MCP Servers'), findsNothing);
      expect(find.text('Skills'), findsNothing);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.text('Modes and session'), findsOneWidget);
      for (final category in [
        (label: 'Integrations', value: ComposerRouteCategory.integrations),
        (label: 'MCP Servers', value: ComposerRouteCategory.mcp),
        (label: 'Skills', value: ComposerRouteCategory.skills),
        (label: 'SubAgents', value: ComposerRouteCategory.subagents),
      ]) {
        await tester.ensureVisible(find.text(category.label));
        await tester.tap(find.text(category.label));
        await tester.pumpAndSettle();
        if (category.value == ComposerRouteCategory.subagents) {
          expect(find.byType(ComposerSubagentSettingsSheet), findsOneWidget);
        } else {
          final sheet = tester.widget<ComposerRouteSheet>(
            find.byType(ComposerRouteSheet),
          );
          expect(sheet.initialCategory, category.value);
          expect(sheet.lockCategory, isTrue);
        }
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
        expect(find.text('Modes and session'), findsOneWidget);
      }
      await tester.ensureVisible(find.text('Runtime config'));
      await tester.tap(find.text('Runtime config'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Back to menu'));
      await tester.pumpAndSettle();
      expect(find.text('Modes and session'), findsOneWidget);
      // The outside barrier at the trigger position dismisses the menu.
      await tester.tapAt(tester.getCenter(find.byIcon(EcoIcons.add)));
      await tester.pumpAndSettle();
      expect(panel, findsNothing);
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Runtime config'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Close'));
      await tester.pumpAndSettle();
      expect(panel, findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('plus menu drag area snaps back after a short pull', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    final controller = TextEditingController(text: 'Keep this draft');
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      _TestApp(modelSettings: modelSettings, child: menuComposer(controller)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(EcoIcons.add));
    await tester.pumpAndSettle();
    final panel = find.byKey(const ValueKey('composer-plus-panel'));
    final dragArea = find.byKey(const ValueKey('composer-plus-drag-area'));
    expect(find.byType(EcoSheetGrabber), findsNothing);
    expect(
      tester
          .getSemantics(dragArea)
          .getSemanticsData()
          .hasAction(SemanticsAction.dismiss),
      isTrue,
    );
    semantics.dispose();
    final initial = tester.getRect(panel);
    final gesture = await tester.startGesture(tester.getCenter(dragArea));
    await gesture.moveBy(const Offset(0, 20));
    await tester.pump();
    await gesture.moveBy(const Offset(0, 30));
    await tester.pump();
    expect(tester.getTopLeft(panel).dy, greaterThan(initial.top + 20));
    // Pause before release to test distance without a fling velocity.
    await tester.pump(const Duration(milliseconds: 300));
    await gesture.up();
    await tester.pumpAndSettle();
    expect(tester.getRect(panel), initial);
    expect(controller.text, 'Keep this draft');
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'plus menu list scrolls while the drag area dismisses either page',
    (tester) async {
      final controller = TextEditingController(text: 'Keep this draft');
      addTearDown(controller.dispose);
      var changes = 0;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: menuComposer(controller, onChanged: (_) => changes++),
        ),
      );
      await tester.pumpAndSettle();
      final panel = find.byKey(const ValueKey('composer-plus-panel'));
      final dragArea = find.byKey(const ValueKey('composer-plus-drag-area'));
      for (final configPage in [false, true]) {
        await tester.tap(find.byIcon(EcoIcons.add));
        await tester.pumpAndSettle();
        expect(find.byType(EcoSheetGrabber), findsNothing);
        final initial = tester.getRect(panel);
        final content = find
            .descendant(of: panel, matching: find.byType(SingleChildScrollView))
            .first;
        await tester.drag(content, const Offset(0, -100));
        await tester.pumpAndSettle();
        await tester.drag(content, const Offset(0, 100));
        await tester.pumpAndSettle();
        expect(tester.getRect(panel), initial);
        if (configPage) {
          await tester.ensureVisible(find.text('Runtime config'));
          await tester.tap(find.text('Runtime config'));
          await tester.pumpAndSettle();
          expect(find.byTooltip('Back to menu'), findsOneWidget);
        }
        await tester.drag(dragArea, const Offset(0, 160));
        await tester.pumpAndSettle();
        expect(panel, findsNothing);
      }
      expect(controller.text, 'Keep this draft');
      expect(changes, 0);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('plus menu drag area dismisses with a fast downward fling', (
    tester,
  ) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      _TestApp(modelSettings: modelSettings, child: menuComposer(controller)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(EcoIcons.add));
    await tester.pumpAndSettle();
    await tester.fling(
      find.byKey(const ValueKey('composer-plus-drag-area')),
      const Offset(0, 65),
      1600,
    );
    await tester.pumpAndSettle();
    expect(find.byType(ComposerPlusMenuPanel), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('plus menu toggles an active mode and switches between modes', (
    tester,
  ) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    var config = modelRuntimeConfig;
    await tester.pumpWidget(
      _TestApp(
        modelSettings: modelSettings,
        child: StatefulBuilder(
          builder: (context, setState) => menuComposer(
            controller,
            config: config,
            onChanged: (value) => setState(() => config = value),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (final mode in ['Plan', 'Ask', 'Ask']) {
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      if (config.sessionMode != 'agent') {
        expect(find.text('Enabled'), findsOneWidget);
      }
      await tester.tap(find.text(mode));
      await tester.pumpAndSettle();
    }
    expect(config.sessionMode, 'agent');
  });

  testWidgets(
    'open config refreshes and keeps stateless models editable during a run',
    (tester) async {
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      var running = false;
      var config = modelRuntimeConfig;
      late StateSetter rebuild;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: StatefulBuilder(
            builder: (context, setState) {
              rebuild = setState;
              return menuComposer(controller, config: config, running: running);
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Runtime config'));
      await tester.pumpAndSettle();
      rebuild(() {
        running = true;
        config = config.copyWith(
          auxiliaryModel: const AuxiliaryModelSelection(
            providerId: 'provider-1',
            modelId: 'new-model',
            candidateModelId: 'new-candidate',
          ),
        );
      });
      await tester.pumpAndSettle();
      final selectors = tester.widget<OrchestrationCompositionSelectors>(
        find.byType(OrchestrationCompositionSelectors),
      );
      expect(selectors.canEdit, isFalse);
      expect(selectors.canEditStatelessModels, isTrue);
      expect(find.text('new-model'), findsOneWidget);
      await tester.tap(find.text('Main model'));
      await tester.pumpAndSettle();
      expect(find.byType(EcoSheetScaffold), findsNothing);
      await tester.tap(find.text('Auxiliary model'));
      await tester.pumpAndSettle();
      expect(find.byType(ComposerAuxiliaryModelSection), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Back to menu'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Plan'));
      await tester.pumpAndSettle();
      expect(find.byType(ComposerPlusMenuPanel), findsOneWidget);
      expect(config.sessionMode, 'agent');
      expect(tester.takeException(), isNull);
    },
  );

  for (final newThread in [false, true]) {
    testWidgets(
      'plus menu schedules ${newThread ? "first" : "existing"} message via the composer flow',
      (tester) async {
        final controller = TextEditingController(
          text: 'Schedule from plus menu',
        );
        addTearDown(controller.dispose);
        await tester.pumpWidget(
          _TestApp(
            modelSettings: modelSettings,
            overrides: newThread ? _scheduleWorkspaceOverrides() : const [],
            child: menuComposer(
              controller,
              threadId: newThread ? '' : 'thread-1',
              coreKind: 'claude',
              onScheduledThreadCreated: (_) => fail('Not saved'),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byIcon(EcoIcons.add));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Add scheduled message'));
        await tester.pumpAndSettle();
        final editor = tester.widget<ScheduleEditor>(
          find.byType(ScheduleEditor),
        );
        expect(editor.initialPrompt, 'Schedule from plus menu');
        expect(
          editor.newThread?.workspacePath,
          newThread ? '/workspace' : null,
        );
        expect(editor.threadId, newThread ? startsWith('thr_') : 'thread-1');
        expect(find.byType(ComposerPlusMenuPanel), findsNothing);
        expect(controller.text, isEmpty);
        await tester.tap(find.byType(CloseButton));
        await tester.pumpAndSettle();
      },
    );
  }

  for (final scenario in [
    (running: true, followUp: true, draft: ''),
    (running: true, followUp: true, draft: 'Later while running'),
    (running: true, followUp: false, draft: 'Later'),
    (running: false, followUp: true, draft: 'Paused queue'),
  ]) {
    testWidgets('schedule current conversation from plus menu: $scenario', (
      tester,
    ) async {
      final controller = TextEditingController(text: scenario.draft);
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: menuComposer(
            controller,
            running: scenario.running,
            followUpMode: scenario.followUp,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add scheduled message'));
      await tester.pumpAndSettle();
      final editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      expect(editor.threadId, 'thread-1');
      expect(editor.newThread, isNull);
      expect(editor.initialPrompt, scenario.draft);
      expect(controller.text, isEmpty);
    });
  }

  testWidgets('running follow-up send menu can schedule without sending now', (
    tester,
  ) async {
    final controller = TextEditingController(text: 'Send later');
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      _TestApp(
        modelSettings: modelSettings,
        child: menuComposer(controller, running: true, followUpMode: true),
      ),
    );
    await tester.pumpAndSettle();
    await tester.longPress(find.byIcon(EcoIcons.send));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Schedule send'));
    await tester.pumpAndSettle();
    final editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
    expect(editor.threadId, 'thread-1');
    expect(editor.initialPrompt, 'Send later');
    expect(controller.text, isEmpty);
  });

  testWidgets(
    'sending a message still locks scheduling and preserves the draft',
    (tester) async {
      final controller = TextEditingController(text: 'Sending draft');
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: menuComposer(
            controller,
            running: true,
            followUpMode: true,
            sendBusy: true,
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.text('Add scheduled message'));
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.byType(ScheduleEditor), findsNothing);
      expect(controller.text, 'Sending draft');
    },
  );

  testWidgets(
    'switching Antigravity accounts while preparing a schedule preserves the draft',
    (tester) async {
      final controller = TextEditingController(text: 'Keep this draft');
      addTearDown(controller.dispose);
      final ready = Completer<void>();
      var config = const ThreadRuntimeConfig(
        antigravityAccountId: 'agy_a',
        antigravityModelId: 'gemini-pro',
        subagentEnabled: {},
        sessionMode: 'agent',
        bashReviewMode: 'always',
      );
      late StateSetter change;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          overrides: _scheduleWorkspaceOverrides(waitForProject: ready.future),
          child: StatefulBuilder(
            builder: (_, rebuild) {
              change = rebuild;
              return menuComposer(
                controller,
                config: config,
                threadId: '',
                coreKind: 'acp',
                acpAgentId: 'antigravity',
                onSend: () => fail('Must not send during schedule preparation'),
                onScheduledThreadCreated: (_) => fail('Must not create'),
              );
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add scheduled message'));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.send), warnIfMissed: false);
      change(() => config = config.copyWith(antigravityAccountId: 'agy_b'));
      await tester.pump();
      ready.complete();
      await tester.pumpAndSettle();
      expect(find.byType(ScheduleEditor), findsNothing);
      expect(find.textContaining('Review and save'), findsOneWidget);
      expect(controller.text, 'Keep this draft');
    },
  );

  testWidgets(
    'existing Antigravity thread can schedule via plus menu and long press',
    (tester) async {
      final controller = TextEditingController(text: 'Follow up with AGY');
      addTearDown(controller.dispose);
      const agyConfig = ThreadRuntimeConfig(
        antigravityAccountId: 'agy_test',
        antigravityLoginGeneration: 'login_1',
        antigravityModelId: 'gemini-pro',
        antigravityThinkingLevel: 'high',
        subagentEnabled: {},
        sessionMode: 'agent',
        bashReviewMode: 'always',
      );
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: menuComposer(
            controller,
            config: agyConfig,
            threadId: 'thread-agy-1',
            coreKind: 'acp',
            acpAgentId: 'antigravity',
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add scheduled message'));
      await tester.pumpAndSettle();
      var editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      expect(editor.threadId, 'thread-agy-1');
      expect(editor.newThread, isNull);
      expect(editor.initialPrompt, 'Follow up with AGY');
      expect(controller.text, isEmpty);
      await tester.tap(find.byType(CloseButton));
      await tester.pumpAndSettle();

      controller.text = 'Long press AGY';
      await tester.pumpAndSettle();
      await tester.longPress(find.byIcon(EcoIcons.send));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Schedule send'));
      await tester.pumpAndSettle();
      editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      expect(editor.threadId, 'thread-agy-1');
      expect(editor.newThread, isNull);
      expect(editor.initialPrompt, 'Long press AGY');
    },
  );

  testWidgets(
    'new Antigravity thread schedules with effective runtime config and omits stale draftSubagents',
    (tester) async {
      final controller = TextEditingController(text: 'Start AGY later');
      addTearDown(controller.dispose);
      final staleDraft = ComposerSubagentDraftScope(
        hostId: 'desktop',
        workspacePath: '/workspace',
        coreKind: 'claude',
      );
      staleDraft.setSelection(
        DraftSubagentSelection(
          draftId: staleDraft.draftId,
          projectRevision: 1,
          binding: 'binding-1',
          roles: const [],
        ),
      );
      const agyConfig = ThreadRuntimeConfig(
        grokModelId: 'grok-stale',
        antigravityAccountId: 'agy_test',
        antigravityLoginGeneration: 'login_1',
        antigravityModelId: 'gemini-pro',
        antigravityThinkingLevel: 'high',
        subagentEnabled: {},
        sessionMode: 'plan',
        bashReviewMode: 'auto',
      );
      ThreadRuntimeConfigInput? updatedConfig;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          overrides: _scheduleWorkspaceOverrides(
            projectEnabled: const {'imageGeneration': true},
          ),
          child: menuComposer(
            controller,
            config: agyConfig,
            threadId: '',
            coreKind: 'acp',
            acpAgentId: 'antigravity',
            subagentDraft: staleDraft,
            onChanged: (next) => updatedConfig = next,
            onScheduledThreadCreated: (_) => fail('Not saved'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add scheduled message'));
      await tester.pumpAndSettle();

      final editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      expect(editor.threadId, startsWith('thr_'));
      expect(editor.newThread, isNotNull);
      expect(editor.newThread!.draftSubagents, isNull);
      final json = editor.newThread!.toJson();
      expect(json.containsKey('draftSubagents'), isFalse);
      final profile = json['executionProfile'] as Map<String, dynamic>;
      expect(profile['coreKind'], 'acp');
      final runtime = profile['runtimeConfig'] as Map<String, dynamic>;
      expect(runtime['antigravityAccountId'], 'agy_test');
      expect(runtime['antigravityLoginGeneration'], 'login_1');
      expect(runtime['antigravityModelId'], 'gemini-pro');
      expect(runtime['antigravityThinkingLevel'], 'high');
      expect(runtime.containsKey('grokModelId'), isFalse);
      expect(runtime['sessionMode'], 'plan');
      expect(runtime['bashReviewMode'], 'always');
      expect(runtime['integrationsEnabled'], {
        'imageGeneration': true,
        'browser': true,
      });
      expect(updatedConfig?.bashReviewMode, 'always');
      expect(controller.text, isEmpty);
    },
  );

  testWidgets(
    'new Antigravity thread resolves default model from account catalog when unset',
    (tester) async {
      final controller = TextEditingController(text: 'Default model AGY');
      addTearDown(controller.dispose);
      const agyConfig = ThreadRuntimeConfig(
        antigravityAccountId: 'agy_test',
        antigravityLoginGeneration: 'login_1',
        subagentEnabled: {},
        sessionMode: 'agent',
        bashReviewMode: 'always',
      );
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          overrides: [
            ..._scheduleWorkspaceOverrides(),
            antigravityAccountCatalogProvider((
              accountId: 'agy_test',
              modelId: null,
            )).overrideWith(
              (ref) async => const AntigravityModelCatalog(
                models: [
                  AcpModelOption(
                    id: 'gemini-default',
                    displayName: 'Gemini Default',
                    current: true,
                    isDefault: true,
                  ),
                ],
                thinkingLevels: {},
              ),
            ),
          ],
          child: menuComposer(
            controller,
            config: agyConfig,
            threadId: '',
            coreKind: 'acp',
            acpAgentId: 'antigravity',
            onScheduledThreadCreated: (_) => fail('Not saved'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add scheduled message'));
      await tester.pumpAndSettle();

      final editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      final runtime =
          (editor.newThread!.toJson()['executionProfile']
                  as Map<String, dynamic>)['runtimeConfig']
              as Map<String, dynamic>;
      expect(runtime['antigravityAccountId'], 'agy_test');
      expect(runtime['antigravityLoginGeneration'], 'login_1');
      expect(runtime['antigravityModelId'], 'gemini-default');
      expect(runtime.containsKey('grokModelId'), isFalse);
    },
  );

  for (final missingAccount in [null, '', '   ']) {
    testWidgets(
      'new Antigravity thread without account ($missingAccount) cannot schedule',
      (tester) async {
        final controller = TextEditingController(text: 'Needs account');
        addTearDown(controller.dispose);
        final agyConfig = ThreadRuntimeConfig(
          antigravityAccountId: missingAccount,
          subagentEnabled: const {},
          sessionMode: 'agent',
          bashReviewMode: 'always',
        );
        await tester.pumpWidget(
          _TestApp(
            modelSettings: modelSettings,
            overrides: _scheduleWorkspaceOverrides(),
            child: menuComposer(
              controller,
              config: agyConfig,
              threadId: '',
              coreKind: 'acp',
              acpAgentId: 'antigravity',
              onScheduledThreadCreated: (_) => fail('Must not create'),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byIcon(EcoIcons.add));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Add scheduled message'));
        await tester.pumpAndSettle();
        expect(find.byType(ScheduleEditor), findsNothing);
        expect(controller.text, 'Needs account');
      },
    );
  }

  testWidgets(
    'new Grok thread omits stale draftSubagents and hides draft scope in subagents sheet',
    (tester) async {
      final controller = TextEditingController(text: 'Start Grok later');
      addTearDown(controller.dispose);
      final staleDraft = ComposerSubagentDraftScope(
        hostId: 'desktop',
        workspacePath: '/workspace',
        coreKind: 'claude',
      );
      staleDraft.setSelection(
        DraftSubagentSelection(
          draftId: staleDraft.draftId,
          projectRevision: 1,
          binding: 'binding-1',
          roles: const [],
        ),
      );
      const grokConfig = ThreadRuntimeConfig(
        grokModelId: 'grok-4',
        subagentEnabled: {},
        sessionMode: 'agent',
        bashReviewMode: 'always',
      );
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          overrides: _scheduleWorkspaceOverrides(),
          child: menuComposer(
            controller,
            config: grokConfig,
            threadId: '',
            coreKind: 'acp',
            acpAgentId: 'grok',
            subagentDraft: staleDraft,
            onScheduledThreadCreated: (_) => fail('Not saved'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      final subagentsItem = find.text('SubAgents');
      await tester.ensureVisible(subagentsItem);
      await tester.tap(subagentsItem);
      await tester.pumpAndSettle();
      final sheet = tester.widget<ComposerSubagentSettingsSheet>(
        find.byType(ComposerSubagentSettingsSheet),
      );
      expect(sheet.draftScope, isNull);
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();

      final scheduleItem = find.text('Add scheduled message');
      await tester.ensureVisible(scheduleItem);
      await tester.tap(scheduleItem);
      await tester.pumpAndSettle();
      final editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      final json = editor.newThread!.toJson();
      expect(json.containsKey('draftSubagents'), isFalse);
      final profile = json['executionProfile'] as Map<String, dynamic>;
      expect(profile['coreKind'], 'acp');
      expect(
        (profile['runtimeConfig'] as Map<String, dynamic>)['grokModelId'],
        'grok-4',
      );
    },
  );

  testWidgets(
    'new Claude thread keeps matching draftSubagents when scheduling',
    (tester) async {
      final controller = TextEditingController(text: 'Start Claude later');
      addTearDown(controller.dispose);
      final draft = ComposerSubagentDraftScope(
        hostId: 'desktop',
        workspacePath: '/workspace',
        coreKind: 'claude',
      );
      final selection = DraftSubagentSelection(
        draftId: draft.draftId,
        projectRevision: 2,
        binding: 'binding-claude',
        roles: const [],
      );
      draft.setSelection(selection);
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          overrides: _scheduleWorkspaceOverrides(),
          child: menuComposer(
            controller,
            threadId: '',
            coreKind: 'claude',
            subagentDraft: draft,
            onScheduledThreadCreated: (_) => fail('Not saved'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add scheduled message'));
      await tester.pumpAndSettle();
      final editor = tester.widget<ScheduleEditor>(find.byType(ScheduleEditor));
      expect(editor.newThread!.toJson()['draftSubagents'], selection.toJson());
    },
  );

  for (final scenario in [
    (
      size: const Size(320, 700),
      locale: const Locale('en'),
      scale: 1.0,
      dark: false,
      platform: TargetPlatform.android,
    ),
    (
      size: const Size(390, 844),
      locale: const Locale('zh'),
      scale: 2.0,
      dark: true,
      platform: TargetPlatform.iOS,
    ),
    (
      size: const Size(844, 390),
      locale: const Locale('en'),
      scale: 1.4,
      dark: true,
      platform: TargetPlatform.android,
    ),
    (
      size: const Size(390, 844),
      locale: const Locale('en'),
      scale: 1.0,
      dark: false,
      platform: TargetPlatform.iOS,
    ),
  ]) {
    testWidgets(
      'plus menu fits ${scenario.size} ${scenario.locale} scale ${scenario.scale}',
      (tester) async {
        tester.view.physicalSize = scenario.size;
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final controller = TextEditingController();
        addTearDown(controller.dispose);
        await tester.pumpWidget(
          _TestApp(
            modelSettings: modelSettings,
            locale: scenario.locale,
            textScaler: TextScaler.linear(scenario.scale),
            theme: (scenario.dark ? buildEcoDarkTheme() : buildEcoLightTheme())
                .copyWith(platform: scenario.platform),
            child: menuComposer(controller),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byIcon(EcoIcons.add));
        await tester.pumpAndSettle();
        final panel = find.byKey(const ValueKey('composer-plus-panel'));
        final rect = tester.getRect(panel);
        expect(rect.top, greaterThanOrEqualTo(8));
        expect(rect.left, greaterThanOrEqualTo(8));
        expect(rect.right, lessThanOrEqualTo(scenario.size.width - 8));
        expect(rect.bottom, lessThan(scenario.size.height));
        final configLabel = scenario.locale.languageCode == 'zh'
            ? '运行配置'
            : 'Runtime config';
        await tester.ensureVisible(find.text(configLabel));
        await tester.tap(find.text(configLabel));
        await tester.pumpAndSettle();
        final visionLabel = scenario.locale.languageCode == 'zh'
            ? '视觉模型'
            : 'Vision model';
        await tester.ensureVisible(find.text(visionLabel));
        expect(find.text('Skills'), findsNothing);
        expect(tester.takeException(), isNull);
        await tester.tapAt(const Offset(1, 1));
        await tester.pumpAndSettle();
        expect(panel, findsNothing);
      },
    );
  }

  testWidgets(
    'plus menu tracks keyboard and cleans up when composer is removed',
    (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetViewInsets);
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      var visible = true;
      late StateSetter rebuild;
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          child: StatefulBuilder(
            builder: (context, setState) {
              rebuild = setState;
              return visible
                  ? menuComposer(controller)
                  : const SizedBox.shrink();
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(EcoIcons.add));
      await tester.pumpAndSettle();
      final panel = find.byKey(const ValueKey('composer-plus-panel'));
      final original = tester.getRect(panel);
      tester.view.viewInsets = const FakeViewPadding(bottom: 300);
      await tester.pumpAndSettle();
      final moved = tester.getRect(panel);
      expect(moved.bottom, closeTo(original.bottom - 300, 0.1));
      expect(moved.top, greaterThanOrEqualTo(8));
      tester.view.physicalSize = const Size(844, 390);
      tester.view.viewInsets = const FakeViewPadding(bottom: 200);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Runtime config'));
      await tester.tap(find.text('Runtime config'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      rebuild(() => visible = false);
      await tester.pumpAndSettle();
      expect(panel, findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'runtime save failure restores the supplied config and reports the error',
    (tester) async {
      final updates = <ThreadRuntimeConfigInput>[];
      await tester.pumpWidget(
        _TestApp(
          overrides: [
            desktopRpcProvider.overrideWithValue(_FailingConfigRpc()),
          ],
          child: Consumer(
            builder: (context, ref, _) => TextButton(
              onPressed: () => persistRuntimeConfig(
                ref,
                threadId: 'thread-1',
                config: modelRuntimeConfig.copyWith(sessionMode: 'plan'),
                previousConfig: modelRuntimeConfig,
                onChanged: updates.add,
                reportFailure: true,
              ),
              child: const Text('Save'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(updates.map((value) => value.sessionMode), ['plan', 'agent']);
      expect(find.text('The Desktop request failed.'), findsOneWidget);
    },
  );

  testWidgets('session composer plus menu exposes modes and tools', (
    tester,
  ) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    var pickedImage = false;
    var runtimeConfig = modelRuntimeConfig;

    await tester.pumpWidget(
      _TestApp(
        modelSettings: modelSettings,
        candidates: candidates,
        child: StatefulBuilder(
          builder: (context, setState) {
            return SessionComposer(
              controller: controller,
              attachments: const [],
              runtimeConfig: runtimeConfig,
              threadId: 'thread-1',
              isRunning: false,
              hasActivity: true,
              onPickImage: () async => pickedImage = true,
              onRemoveAttachment: (_) {},
              onSend: () {},
              onStop: () {},
              onRuntimeConfigChanged: (next) {
                setState(() => runtimeConfig = next);
              },
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byIcon(EcoIcons.orchestration), findsNothing);
    expect(find.byIcon(EcoIcons.agentMode), findsNothing);

    await tester.tap(find.byIcon(EcoIcons.add));
    await tester.pumpAndSettle();

    expect(find.text('Plan'), findsOneWidget);
    expect(find.text('Ask'), findsOneWidget);
    expect(find.text('Image'), findsOneWidget);
    expect(find.text('Modes and session'), findsOneWidget);
    expect(find.text('Add and actions'), findsOneWidget);
    expect(find.text('Configuration'), findsOneWidget);
    expect(find.text('Runtime config'), findsOneWidget);
    expect(find.text('Main agent, prompt and models'), findsOneWidget);
    expect(find.text('Main agent, prompt, subagents and models'), findsNothing);
    expect(find.text('Integrations'), findsOneWidget);
    expect(find.text('Skills'), findsOneWidget);
    expect(find.text('MCP Servers'), findsOneWidget);
    expect(find.text('SubAgents'), findsOneWidget);

    await tester.tap(find.text('Plan'));
    await tester.pumpAndSettle();
    expect(runtimeConfig.sessionMode, 'plan');
    expect(find.byIcon(EcoIcons.planMode), findsOneWidget);
    expect(find.text('Plan'), findsNothing);
    expect(find.byIcon(EcoIcons.close), findsNothing);

    await tester.tap(find.byIcon(EcoIcons.planMode));
    await tester.pumpAndSettle();
    expect(runtimeConfig.sessionMode, 'agent');
    expect(find.byIcon(EcoIcons.agentMode), findsNothing);

    await tester.tap(find.byIcon(EcoIcons.add));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Image'));
    await tester.tap(find.text('Image'));
    await tester.pumpAndSettle();
    expect(pickedImage, isTrue);
  });

  testWidgets(
    'session composer keeps model and context controls on narrow screens',
    (tester) async {
      tester.view.physicalSize = const Size(320, 700);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = TextEditingController();
      addTearDown(controller.dispose);

      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          candidates: candidates,
          child: SessionComposer(
            controller: controller,
            attachments: const [],
            runtimeConfig: modelRuntimeConfig,
            threadId: 'thread-1',
            isRunning: false,
            hasActivity: true,
            contextSnapshot: const ThreadContextSnapshot(
              occupied: 20,
              limit: 100,
              occupancyPct: 20,
              limitsResolved: true,
            ),
            onPickImage: () async => false,
            onRemoveAttachment: (_) {},
            onSend: () {},
            onStop: () {},
            onRuntimeConfigChanged: (_) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(find.text('5.6 Sol'), findsOneWidget);
      expect(find.byType(ComposerContextRing), findsOneWidget);
    },
  );

  testWidgets(
    'context sheet dual titles switch pages and show main agent card',
    (tester) async {
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          candidates: candidates,
          child: ComposerRouteSummary(
            runtimeConfig: modelRuntimeConfig,
            threadId: 'thread-1',
            canEdit: true,
            billing: billing,
            threadStatus: 'idle',
            contextSnapshot: const ThreadContextSnapshot(
              occupied: 42_000,
              limit: 200_000,
              occupancyPct: 21,
              limitsResolved: true,
              modelId: 'anthropic/claude-sonnet-4',
            ),
            onChanged: (_) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(ComposerContextRing));
      await tester.pumpAndSettle();

      expect(find.text('Context'), findsWidgets);
      expect(find.text('Billing'), findsWidgets);
      expect(find.text('Coding'), findsOneWidget);
      expect(find.text('claude-sonnet-4'), findsOneWidget);
      expect(find.text('21% used'), findsOneWidget);

      await tester.tap(find.text('Billing').last);
      await tester.pumpAndSettle();

      expect(find.text(r'$0.100'), findsOneWidget);
      expect(find.text('Cache hit rate'), findsOneWidget);
      expect(find.text('Coding'), findsNothing);
      expect(find.text('21% used'), findsNothing);
    },
  );

  group('model cascade panels fit their surface', () {
    const acpRuntimeConfig = ThreadRuntimeConfig(
      subagentEnabled: {},
      sessionMode: 'agent',
      bashReviewMode: 'always',
      grokModelId: 'grok-sonnet',
    );
    const grokModels = [
      GrokModelOption(
        id: 'grok-sonnet',
        displayName: 'Sonnet 4.5',
        current: true,
        isDefault: false,
      ),
      GrokModelOption(
        id: 'grok-haiku',
        displayName: 'Haiku 4.5',
        current: false,
        isDefault: false,
      ),
    ];

    /// The split catalogue's columns are the only vertical scrollables in an
    /// open cascade, so their geometry is what "fits the panel" means.
    List<Rect> bodyRects(WidgetTester tester) => [
      for (final element in find.byType(ListView).evaluate())
        tester.getRect(find.byWidget(element.widget)),
    ];

    Future<void> openSheet(
      WidgetTester tester, {
      required Size surface,
      String? coreKind,
      bool canEdit = true,
    }) async {
      // The overlay lays out from MediaQuery.size, which follows the view's
      // physical size / dpr — `setSurfaceSize` only moves the coordinate
      // transform and would leave it at the default 800x600.
      tester.view.devicePixelRatio = 1.0;
      tester.view.physicalSize = surface;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpWidget(
        _TestApp(
          modelSettings: modelSettings,
          candidates: candidates,
          overrides: [
            grokModelsProvider.overrideWith((ref) async => grokModels),
          ],
          child: ComposerRouteSummary(
            runtimeConfig: coreKind == 'acp'
                ? acpRuntimeConfig
                : modelRuntimeConfig,
            threadId: 'thread-1',
            canEdit: canEdit,
            coreKind: coreKind,
            onChanged: (_) {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      // The summary renders the model label in more than one control; the
      // composer toolbar label is the first.
      await tester.tap(
        find.text(coreKind == 'acp' ? 'Sonnet 4.5' : '5.6 Sol').first,
      );
      await tester.pumpAndSettle();
    }

    testWidgets('model and reasoning menus fit a narrow surface', (
      tester,
    ) async {
      const surface = Size(320, 600);
      await openSheet(tester, surface: surface);
      expect(find.text('Model'), findsOneWidget);
      expect(find.text('Reasoning'), findsOneWidget);
      expect(find.byType(ComposerThinkingSlider), findsOneWidget);
      expect(find.byType(Slider), findsOneWidget);
      expect(tester.takeException(), isNull);
      final option = find.text('Fast');
      expect(option, findsOneWidget);
      final rect = tester.getRect(option);
      expect(rect.left, greaterThanOrEqualTo(0));
      expect(rect.right, lessThanOrEqualTo(surface.width));
      expect(rect.bottom, lessThanOrEqualTo(surface.height));
    });

    testWidgets(
      'new session can switch Harness and browse its models in the same sheet',
      (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = const Size(320, 600);
        addTearDown(tester.view.reset);
        final controller = TextEditingController();
        addTearDown(controller.dispose);
        final picked = <(String, String?)>[];
        ThreadRuntimeConfigInput? savedConfig;
        await tester.pumpWidget(
          _TestApp(
            modelSettings: modelSettings,
            candidates: candidates,
            overrides: [
              grokModelsProvider.overrideWith((ref) async => grokModels),
              antigravityAccountsProvider.overrideWith((ref) async => []),
            ],
            child: Align(
              alignment: Alignment.bottomCenter,
              child: SessionComposer(
                controller: controller,
                attachments: const [],
                runtimeConfig: modelRuntimeConfig,
                threadId: '',
                workspacePath: '/workspace',
                isRunning: false,
                hasActivity: false,
                coreKind: 'claude',
                onHarnessChanged: (kind, agent) async {
                  picked.add((kind, agent));
                  return kind == 'acp' ? acpRuntimeConfig : modelRuntimeConfig;
                },
                onPickImage: () async => false,
                onRemoveAttachment: (_) {},
                onSend: () {},
                onStop: () {},
                onRuntimeConfigChanged: (config) => savedConfig = config,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('5.6 Sol'));
        await tester.pumpAndSettle();
        expect(find.text('Harness'), findsOneWidget);
        expect(find.text('Model'), findsOneWidget);
        expect(
          tester.getTopLeft(find.text('Harness')).dy,
          lessThan(tester.getTopLeft(find.text('Provider')).dy),
        );
        expect(find.text('ChatGPT Login'), findsNothing);

        Future<void> changeHarness(String label) async {
          await tester.tap(find.text(label).last);
          await tester.pumpAndSettle();
        }

        await changeHarness('Codex');
        expect(picked.last, ('codex', null));
        expect(find.text('ChatGPT Login'), findsOneWidget);
        expect(find.text('Reasoning'), findsOneWidget);

        await changeHarness('Grok');
        expect(picked.last, ('acp', 'grok'));
        expect(find.text('Sonnet 4.5'), findsWidgets);
        expect(find.text('ChatGPT Login'), findsNothing);

        await changeHarness('Antigravity');
        expect(picked.last, ('acp', 'antigravity'));
        expect(find.text('Sonnet 4.5'), findsNothing);

        await changeHarness('π');
        expect(picked.last, ('pi', null));
        expect(find.text('ChatGPT Login'), findsNothing);
        expect(find.text('Reasoning'), findsOneWidget);
        expect(tester.takeException(), isNull);

        await changeHarness('Grok');
        await tester.tap(find.text('Haiku 4.5'));
        await tester.pumpAndSettle();
        expect(savedConfig?.grokModelId, 'grok-haiku');
        expect(find.text('Harness'), findsNothing);

        await tester.tap(find.byIcon(EcoIcons.add));
        await tester.pumpAndSettle();
        expect(find.text('Harness'), findsNothing);
      },
    );

    for (final running in [false, true]) {
      testWidgets(
        'Harness menu stays locked in an existing session running=$running',
        (tester) async {
          final controller = TextEditingController();
          addTearDown(controller.dispose);
          await tester.pumpWidget(
            _TestApp(
              modelSettings: modelSettings,
              child: menuComposer(
                controller,
                coreKind: 'claude',
                running: running,
              ),
            ),
          );
          await tester.pumpAndSettle();
          await tester.tap(find.byIcon(EcoIcons.add));
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('Harness'));
          await tester.tap(find.text('Harness'));
          await tester.pumpAndSettle();
          expect(find.text('Codex'), findsNothing);
          expect(
            find.textContaining('The Harness is locked for this session'),
            findsOneWidget,
          );
        },
      );
    }

    testWidgets('cursor model cascade fits the default and a short surface', (
      tester,
    ) async {
      for (final surface in const [Size(800, 900), Size(800, 600)]) {
        await openSheet(tester, surface: surface, coreKind: 'acp');

        expect(tester.takeException(), isNull);
        expect(find.byType(EcoModelCascadeList), findsOneWidget);
        expect(find.text('Grok default'), findsOneWidget);
        expect(find.byType(TextField), findsOneWidget);
        final bodies = bodyRects(tester);
        expect(bodies, isNotEmpty);
        for (final body in bodies) {
          // 380 preferred panel − chrome ≈ 275 on the tall surface, 189 at 600.
          expect(body.height, greaterThan(150));
          expect(body.bottom, lessThanOrEqualTo(surface.height));
        }
      }
    });

    testWidgets('running sessions cannot open the model panel', (tester) async {
      for (final coreKind in ['acp', 'claude']) {
        await openSheet(
          tester,
          surface: const Size(800, 900),
          coreKind: coreKind,
          canEdit: false,
        );
        expect(find.text('Model'), findsNothing);
        expect(find.text('Reasoning'), findsNothing);
        expect(find.byType(EcoModelCascadeList), findsNothing);
      }
    });

    testWidgets('Antigravity picks and saves models for the active thread', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(390, 720);
      addTearDown(tester.view.reset);
      final thread = ThreadSummary.fromJson({
        'id': 'thread-1',
        'coreKind': 'acp',
        'acpAgentId': 'antigravity',
        'runtimeConfig': {
          'antigravityAccountId': 'agy_test',
          'antigravityLoginGeneration': 'login_1',
          'antigravityModelId': 'gemini-pro',
          'antigravityThinkingLevel': 'high',
        },
      });
      var config = thread.runtimeConfig!;
      var grokCatalogRequests = 0;
      final rpc = _AntigravityModelRpc(thread);
      await tester.pumpWidget(
        _TestApp(
          overrides: [
            desktopRpcProvider.overrideWithValue(rpc),
            desktopBindReadyOverrideProvider.overrideWithValue(true),
            workflowSettingsProvider.overrideWith((ref) async => null),
            grokModelsProvider.overrideWith((ref) async {
              grokCatalogRequests++;
              return grokModels;
            }),
          ],
          child: StatefulBuilder(
            builder: (context, setState) => ComposerRouteSummary(
              runtimeConfig: config,
              threadId: thread.id,
              coreKind: thread.coreKind,
              acpAgentId: thread.acpAgentId,
              canEdit: true,
              onChanged: (value) => setState(() => config = value),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Gemini Pro'));
      await tester.pumpAndSettle();

      expect(find.text('Work AGY'), findsOneWidget);
      expect(find.text('Account is locked for this session'), findsOneWidget);
      await tester.tap(find.text('Work AGY'));
      await tester.pumpAndSettle();
      expect(find.text('Personal AGY'), findsNothing);

      expect(find.text('Antigravity default'), findsNothing);
      expect(find.text('Grok default'), findsNothing);
      expect(grokCatalogRequests, 0);
      expect(rpc.catalogThreadId, thread.id);
      await tester.tap(find.text('Gemini Flash'));
      await tester.pumpAndSettle();

      expect(find.text('Gemini Flash'), findsOneWidget);
      expect(
        rpc.savedConfig,
        containsPair('antigravityModelId', 'gemini-flash'),
      );
      expect(rpc.savedConfig, containsPair('antigravityAccountId', 'agy_test'));
      expect(
        rpc.savedConfig,
        containsPair('antigravityLoginGeneration', 'login_1'),
      );
      expect(rpc.savedConfig, isNot(contains('antigravityThinkingLevel')));

      await tester.tap(find.text('Gemini Flash'));
      await tester.pumpAndSettle();
      expect(rpc.thinkingModelId, 'gemini-flash');
      expect(find.text('Reasoning'), findsOneWidget);
      expect(find.byType(ComposerThinkingSlider), findsOneWidget);
      expect(find.text('Balanced'), findsOneWidget);
      final slider = find.byType(Slider);
      final sliderRect = tester.getRect(slider);
      final drag = await tester.startGesture(
        Offset(sliderRect.right - 24, sliderRect.center.dy),
      );
      await drag.moveTo(Offset(sliderRect.left + 24, sliderRect.center.dy));
      await tester.pump();
      expect(find.text('Minimal'), findsOneWidget);
      expect(rpc.savedConfig, isNot(contains('antigravityThinkingLevel')));
      await drag.up();
      await tester.pumpAndSettle();
      expect(
        rpc.savedConfig,
        containsPair('antigravityModelId', 'gemini-flash'),
      );
      expect(
        rpc.savedConfig,
        containsPair('antigravityThinkingLevel', 'minimal'),
      );

      await tester.tap(find.text('Gemini Flash'));
      await tester.pumpAndSettle();
      // Antigravity sessions always keep an explicit model instead of clearing to default.
      expect(find.text('Antigravity default'), findsNothing);
      await tester.tap(find.text('Gemini Pro'));
      await tester.pumpAndSettle();
      expect(rpc.savedConfig, containsPair('antigravityModelId', 'gemini-pro'));

      await tester.tap(find.text('Gemini Pro'));
      await tester.pumpAndSettle();
      expect(rpc.thinkingModelId, 'gemini-pro');
      final defaultSliderRect = tester.getRect(slider);
      await tester.tapAt(
        Offset(defaultSliderRect.left + 24, defaultSliderRect.center.dy),
      );
      await tester.pumpAndSettle();
      expect(rpc.savedConfig, containsPair('antigravityModelId', 'gemini-pro'));
      expect(rpc.savedConfig, containsPair('antigravityThinkingLevel', 'high'));
      expect(rpc.catalogRequests, 1);

      await tester.tap(find.text('Gemini Pro'));
      await tester.pumpAndSettle();
      final priorThinkingRequests = rpc.thinkingRequests;
      await tester.tap(find.byTooltip('Refresh models'));
      await tester.pumpAndSettle();
      expect(rpc.refreshedThreadId, thread.id);
      expect(rpc.catalogRequests, 2);
      expect(rpc.thinkingRequests, priorThinkingRequests + 1);
    });

    testWidgets(
      'Antigravity new conversation switches accounts and reloads account models',
      (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = const Size(390, 720);
        addTearDown(tester.view.reset);
        final thread = ThreadSummary.fromJson({
          'id': 'thread-draft',
          'coreKind': 'acp',
          'acpAgentId': 'antigravity',
        });
        var config = const ThreadRuntimeConfig(
          subagentEnabled: {},
          sessionMode: 'agent',
          bashReviewMode: 'always',
          antigravityAccountId: 'agy_test',
          antigravityLoginGeneration: 'login_1',
          antigravityModelId: 'gemini-pro',
          antigravityThinkingLevel: 'high',
        );
        final rpc = _AntigravityModelRpc(thread);
        await tester.pumpWidget(
          _TestApp(
            overrides: [
              desktopRpcProvider.overrideWithValue(rpc),
              desktopBindReadyOverrideProvider.overrideWithValue(true),
              workflowSettingsProvider.overrideWith((ref) async => null),
            ],
            child: StatefulBuilder(
              builder: (context, setState) => ComposerRouteSummary(
                runtimeConfig: config,
                threadId: '',
                coreKind: 'acp',
                acpAgentId: 'antigravity',
                canEdit: true,
                onChanged: (value) => setState(() => config = value),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Gemini Pro'));
        await tester.pumpAndSettle();

        expect(find.text('Work AGY'), findsOneWidget);
        expect(find.text('Account is locked for this session'), findsNothing);

        await tester.tap(find.text('Work AGY'));
        await tester.pumpAndSettle();
        expect(find.text('Personal AGY'), findsOneWidget);
        expect(find.text('Offline AGY'), findsOneWidget);
        expect(find.text('Not signed in'), findsOneWidget);

        // Disconnected account is not selectable.
        await tester.tap(find.text('Offline AGY'));
        await tester.pumpAndSettle();
        expect(find.text('Personal AGY'), findsOneWidget);

        // Switching to another connected account clears stale model/thinking and reloads.
        await tester.tap(find.text('Personal AGY'));
        await tester.pumpAndSettle();
        expect(config.antigravityAccountId, 'agy_alt');
        expect(config.antigravityLoginGeneration, isNull);
        expect(config.antigravityModelId, isNull);
        expect(config.antigravityThinkingLevel, isNull);
        expect(find.text('Personal AGY'), findsOneWidget);
        expect(find.text('Claude Sonnet AGY'), findsWidgets);
        expect(find.text('Gemini Pro'), findsNothing);

        await tester.tap(find.byTooltip('Refresh models'));
        await tester.pumpAndSettle();
        expect(rpc.refreshedAccountId, 'agy_alt');

        await tester.tap(find.text('Claude Sonnet AGY').last);
        await tester.pumpAndSettle();
        expect(config.antigravityAccountId, 'agy_alt');
        expect(config.antigravityModelId, 'claude-sonnet-agy');
        expect(find.text('Claude Sonnet AGY'), findsOneWidget);
      },
    );

    testWidgets(
      'Grok reads cached usage on open and resume, queries only on tap',
      (tester) async {
        final thread = ThreadSummary.fromJson({
          'id': 'grok-thread',
          'coreKind': 'acp',
          'acpAgentId': 'grok',
          'runtimeConfig': {'grokModelId': 'grok'},
        });
        final rpc = _GrokRpc();
        await tester.pumpWidget(
          _TestApp(
            overrides: [
              desktopRpcProvider.overrideWithValue(rpc),
              desktopBindReadyOverrideProvider.overrideWithValue(true),
              workflowSettingsProvider.overrideWith((ref) async => null),
            ],
            child: ComposerRouteSummary(
              runtimeConfig: thread.runtimeConfig!,
              threadId: thread.id,
              coreKind: 'acp',
              acpAgentId: 'grok',
              canEdit: false,
              onChanged: (_) {},
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.byType(ComposerGrokQuotaBars), findsOneWidget);
        await tester.tap(find.byTooltip('Grok account usage'));
        await tester.pumpAndSettle();
        expect(find.text('Monthly total'), findsOneWidget);
        expect(find.text('80% remaining'), findsOneWidget);
        expect(rpc.reads, ['grok-thread']);
        rpc.used = 35;
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        await tester.pump();
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
        await tester.pumpAndSettle();
        expect(find.text('65% remaining'), findsOneWidget);
        expect(rpc.refreshes, isEmpty);
        await tester.tap(find.byTooltip('Refresh usage'));
        await tester.pumpAndSettle();
        expect(rpc.refreshes, ['work']);
        expect(find.text('50% remaining'), findsOneWidget);
      },
    );

    testWidgets(
      'Antigravity displays quota bars in composer, detail sheet, and account picker',
      (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = const Size(390, 760);
        addTearDown(tester.view.reset);
        final thread = ThreadSummary.fromJson({
          'id': 'thread-agy-quota',
          'coreKind': 'acp',
          'acpAgentId': 'antigravity',
          'runtimeConfig': {
            'antigravityAccountId': 'agy_test',
            'antigravityLoginGeneration': 'login_1',
            'antigravityModelId': 'gemini-pro',
          },
        });
        var config = thread.runtimeConfig!;
        final rpc = _AntigravityModelRpc(thread);
        await tester.pumpWidget(
          _TestApp(
            overrides: [
              desktopRpcProvider.overrideWithValue(rpc),
              desktopBindReadyOverrideProvider.overrideWithValue(true),
              workflowSettingsProvider.overrideWith((ref) async => null),
            ],
            child: StatefulBuilder(
              builder: (context, setState) => ComposerRouteSummary(
                runtimeConfig: config,
                threadId: '',
                coreKind: 'acp',
                acpAgentId: 'antigravity',
                canEdit: true,
                onChanged: (value) => setState(() => config = value),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Composer toolbar renders Antigravity quota bars beside the model label.
        expect(find.byType(ComposerAntigravityQuotaBars), findsOneWidget);
        expect(find.byType(ComposerContextRing), findsNothing);

        // Tapping quota bars opens the Antigravity quota detail tab showing only
        // the active model's vendor group (Gemini), never falling back to Claude/GPT.
        await tester.tap(find.byTooltip('Antigravity account quota'));
        await tester.pumpAndSettle();
        expect(find.byType(AntigravityQuotaPage), findsOneWidget);
        expect(find.text('Antigravity account quota'), findsOneWidget);
        expect(find.text('Session account: Work AGY'), findsOneWidget);
        expect(find.text('82% remaining'), findsOneWidget);
        expect(find.text('65% remaining'), findsOneWidget);
        expect(
          tester.getTopLeft(find.text('82% remaining')).dy,
          lessThan(tester.getTopLeft(find.text('65% remaining')).dy),
        );
        expect(find.text('Other model groups'), findsNothing);
        expect(find.text('40% remaining'), findsNothing);

        expect(rpc.quotaQueries, isEmpty);
        // Manual refresh calls queryAntigravityAccountQuota(force: true) and updates UI.
        await tester.tap(
          find.byKey(const ValueKey('antigravity-quota-refresh')),
        );
        await tester.pumpAndSettle();
        expect(
          rpc.quotaQueries.any(
            (q) =>
                q.accountId == 'agy_test' &&
                q.force == true &&
                q.loginGeneration == 'login_1',
          ),
          isTrue,
        );
        expect(find.text('75% remaining'), findsOneWidget);

        // Close detail sheet and open model picker to verify account quota summary & bars.
        Navigator.of(tester.element(find.byType(AntigravityQuotaPage))).pop();
        await tester.pumpAndSettle();

        await tester.tap(find.text('Gemini Pro'));
        await tester.pumpAndSettle();
        expect(find.byType(AntigravityQuotaSummaryText), findsOneWidget);
        expect(find.textContaining('5h 75%'), findsOneWidget);

        await tester.tap(find.text('Work AGY'));
        await tester.pumpAndSettle();
        expect(find.byType(AntigravityQuotaBarsList), findsNWidgets(2));
        // Personal AGY only has Claude & GPT windows; when Gemini is active it must
        // show unavailable instead of falling back to Claude's 90%.
        expect(find.textContaining('90%'), findsNothing);
        expect(
          find.text('No quota bucket for the current model'),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'Antigravity quota strictly resolves vendor via catalog displayName for opaque and default model IDs',
      (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = const Size(390, 760);
        addTearDown(tester.view.reset);
        final thread = ThreadSummary.fromJson({
          'id': 'thread-agy-opaque',
          'coreKind': 'acp',
          'acpAgentId': 'antigravity',
          'runtimeConfig': {
            'antigravityAccountId': 'agy_test',
            'antigravityLoginGeneration': 'login_1',
          },
        });
        var config = thread.runtimeConfig!;
        final rpc = _OpaqueAntigravityModelRpc(thread);
        await tester.pumpWidget(
          _TestApp(
            overrides: [
              desktopRpcProvider.overrideWithValue(rpc),
              desktopBindReadyOverrideProvider.overrideWithValue(true),
              workflowSettingsProvider.overrideWith((ref) async => null),
            ],
            child: StatefulBuilder(
              builder: (context, setState) => ComposerRouteSummary(
                runtimeConfig: config,
                threadId: thread.id,
                coreKind: 'acp',
                acpAgentId: 'antigravity',
                canEdit: true,
                onChanged: (value) => setState(() => config = value),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Even with antigravityModelId unset and an opaque placeholder catalog ID,
        // displayName "Gemini 4 Neon" classifies as Gemini (82% / 65%), never Claude (40%).
        expect(find.text('Gemini 4 Neon'), findsOneWidget);
        final barsSemantics = tester.getSemantics(
          find.byType(ComposerAntigravityQuotaBars),
        );
        expect(barsSemantics.label, contains('82.0%'));
        expect(barsSemantics.label, contains('65.0%'));
        expect(barsSemantics.label, isNot(contains('40.0%')));

        await tester.tap(find.byTooltip('Antigravity account quota'));
        await tester.pumpAndSettle();
        expect(find.text('82% remaining'), findsOneWidget);
        expect(find.text('65% remaining'), findsOneWidget);
        expect(find.text('40% remaining'), findsNothing);
      },
    );

    testWidgets(
      'persistRuntimeConfig syncs saved thread summary into active thread session and list',
      (tester) async {
        final initialThread = ThreadSummary.fromJson({
          'id': 'thread-sync-model',
          'title': 'AGY Sync',
          'coreKind': 'acp',
          'acpAgentId': 'antigravity',
          'runtimeConfig': {
            'antigravityAccountId': 'agy_test',
            'antigravityModelId': 'gemini-pro',
          },
        });
        final rpc = _AntigravityModelRpc(initialThread);
        late WidgetRef capturedRef;
        await tester.pumpWidget(
          _TestApp(
            overrides: [
              desktopRpcProvider.overrideWithValue(rpc),
              desktopBindReadyOverrideProvider.overrideWithValue(true),
            ],
            child: Consumer(
              builder: (context, ref, _) {
                capturedRef = ref;
                ref.watch(threadSessionProvider(initialThread.id));
                ref.watch(threadListProvider);
                return const SizedBox.shrink();
              },
            ),
          ),
        );
        await tester.pumpAndSettle();

        ThreadRuntimeConfigInput? updatedConfig;
        final nextConfig = initialThread.runtimeConfig!.copyWith(
          antigravityModelId: 'gemini-flash',
        );
        final ok = await persistRuntimeConfig(
          capturedRef,
          threadId: initialThread.id,
          config: nextConfig,
          onChanged: (value) => updatedConfig = value,
        );
        await tester.pumpAndSettle();

        expect(ok, isTrue);
        expect(updatedConfig?.antigravityModelId, 'gemini-flash');
        expect(
          capturedRef
              .read(threadSessionProvider(initialThread.id))
              .thread
              ?.runtimeConfig
              ?.antigravityModelId,
          'gemini-flash',
        );
        final listed = capturedRef
            .read(threadListProvider)
            .valueOrNull
            ?.where((t) => t.id == initialThread.id)
            .firstOrNull;
        expect(listed?.runtimeConfig?.antigravityModelId, 'gemini-flash');
      },
    );
  });
}

class _TestApp extends StatelessWidget {
  const _TestApp({
    required this.child,
    this.modelSettings,
    this.candidates = const [],
    this.integrationAvailability,
    this.integrationAvailabilityError,
    this.overrides = const [],
    this.locale = const Locale('en'),
    this.textScaler = TextScaler.noScaling,
    this.theme,
  });

  final Locale locale;
  final TextScaler textScaler;
  final ThemeData? theme;
  final Widget child;
  final ModelSettingsSnapshot? modelSettings;
  final List<CandidateModelView> candidates;
  final IntegrationAvailabilitySnapshot? integrationAvailability;
  final Object? integrationAvailabilityError;
  final List<Override> overrides;

  @override
  Widget build(BuildContext context) {
    return ProviderScope(
      overrides: [
        modelSettingsProvider.overrideWith((ref) async => modelSettings),
        candidateModelsProvider(
          'provider-1',
        ).overrideWith((ref) async => candidates),
        auxiliaryModelOptionsProvider('').overrideWith(
          (ref) async => [
            for (final candidate in candidates)
              CommitModelOptionView(
                id: candidate.id,
                candidateModelId: candidate.id,
                providerId: candidate.providerId,
                providerName:
                    modelSettings?.providers
                        .where(
                          (provider) => provider.id == candidate.providerId,
                        )
                        .firstOrNull
                        ?.name ??
                    candidate.providerId,
                modelId: candidate.modelId,
                modelLabel: candidate.displayName ?? candidate.modelId,
                providerColor: '',
              ),
          ],
        ),
        integrationAvailabilityProvider.overrideWith((ref) async {
          if (integrationAvailabilityError != null) {
            throw integrationAvailabilityError!;
          }
          return integrationAvailability;
        }),
        ...overrides,
      ],
      child: MaterialApp(
        locale: locale,
        theme: theme,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: textScaler),
          child: child!,
        ),
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(body: Center(child: child)),
      ),
    );
  }
}

class _ScheduleTestRpc extends DesktopRpc {
  _ScheduleTestRpc()
    : super(EcoCenterClient(store: CredentialStore()), 'desktop');
}

List<Override> _scheduleWorkspaceOverrides({
  Map<String, bool> projectEnabled = const {},
  Future<void>? waitForProject,
}) => [
  desktopRpcProvider.overrideWithValue(_ScheduleTestRpc()),
  desktopBindReadyOverrideProvider.overrideWithValue(true),
  workflowSettingsProvider.overrideWith((ref) async => null),
  projectIntegrationsSettingsProvider('/workspace').overrideWith((ref) async {
    if (waitForProject != null) await waitForProject;
    return ProjectIntegrationsSettingsSnapshot(
      workspacePath: '/workspace',
      enabled: projectEnabled,
    );
  }),
];

class _FailingConfigRpc extends DesktopRpc {
  _FailingConfigRpc()
    : super(EcoCenterClient(store: CredentialStore()), 'desktop');

  @override
  Future<ThreadSummary> updateRuntimeConfig({
    ThreadToolToggle? toolToggle,
    required String threadId,
    required ThreadRuntimeConfigInput runtimeConfig,
  }) async => throw StateError('Save rejected');
}

class _GrokRpc extends DesktopRpc {
  _GrokRpc() : super(EcoCenterClient(store: CredentialStore()), 'desktop');
  final reads = <String>[];
  final refreshes = <String>[];
  int used = 20;

  @override
  Future<GrokQuotaSnapshot?> grokQuotaSnapshot(String threadId) async {
    reads.add(threadId);
    return GrokQuotaSnapshot.fromJson({
      'id': 'work',
      'name': 'Work',
      'canRefresh': true,
      'quota': {
        'planType': 'Pro',
        'fetchedAt': 1760000000000,
        'resetAt': 1760100000000,
        'buckets': [
          {'kind': 'total', 'usedPercent': used},
        ],
      },
    });
  }

  @override
  Future<String?> refreshGrokQuota(String accountId) async {
    refreshes.add(accountId);
    used = 50;
    return null;
  }
}

class _AntigravityModelRpc extends DesktopRpc {
  _AntigravityModelRpc(this.thread)
    : super(EcoCenterClient(store: CredentialStore()), 'desktop');

  final ThreadSummary thread;
  String? catalogThreadId;
  int catalogRequests = 0;
  int thinkingRequests = 0;
  String? refreshedThreadId;
  String? refreshedAccountId;
  String? thinkingModelId;
  ThreadToolToggle? lastToolToggle;
  Map<String, dynamic>? savedConfig;
  final List<({String accountId, bool force, String? loginGeneration})>
  quotaQueries = [];
  bool _refreshedQuota = false;

  AntigravityAccountQuota _workQuota() => AntigravityAccountQuota(
    fetchedAt: _refreshedQuota ? 1760000100000 : 1760000000000,
    windows: [
      const AntigravityQuotaWindow(
        id: 'gemini_weekly',
        group: 'gemini models',
        name: 'Gemini Weekly',
        window: 'weekly',
        remainingFraction: 0.65,
        resetAt: 1760600000000,
      ),
      AntigravityQuotaWindow(
        id: 'gemini_5h',
        group: 'gemini models',
        name: 'Gemini 5h',
        window: '5h',
        remainingFraction: _refreshedQuota ? 0.75 : 0.82,
        resetAt: 1760018000000,
      ),
      const AntigravityQuotaWindow(
        id: 'claude_5h',
        group: 'claude and gpt models',
        name: 'Claude & GPT 5h',
        window: '5h',
        remainingFraction: 0.4,
        resetAt: 1760018000000,
      ),
    ],
  );

  static const _personalQuota = AntigravityAccountQuota(
    fetchedAt: 1760000000000,
    windows: [
      AntigravityQuotaWindow(
        id: 'claude_5h',
        group: 'claude and gpt models',
        name: 'Claude & GPT 5h',
        window: '5h',
        remainingFraction: 0.9,
        resetAt: 1760018000000,
      ),
    ],
  );

  @override
  Future<List<AntigravityAccountSummary>> listAntigravityAccounts() async => [
    AntigravityAccountSummary(
      id: 'agy_test',
      name: 'Work AGY',
      connected: true,
      loginGeneration: 'login_1',
      quota: _workQuota(),
    ),
    const AntigravityAccountSummary(
      id: 'agy_alt',
      name: 'Personal AGY',
      connected: true,
      loginGeneration: 'login_2',
      quota: _personalQuota,
    ),
    const AntigravityAccountSummary(
      id: 'agy_offline',
      name: 'Offline AGY',
      connected: false,
    ),
  ];

  @override
  Future<AntigravityAccountQuota> queryAntigravityAccountQuota(
    String accountId, {
    bool force = true,
    String? loginGeneration,
  }) async {
    quotaQueries.add((
      accountId: accountId,
      force: force,
      loginGeneration: loginGeneration,
    ));
    if (accountId == 'agy_test') {
      if (force) _refreshedQuota = true;
      return _workQuota();
    }
    return _personalQuota;
  }

  @override
  Future<AntigravityModelCatalog> listAntigravityAccountCatalog(
    String accountId, {
    String? modelId,
  }) async {
    if (accountId == 'agy_alt') {
      return const AntigravityModelCatalog(
        modelId: 'claude-sonnet-agy',
        models: [
          AcpModelOption(
            id: 'claude-sonnet-agy',
            displayName: 'Claude Sonnet AGY',
            current: true,
            isDefault: true,
          ),
        ],
        thinkingLevels: {'low': 'Low', 'high': 'High'},
        currentThinkingLevel: 'high',
      );
    }
    return const AntigravityModelCatalog(
      modelId: 'gemini-pro',
      models: [
        AcpModelOption(
          id: 'gemini-pro',
          displayName: 'Gemini Pro',
          current: true,
          isDefault: true,
        ),
        AcpModelOption(
          id: 'gemini-flash',
          displayName: 'Gemini Flash',
          current: false,
          isDefault: false,
        ),
      ],
      thinkingLevels: {'high': 'High', 'low': 'Low'},
      currentThinkingLevel: 'high',
    );
  }

  @override
  Future<void> refreshAntigravityAccountModels(String accountId) async {
    refreshedAccountId = accountId;
  }

  @override
  Future<List<AcpModelOption>> listAntigravityModels(String threadId) async {
    catalogRequests++;
    catalogThreadId = threadId;
    return const [
      AcpModelOption(
        id: 'gemini-pro',
        displayName: 'Gemini Pro',
        current: true,
        isDefault: true,
      ),
      AcpModelOption(
        id: 'gemini-flash',
        displayName: 'Gemini Flash',
        current: false,
        isDefault: false,
      ),
    ];
  }

  @override
  Future<ThreadListInitialResult> listInitialThreads() async =>
      ThreadListInitialResult(threads: [thread], pages: const {});

  @override
  Future<List<ThreadSummary>> listThreads() async => [thread];

  @override
  Future<ThreadSummary?> getThread(String threadId) async => thread;

  @override
  Future<ThreadSummary> updateRuntimeConfig({
    ThreadToolToggle? toolToggle,
    required String threadId,
    required ThreadRuntimeConfigInput runtimeConfig,
  }) async {
    lastToolToggle = toolToggle;
    savedConfig = runtimeConfig.toJson();
    return thread.copyWith(runtimeConfig: runtimeConfig);
  }

  @override
  Future<AntigravityThinkingOptions> getAntigravityThinkingOptions(
    String threadId, {
    String? modelId,
  }) async {
    thinkingRequests++;
    thinkingModelId = modelId;
    return modelId == 'gemini-flash'
        ? const AntigravityThinkingOptions(
            modelId: 'gemini-flash',
            levels: {'minimal': 'Minimal', 'balanced': 'Balanced'},
            currentLevel: 'balanced',
          )
        : const AntigravityThinkingOptions(
            modelId: 'gemini-pro',
            levels: {'high': 'High', 'low': 'Low'},
            currentLevel: 'low',
          );
  }

  @override
  Future<void> refreshAntigravityModels(String threadId) async {
    refreshedThreadId = threadId;
  }
}

class _OpaqueAntigravityModelRpc extends _AntigravityModelRpc {
  _OpaqueAntigravityModelRpc(super.thread);

  @override
  Future<List<AcpModelOption>> listAntigravityModels(String threadId) async {
    return const [
      AcpModelOption(
        id: 'MODEL_PLACEHOLDER_M37',
        displayName: 'Gemini 4 Neon',
        current: true,
        isDefault: true,
      ),
      AcpModelOption(
        id: 'MODEL_PLACEHOLDER_M35',
        displayName: 'Claude Sonnet 4.6',
        current: false,
        isDefault: false,
      ),
    ];
  }
}
