import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/models/git_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/providers/desktop_bind_ready.dart';
import 'package:eco_mobile/core/theme/eco_icons.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/core/widgets/eco_model_cascade.dart';
import 'package:eco_mobile/features/composer/composer_main_model_picker.dart';
import 'package:eco_mobile/features/composer/composer_controls.dart';
import 'package:eco_mobile/features/composer/composer_thinking_slider.dart';
import 'package:eco_mobile/features/composer/session_composer.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'account_quota_pool_test_support.dart';

const _rasterPath = String.fromEnvironment('MORI_MODEL_PICKER_RASTERS');
const _surfaceKey = ValueKey('picker-raster-surface');
const _catalogueKey = ValueKey('composer-model-catalogue');
const _neonId = 'fixture-neon';
const _neonModel = 'gemini-4-neon';
const _direct = ThreadRuntimeConfig(
  orchestrationSelection: OrchestrationSelection(
    mainAgentConfigId: '',
    mainModel: OrchestrationModelRef(
      providerId: 'fixture-provider',
      modelId: 'fixture-direct',
      candidateModelId: 'fixture-candidate',
      thinkingEffort: 'high',
    ),
    mainPrompt: BuiltinMainAgentPromptSelection(),
    subagents: NoneSubagentSelection(),
  ),
  subagentEnabled: {},
  sessionMode: 'agent',
  bashReviewMode: 'always',
);
const _neon = ThreadRuntimeConfig(
  antigravityAccountId: _neonId,
  antigravityLoginGeneration: 'fixture-neon-v1',
  antigravityModelId: _neonModel,
  antigravityThinkingLevel: 'high',
  subagentEnabled: {},
  sessionMode: 'agent',
  bashReviewMode: 'always',
);

const _candidates = [
  CandidateModelView(
    id: 'fixture-candidate',
    providerId: 'fixture-provider',
    modelId: 'fixture-direct',
    displayName: 'Fixture Reasoner',
    resolvedSupportsReasoning: true,
  ),
  CandidateModelView(
    id: 'fixture-plain',
    providerId: 'fixture-provider',
    modelId: 'fixture-no-reason',
    displayName: 'Fixture Non-Reasoning Model',
    resolvedSupportsReasoning: false,
  ),
];

/// Synthetic Neon catalogue/limits with real DesktopRpc DTO parsing. No live
/// credentials or network access; selecting the draft only updates its config.
class _PickerWire extends QuotaPoolWire {
  Map<String, dynamic> get quota => {
    'fetchedAt': 1800000000000,
    'windows': [
      {
        'id': 'gemini_5h',
        'group': 'gemini models',
        'name': 'Gemini 5h',
        'window': '5h',
        'remainingFraction': 0.82,
        'resetAt': 1800001800000,
      },
      {
        'id': 'gemini_weekly',
        'group': 'gemini models',
        'name': 'Gemini Weekly',
        'window': 'weekly',
        'remainingFraction': 0.65,
        'resetAt': 1800600000000,
      },
    ],
  };

  List<Map<String, dynamic>> get models => [
    {
      'id': _neonModel,
      'displayName': 'Gemini 4 Neon',
      'current': true,
      'default': true,
    },
    {'id': 'fixture-gemini-flash', 'displayName': 'Gemini Flash'},
    {'id': 'fixture-gemini-pro-preview', 'displayName': 'Gemini Pro Preview'},
    {'id': 'fixture-claude-sonnet', 'displayName': 'Claude Sonnet'},
    {'id': 'fixture-claude-opus', 'displayName': 'Claude Opus'},
    {'id': 'fixture-claude-haiku', 'displayName': 'Claude Haiku'},
    {'id': 'fixture-gpt-1', 'displayName': 'GPT Fixture Reasoner'},
    {'id': 'fixture-gpt-2', 'displayName': 'GPT Fixture Fast'},
    {'id': 'fixture-other', 'displayName': 'Fixture General Model'},
  ];

  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    expect(desktopDeviceId, 'fixture-desktop');
    switch (channel) {
      case 'antigravity:accounts-list':
        calls.add((channel: channel, args: args));
        return [
              {
                'id': _neonId,
                'name': 'Neon',
                'connected': true,
                'loginGeneration': 'fixture-neon-v1',
                'quota': quota,
              },
              {
                'id': 'fixture-disconnected',
                'name': 'Offline fixture',
                'connected': false,
              },
            ]
            as T;
      case 'antigravity:models-list':
        calls.add((channel: channel, args: args));
        expect(args.first, _neonId);
        final modelId = args.length > 1 ? args[1] : _neonModel;
        return {
              'models': models,
              'modelId': modelId,
              'thinkingLevels': modelId == 'fixture-claude-sonnet'
                  ? [
                      {'value': 'off', 'label': 'Off'},
                      {'value': 'balanced', 'label': 'Balanced'},
                    ]
                  : [
                      {'value': 'low', 'label': 'Low'},
                      {'value': 'high', 'label': 'High'},
                    ],
              'currentThinkingLevel': modelId == 'fixture-claude-sonnet'
                  ? 'balanced'
                  : 'high',
            }
            as T;
      case 'antigravity:models-refresh':
        calls.add((channel: channel, args: args));
        expect(args, [_neonId]);
        return <String, dynamic>{} as T;
      case 'antigravity:quota-query':
        calls.add((channel: channel, args: args));
        return quota as T;
      case 'asr-settings:get-status':
        return null as T;
      default:
        return super.invoke<T>(
          desktopDeviceId,
          channel,
          args,
          deadlineMs: deadlineMs,
        );
    }
  }
}

bool _rasterFontsLoaded = false;

Future<void> _loadRasterFonts(WidgetTester tester) async {
  if (_rasterPath.isEmpty || _rasterFontsLoaded) return;
  await tester.runAsync(() async {
    for (final font in [
      ('.AppleSystemUIFont', '/System/Library/Fonts/SFNS.ttf'),
      ('PickerProofCJK', '/System/Library/Fonts/Hiragino Sans GB.ttc'),
    ]) {
      final bytes = await File(font.$2).readAsBytes();
      final loader = FontLoader(font.$1)
        ..addFont(Future.value(ByteData.sublistView(bytes)));
      await loader.load();
    }
    final manifest =
        jsonDecode(await rootBundle.loadString('FontManifest.json')) as List;
    for (final family in manifest) {
      final loader = FontLoader(family['family'] as String);
      for (final font in family['fonts'] as List) {
        loader.addFont(rootBundle.load(font['asset'] as String));
      }
      await loader.load();
    }
    _rasterFontsLoaded = true;
  });
}

Future<void> _capture(WidgetTester tester, String name) async {
  if (_rasterPath.isEmpty) return;
  if (!_rasterPath.startsWith('/tmp/')) {
    throw ArgumentError('Use a temporary raster directory.');
  }
  final context = tester.element(find.byType(SessionComposer));
  await tester.runAsync(() async {
    await Future.wait([
      for (final asset in ['claude', 'codex', 'pi', 'grok', 'antigravity'])
        precacheImage(AssetImage('assets/harness-icons/$asset.png'), context),
      precacheImage(
        const AssetImage('assets/provider-icons/openai.png'),
        context,
      ),
    ]);
  });
  await tester.pumpAndSettle();
  final boundary = tester.renderObject<RenderRepaintBoundary>(
    find.byKey(_surfaceKey),
  );
  await tester.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    await Directory(_rasterPath).create(recursive: true);
    await File(
      '$_rasterPath/$name.png',
    ).writeAsBytes(bytes!.buffer.asUint8List());
    image.dispose();
  });
}

Widget _fixture({
  required _PickerWire wire,
  required Locale locale,
  required bool dark,
  required bool startAcp,
  double textScale = 1,
  required List<ThreadRuntimeConfigInput> changes,
  required TextEditingController prompt,
}) {
  var config = startAcp ? _neon : _direct;
  var core = startAcp ? 'acp' : 'claude';
  String? agent = startAcp ? 'antigravity' : null;
  var theme = dark ? buildEcoDarkTheme() : buildEcoLightTheme();
  if (_rasterPath.isNotEmpty) {
    theme = theme.copyWith(
      textTheme: theme.textTheme.apply(fontFamilyFallback: ['PickerProofCJK']),
      primaryTextTheme: theme.primaryTextTheme.apply(
        fontFamilyFallback: ['PickerProofCJK'],
      ),
    );
  }
  return RepaintBoundary(
    key: _surfaceKey,
    child: ProviderScope(
      overrides: [
        desktopRpcProvider.overrideWithValue(
          DesktopRpc(wire, 'fixture-desktop'),
        ),
        desktopBindReadyOverrideProvider.overrideWithValue(true),
        selectedDesktopIdProvider.overrideWith((_) => 'fixture-desktop'),
        ecoEventsProvider.overrideWith((_) => const Stream.empty()),
        connectionStatusProvider.overrideWith((_) => const Stream.empty()),
        workflowSettingsProvider.overrideWith((_) async => null),
        modelSettingsProvider.overrideWith(
          (_) async => const ModelSettingsSnapshot(
            mainAgentConfigs: [],
            providers: [
              ModelProviderView(
                id: 'fixture-provider',
                name: 'Fixture API',
                defaultModel: 'fixture-direct',
                enabled: true,
              ),
            ],
          ),
        ),
        candidateModelsProvider(
          'fixture-provider',
        ).overrideWith((_) async => _candidates),
        auxiliaryModelOptionsProvider('').overrideWith(
          (_) async => [
            for (final candidate in _candidates)
              CommitModelOptionView(
                id: candidate.id,
                candidateModelId: candidate.id,
                providerId: candidate.providerId,
                providerName: 'Fixture API',
                modelId: candidate.modelId,
                modelLabel: candidate.displayName!,
                providerColor: '',
              ),
          ],
        ),
      ],
      child: MaterialApp(
        locale: locale,
        debugShowCheckedModeBanner: false,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        theme: theme,
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: StatefulBuilder(
              builder: (_, setState) => SessionComposer(
                controller: prompt,
                attachments: const [],
                runtimeConfig: config,
                threadId: '',
                isRunning: false,
                hasActivity: false,
                coreKind: core,
                acpAgentId: agent,
                onHarnessChanged: (kind, nextAgent) async {
                  setState(() {
                    core = kind;
                    agent = nextAgent;
                    config = kind == 'acp' ? _neon : _direct;
                  });
                  return config;
                },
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
      ),
    ),
  );
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  for (final settings in [
    (locale: const Locale('en'), dark: false, size: const Size(390, 844)),
    (locale: const Locale('zh'), dark: true, size: const Size(390, 844)),
    (locale: const Locale('en'), dark: true, size: const Size(320, 600)),
  ]) {
    testWidgets(
      'real five-Harness picker Neon is single-column, reasoning below and keyboard safe: $settings',
      (tester) async {
        if (_rasterPath.isNotEmpty) await _loadRasterFonts(tester);
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = settings.size;
        tester.view.viewPadding = const FakeViewPadding(top: 44, bottom: 34);
        tester.view.padding = const FakeViewPadding(top: 44, bottom: 34);
        addTearDown(tester.view.reset);
        final prompt = TextEditingController();
        addTearDown(prompt.dispose);
        final wire = _PickerWire();
        final changes = <ThreadRuntimeConfigInput>[];
        await tester.pumpWidget(
          _fixture(
            wire: wire,
            locale: settings.locale,
            dark: settings.dark,
            startAcp: true,
            textScale: settings.size.width == 320 ? 1.2 : 1,
            changes: changes,
            prompt: prompt,
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Gemini 4 Neon').first);
        await tester.pumpAndSettle();
        final zh = settings.locale.languageCode == 'zh';
        expect(find.text(zh ? '选择主模型' : 'Select main model'), findsOneWidget);
        expect(find.text('Neon'), findsOneWidget);
        expect(find.text('Codex'), findsOneWidget);
        expect(find.text('Antigravity'), findsOneWidget);
        final list = find.byKey(_catalogueKey);
        expect(list, findsOneWidget);
        final pro = find.byKey(const ValueKey('composer-model:gemini-4-neon'));
        final flash = find.byKey(
          const ValueKey('composer-model:fixture-gemini-flash'),
        );
        final reasoning = find.byType(ComposerThinkingSlider);
        expect(pro, findsOneWidget);
        expect(flash, findsOneWidget);
        final check = find.descendant(
          of: pro,
          matching: find.byIcon(EcoIcons.check),
        );
        expect(check, findsOneWidget);
        expect(
          find.descendant(of: flash, matching: find.byIcon(EcoIcons.check)),
          findsNothing,
        );
        expect(tester.getRect(pro).left, tester.getRect(flash).left);
        expect(
          tester.getTopLeft(pro).dy,
          lessThan(tester.getTopLeft(flash).dy),
        );
        expect(tester.widget<ComposerThinkingSlider>(reasoning).options, [
          'low',
          'high',
        ]);
        if (settings.size.width >= 390) {
          expect(
            tester.getTopLeft(reasoning).dy,
            greaterThan(tester.getBottomRight(list).dy - 1),
          );
          await _capture(
            tester,
            'neon-${settings.locale.languageCode}-${settings.dark ? 'dark' : 'light'}',
          );
        }
        expect(changes, isEmpty);
        final lower = find.byKey(
          const ValueKey('composer-model:fixture-other'),
        );
        await tester.scrollUntilVisible(
          lower,
          160,
          scrollable: find
              .descendant(of: list, matching: find.byType(Scrollable))
              .first,
        );
        expect(lower.hitTestable(), findsOneWidget);
        expect(tester.takeException(), isNull);

        final search = find.descendant(
          of: find.byType(EcoModelCascadeList),
          matching: find.byType(TextField),
        );
        await tester.scrollUntilVisible(
          search,
          -160,
          scrollable: find
              .descendant(of: list, matching: find.byType(Scrollable))
              .first,
        );
        await tester.pumpAndSettle();
        await tester.tap(search);
        tester.view.viewInsets = const FakeViewPadding(bottom: 260);
        tester.view.padding = const FakeViewPadding(top: 44);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await tester.enterText(search, 'absent-fixture-model');
        await tester.pumpAndSettle();
        expect(
          find.text(zh ? '没有匹配的模型' : 'No matching models'),
          findsOneWidget,
        );
        expect(changes, isEmpty);
        await tester.enterText(search, 'Anthropic');
        await tester.pumpAndSettle();
        final sonnet = find.byKey(
          const ValueKey('composer-model:fixture-claude-sonnet'),
        );
        expect(sonnet, findsOneWidget);
        expect(
          find.byKey(const ValueKey('composer-model:gemini-4-neon')),
          findsNothing,
        );
        // Model search must not fabricate a different reasoning capability or
        // silently select the matching model.
        expect(changes, isEmpty);
        await tester.ensureVisible(sonnet);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        tester.view.resetViewInsets();
        tester.view.padding = const FakeViewPadding(top: 44, bottom: 34);
        await tester.pumpAndSettle();
        await tester.ensureVisible(sonnet);
        await tester.tap(sonnet);
        await tester.pumpAndSettle();
        expect(changes.last.antigravityModelId, 'fixture-claude-sonnet');
        expect(changes.last.antigravityAccountId, _neonId);
        expect(changes.last.antigravityThinkingLevel, isNull);
        await tester.tap(find.text('Claude Sonnet').first);
        await tester.pumpAndSettle();
        expect(tester.widget<ComposerThinkingSlider>(reasoning).options, [
          'off',
          'balanced',
        ]);
        expect(tester.takeException(), isNull);
        // Explicit model refresh remains tied to the same authenticated account.
        await tester.ensureVisible(
          find.byTooltip(zh ? '刷新模型' : 'Refresh models'),
        );
        await tester.tap(find.byTooltip(zh ? '刷新模型' : 'Refresh models'));
        await tester.pumpAndSettle();
        expect(
          wire.calls
              .where((c) => c.channel == 'antigravity:models-refresh')
              .single
              .args,
          [_neonId],
        );
        expect(
          wire.calls.any(
            (c) =>
                c.channel == 'thread:start' ||
                c.channel == 'thread:update-runtime-config' ||
                c.channel == 'workflow-settings:save',
          ),
          isFalse,
        );
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
  }

  testWidgets(
    'real direct Harness catalogue uses full width rows, only actual model reasoning controls',
    (tester) async {
      await _loadRasterFonts(tester);
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(390, 844);
      addTearDown(tester.view.reset);
      final prompt = TextEditingController();
      addTearDown(prompt.dispose);
      final changes = <ThreadRuntimeConfigInput>[];
      final wire = _PickerWire();
      await tester.pumpWidget(
        _fixture(
          wire: wire,
          locale: const Locale('en'),
          dark: false,
          startAcp: false,
          changes: changes,
          prompt: prompt,
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byType(ComposerDirectMainModelControl));
      await tester.pumpAndSettle();
      final picker = find.byType(ComposerMainModelPicker);
      expect(picker, findsOneWidget);
      final reasoner = find.descendant(
        of: picker,
        matching: find.text('Fixture Reasoner'),
      );
      final plain = find.descendant(
        of: picker,
        matching: find.text('Fixture Non-Reasoning Model'),
      );
      expect(reasoner, findsOneWidget);
      expect(plain, findsOneWidget);
      expect(
        tester.getTopLeft(reasoner).dy,
        lessThan(tester.getTopLeft(plain).dy),
      );
      expect(tester.getTopLeft(reasoner).dx, tester.getTopLeft(plain).dx);
      expect(
        tester.getTopLeft(find.byType(ComposerThinkingSlider)).dy,
        greaterThan(tester.getBottomRight(plain).dy),
      );
      await _capture(tester, 'claude-en-light');
      await tester.tap(plain);
      await tester.pumpAndSettle();
      expect(
        changes.last.orchestrationSelection!.mainModel!.modelId,
        'fixture-no-reason',
      );
      expect(find.byType(Slider), findsNothing);
      expect(
        tester
            .widget<ComposerThinkingSlider>(find.byType(ComposerThinkingSlider))
            .options,
        isEmpty,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets(
    'direct Harness search and reasoning remain reachable at 320px with keyboard',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 600);
      tester.view.viewPadding = const FakeViewPadding(top: 44, bottom: 34);
      tester.view.padding = const FakeViewPadding(top: 44, bottom: 34);
      addTearDown(tester.view.reset);
      final prompt = TextEditingController();
      addTearDown(prompt.dispose);
      final wire = _PickerWire();
      final changes = <ThreadRuntimeConfigInput>[];
      await tester.pumpWidget(
        _fixture(
          wire: wire,
          locale: const Locale('en'),
          dark: true,
          startAcp: false,
          textScale: 1.2,
          changes: changes,
          prompt: prompt,
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byType(ComposerDirectMainModelControl));
      await tester.pumpAndSettle();
      final picker = find.byType(ComposerMainModelPicker);
      final search = find.descendant(
        of: picker,
        matching: find.byType(TextField),
      );
      await tester.ensureVisible(search);
      await tester.tap(search);
      tester.view.viewInsets = const FakeViewPadding(bottom: 250);
      tester.view.padding = const FakeViewPadding(top: 44);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.enterText(search, 'Non-Reasoning');
      await tester.pumpAndSettle();
      final plain = find.byKey(
        const ValueKey('composer-direct-model:fixture-no-reason:fixture-plain'),
      );
      final scroll = find
          .descendant(
            of: find.descendant(
              of: picker,
              matching: find.byType(CustomScrollView),
            ),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(plain, 80, scrollable: scroll);
      await tester.pumpAndSettle();
      if (plain.hitTestable().evaluate().isEmpty) {
        // The sheet can shift when ScrollViewKeyboardDismissBehavior removes
        // focus. Scroll once more within the actual vertical catalogue.
        await tester.scrollUntilVisible(plain, 80, scrollable: scroll);
        await tester.pumpAndSettle();
      }
      expect(plain.hitTestable(), findsOneWidget);
      expect(changes, isEmpty);
      tester.view.resetViewInsets();
      tester.view.padding = const FakeViewPadding(top: 44, bottom: 34);
      await tester.pumpAndSettle();
      await tester.ensureVisible(plain);
      await tester.tap(plain);
      await tester.pumpAndSettle();
      expect(
        changes.last.orchestrationSelection!.mainModel!.modelId,
        'fixture-no-reason',
      );
      expect(find.byType(Slider), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
