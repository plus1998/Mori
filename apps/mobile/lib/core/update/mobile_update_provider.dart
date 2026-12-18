import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'android_app_updater_bridge.dart';
import 'mobile_update_models.dart';
import 'mobile_update_service.dart';

const _dismissedVersionKey = 'mobile_update.dismissed_release_key';
const _dismissedAtMsKey = 'mobile_update.dismissed_at_ms';
const _dismissCooldown = Duration(days: 7);

@immutable
class MobileUpdateState {
  const MobileUpdateState({
    required this.supported,
    this.stage = MobileUpdateStage.idle,
    this.installed,
    this.plan,
    this.receivedBytes = 0,
    this.totalBytes = 0,
    this.usingFullApkFallback = false,
    this.readyApkPath,
    this.errorCode,
    this.errorDetail,
    this.autoPromptVersionKey,
    this.waitingForInstallPermission = false,
  });

  final bool supported;
  final MobileUpdateStage stage;
  final InstalledAppInfo? installed;
  final MobileUpdatePlan? plan;
  final int receivedBytes;
  final int totalBytes;
  final bool usingFullApkFallback;
  final String? readyApkPath;
  final MobileUpdateErrorCode? errorCode;
  final String? errorDetail;

  /// Non-null when a silent startup check found an update eligible to prompt.
  final String? autoPromptVersionKey;

  /// True after tapping "Go to settings" for install permission so resuming
  /// the app can automatically verify and continue installation.
  final bool waitingForInstallPermission;

  bool get hasUpdate => plan != null;

  bool get isChecking => stage == MobileUpdateStage.checking;

  bool get isWorking =>
      stage == MobileUpdateStage.downloadingPatch ||
      stage == MobileUpdateStage.patching ||
      stage == MobileUpdateStage.fallingBackToFullApk ||
      stage == MobileUpdateStage.downloadingFullApk ||
      stage == MobileUpdateStage.verifying;

  bool get isReadyToInstall =>
      stage == MobileUpdateStage.readyToInstall &&
      readyApkPath != null &&
      readyApkPath!.isNotEmpty;

  double? get progressFraction {
    if (stage == MobileUpdateStage.patching ||
        stage == MobileUpdateStage.verifying ||
        stage == MobileUpdateStage.fallingBackToFullApk) {
      return null;
    }
    if (totalBytes <= 0) return null;
    return (receivedBytes / totalBytes).clamp(0.0, 1.0);
  }

  MobileUpdateState copyWith({
    bool? supported,
    MobileUpdateStage? stage,
    InstalledAppInfo? installed,
    MobileUpdatePlan? plan,
    bool clearPlan = false,
    int? receivedBytes,
    int? totalBytes,
    bool? usingFullApkFallback,
    String? readyApkPath,
    bool clearReadyApkPath = false,
    MobileUpdateErrorCode? errorCode,
    String? errorDetail,
    bool clearError = false,
    String? autoPromptVersionKey,
    bool clearAutoPrompt = false,
    bool? waitingForInstallPermission,
  }) {
    return MobileUpdateState(
      supported: supported ?? this.supported,
      stage: stage ?? this.stage,
      installed: installed ?? this.installed,
      plan: clearPlan ? null : (plan ?? this.plan),
      receivedBytes: receivedBytes ?? this.receivedBytes,
      totalBytes: totalBytes ?? this.totalBytes,
      usingFullApkFallback: usingFullApkFallback ?? this.usingFullApkFallback,
      readyApkPath: clearReadyApkPath
          ? null
          : (readyApkPath ?? this.readyApkPath),
      errorCode: clearError ? null : (errorCode ?? this.errorCode),
      errorDetail: clearError ? null : (errorDetail ?? this.errorDetail),
      autoPromptVersionKey: clearAutoPrompt
          ? null
          : (autoPromptVersionKey ?? this.autoPromptVersionKey),
      waitingForInstallPermission:
          waitingForInstallPermission ?? this.waitingForInstallPermission,
    );
  }
}

final androidAppUpdaterBridgeProvider = Provider<AndroidAppUpdaterBridge>((
  ref,
) {
  return const MethodChannelAndroidAppUpdaterBridge();
});

final mobileUpdateServiceProvider = Provider<MobileUpdateService>((ref) {
  return MobileUpdateService(
    bridge: ref.watch(androidAppUpdaterBridgeProvider),
  );
});

final mobileUpdateProvider =
    NotifierProvider<MobileUpdateController, MobileUpdateState>(
      MobileUpdateController.new,
    );

class MobileUpdateController extends Notifier<MobileUpdateState> {
  CancelToken? _downloadCancelToken;
  var _startupCheckTriggered = false;
  var _sessionDismissedKey = '';

  @override
  MobileUpdateState build() {
    final service = ref.watch(mobileUpdateServiceProvider);
    ref.onDispose(() {
      _downloadCancelToken?.cancel('disposed');
      _downloadCancelToken = null;
    });
    if (service.isSupported) {
      unawaited(_loadInstalledInfo());
    }
    return MobileUpdateState(supported: service.isSupported);
  }

  Future<void> _loadInstalledInfo() async {
    final service = ref.read(mobileUpdateServiceProvider);
    if (!service.isSupported) return;
    try {
      final installed = await service.getInstalledAppInfo();
      state = state.copyWith(installed: installed);
    } catch (_) {
      // Surface errors during explicit check instead of crashing on boot.
    }
  }

  /// Runs at most once per app session to check for updates quietly on startup.
  Future<void> runStartupSilentCheck() async {
    if (_startupCheckTriggered) return;
    _startupCheckTriggered = true;
    final service = ref.read(mobileUpdateServiceProvider);
    if (!service.isSupported) return;
    await checkForUpdates(silent: true);
  }

  Future<MobileUpdateState> checkForUpdates({bool silent = false}) async {
    final service = ref.read(mobileUpdateServiceProvider);
    if (!service.isSupported) {
      return state;
    }
    if (state.isChecking || state.isWorking) {
      return state;
    }

    if (!silent) {
      state = state.copyWith(
        stage: MobileUpdateStage.checking,
        clearError: true,
      );
    }

    try {
      final result = await service.checkForUpdates(
        installedInfo: state.installed,
      );
      if (!result.hasUpdate || result.plan == null) {
        state = state.copyWith(
          installed: result.installed,
          stage: MobileUpdateStage.upToDate,
          clearPlan: true,
          clearReadyApkPath: true,
          clearError: true,
          clearAutoPrompt: true,
        );
        return state;
      }

      final plan = result.plan!;
      final releaseKey = plan.feed.releaseKey;
      final shouldAutoPrompt =
          silent && !(await _isVersionDismissed(releaseKey));

      final sameReadyPlan =
          state.isReadyToInstall &&
          state.plan?.feed.releaseKey == releaseKey &&
          state.plan?.apkAsset.apkSha256 == plan.apkAsset.apkSha256;

      state = state.copyWith(
        installed: result.installed,
        plan: plan,
        stage: sameReadyPlan
            ? MobileUpdateStage.readyToInstall
            : MobileUpdateStage.available,
        clearReadyApkPath: !sameReadyPlan,
        clearError: true,
        autoPromptVersionKey: shouldAutoPrompt ? releaseKey : null,
        clearAutoPrompt: !shouldAutoPrompt,
      );
      return state;
    } on MobileUpdateException catch (error) {
      if (silent) {
        return state;
      }
      state = state.copyWith(
        stage: MobileUpdateStage.error,
        errorCode: error.code,
        errorDetail: error.detail,
      );
      return state;
    } catch (error) {
      if (silent) {
        return state;
      }
      state = state.copyWith(
        stage: MobileUpdateStage.error,
        errorCode: MobileUpdateErrorCode.unknown,
        errorDetail: error.toString(),
      );
      return state;
    }
  }

  void markAutoPromptShown() {
    if (state.autoPromptVersionKey == null) return;
    state = state.copyWith(clearAutoPrompt: true);
  }

  Future<void> dismissCurrentUpdate() async {
    final releaseKey = state.plan?.feed.releaseKey;
    state = state.copyWith(
      clearAutoPrompt: true,
      waitingForInstallPermission: false,
    );
    if (releaseKey == null || releaseKey.isEmpty) return;
    _sessionDismissedKey = releaseKey;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_dismissedVersionKey, releaseKey);
      await prefs.setInt(
        _dismissedAtMsKey,
        DateTime.now().millisecondsSinceEpoch,
      );
    } catch (_) {
      // Keep in-session dismissal even if SharedPreferences fails.
    }
  }

  Future<void> startUpdate() async {
    final service = ref.read(mobileUpdateServiceProvider);
    final plan = state.plan;
    if (!service.isSupported || plan == null || state.isWorking) {
      return;
    }

    if (state.isReadyToInstall) {
      await installReadyApk();
      return;
    }

    final installed = state.installed ?? await service.getInstalledAppInfo();
    final cancelToken = CancelToken();
    _downloadCancelToken = cancelToken;

    state = state.copyWith(
      installed: installed,
      stage: plan.hasPatch
          ? MobileUpdateStage.downloadingPatch
          : MobileUpdateStage.downloadingFullApk,
      receivedBytes: 0,
      totalBytes: plan.preferredDownloadBytes,
      usingFullApkFallback: false,
      clearError: true,
      clearAutoPrompt: true,
      waitingForInstallPermission: false,
    );

    try {
      final prepared = await service.downloadAndPrepareUpdate(
        installed: installed,
        plan: plan,
        cancelToken: cancelToken,
        onProgress: (progress) {
          if (cancelToken.isCancelled) return;
          state = state.copyWith(
            stage: progress.stage,
            receivedBytes: progress.receivedBytes,
            totalBytes: progress.totalBytes,
            usingFullApkFallback: progress.usingFullApkFallback,
          );
        },
      );

      if (identical(_downloadCancelToken, cancelToken)) {
        _downloadCancelToken = null;
      }

      state = state.copyWith(
        stage: MobileUpdateStage.readyToInstall,
        readyApkPath: prepared.apkPath,
        usingFullApkFallback: prepared.fellBackToFullApk,
        clearError: true,
      );

      await installReadyApk();
    } on DioException catch (error) {
      if (identical(_downloadCancelToken, cancelToken)) {
        _downloadCancelToken = null;
      }
      if (CancelToken.isCancel(error)) {
        state = state.copyWith(
          stage: MobileUpdateStage.available,
          receivedBytes: 0,
          totalBytes: plan.preferredDownloadBytes,
          usingFullApkFallback: false,
          clearError: true,
        );
        return;
      }
      state = state.copyWith(
        stage: MobileUpdateStage.error,
        errorCode: MobileUpdateErrorCode.downloadFailed,
        errorDetail: error.message,
      );
    } on MobileUpdateException catch (error) {
      if (identical(_downloadCancelToken, cancelToken)) {
        _downloadCancelToken = null;
      }
      state = state.copyWith(
        stage: MobileUpdateStage.error,
        errorCode: error.code,
        errorDetail: error.detail,
      );
    } catch (error) {
      if (identical(_downloadCancelToken, cancelToken)) {
        _downloadCancelToken = null;
      }
      state = state.copyWith(
        stage: MobileUpdateStage.error,
        errorCode: MobileUpdateErrorCode.unknown,
        errorDetail: error.toString(),
      );
    }
  }

  void cancelDownload() {
    final token = _downloadCancelToken;
    _downloadCancelToken = null;
    if (token != null && !token.isCancelled) {
      token.cancel('user_cancelled');
    }
    if (state.plan != null) {
      state = state.copyWith(
        stage: MobileUpdateStage.available,
        receivedBytes: 0,
        totalBytes: state.plan!.preferredDownloadBytes,
        usingFullApkFallback: false,
        clearError: true,
      );
    }
  }

  Future<void> installReadyApk() async {
    final service = ref.read(mobileUpdateServiceProvider);
    final apkPath = state.readyApkPath;
    if (!service.isSupported || apkPath == null || apkPath.isEmpty) {
      return;
    }

    final allowed = await service.canRequestPackageInstalls();
    if (!allowed) {
      state = state.copyWith(
        stage: MobileUpdateStage.permissionRequired,
        clearError: true,
      );
      return;
    }

    try {
      await service.installApk(apkPath);
      state = state.copyWith(
        stage: MobileUpdateStage.readyToInstall,
        waitingForInstallPermission: false,
        clearError: true,
      );
    } on MobileUpdateException catch (error) {
      if (error.code == MobileUpdateErrorCode.installPermissionDenied) {
        state = state.copyWith(
          stage: MobileUpdateStage.permissionRequired,
          clearError: true,
        );
      } else {
        state = state.copyWith(
          stage: MobileUpdateStage.error,
          errorCode: error.code,
          errorDetail: error.detail,
        );
      }
    }
  }

  Future<void> openInstallPermissionSettings() async {
    final service = ref.read(mobileUpdateServiceProvider);
    if (!service.isSupported) return;
    try {
      state = state.copyWith(waitingForInstallPermission: true, clearError: true);
      await service.openInstallPermissionSettings();
    } on MobileUpdateException catch (error) {
      state = state.copyWith(
        waitingForInstallPermission: false,
        stage: MobileUpdateStage.error,
        errorCode: error.code,
        errorDetail: error.detail,
      );
    }
  }

  /// Called when the app returns to the foreground after opening Android's
  /// "Install unknown apps" permission page.
  Future<void> handleAppResumed() async {
    if (!state.waitingForInstallPermission ||
        state.stage != MobileUpdateStage.permissionRequired) {
      return;
    }
    final service = ref.read(mobileUpdateServiceProvider);
    if (!service.isSupported) return;
    final allowed = await service.canRequestPackageInstalls();
    if (!allowed) return;
    state = state.copyWith(
      waitingForInstallPermission: false,
      stage: MobileUpdateStage.readyToInstall,
    );
    await installReadyApk();
  }

  Future<bool> _isVersionDismissed(String releaseKey) async {
    if (_sessionDismissedKey == releaseKey) return true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final savedKey = prefs.getString(_dismissedVersionKey);
      if (savedKey != releaseKey) return false;
      final savedAtMs = prefs.getInt(_dismissedAtMsKey) ?? 0;
      final elapsed = DateTime.now().millisecondsSinceEpoch - savedAtMs;
      return elapsed >= 0 && elapsed < _dismissCooldown.inMilliseconds;
    } catch (_) {
      return false;
    }
  }
}
