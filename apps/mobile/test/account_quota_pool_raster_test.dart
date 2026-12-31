import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:eco_mobile/core/models/account_quota_pool_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/composer/account_quota_pool_suggestion.dart';
import 'package:eco_mobile/features/threads/account_quota_pool_page.dart';
import 'package:eco_mobile/features/threads/account_quota_pool_provider.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'account_quota_pool_test_support.dart';

const _captureDir = String.fromEnvironment('MORI_QUOTA_RASTER_DIR');

/// Optional local evidence only: never copy app/system fonts out of the Mac.
/// CI still verifies rendered geometry with its normal test fonts.
Future<void> _loadCaptureFonts() async {
  if (_captureDir.isEmpty || !Platform.isMacOS) return;
  if (!_captureDir.startsWith('/tmp/')) {
    throw ArgumentError('Capture directory must be temporary.');
  }
  Future<void> loadLocal(String family, String path) async {
    final file = File(path);
    if (await file.exists()) {
      final font = FontLoader(family)
        ..addFont(file.readAsBytes().then(ByteData.sublistView));
      await font.load();
    }
  }

  await loadLocal('.AppleSystemUIFont', '/System/Library/Fonts/SFNS.ttf');
  await loadLocal('FixtureCJK', '/System/Library/Fonts/Hiragino Sans GB.ttc');
  final manifest =
      jsonDecode(await rootBundle.loadString('FontManifest.json')) as List;
  for (final item in manifest.whereType<Map>()) {
    final family = item['family'] as String;
    if (family == 'MaterialIcons' ||
        family.startsWith('packages/lucide_icons_flutter/')) {
      final loader = FontLoader(family);
      for (final font in (item['fonts'] as List).whereType<Map>()) {
        loader.addFont(rootBundle.load(font['asset'] as String));
      }
      await loader.load();
    }
  }
}

Widget _fixture(
  QuotaPoolWire wire,
  GlobalKey rasterKey,
  bool zh, {
  double textScale = 1,
}) {
  final rpc = DesktopRpc(wire, 'fixture-desktop');
  final theme = zh ? buildEcoDarkTheme() : buildEcoLightTheme();
  TextStyle? nativeFont(TextStyle? style) => style?.copyWith(
    fontFamily: '.AppleSystemUIFont',
    fontFamilyFallback: ['FixtureCJK'],
  );
  ButtonStyle? nativeButton(ButtonStyle? style) => style?.copyWith(
    textStyle: WidgetStateProperty.resolveWith(
      (states) => nativeFont(style.textStyle?.resolve(states)),
    ),
  );
  final captureTheme = _captureDir.isEmpty
      ? theme
      : theme.copyWith(
          textTheme: theme.textTheme.apply(fontFamilyFallback: ['FixtureCJK']),
          textButtonTheme: TextButtonThemeData(
            style: nativeButton(theme.textButtonTheme.style),
          ),
          filledButtonTheme: FilledButtonThemeData(
            style: nativeButton(theme.filledButtonTheme.style),
          ),
          outlinedButtonTheme: OutlinedButtonThemeData(
            style: nativeButton(theme.outlinedButtonTheme.style),
          ),
          chipTheme: theme.chipTheme.copyWith(
            labelStyle: nativeFont(theme.chipTheme.labelStyle),
            secondaryLabelStyle: nativeFont(
              theme.chipTheme.secondaryLabelStyle,
            ),
          ),
        );
  return RepaintBoundary(
    key: rasterKey,
    child: ProviderScope(
      overrides: [
        appForegroundProvider.overrideWithValue(true),
        desktopRpcProvider.overrideWithValue(rpc),
        accountQuotaPoolSnapshotProvider.overrideWith(
          (_, r) => rpc.mobileQuotaPoolSnapshot(r),
        ),
      ],
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        locale: Locale(zh ? 'zh' : 'en'),
        theme: captureTheme,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        home: Scaffold(
          body: SafeArea(
            child: Column(
              children: [
                const Spacer(),
                AccountQuotaPoolSuggestion(
                  request: poolRequest,
                  onSwitch: (_) async => false,
                ),
                Builder(
                  builder: (context) => TextButton(
                    onPressed: () => showAccountQuotaPool(
                      context: context,
                      request: poolRequest,
                      onSwitch: (_) async => false,
                    ),
                    child: Text(zh ? '打开额度池' : 'Open pool'),
                  ),
                ),
                const SizedBox(height: 40),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

Future<void> _capture(WidgetTester tester, GlobalKey key, String name) async {
  if (_captureDir.isEmpty) return;
  await tester.runAsync(() async {
    final boundary =
        key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final rendered = await boundary.toImage(pixelRatio: 2);
    final bytes = (await rendered.toByteData(format: ui.ImageByteFormat.png))!;
    await Directory(_captureDir).create(recursive: true);
    await File(
      '$_captureDir/$name.png',
    ).writeAsBytes(bytes.buffer.asUint8List());
    rendered.dispose();
  });
}

void main() {
  testWidgets('mobile quota layout renders at phone width in both locales', (
    tester,
  ) async {
    await tester.runAsync(_loadCaptureFonts);
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    for (final zh in [false, true]) {
      final key = GlobalKey();
      final wire = QuotaPoolWire();
      await tester.pumpWidget(_fixture(wire, key, zh));
      await tester.pumpAndSettle();
      final context = tester.element(find.byType(AccountQuotaPoolSuggestion));
      await tester.runAsync(() async {
        for (final provider in accountQuotaPoolProviders) {
          await precacheImage(
            AssetImage('assets/harness-icons/$provider.png'),
            context,
          );
        }
      });
      await tester.pumpAndSettle();
      await _capture(
        tester,
        key,
        zh ? 'suggestion-zh-dark' : 'suggestion-en-light',
      );
      await tester.tap(find.text(zh ? '打开额度池' : 'Open pool'));
      await tester.pumpAndSettle();
      expect(find.text(zh ? '额度池' : 'Quota pools'), findsOneWidget);
      final logos = tester
          .widgetList<Image>(
            find.descendant(
              of: find.byType(AccountQuotaPoolPage),
              matching: find.byType(Image),
            ),
          )
          .map((image) => (image.image as AssetImage).assetName);
      expect(
        logos,
        containsAll(
          accountQuotaPoolProviders.map(
            (provider) => 'assets/harness-icons/$provider.png',
          ),
        ),
      );
      if (_captureDir.isNotEmpty) {
        expect(
          tester.getRect(find.byKey(const ValueKey('codex:three'))).bottom,
          lessThanOrEqualTo(
            tester.getRect(find.byType(AccountQuotaPoolPage)).bottom,
          ),
        );
      }
      await _capture(
        tester,
        key,
        zh ? 'pool-codex-zh-dark' : 'pool-codex-en-light',
      );
      for (final tab in ['Antigravity', 'Grok']) {
        await tester.tap(find.text(tab));
        await tester.pumpAndSettle();
        await _capture(
          tester,
          key,
          "pool-${tab.toLowerCase()}${zh ? '-zh-dark' : '-en-light'}",
        );
      }
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpAndSettle();
    }
  });
  testWidgets('quota pool remains operable on a compact large-text phone', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 680);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      _fixture(QuotaPoolWire(), GlobalKey(), false, textScale: 1.5),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open pool'));
    await tester.pumpAndSettle();
    for (final tab in ['Antigravity', 'Grok', 'Codex']) {
      await tester.tap(find.text(tab));
      await tester.pumpAndSettle();
    }
    final row = find.byKey(const ValueKey('codex:three'));
    await tester.scrollUntilVisible(
      row,
      160,
      scrollable: find.descendant(
        of: find.byType(AccountQuotaPoolPage),
        matching: find.byType(Scrollable),
      ),
    );
    await tester.pumpAndSettle();
    expect(row.hitTestable(), findsOneWidget);
  });
}
