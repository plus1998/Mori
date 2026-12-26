import 'dart:async';

import 'package:eco_mobile/core/models/eco_types.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/models/thread_runtime_config.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/composer/session_composer.dart';
import 'package:eco_mobile/features/threads/composer_prediction_provider.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeDesktopRpc extends DesktopRpc {
  _FakeDesktopRpc({this.onGet})
    : super(EcoCenterClient(store: CredentialStore()), 'desktop-1');

  final Future<ComposerPrediction?> Function(String threadId)? onGet;
  final List<String> cancelledThreadIds = [];

  @override
  Future<ComposerPrediction?> getComposerPrediction(String threadId) {
    return onGet?.call(threadId) ?? Future.value(null);
  }

  @override
  Future<void> cancelComposerPrediction(String threadId) async {
    cancelledThreadIds.add(threadId);
  }
}

void main() {
  test('ComposerPrediction.fromJson parses valid payloads and rejects bad shapes', () {
    expect(
      ComposerPrediction.fromJson({
        'threadId': 'thr_1',
        'sourceTurnId': 'turn_1',
        'suggestion': '  Run tests now  ',
      }),
      const ComposerPrediction(
        threadId: 'thr_1',
        sourceTurnId: 'turn_1',
        suggestion: 'Run tests now',
      ),
    );
    expect(
      ComposerPrediction.fromJson({
        'threadId': 'thr_1',
        'sourceTurnId': 'turn_1',
        'suggestion': '   ',
      }).suggestion,
      isNull,
    );
    expect(
      ComposerPrediction.fromJson({
        'threadId': 'thr_1',
        'sourceTurnId': 'turn_1',
        'suggestion': null,
      }).suggestion,
      isNull,
    );
    expect(
      () => ComposerPrediction.fromJson({
        'threadId': '',
        'sourceTurnId': 'turn_1',
        'suggestion': 'hi',
      }),
      throwsFormatException,
    );
    expect(
      () => ComposerPrediction.fromJson({
        'threadId': 'thr_1',
        'sourceTurnId': 'turn_1',
        'suggestion': 123,
      }),
      throwsFormatException,
    );
  });

  test('usesChatGptLogin matches Codex openai main model semantics', () {
    final codexOpenAi = ThreadRuntimeConfig(
      subagentEnabled: const {},
      sessionMode: 'agent',
      bashReviewMode: 'always',
      orchestrationSelection: const OrchestrationSelection(
        mainAgentConfigId: '',
        mainPrompt: BuiltinMainAgentPromptSelection(),
        subagents: NoneSubagentSelection(),
        mainModel: OrchestrationModelRef(
          providerId: 'openai',
          modelId: 'gpt-5-codex',
        ),
      ),
    );
    final codexOther = ThreadRuntimeConfig(
      subagentEnabled: const {},
      sessionMode: 'agent',
      bashReviewMode: 'always',
      orchestrationSelection: const OrchestrationSelection(
        mainAgentConfigId: '',
        mainPrompt: BuiltinMainAgentPromptSelection(),
        subagents: NoneSubagentSelection(),
        mainModel: OrchestrationModelRef(
          providerId: 'anthropic',
          modelId: 'claude-sonnet-4',
        ),
      ),
    );
    expect(usesChatGptLogin(coreKind: 'codex', runtimeConfig: codexOpenAi), isTrue);
    expect(usesChatGptLogin(coreKind: 'claude', runtimeConfig: codexOpenAi), isFalse);
    expect(usesChatGptLogin(coreKind: 'codex', runtimeConfig: codexOther), isFalse);
    expect(usesChatGptLogin(coreKind: 'codex', runtimeConfig: null), isFalse);
  });

  test('WorkflowSettingsSnapshot preserves composerPredictionsEnabled', () {
    final defaults = WorkflowSettingsSnapshot.fromJson({'sessionMode': 'agent'});
    expect(defaults.composerPredictionsEnabled, isTrue);
    expect(defaults.toJson()['composerPredictionsEnabled'], isTrue);

    final disabled = WorkflowSettingsSnapshot.fromJson({
      'sessionMode': 'agent',
      'composerPredictionsEnabled': false,
    });
    expect(disabled.composerPredictionsEnabled, isFalse);
    expect(disabled.toJson()['composerPredictionsEnabled'], isFalse);
  });

  test('composerPredictionProvider fetches, applies push events, guards stale responses, and cancels', () async {
    final completer = Completer<ComposerPrediction?>();
    final eventController = StreamController<EcoEventEnvelope>.broadcast();
    final rpc = _FakeDesktopRpc(onGet: (_) => completer.future);

    final container = ProviderContainer(
      overrides: [
        desktopRpcProvider.overrideWithValue(rpc),
        workflowSettingsProvider.overrideWith(
          (ref) async => const WorkflowSettingsSnapshot(
            sessionMode: 'agent',
            composerPredictionsEnabled: true,
          ),
        ),
        ecoEventsProvider.overrideWith((ref) => eventController.stream),
      ],
    );
    addTearDown(() async {
      await eventController.close();
      container.dispose();
    });

    await container.read(workflowSettingsProvider.future);
    final sub = container.listen(
      composerPredictionProvider('thr_1'),
      (_, _) {},
    );
    addTearDown(sub.close);

    // Push arrives while initial fetch is still in flight.
    eventController.add(
      const EcoEventEnvelope(
        id: 'evt-1',
        kind: 'composer.prediction_updated',
        source: 'desktop',
        occurredAt: '',
        threadId: 'thr_1',
        payload: {
          'threadId': 'thr_1',
          'sourceTurnId': 'turn_2',
          'suggestion': 'Fresh push suggestion',
        },
      ),
    );
    await Future<void>.delayed(Duration.zero);
    expect(
      container.read(composerPredictionProvider('thr_1'))?.suggestion,
      'Fresh push suggestion',
    );

    // Stale fetch completes afterwards and must NOT overwrite the push.
    completer.complete(
      const ComposerPrediction(
        threadId: 'thr_1',
        sourceTurnId: 'turn_1',
        suggestion: 'Stale fetched suggestion',
      ),
    );
    await Future<void>.delayed(Duration.zero);
    expect(
      container.read(composerPredictionProvider('thr_1'))?.suggestion,
      'Fresh push suggestion',
    );

    // Other thread event is ignored.
    eventController.add(
      const EcoEventEnvelope(
        id: 'evt-2',
        kind: 'composer.prediction_updated',
        source: 'desktop',
        occurredAt: '',
        threadId: 'thr_other',
        payload: {
          'threadId': 'thr_other',
          'sourceTurnId': 'turn_3',
          'suggestion': 'Wrong thread',
        },
      ),
    );
    await Future<void>.delayed(Duration.zero);
    expect(
      container.read(composerPredictionProvider('thr_1'))?.suggestion,
      'Fresh push suggestion',
    );

    // Dismiss clears immediately and notifies desktop.
    container.read(composerPredictionProvider('thr_1').notifier).dismiss();
    expect(container.read(composerPredictionProvider('thr_1')), isNull);
    expect(rpc.cancelledThreadIds, ['thr_1']);
  });

  testWidgets('SessionComposer displays prediction bar, accepts into draft, and dismisses on typing or close', (
    tester,
  ) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    var accepted = 0;
    var dismissed = 0;
    String? prediction = 'Run the unit tests';

    Widget buildHarness(StateSetter setHostState) {
      return ProviderScope(
        overrides: [
          desktopRpcProvider.overrideWithValue(null),
          modelSettingsProvider.overrideWith((ref) async => null),
          asrStatusProvider.overrideWith((ref) async => null),
        ],
        child: MaterialApp(
          theme: buildEcoLightTheme(),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: SessionComposer(
              controller: controller,
              attachments: const [],
              runtimeConfig: buildDefaultRuntimeConfig(),
              threadId: 'thr_1',
              isRunning: false,
              hasActivity: true,
              prediction: prediction,
              onAcceptPrediction: () {
                accepted += 1;
                setHostState(() => prediction = null);
              },
              onDismissPrediction: () {
                dismissed += 1;
                setHostState(() => prediction = null);
              },
              onPickImage: () async => false,
              onRemoveAttachment: (_) {},
              onSend: () {},
              onStop: () {},
              onRuntimeConfigChanged: (_) {},
            ),
          ),
        ),
      );
    }

    await tester.pumpWidget(
      StatefulBuilder(builder: (_, setState) => buildHarness(setState)),
    );
    await tester.pump();

    expect(find.text('Run the unit tests'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('composer-prediction-accept')));
    await tester.pump();
    expect(accepted, 1);
    expect(dismissed, 0);
    expect(controller.text, 'Run the unit tests');
    expect(find.byKey(const ValueKey('composer-prediction-accept')), findsNothing);

    // Typing non-empty text dismisses an active prediction once.
    controller.clear();
    await tester.pumpWidget(
      StatefulBuilder(
        builder: (_, setState) {
          prediction = 'Check the git diff';
          return buildHarness(setState);
        },
      ),
    );
    await tester.pump();
    expect(find.text('Check the git diff'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'hi');
    await tester.pump();
    expect(dismissed, 1);

    // Close button dismisses prediction.
    controller.clear();
    await tester.pumpWidget(
      StatefulBuilder(
        builder: (_, setState) {
          prediction = 'Deploy to staging';
          return buildHarness(setState);
        },
      ),
    );
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('composer-prediction-dismiss')));
    await tester.pump();
    expect(dismissed, 2);
  });
}
