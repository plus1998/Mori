import 'dart:async';

import 'package:adaptive_platform_ui/adaptive_platform_ui.dart'
    show PlatformInfo;
import 'package:eco_mobile/core/models/account_quota_pool_switch.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/providers/desktop_bind_ready.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/composer/session_composer.dart';
import 'package:eco_mobile/features/composer/account_quota_pool_suggestion.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/features/threads/thread_session_screen.dart';
import 'package:eco_mobile/features/threads/thread_session_menu.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'account_quota_pool_test_support.dart';

const _id = 'fixture-session';

const _config = ThreadRuntimeConfig(
  orchestrationSelection: OrchestrationSelection(
    mainAgentConfigId: '',
    mainModel: OrchestrationModelRef(
      providerId: 'openai',
      modelId: 'fixture-model',
      accountId: 'one',
      thinkingEffort: 'high',
      serviceTier: 'ultrafast',
    ),
    mainPrompt: BuiltinMainAgentPromptSelection(),
    subagents: NoneSubagentSelection(),
  ),
  subagentEnabled: {'coder': false},
  sessionMode: 'agent',
  bashReviewMode: 'always',
  mcpServersEnabled: {'fixture-mcp': false},
);

/// Synthetic transport, not a mocked screen callback. Thread bootstrap,
/// snapshot freshness, model preservation, command envelope and receipt parsing
/// go through the actual DesktopRpc and ThreadSessionScreen.
class _SessionWire extends QuotaPoolWire {
  final commands = <Map<String, dynamic>>[];
  final mutationReply = Completer<Map<String, dynamic>>();
  bool failMutation = false;
  String? receiptThreadId;
  String? receiptAccountId;

  Map<String, dynamic> thread({
    String id = _id,
    ThreadRuntimeConfig config = _config,
  }) => {
    'id': id,
    'title': 'Fixture live conversation',
    'prompt': 'Fixture initial request',
    'workspacePath': '',
    'status': 'completed',
    'coreKind': 'codex',
    'createdAt': '2026-01-01T00:00:00.000Z',
    'updatedAt': '2026-01-01T00:00:00.000Z',
    'runtimeConfig': config.toJson(),
  };

  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    if (channel.startsWith('quota-pools:')) {
      return super.invoke<T>(
        desktopDeviceId,
        channel,
        args,
        deadlineMs: deadlineMs,
      );
    }
    expect(desktopDeviceId, 'fixture-desktop');
    calls.add((channel: channel, args: args));
    switch (channel) {
      case 'thread:session-bootstrap':
        expect(args, [_id]);
        return {'thread': thread()} as T;
      case 'thread:list-initial':
        return {
              'threads': [thread()],
              'pages': <String, dynamic>{},
            }
            as T;
      case 'thread:get':
        expect(args, [_id]);
        return thread() as T;
      case 'conversation:head':
        expect(args, [_id]);
        return {
              'protocolVersion': 2,
              'storeEpoch': 'fixture-epoch',
              'conversationId': _id,
              'lastSeq': 10,
              'historyRevision': 7,
            }
            as T;
      case 'thread:update-runtime-config':
        final command = Map<String, dynamic>.from(args.single as Map);
        commands.add(command);
        if (failMutation) throw StateError('synthetic rejected command');
        return (await mutationReply.future) as T;
      case 'model-settings:get':
        return <String, dynamic>{} as T;
      case 'workflow-settings:get':
        return {'sessionMode': 'agent', 'composerPredictionsEnabled': false}
            as T;
      case 'mcp-settings:get':
        return {'servers': []} as T;
      case 'multi-agents:snapshot':
        return <String, dynamic>{} as T;
      case 'settings:digest':
        return {'digest': 'fixture-digest'} as T;
      case 'image-display-artifacts:list':
      case 'thread:follow-up-list':
        return <dynamic>[] as T;
      case 'composer-draft:get':
      case 'composer-prediction:get':
      case 'asr-settings:get-status':
        return null as T;
      default:
        // No unmodelled external write is allowed to succeed.
        throw StateError('Unexpected fixture command: $channel');
    }
  }

  void acknowledge() {
    final next = ThreadRuntimeConfig.fromJson(
      Map<String, dynamic>.from(commands.single['runtimeConfig'] as Map),
    );
    final selection = next.orchestrationSelection!;
    final applied = receiptAccountId == null
        ? next
        : next.copyWith(
            orchestrationSelection: selection.copyWith(
              mainModel: codexModelForQuotaPoolAccount(
                selection.mainModel!,
                receiptAccountId!,
              ),
            ),
          );
    if (receiptThreadId == null && receiptAccountId == null) {
      current = 'two';
      recommended = 'two';
    }
    mutationReply.complete({
      'thread': thread(id: receiptThreadId ?? _id, config: applied),
    });
  }
}

/// The policy permits a harness handoff only in this completed conversation.
/// Keep the same thread id and expose the actual selected account/model through
/// the existing desktop catalog and mutation result shapes.
class _CrossHarnessWire extends _SessionWire {
  _CrossHarnessWire(this.target);

  final String target;
  final String targetModel = 'fixture-acp-model';
  String get targetAccount => target == 'grok' ? 'grok-base' : 'gemini';
  ThreadRuntimeConfig? appliedConfig;

  @override
  Map<String, dynamic> thread({
    String id = _id,
    ThreadRuntimeConfig config = _config,
  }) => {
    ...super.thread(id: id, config: appliedConfig ?? config),
    if (appliedConfig != null) ...{'coreKind': 'acp', 'acpAgentId': target},
  };

  @override
  Map<String, dynamic> snapshot() {
    final result = super.snapshot();
    final providers = result['providers'] as Map;
    result['canSwitchHarness'] = true;
    // The idle conversation is authorized to use this available target.
    final destination = providers[target] as Map;
    destination.remove('blockedReason');
    destination['poolRecommendedId'] = targetAccount;
    if (appliedConfig != null) {
      result['currentHarness'] = target;
      result['initialTab'] = target;
      destination['currentId'] = targetAccount;
      (destination['accounts'] as List).single['canSwitch'] = false;
      final codex = providers['codex'] as Map;
      codex.remove('currentId');
      codex.remove('recommendedId');
    }
    return result;
  }

  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    expect(desktopDeviceId, 'fixture-desktop');
    if (channel == 'thread:switch-harness') {
      calls.add((channel: channel, args: args));
      commands.add(Map<String, dynamic>.from(args.single as Map));
      return (await mutationReply.future) as T;
    }
    final model = {
      'id': targetModel,
      'displayName': 'Fixture ACP model',
      'current': true,
      'default': true,
    };
    if (channel == 'grok:models-list' && target == 'grok') {
      expect(args, [targetAccount]);
      calls.add((channel: channel, args: args));
      return [model] as T;
    }
    if (channel == 'antigravity:thread-models-list' &&
        target == 'antigravity') {
      expect(args, [_id]);
      calls.add((channel: channel, args: args));
      return [model] as T;
    }
    if (channel == 'antigravity:models-list' && target == 'antigravity') {
      expect(args.first, targetAccount);
      calls.add((channel: channel, args: args));
      return {
            'models': [model],
            'modelId': targetModel,
            'thinkingLevels': [
              {'value': 'high', 'label': 'High'},
            ],
            'currentThinkingLevel': 'high',
          }
          as T;
    }
    return super.invoke<T>(
      desktopDeviceId,
      channel,
      args,
      deadlineMs: deadlineMs,
    );
  }

  @override
  void acknowledge() {
    appliedConfig = ThreadRuntimeConfig.fromJson(
      Map<String, dynamic>.from(commands.single['runtimeConfig'] as Map),
    );
    mutationReply.complete({'thread': thread()});
  }
}

Future<ProviderContainer> _openSession(
  WidgetTester tester,
  _SessionWire wire,
) async {
  SharedPreferences.setMockInitialValues({});
  tester.view.physicalSize = const Size(390, 844);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        desktopRpcProvider.overrideWithValue(
          DesktopRpc(wire, 'fixture-desktop'),
        ),
        desktopBindReadyOverrideProvider.overrideWithValue(true),
        selectedDesktopIdProvider.overrideWith((_) => 'fixture-desktop'),
        selectedDesktopLabelProvider.overrideWithValue('Fixture PC'),
        credentialsProvider.overrideWith(
          (_) async =>
              const AppCredentials(supabaseUrl: '', userId: 'fixture-mobile'),
        ),
        remotePrincipalProvider.overrideWithValue('fixture-mobile'),
        ecoEventsProvider.overrideWith((_) => const Stream.empty()),
        connectionStatusProvider.overrideWith((_) => const Stream.empty()),
        // No native database/plugin or personal data needed for this route.
        conversationV2CacheProvider.overrideWithValue(null),
      ],
      child: MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        theme: buildEcoLightTheme(),
        home: const ThreadSessionScreen(threadId: _id),
      ),
    ),
  );
  final container = ProviderScope.containerOf(
    tester.element(find.byType(ThreadSessionScreen)),
  );
  await tester.pumpAndSettle();
  expect(find.text('Fixture live conversation'), findsOneWidget);
  expect(find.byType(SessionComposer), findsOneWidget);
  expect(_composerAccount(tester), 'one');
  expect(_currentAccount(container), 'one');
  expect(tester.takeException(), isNull);
  return container;
}

String? _composerAccount(WidgetTester tester) => tester
    .widget<SessionComposer>(find.byType(SessionComposer))
    .runtimeConfig
    .orchestrationSelection
    ?.mainModel
    ?.accountId;

String? _currentAccount(ProviderContainer container) => container
    .read(threadSessionProvider(_id))
    .thread
    ?.runtimeConfig
    ?.orchestrationSelection
    ?.mainModel
    ?.accountId;

Future<void> _openPool(WidgetTester tester) async {
  await tester.tap(
    find.descendant(
      of: find.byType(ThreadSessionMenuButton),
      matching: find.byTooltip('More'),
    ),
  );
  await tester.pumpAndSettle();
  await tester.tap(find.text('Quota pools'));
  await tester.pumpAndSettle();
  expect(find.text('Quota pools'), findsOneWidget);
  expect(find.text('Fixture Plus'), findsOneWidget);
}

Finder get _usePlus => find.descendant(
  of: find.byKey(const ValueKey('codex:two')),
  matching: find.text('Use account'),
);

/// Also run the actual composer entry on a device. This avoids relying on a
/// native iOS context-menu platform view being inspectable by Flutter finders.
void registerComposerQuotaEntryTest() {
  testWidgets(
    'real session composer recommendation uses the exact remote command and confirmed receipt',
    (tester) async {
      final wire = _SessionWire();
      final state = await _openSession(tester, wire);
      if (PlatformInfo.isIOS26OrHigher()) {
        // On a device, inspect the actual native popup platform-view payload
        // created by the real session toolbar, not the separate icon registry.
        final nativeMenu = tester.widget<UiKitView>(
          find.descendant(
            of: find.byType(ThreadSessionMenuButton),
            matching: find.byWidgetPredicate(
              (widget) =>
                  widget is UiKitView &&
                  widget.viewType ==
                      'adaptive_platform_ui/ios26_popup_menu_button',
            ),
          ),
        );
        final params = nativeMenu.creationParams! as Map;
        final labels = params['labels'] as List;
        final symbols = params['sfSymbols'] as List;
        final index = labels.indexOf('Quota pools');
        expect(index, greaterThanOrEqualTo(0));
        expect(symbols[index], 'gauge.with.dots.needle.50percent');
      }
      expect(
        find.text(
          'Quota pool suggests switching from Fixture Team to Fixture Plus.',
        ),
        findsOneWidget,
      );
      expect(wire.commands, isEmpty);
      final switchButton = find.descendant(
        of: find.byType(AccountQuotaPoolSuggestion),
        matching: find.text('Use account'),
      );
      await tester.ensureVisible(switchButton);
      await tester.tap(switchButton);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));
      expect(wire.commands, hasLength(1));
      expect(wire.commands.single, containsPair('threadId', _id));
      expect(
        wire.commands.single,
        containsPair('principalId', 'fixture-mobile'),
      );
      expect(wire.commands.single, containsPair('expectedHistoryRevision', 7));
      expect(_currentAccount(state), 'one');
      expect(_composerAccount(tester), 'one');
      wire.acknowledge();
      await tester.pumpAndSettle();
      expect(_currentAccount(state), 'two');
      expect(_composerAccount(tester), 'two');
      expect(
        find.text(
          'Quota pool suggests switching from Fixture Team to Fixture Plus.',
        ),
        findsNothing,
      );
      expect(
        wire.calls.any(
          (c) =>
              c.channel == 'thread:switch-harness' ||
              c.channel == 'thread:start' ||
              c.channel == 'workflow-settings:save',
        ),
        isFalse,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}

void main() {
  registerComposerQuotaEntryTest();
  testWidgets(
    'real session More > quota pool uses exact Codex receipt before changing composer',
    (tester) async {
      final wire = _SessionWire();
      final state = await _openSession(tester, wire);
      expect(wire.commands, isEmpty);
      await _openPool(tester);
      expect(wire.commands, isEmpty);
      expect(_usePlus, findsOneWidget);
      await tester.ensureVisible(_usePlus);
      await tester.tap(_usePlus);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));
      expect(wire.commands, hasLength(1));
      final command = wire.commands.single;
      expect(command['threadId'], _id);
      expect(command['principalId'], 'fixture-mobile');
      expect(command['clientCommandId'], startsWith('command_runtime-config_'));
      expect(command['expectedHistoryRevision'], 7);
      final config = ThreadRuntimeConfig.fromJson(
        Map<String, dynamic>.from(command['runtimeConfig'] as Map),
      );
      expect(config.orchestrationSelection!.mainModel!.accountId, 'two');
      expect(
        config.orchestrationSelection!.mainModel!.modelId,
        'fixture-model',
      );
      expect(config.orchestrationSelection!.mainModel!.thinkingEffort, 'high');
      expect(config.orchestrationSelection!.mainModel!.serviceTier, 'default');
      expect(config.mcpServersEnabled, {'fixture-mcp': false});
      expect(
        config.subagentEnabled,
        ThreadRuntimeConfig.fromJson(_config.toJson()).subagentEnabled,
      );
      expect(_currentAccount(state), 'one');
      expect(_composerAccount(tester), 'one');
      wire.acknowledge();
      await tester.pumpAndSettle();
      expect(find.text('Quota pools'), findsNothing);
      expect(
        find.text(
          'Quota pool suggests switching from Fixture Team to Fixture Plus.',
        ),
        findsNothing,
      );
      expect(_currentAccount(state), 'two');
      expect(_composerAccount(tester), 'two');
      expect(
        wire.calls.any(
          (c) =>
              c.channel == 'thread:switch-harness' ||
              c.channel == 'thread:start' ||
              c.channel == 'workflow-settings:save',
        ),
        isFalse,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  for (final provider in ['grok', 'antigravity']) {
    testWidgets(
      'real session More > quota pool uses exact cross-Harness $provider handoff',
      (tester) async {
        final wire = _CrossHarnessWire(provider);
        final state = await _openSession(tester, wire);
        await _openPool(tester);
        await tester.tap(
          find.text(provider == 'grok' ? 'Grok' : 'Antigravity'),
        );
        await tester.pumpAndSettle();
        final useTarget = find.descendant(
          of: find.byKey(ValueKey('$provider:${wire.targetAccount}')),
          matching: find.text('Use account'),
        );
        expect(useTarget, findsOneWidget);
        expect(wire.commands, isEmpty);
        await tester.ensureVisible(useTarget);
        await tester.tap(useTarget);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));
        expect(wire.commands, hasLength(1));
        expect(
          wire.calls.where((c) => c.channel == 'thread:switch-harness'),
          hasLength(1),
        );
        final command = wire.commands.single;
        expect(command['threadId'], _id);
        expect(command['principalId'], 'fixture-mobile');
        expect(
          command['clientCommandId'],
          startsWith('command_switch-harness_'),
        );
        expect(command['expectedHistoryRevision'], 7);
        expect(command['coreKind'], 'acp');
        expect(command['acpAgentId'], provider);
        expect(
          wire.calls
              .where((c) => c.channel == '$provider:models-list')
              .first
              .args,
          [wire.targetAccount],
        );
        final sent = ThreadRuntimeConfig.fromJson(
          Map<String, dynamic>.from(command['runtimeConfig'] as Map),
        );
        if (provider == 'grok') {
          expect(sent.grokAccountId, wire.targetAccount);
          expect(sent.grokModelId, wire.targetModel);
        } else {
          expect(sent.antigravityAccountId, wire.targetAccount);
          expect(sent.antigravityLoginGeneration, 'g1');
          expect(sent.antigravityModelId, wire.targetModel);
          expect(sent.antigravityThinkingLevel, 'high');
        }
        expect(sent.mcpServersEnabled, {'fixture-mcp': false});
        expect(_currentAccount(state), 'one');
        expect(_composerAccount(tester), 'one');
        expect(
          tester.widget<SessionComposer>(find.byType(SessionComposer)).coreKind,
          'codex',
        );
        wire.acknowledge();
        await tester.pumpAndSettle();
        final confirmed = state.read(threadSessionProvider(_id)).thread!;
        expect(confirmed.id, _id);
        expect(confirmed.coreKind, 'acp');
        expect(confirmed.acpAgentId, provider);
        final composer = tester.widget<SessionComposer>(
          find.byType(SessionComposer),
        );
        expect(composer.coreKind, 'acp');
        expect(composer.acpAgentId, provider);
        if (provider == 'grok') {
          expect(confirmed.runtimeConfig!.grokAccountId, wire.targetAccount);
          expect(composer.runtimeConfig.grokAccountId, wire.targetAccount);
          expect(composer.runtimeConfig.grokModelId, wire.targetModel);
        } else {
          expect(
            confirmed.runtimeConfig!.antigravityAccountId,
            wire.targetAccount,
          );
          expect(
            composer.runtimeConfig.antigravityAccountId,
            wire.targetAccount,
          );
          expect(composer.runtimeConfig.antigravityModelId, wire.targetModel);
          expect(composer.runtimeConfig.antigravityLoginGeneration, 'g1');
        }
        expect(find.text('Quota pools'), findsNothing);
        expect(
          find.text(
            'Quota pool suggests switching from Fixture Team to Fixture Plus.',
          ),
          findsNothing,
        );
        expect(
          wire.calls.any(
            (c) => const {
              'thread:update-runtime-config',
              'thread:start',
              'workflow-settings:save',
            }.contains(c.channel),
          ),
          isFalse,
        );
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
  }

  for (final scenario in [
    'blocked',
    'stale',
    'wrong thread',
    'wrong account',
    'rejected',
  ]) {
    testWidgets(
      'real session More > quota pool rejects $scenario without changing the route',
      (tester) async {
        final wire = _SessionWire()..block = scenario == 'blocked';
        final state = await _openSession(tester, wire);
        await _openPool(tester);
        if (scenario == 'blocked') {
          expect(_usePlus, findsNothing);
          expect(
            find.text(
              'Wait for the current conversation to finish before switching.',
            ),
            findsOneWidget,
          );
        } else {
          if (scenario == 'stale') wire.version = 'new-version';
          if (scenario == 'wrong thread') wire.receiptThreadId = 'other-thread';
          if (scenario == 'wrong account') {
            wire.receiptAccountId = 'other-account';
          }
          if (scenario == 'rejected') wire.failMutation = true;
          await tester.ensureVisible(_usePlus);
          await tester.tap(_usePlus);
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 200));
          if (scenario == 'wrong thread' || scenario == 'wrong account') {
            expect(wire.commands, hasLength(1));
            wire.acknowledge();
          }
          await tester.pumpAndSettle();
          expect(
            find.text(
              scenario == 'stale'
                  ? 'The account or session changed. Check the recommendation again.'
                  : 'Could not confirm this change. Check the latest account status before retrying.',
            ),
            findsOneWidget,
          );
        }
        expect(
          wire.commands,
          hasLength(const {'blocked', 'stale'}.contains(scenario) ? 0 : 1),
        );
        expect(_currentAccount(state), 'one');
        expect(_composerAccount(tester), 'one');
        expect(find.text('Quota pools'), findsOneWidget);
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
  }
}
