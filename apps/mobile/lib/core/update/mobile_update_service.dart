import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:path/path.dart' as p;

import 'android_app_updater_bridge.dart';
import 'mobile_update_models.dart';

class MobileUpdateCheckResult {
  const MobileUpdateCheckResult({
    required this.installed,
    required this.feed,
    this.plan,
  });

  final InstalledAppInfo installed;
  final MobileUpdateFeed feed;

  /// Non-null when [feed] is newer than [installed] and matches an ABI asset.
  final MobileUpdatePlan? plan;

  bool get hasUpdate => plan != null;
}

class MobileUpdatePreparedApk {
  const MobileUpdatePreparedApk({
    required this.apkPath,
    required this.usedPatch,
    required this.fellBackToFullApk,
  });

  final String apkPath;
  final bool usedPatch;
  final bool fellBackToFullApk;
}

class MobileUpdateService {
  MobileUpdateService({
    required AndroidAppUpdaterBridge bridge,
    Dio? dio,
    this.feedUrl = defaultMobileUpdateFeedUrl,
  }) : _bridge = bridge,
       _dio =
           dio ??
           Dio(
             BaseOptions(
               connectTimeout: const Duration(seconds: 10),
               receiveTimeout: const Duration(seconds: 15),
               sendTimeout: const Duration(seconds: 10),
               followRedirects: true,
               maxRedirects: 5,
               headers: const {
                 'Accept': 'application/json',
                 'User-Agent': 'Mori-Mobile-Updater',
               },
             ),
           );

  final AndroidAppUpdaterBridge _bridge;
  final Dio _dio;
  final String feedUrl;

  bool get isSupported => _bridge.isSupported;

  Future<InstalledAppInfo> getInstalledAppInfo() {
    return _bridge.getInstalledAppInfo();
  }

  Future<bool> canRequestPackageInstalls() {
    return _bridge.canRequestPackageInstalls();
  }

  Future<void> openInstallPermissionSettings() {
    return _bridge.openInstallPermissionSettings();
  }

  Future<void> installApk(String apkPath) {
    return _bridge.installApk(apkPath);
  }

  Future<MobileUpdateCheckResult> checkForUpdates({
    InstalledAppInfo? installedInfo,
    CancelToken? cancelToken,
  }) async {
    if (!_bridge.isSupported) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.unsupportedPlatform,
      );
    }

    final installed = installedInfo ?? await _bridge.getInstalledAppInfo();
    final feed = await _fetchFeed(cancelToken: cancelToken);
    final plan = resolveUpdatePlan(feed, installed);
    if (plan == null) {
      if (!isUpdateNewer(feed, installed)) {
        return MobileUpdateCheckResult(installed: installed, feed: feed);
      }
      throw MobileUpdateException(
        MobileUpdateErrorCode.unsupportedAbi,
        detail:
            'No APK found for device ABIs (${installed.supportedAbis.join(', ')}).',
      );
    }

    if (!isUpdateNewer(
      feed,
      installed,
      abi: plan.abi,
      asset: plan.apkAsset,
    )) {
      return MobileUpdateCheckResult(installed: installed, feed: feed);
    }

    return MobileUpdateCheckResult(
      installed: installed,
      feed: feed,
      plan: plan,
    );
  }

  Future<MobileUpdatePreparedApk> downloadAndPrepareUpdate({
    required InstalledAppInfo installed,
    required MobileUpdatePlan plan,
    required void Function(MobileUpdateProgress progress) onProgress,
    CancelToken? cancelToken,
  }) async {
    if (!_bridge.isSupported) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.unsupportedPlatform,
      );
    }

    final updatesDir = Directory(installed.updatesCacheDir);
    if (!await updatesDir.exists()) {
      await updatesDir.create(recursive: true);
    }

    final targetKey =
        'mori-${_sanitizeSegment(plan.feed.version)}-b${plan.feed.buildNumber}-${_sanitizeSegment(plan.abi)}';
    final finalApkPath = p.join(updatesDir.path, '$targetKey.apk');
    await _cleanupStaleFiles(updatesDir, keepFilename: '$targetKey.apk');

    // Reuse an already verified APK if present on disk.
    final existingFile = File(finalApkPath);
    if (await existingFile.exists()) {
      onProgress(
        MobileUpdateProgress(
          stage: MobileUpdateStage.verifying,
          receivedBytes: plan.apkAsset.apkSize,
          totalBytes: plan.apkAsset.apkSize,
        ),
      );
      try {
        final sha = await _bridge.computeFileSha256(finalApkPath);
        if (sha == plan.apkAsset.apkSha256) {
          return MobileUpdatePreparedApk(
            apkPath: finalApkPath,
            usedPatch: false,
            fellBackToFullApk: false,
          );
        }
      } catch (_) {
        // Re-download below if cached APK is unreadable or corrupt.
      }
      await _safeDelete(existingFile);
    }

    var fellBackToFullApk = false;
    final patch = plan.patch;
    if (patch != null) {
      final patchTmpPath = p.join(updatesDir.path, '$targetKey.patch.tmp');
      final patchedApkTmpPath = p.join(
        updatesDir.path,
        '$targetKey.patched.apk.tmp',
      );
      try {
        onProgress(
          MobileUpdateProgress(
            stage: MobileUpdateStage.downloadingPatch,
            receivedBytes: 0,
            totalBytes: patch.patchSize,
          ),
        );
        await _downloadFile(
          url: patch.patchUrl,
          savePath: patchTmpPath,
          expectedSize: patch.patchSize,
          stage: MobileUpdateStage.downloadingPatch,
          usingFullApkFallback: false,
          onProgress: onProgress,
          cancelToken: cancelToken,
        );

        onProgress(
          MobileUpdateProgress(
            stage: MobileUpdateStage.verifying,
            receivedBytes: patch.patchSize,
            totalBytes: patch.patchSize,
          ),
        );
        final patchSha = await _bridge.computeFileSha256(patchTmpPath);
        if (patchSha != patch.patchSha256) {
          throw const MobileUpdateException(
            MobileUpdateErrorCode.verificationFailed,
            detail: 'Patch SHA-256 mismatch.',
          );
        }

        onProgress(
          MobileUpdateProgress(
            stage: MobileUpdateStage.patching,
            receivedBytes: 0,
            totalBytes: 0,
          ),
        );
        final patchResult = await _bridge.applyBsPatch(
          oldPath: installed.sourceApkPath,
          patchPath: patchTmpPath,
          outputPath: patchedApkTmpPath,
        );
        if (patchResult.sha256 != plan.apkAsset.apkSha256) {
          throw const MobileUpdateException(
            MobileUpdateErrorCode.verificationFailed,
            detail: 'Patched APK SHA-256 mismatch.',
          );
        }

        await _safeDelete(File(finalApkPath));
        await File(patchedApkTmpPath).rename(finalApkPath);
        await _safeDelete(File(patchTmpPath));
        return MobileUpdatePreparedApk(
          apkPath: finalApkPath,
          usedPatch: true,
          fellBackToFullApk: false,
        );
      } catch (error) {
        await _safeDelete(File(patchTmpPath));
        await _safeDelete(File(patchedApkTmpPath));
        if (_isCancelledError(error, cancelToken)) {
          rethrow;
        }
        debugPrint(
          '[MobileUpdateService] Patch upgrade failed, falling back to full APK: $error',
        );
        fellBackToFullApk = true;
        onProgress(
          MobileUpdateProgress(
            stage: MobileUpdateStage.fallingBackToFullApk,
            receivedBytes: 0,
            totalBytes: plan.apkAsset.apkSize,
            usingFullApkFallback: true,
          ),
        );
      }
    }

    final fullTmpPath = p.join(updatesDir.path, '$targetKey.apk.tmp');
    try {
      onProgress(
        MobileUpdateProgress(
          stage: MobileUpdateStage.downloadingFullApk,
          receivedBytes: 0,
          totalBytes: plan.apkAsset.apkSize,
          usingFullApkFallback: fellBackToFullApk,
        ),
      );
      await _downloadFile(
        url: plan.apkAsset.apkUrl,
        savePath: fullTmpPath,
        expectedSize: plan.apkAsset.apkSize,
        stage: MobileUpdateStage.downloadingFullApk,
        usingFullApkFallback: fellBackToFullApk,
        onProgress: onProgress,
        cancelToken: cancelToken,
      );

      onProgress(
        MobileUpdateProgress(
          stage: MobileUpdateStage.verifying,
          receivedBytes: plan.apkAsset.apkSize,
          totalBytes: plan.apkAsset.apkSize,
          usingFullApkFallback: fellBackToFullApk,
        ),
      );
      final apkSha = await _bridge.computeFileSha256(fullTmpPath);
      if (apkSha != plan.apkAsset.apkSha256) {
        throw const MobileUpdateException(
          MobileUpdateErrorCode.verificationFailed,
          detail: 'Full APK SHA-256 mismatch.',
        );
      }

      await _safeDelete(File(finalApkPath));
      await File(fullTmpPath).rename(finalApkPath);
      return MobileUpdatePreparedApk(
        apkPath: finalApkPath,
        usedPatch: false,
        fellBackToFullApk: fellBackToFullApk,
      );
    } catch (error) {
      await _safeDelete(File(fullTmpPath));
      if (error is MobileUpdateException) {
        rethrow;
      }
      if (_isCancelledError(error, cancelToken)) {
        rethrow;
      }
      throw _mapDioError(error, defaultCode: MobileUpdateErrorCode.downloadFailed);
    }
  }

  Future<MobileUpdateFeed> _fetchFeed({CancelToken? cancelToken}) async {
    try {
      final response = await _dio.get<Object?>(
        feedUrl,
        cancelToken: cancelToken,
        options: Options(
          responseType: ResponseType.plain,
          receiveTimeout: const Duration(seconds: 15),
        ),
      );
      final statusCode = response.statusCode ?? 0;
      if (statusCode < 200 || statusCode >= 300) {
        throw MobileUpdateException(
          MobileUpdateErrorCode.networkUnavailable,
          detail: 'HTTP $statusCode',
        );
      }
      final body = response.data;
      final decoded = body is String ? jsonDecode(body) : body;
      if (decoded is! Map<String, dynamic>) {
        throw const MobileUpdateException(
          MobileUpdateErrorCode.invalidFeed,
          detail: 'Feed response is not a JSON object.',
        );
      }
      return MobileUpdateFeed.fromJson(decoded);
    } on MobileUpdateException {
      rethrow;
    } on FormatException catch (error) {
      throw MobileUpdateException(
        MobileUpdateErrorCode.invalidFeed,
        detail: error.message,
        cause: error,
      );
    } on DioException catch (error) {
      throw _mapDioError(error);
    } catch (error) {
      throw MobileUpdateException(
        MobileUpdateErrorCode.unknown,
        detail: error.toString(),
        cause: error,
      );
    }
  }

  Future<void> _downloadFile({
    required String url,
    required String savePath,
    required int expectedSize,
    required MobileUpdateStage stage,
    required bool usingFullApkFallback,
    required void Function(MobileUpdateProgress progress) onProgress,
    CancelToken? cancelToken,
  }) async {
    await _safeDelete(File(savePath));
    try {
      await _dio.download(
        url,
        savePath,
        cancelToken: cancelToken,
        deleteOnError: true,
        options: Options(
          receiveTimeout: const Duration(minutes: 5),
          headers: const {'Accept': 'application/octet-stream'},
        ),
        onReceiveProgress: (received, total) {
          final effectiveTotal = total > 0 ? total : expectedSize;
          onProgress(
            MobileUpdateProgress(
              stage: stage,
              receivedBytes: received,
              totalBytes: effectiveTotal,
              usingFullApkFallback: usingFullApkFallback,
            ),
          );
        },
      );
    } on DioException catch (error) {
      if (CancelToken.isCancel(error)) {
        rethrow;
      }
      throw _mapDioError(error, defaultCode: MobileUpdateErrorCode.downloadFailed);
    }
  }

  bool _isCancelledError(Object error, CancelToken? cancelToken) {
    if (cancelToken?.isCancelled == true) return true;
    return error is DioException && CancelToken.isCancel(error);
  }

  MobileUpdateException _mapDioError(
    Object error, {
    MobileUpdateErrorCode defaultCode =
        MobileUpdateErrorCode.networkUnavailable,
  }) {
    if (error is MobileUpdateException) return error;
    if (error is DioException) {
      switch (error.type) {
        case DioExceptionType.connectionTimeout:
        case DioExceptionType.sendTimeout:
        case DioExceptionType.receiveTimeout:
          return MobileUpdateException(
            MobileUpdateErrorCode.networkTimeout,
            detail: error.message,
            cause: error,
          );
        case DioExceptionType.connectionError:
          return MobileUpdateException(
            MobileUpdateErrorCode.networkUnavailable,
            detail: error.message,
            cause: error,
          );
        case DioExceptionType.badResponse:
          return MobileUpdateException(
            defaultCode,
            detail: 'HTTP ${error.response?.statusCode ?? 'error'}',
            cause: error,
          );
        case DioExceptionType.badCertificate:
        case DioExceptionType.unknown:
        case DioExceptionType.cancel:
          return MobileUpdateException(
            defaultCode,
            detail: error.message ?? error.error?.toString(),
            cause: error,
          );
      }
    }
    return MobileUpdateException(
      defaultCode,
      detail: error.toString(),
      cause: error,
    );
  }

  Future<void> _cleanupStaleFiles(
    Directory updatesDir, {
    required String keepFilename,
  }) async {
    try {
      await for (final entity in updatesDir.list()) {
        if (entity is File && p.basename(entity.path) != keepFilename) {
          await _safeDelete(entity);
        }
      }
    } catch (_) {
      // Non-fatal cleanup.
    }
  }

  Future<void> _safeDelete(File file) async {
    try {
      if (await file.exists()) {
        await file.delete();
      }
    } catch (_) {
      // Ignore cleanup failures.
    }
  }

  String _sanitizeSegment(String value) {
    return value.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
  }
}
