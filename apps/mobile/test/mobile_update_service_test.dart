import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:eco_mobile/core/update/android_app_updater_bridge.dart';
import 'package:eco_mobile/core/update/mobile_update_models.dart';
import 'package:eco_mobile/core/update/mobile_update_provider.dart';
import 'package:eco_mobile/core/update/mobile_update_service.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeBridge implements AndroidAppUpdaterBridge {
  _FakeBridge({
    required this.installed,
    this.supported = true,
    this.installPermissionAllowed = true,
    this.patchHandler,
  });

  final InstalledAppInfo installed;
  final bool supported;
  bool installPermissionAllowed;
  bool openedPermissionSettings = false;
  String? installedApkPath;
  int applyBsPatchCalls = 0;

  Future<BsPatchOutput> Function({
    required String oldPath,
    required String patchPath,
    required String outputPath,
  })?
  patchHandler;

  @override
  bool get isSupported => supported;

  @override
  Future<InstalledAppInfo> getInstalledAppInfo() async => installed;

  @override
  Future<String> computeFileSha256(String path) async {
    final bytes = await File(path).readAsBytes();
    return sha256.convert(bytes).toString().toLowerCase();
  }

  @override
  Future<BsPatchOutput> applyBsPatch({
    required String oldPath,
    required String patchPath,
    required String outputPath,
  }) async {
    applyBsPatchCalls += 1;
    final handler = patchHandler;
    if (handler == null) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.verificationFailed,
        detail: 'Simulated bspatch failure',
      );
    }
    return handler(
      oldPath: oldPath,
      patchPath: patchPath,
      outputPath: outputPath,
    );
  }

  @override
  Future<bool> canRequestPackageInstalls() async => installPermissionAllowed;

  @override
  Future<void> openInstallPermissionSettings() async {
    openedPermissionSettings = true;
  }

  @override
  Future<void> installApk(String apkPath) async {
    if (!installPermissionAllowed) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.installPermissionDenied,
      );
    }
    installedApkPath = apkPath;
  }
}

class _StubAdapter implements HttpClientAdapter {
  _StubAdapter(this.handler);

  final Future<ResponseBody> Function(RequestOptions options) handler;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    return handler(options);
  }

  @override
  void close({bool force = false}) {}
}

String _sha256Bytes(List<int> bytes) =>
    sha256.convert(bytes).toString().toLowerCase();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Mobile update version & plan resolution', () {
    test('compares semver including beta prereleases', () {
      expect(compareSemVer('1.0.1', '1.0.0'), greaterThan(0));
      expect(compareSemVer('1.0.1', '1.0.1-beta.2'), greaterThan(0));
      expect(compareSemVer('1.0.1-beta.2', '1.0.1-beta.1'), greaterThan(0));
      expect(compareSemVer('1.0.1-beta.1', '1.0.0'), greaterThan(0));
      expect(compareSemVer('1.0.0', '1.0.1'), lessThan(0));
    });

    test('resolves patch when installed arm64 SHA-256 matches baseline', () {
      final oldSha = _sha256Bytes(utf8.encode('old-apk'));
      final newSha = _sha256Bytes(utf8.encode('new-apk'));
      final patchSha = _sha256Bytes(utf8.encode('patch-data'));

      final installed = InstalledAppInfo(
        versionName: '1.0.0',
        buildNumber: 1,
        packageName: 'com.eco.eco_mobile',
        sourceApkPath: '/tmp/base.apk',
        sourceApkSha256: oldSha,
        supportedAbis: const ['arm64-v8a', 'armeabi-v7a'],
        primaryAbi: 'arm64-v8a',
        isSplitApk: false,
        updatesCacheDir: '/tmp/app_updates',
      );

      final feed = MobileUpdateFeed.fromJson({
        'version': '1.0.1',
        'buildNumber': 2,
        'channel': 'latest',
        'releaseNotes': '- Bug fixes',
        'abis': {
          'arm64-v8a': {
            'apkUrl': 'https://example.com/arm64.apk',
            'apkSize': 20000000,
            'apkSha256': newSha,
          },
        },
        'patches': [
          {
            'abi': 'arm64-v8a',
            'fromVersion': '1.0.0',
            'fromBuildNumber': 1,
            'fromSha256': oldSha,
            'patchUrl': 'https://example.com/arm64.patch',
            'patchSize': 4000000,
            'patchSha256': patchSha,
            'targetSha256': newSha,
          },
        ],
      });

      expect(isUpdateNewer(feed, installed), isTrue);
      final plan = resolveUpdatePlan(feed, installed);
      expect(plan, isNotNull);
      expect(plan!.abi, 'arm64-v8a');
      expect(plan.hasPatch, isTrue);
      expect(plan.patch!.patchSize, 4000000);
    });

    test('handles Flutter --split-per-abi versionCode offset (+2000 for arm64-v8a)', () {
      final oldSha = _sha256Bytes(utf8.encode('old-split-apk'));
      final newSha = _sha256Bytes(utf8.encode('new-split-apk'));

      final installedSplit = InstalledAppInfo(
        versionName: '1.0.1',
        buildNumber: 2002,
        packageName: 'com.eco.eco_mobile',
        sourceApkPath: '/tmp/base.apk',
        sourceApkSha256: oldSha,
        supportedAbis: const ['arm64-v8a'],
        primaryAbi: 'arm64-v8a',
        isSplitApk: false,
        updatesCacheDir: '/tmp/app_updates',
      );

      final newerFeed = MobileUpdateFeed.fromJson({
        'version': '1.0.2',
        'buildNumber': 3,
        'channel': 'latest',
        'releaseNotes': '- Next split build',
        'abis': {
          'arm64-v8a': {
            'versionCode': 2003,
            'apkUrl': 'https://example.com/arm64-1.0.2.apk',
            'apkSize': 20000000,
            'apkSha256': newSha,
          },
        },
        'patches': const [],
      });

      final sameFeed = MobileUpdateFeed.fromJson({
        'version': '1.0.1',
        'buildNumber': 2,
        'channel': 'latest',
        'releaseNotes': '- Same split build',
        'abis': {
          'arm64-v8a': {
            'apkUrl': 'https://example.com/arm64-1.0.1.apk',
            'apkSize': 20000000,
            'apkSha256': oldSha,
          },
        },
        'patches': const [],
      });

      expect(isUpdateNewer(newerFeed, installedSplit), isTrue);
      expect(isUpdateNewer(sameFeed, installedSplit), isFalse);
    });
  });

  group('MobileUpdateService download, bspatch & fallback', () {
    late Directory tempDir;
    late File oldApk;
    late List<int> newApkBytes;
    late List<int> patchBytes;
    late InstalledAppInfo installed;
    late MobileUpdateFeed feed;

    setUp(() async {
      tempDir = await Directory.systemTemp.createTemp('mori_update_test_');
      oldApk = File('${tempDir.path}/base.apk');
      await oldApk.writeAsBytes(utf8.encode('old-apk-binary-content'));
      newApkBytes = utf8.encode('new-apk-binary-content-v1.0.1');
      patchBytes = utf8.encode('valid-patch-payload');

      final oldSha = _sha256Bytes(await oldApk.readAsBytes());
      final newSha = _sha256Bytes(newApkBytes);
      final patchSha = _sha256Bytes(patchBytes);

      installed = InstalledAppInfo(
        versionName: '1.0.0',
        buildNumber: 1,
        packageName: 'com.eco.eco_mobile',
        sourceApkPath: oldApk.path,
        sourceApkSha256: oldSha,
        supportedAbis: const ['arm64-v8a'],
        primaryAbi: 'arm64-v8a',
        isSplitApk: false,
        updatesCacheDir: '${tempDir.path}/app_updates',
      );

      feed = MobileUpdateFeed.fromJson({
        'version': '1.0.1',
        'buildNumber': 2,
        'channel': 'latest',
        'releaseNotes': '- Delta patch support',
        'abis': {
          'arm64-v8a': {
            'apkUrl': 'https://updates.example.com/mori-1.0.1-arm64.apk',
            'apkSize': newApkBytes.length,
            'apkSha256': newSha,
          },
        },
        'patches': [
          {
            'abi': 'arm64-v8a',
            'fromVersion': '1.0.0',
            'fromBuildNumber': 1,
            'fromSha256': oldSha,
            'patchUrl': 'https://updates.example.com/mori-1.0.1.patch',
            'patchSize': patchBytes.length,
            'patchSha256': patchSha,
            'targetSha256': newSha,
          },
        ],
      });
    });

    tearDown(() async {
      if (await tempDir.exists()) {
        await tempDir.delete(recursive: true);
      }
    });

    test('uses delta patch when SHA-256 and bspatch succeed', () async {
      final dio = Dio();
      var fullApkRequested = false;
      dio.httpClientAdapter = _StubAdapter((options) async {
        if (options.uri.toString().endsWith('.patch')) {
          return ResponseBody.fromBytes(patchBytes, 200);
        }
        fullApkRequested = true;
        return ResponseBody.fromBytes(newApkBytes, 200);
      });

      final bridge = _FakeBridge(
        installed: installed,
        patchHandler:
            ({
              required oldPath,
              required patchPath,
              required outputPath,
            }) async {
              await File(outputPath).writeAsBytes(newApkBytes);
              return BsPatchOutput(
                sha256: _sha256Bytes(newApkBytes),
                size: newApkBytes.length,
              );
            },
      );

      final service = MobileUpdateService(bridge: bridge, dio: dio);
      final plan = resolveUpdatePlan(feed, installed)!;
      final stages = <MobileUpdateStage>[];

      final prepared = await service.downloadAndPrepareUpdate(
        installed: installed,
        plan: plan,
        onProgress: (progress) => stages.add(progress.stage),
      );

      expect(prepared.usedPatch, isTrue);
      expect(prepared.fellBackToFullApk, isFalse);
      expect(fullApkRequested, isFalse);
      expect(bridge.applyBsPatchCalls, 1);
      expect(await File(prepared.apkPath).readAsBytes(), newApkBytes);
      expect(stages, contains(MobileUpdateStage.downloadingPatch));
      expect(stages, contains(MobileUpdateStage.patching));
    });

    test('falls back to full APK when bspatch output fails verification', () async {
      final dio = Dio();
      var fullApkRequested = false;
      dio.httpClientAdapter = _StubAdapter((options) async {
        if (options.uri.toString().endsWith('.patch')) {
          return ResponseBody.fromBytes(patchBytes, 200);
        }
        fullApkRequested = true;
        return ResponseBody.fromBytes(newApkBytes, 200);
      });

      final bridge = _FakeBridge(
        installed: installed,
        patchHandler:
            ({
              required oldPath,
              required patchPath,
              required outputPath,
            }) async {
              final corrupted = utf8.encode('corrupted-output');
              await File(outputPath).writeAsBytes(corrupted);
              return BsPatchOutput(
                sha256: _sha256Bytes(corrupted),
                size: corrupted.length,
              );
            },
      );

      final service = MobileUpdateService(bridge: bridge, dio: dio);
      final plan = resolveUpdatePlan(feed, installed)!;
      final stages = <MobileUpdateStage>[];

      final prepared = await service.downloadAndPrepareUpdate(
        installed: installed,
        plan: plan,
        onProgress: (progress) => stages.add(progress.stage),
      );

      expect(prepared.usedPatch, isFalse);
      expect(prepared.fellBackToFullApk, isTrue);
      expect(fullApkRequested, isTrue);
      expect(stages, contains(MobileUpdateStage.fallingBackToFullApk));
      expect(stages, contains(MobileUpdateStage.downloadingFullApk));
      expect(await File(prepared.apkPath).readAsBytes(), newApkBytes);
    });

    test('rejects corrupted full APK when SHA-256 mismatches', () async {
      final dio = Dio();
      dio.httpClientAdapter = _StubAdapter((options) async {
        return ResponseBody.fromBytes(utf8.encode('tampered-apk'), 200);
      });

      final bridge = _FakeBridge(installed: installed);
      final service = MobileUpdateService(bridge: bridge, dio: dio);
      final plan = MobileUpdatePlan(
        feed: feed,
        abi: 'arm64-v8a',
        apkAsset: feed.abis['arm64-v8a']!,
      );

      await expectLater(
        () => service.downloadAndPrepareUpdate(
          installed: installed,
          plan: plan,
          onProgress: (_) {},
        ),
        throwsA(
          isA<MobileUpdateException>().having(
            (e) => e.code,
            'code',
            MobileUpdateErrorCode.verificationFailed,
          ),
        ),
      );
    });

    test('skips update checks on unsupported platform (iOS)', () async {
      final dio = Dio();
      final bridge = _FakeBridge(installed: installed, supported: false);
      final service = MobileUpdateService(bridge: bridge, dio: dio);

      await expectLater(
        () => service.checkForUpdates(installedInfo: installed),
        throwsA(
          isA<MobileUpdateException>().having(
            (e) => e.code,
            'code',
            MobileUpdateErrorCode.unsupportedPlatform,
          ),
        ),
      );
    });

    test('maps feed timeout to networkTimeout error code', () async {
      final dio = Dio();
      dio.httpClientAdapter = _StubAdapter((options) async {
        throw DioException(
          requestOptions: options,
          type: DioExceptionType.receiveTimeout,
        );
      });

      final bridge = _FakeBridge(installed: installed);
      final service = MobileUpdateService(bridge: bridge, dio: dio);

      await expectLater(
        () => service.checkForUpdates(installedInfo: installed),
        throwsA(
          isA<MobileUpdateException>().having(
            (e) => e.code,
            'code',
            MobileUpdateErrorCode.networkTimeout,
          ),
        ),
      );
    });

    test('controller respects dismiss cooldown and resumes after permission grant', () async {
      SharedPreferences.setMockInitialValues({});
      final feedJson = jsonEncode({
        'version': '1.0.1',
        'buildNumber': 2,
        'channel': 'latest',
        'releaseNotes': '- Release notes',
        'abis': {
          'arm64-v8a': {
            'apkUrl': 'https://updates.example.com/mori-1.0.1-arm64.apk',
            'apkSize': newApkBytes.length,
            'apkSha256': _sha256Bytes(newApkBytes),
          },
        },
        'patches': const [],
      });

      final dio = Dio();
      dio.httpClientAdapter = _StubAdapter((options) async {
        if (options.uri.toString().endsWith('mobile-update.json')) {
          return ResponseBody.fromString(feedJson, 200);
        }
        return ResponseBody.fromBytes(newApkBytes, 200);
      });

      final bridge = _FakeBridge(
        installed: installed,
        installPermissionAllowed: false,
      );
      final service = MobileUpdateService(bridge: bridge, dio: dio);

      final container = ProviderContainer(
        overrides: [
          androidAppUpdaterBridgeProvider.overrideWithValue(bridge),
          mobileUpdateServiceProvider.overrideWithValue(service),
        ],
      );
      addTearDown(container.dispose);

      final controller = container.read(mobileUpdateProvider.notifier);
      await controller.runStartupSilentCheck();
      expect(container.read(mobileUpdateProvider).autoPromptVersionKey, '1.0.1+2');

      // Dismissing suppresses subsequent silent auto prompts for same version.
      await controller.dismissCurrentUpdate();
      await controller.checkForUpdates(silent: true);
      expect(container.read(mobileUpdateProvider).autoPromptVersionKey, isNull);

      // Starting update downloads APK and pauses at permissionRequired.
      await controller.startUpdate();
      expect(
        container.read(mobileUpdateProvider).stage,
        MobileUpdateStage.permissionRequired,
      );

      // Opening settings and returning after user grants permission triggers install.
      await controller.openInstallPermissionSettings();
      expect(bridge.openedPermissionSettings, isTrue);
      bridge.installPermissionAllowed = true;
      await controller.handleAppResumed();

      expect(bridge.installedApkPath, isNotNull);
      expect(
        container.read(mobileUpdateProvider).stage,
        MobileUpdateStage.readyToInstall,
      );
    });
  });
}
