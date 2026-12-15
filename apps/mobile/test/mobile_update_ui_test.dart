import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/core/update/mobile_update_models.dart';
import 'package:eco_mobile/core/update/mobile_update_provider.dart';
import 'package:eco_mobile/features/settings/mobile_update_binder.dart';
import 'package:eco_mobile/features/settings/mobile_update_section.dart';
import 'package:eco_mobile/features/settings/mobile_update_sheet.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

class _TestMobileUpdateController extends MobileUpdateController {
  _TestMobileUpdateController(this._initial);

  final MobileUpdateState _initial;
  bool started = false;
  bool cancelled = false;
  bool installed = false;
  bool dismissed = false;
  bool openedSettings = false;

  @override
  MobileUpdateState build() => _initial;

  void setStateForTest(MobileUpdateState next) {
    state = next;
  }

  @override
  Future<void> startUpdate() async {
    started = true;
  }

  @override
  void cancelDownload() {
    cancelled = true;
  }

  @override
  Future<void> installReadyApk() async {
    installed = true;
  }

  @override
  Future<void> dismissCurrentUpdate() async {
    dismissed = true;
  }

  @override
  Future<void> openInstallPermissionSettings() async {
    openedSettings = true;
  }
}

MobileUpdatePlan _samplePlan({bool withPatch = true}) {
  const shaA =
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const shaB =
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const shaP =
      'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

  final feed = MobileUpdateFeed(
    version: '1.0.1',
    buildNumber: 2,
    channel: 'latest',
    releaseNotes: '- 支持正式签名发布与 GitHub 应用内检查更新\n- 新增 arm64 差量补丁升级',
    abis: const {
      'arm64-v8a': MobileUpdateAbiAsset(
        apkUrl: 'https://example.com/mori-1.0.1-arm64.apk',
        apkSize: 28 * 1024 * 1024,
        apkSha256: shaB,
      ),
    },
    patches: withPatch
        ? const [
            MobileUpdatePatch(
              abi: 'arm64-v8a',
              fromVersion: '1.0.0',
              fromBuildNumber: 1,
              fromSha256: shaA,
              patchUrl: 'https://example.com/mori-1.0.1.patch',
              patchSize: 4404019,
              patchSha256: shaP,
              targetSha256: shaB,
            ),
          ]
        : const [],
  );

  return MobileUpdatePlan(
    feed: feed,
    abi: 'arm64-v8a',
    apkAsset: feed.abis['arm64-v8a']!,
    patch: withPatch ? feed.patches.first : null,
  );
}

const _sampleInstalled = InstalledAppInfo(
  versionName: '1.0.0',
  buildNumber: 1,
  packageName: 'com.eco.eco_mobile',
  sourceApkPath: '/data/app/base.apk',
  sourceApkSha256:
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  supportedAbis: ['arm64-v8a'],
  primaryAbi: 'arm64-v8a',
  isSplitApk: false,
  updatesCacheDir: '/tmp/app_updates',
);

Widget _wrapApp({
  required Widget child,
  required _TestMobileUpdateController controller,
  ThemeData? theme,
  Locale locale = const Locale('zh', 'CN'),
}) {
  return ProviderScope(
    overrides: [
      mobileUpdateProvider.overrideWith(() => controller),
    ],
    child: MaterialApp(
      locale: locale,
      theme: theme ?? buildEcoLightTheme(),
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

void main() {
  testWidgets('Settings section shows update badge and current version', (
    tester,
  ) async {
    final controller = _TestMobileUpdateController(
      MobileUpdateState(
        supported: true,
        stage: MobileUpdateStage.available,
        installed: _sampleInstalled,
        plan: _samplePlan(),
      ),
    );

    await tester.pumpWidget(
      _wrapApp(
        controller: controller,
        child: const SingleChildScrollView(
          child: MobileUpdateSettingsSection(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('关于与更新'), findsOneWidget);
    expect(find.text('检查更新'), findsOneWidget);
    expect(find.text('发现 v1.0.1'), findsOneWidget);
    expect(find.text('当前版本'), findsOneWidget);
    expect(find.text('v1.0.0 (1)'), findsOneWidget);
  });

  testWidgets('Settings section hides on unsupported platforms (iOS)', (
    tester,
  ) async {
    final controller = _TestMobileUpdateController(
      const MobileUpdateState(supported: false),
    );

    await tester.pumpWidget(
      _wrapApp(
        controller: controller,
        child: const MobileUpdateSettingsSection(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('关于与更新'), findsNothing);
    expect(find.text('检查更新'), findsNothing);
  });

  testWidgets('Update sheet switches states in place across light and dark themes', (
    tester,
  ) async {
    final plan = _samplePlan();
    final controller = _TestMobileUpdateController(
      MobileUpdateState(
        supported: true,
        stage: MobileUpdateStage.available,
        installed: _sampleInstalled,
        plan: plan,
      ),
    );

    await tester.pumpWidget(
      _wrapApp(
        controller: controller,
        theme: buildEcoDarkTheme(),
        child: const MobileUpdateSheet(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('发现 Mori 新版本'), findsOneWidget);
    expect(find.text('v1.0.0 → v1.0.1'), findsOneWidget);
    expect(find.text('增量补丁 · 4.2 MB'), findsOneWidget);
    expect(find.text('更新内容'), findsOneWidget);
    expect(find.text('稍后'), findsOneWidget);
    expect(find.text('立即更新（4.2 MB）'), findsOneWidget);

    await tester.tap(find.text('立即更新（4.2 MB）'));
    expect(controller.started, isTrue);

    // Switch to downloading patch state.
    controller.setStateForTest(
      MobileUpdateState(
        supported: true,
        stage: MobileUpdateStage.downloadingPatch,
        installed: _sampleInstalled,
        plan: plan,
        receivedBytes: 3000000,
        totalBytes: 4404019,
      ),
    );
    await tester.pump();

    expect(find.text('正在准备更新'), findsOneWidget);
    expect(find.text('arm64 差量包'), findsOneWidget);
    expect(find.text('正在下载增量补丁…'), findsOneWidget);
    expect(find.text('68%'), findsOneWidget);
    expect(find.text('后台下载'), findsOneWidget);
    expect(find.text('取消'), findsOneWidget);

    await tester.tap(find.text('取消'));
    expect(controller.cancelled, isTrue);

    // Switch to permission required state.
    controller.setStateForTest(
      MobileUpdateState(
        supported: true,
        stage: MobileUpdateStage.permissionRequired,
        installed: _sampleInstalled,
        plan: plan,
        readyApkPath: '/tmp/app_updates/mori.apk',
      ),
    );
    await tester.pump();

    expect(find.text('需要安装权限'), findsOneWidget);
    expect(find.text('去开启权限'), findsOneWidget);
    await tester.tap(find.text('去开启权限'));
    expect(controller.openedSettings, isTrue);

    // Switch to ready to install state.
    controller.setStateForTest(
      MobileUpdateState(
        supported: true,
        stage: MobileUpdateStage.readyToInstall,
        installed: _sampleInstalled,
        plan: plan,
        readyApkPath: '/tmp/app_updates/mori.apk',
      ),
    );
    await tester.pump();

    expect(find.text('更新已就绪'), findsOneWidget);
    expect(find.text('立即安装'), findsOneWidget);
    await tester.tap(find.text('立即安装'));
    expect(controller.installed, isTrue);
  });

  testWidgets('MobileUpdateBinder opens bottom sheet via GoRouter root navigator', (
    tester,
  ) async {
    final navKey = GlobalKey<NavigatorState>();
    final router = GoRouter(
      navigatorKey: navKey,
      routes: [
        GoRoute(
          path: '/',
          builder: (context, state) => const Scaffold(body: Text('Home')),
        ),
      ],
    );
    addTearDown(router.dispose);

    final controller = _TestMobileUpdateController(
      const MobileUpdateState(supported: true, installed: _sampleInstalled),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileUpdateProvider.overrideWith(() => controller)],
        child: MaterialApp.router(
          locale: const Locale('zh', 'CN'),
          theme: buildEcoLightTheme(),
          localizationsDelegates: const [
            AppLocalizations.delegate,
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          supportedLocales: AppLocalizations.supportedLocales,
          routerConfig: router,
          builder: (context, child) => MobileUpdateBinder(
            navigatorKey: navKey,
            child: child ?? const SizedBox.shrink(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(seconds: 2));

    controller.setStateForTest(
      MobileUpdateState(
        supported: true,
        stage: MobileUpdateStage.available,
        installed: _sampleInstalled,
        plan: _samplePlan(),
        autoPromptVersionKey: '1.0.1+2',
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('发现 Mori 新版本'), findsOneWidget);
    expect(find.text('v1.0.0 → v1.0.1'), findsOneWidget);
  });
}
