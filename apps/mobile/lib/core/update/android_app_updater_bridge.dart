import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'mobile_update_models.dart';

abstract class AndroidAppUpdaterBridge {
  bool get isSupported;

  Future<InstalledAppInfo> getInstalledAppInfo();

  Future<String> computeFileSha256(String path);

  Future<BsPatchOutput> applyBsPatch({
    required String oldPath,
    required String patchPath,
    required String outputPath,
  });

  Future<bool> canRequestPackageInstalls();

  Future<void> openInstallPermissionSettings();

  Future<void> installApk(String apkPath);
}

class MethodChannelAndroidAppUpdaterBridge implements AndroidAppUpdaterBridge {
  const MethodChannelAndroidAppUpdaterBridge();

  static const channel = MethodChannel('eco_mobile/app_updater');

  @override
  bool get isSupported =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  @override
  Future<InstalledAppInfo> getInstalledAppInfo() async {
    _ensureSupported();
    try {
      final raw = await channel.invokeMethod<Map<Object?, Object?>>(
        'getInstalledAppInfo',
      );
      if (raw == null) {
        throw const MobileUpdateException(
          MobileUpdateErrorCode.unknown,
          detail: 'Android platform returned empty app info.',
        );
      }
      return InstalledAppInfo.fromMap(raw);
    } on MobileUpdateException {
      rethrow;
    } on PlatformException catch (error) {
      throw MobileUpdateException(
        MobileUpdateErrorCode.unknown,
        detail: error.message,
        cause: error,
      );
    }
  }

  @override
  Future<String> computeFileSha256(String path) async {
    _ensureSupported();
    try {
      final sha = await channel.invokeMethod<String>('computeFileSha256', {
        'path': path,
      });
      if (sha == null || sha.isEmpty) {
        throw const MobileUpdateException(
          MobileUpdateErrorCode.verificationFailed,
          detail: 'Empty SHA-256 digest returned by Android.',
        );
      }
      return sha.toLowerCase();
    } on MobileUpdateException {
      rethrow;
    } on PlatformException catch (error) {
      throw MobileUpdateException(
        MobileUpdateErrorCode.verificationFailed,
        detail: error.message,
        cause: error,
      );
    }
  }

  @override
  Future<BsPatchOutput> applyBsPatch({
    required String oldPath,
    required String patchPath,
    required String outputPath,
  }) async {
    _ensureSupported();
    try {
      final raw = await channel.invokeMethod<Map<Object?, Object?>>(
        'applyBsPatch',
        {
          'oldPath': oldPath,
          'patchPath': patchPath,
          'outputPath': outputPath,
        },
      );
      final sha256 = (raw?['sha256'] as String?)?.trim().toLowerCase();
      final size = (raw?['size'] as num?)?.toInt();
      if (sha256 == null || sha256.isEmpty || size == null || size <= 0) {
        throw const MobileUpdateException(
          MobileUpdateErrorCode.verificationFailed,
          detail: 'Invalid bspatch output payload.',
        );
      }
      return BsPatchOutput(sha256: sha256, size: size);
    } on MobileUpdateException {
      rethrow;
    } on PlatformException catch (error) {
      throw MobileUpdateException(
        MobileUpdateErrorCode.verificationFailed,
        detail: error.message,
        cause: error,
      );
    }
  }

  @override
  Future<bool> canRequestPackageInstalls() async {
    if (!isSupported) return false;
    try {
      return await channel.invokeMethod<bool>('canRequestPackageInstalls') ??
          false;
    } on PlatformException {
      return false;
    }
  }

  @override
  Future<void> openInstallPermissionSettings() async {
    _ensureSupported();
    try {
      await channel.invokeMethod<bool>('openInstallPermissionSettings');
    } on PlatformException catch (error) {
      throw MobileUpdateException(
        MobileUpdateErrorCode.installPermissionDenied,
        detail: error.message,
        cause: error,
      );
    }
  }

  @override
  Future<void> installApk(String apkPath) async {
    _ensureSupported();
    try {
      await channel.invokeMethod<bool>('installApk', {'apkPath': apkPath});
    } on PlatformException catch (error) {
      final code = switch (error.code) {
        'install_permission_required' =>
          MobileUpdateErrorCode.installPermissionDenied,
        _ => MobileUpdateErrorCode.installFailed,
      };
      throw MobileUpdateException(code, detail: error.message, cause: error);
    }
  }

  void _ensureSupported() {
    if (!isSupported) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.unsupportedPlatform,
      );
    }
  }
}
