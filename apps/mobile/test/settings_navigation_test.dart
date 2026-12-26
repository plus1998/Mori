import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/settings/settings_screen.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('Settings groups and former model names lead to one entry', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final router = GoRouter(
      initialLocation: '/settings',
      routes: [
        GoRoute(
          path: '/settings',
          builder: (_, _) => const SettingsScreen(),
          routes: [
            GoRoute(
              path: 'group/runtime',
              builder: (_, _) =>
                  const SettingsScreen(category: SettingsCategory.runtime),
            ),
            GoRoute(
              path: 'models',
              builder: (_, _) => const Scaffold(body: Text('models')),
            ),
          ],
        ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          credentialsProvider.overrideWith(
            (_) async => const AppCredentials(supabaseUrl: ''),
          ),
          connectionStatusProvider.overrideWith((_) => const Stream.empty()),
          desktopRpcProvider.overrideWithValue(null),
          modelSettingsProvider.overrideWith((_) async => null),
          workflowSettingsProvider.overrideWith((_) async => null),
        ],
        child: MaterialApp.router(
          routerConfig: router,
          theme: buildEcoLightTheme(),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          locale: const Locale('zh'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('模型配置'), findsNothing);
    await tester.tap(find.text('模型与运行'));
    await tester.pumpAndSettle();
    expect(find.text('模型配置'), findsOneWidget);
    expect(find.text('更多模型'), findsNothing);
    expect(find.text('运行配置'), findsNothing);
    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    for (final term in ['运行配置', '更多模型', '视觉模型']) {
      await tester.enterText(find.byType(TextField), term);
      await tester.pumpAndSettle();
      expect(find.text('模型配置'), findsOneWidget);
    }
    await tester.tap(find.text('模型配置'));
    await tester.pumpAndSettle();
    expect(find.text('models'), findsOneWidget);
  });
}
