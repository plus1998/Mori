import 'package:flutter/foundation.dart';

const _configuredMobileUpdateFeedUrl = String.fromEnvironment(
  'MORI_MOBILE_UPDATE_FEED_URL',
  defaultValue:
      'https://github.com/plus1998/Mori/releases/download/mobile-update-feed/mobile-update.json',
);

const defaultMobileUpdateFeedUrl = _configuredMobileUpdateFeedUrl;

enum MobileUpdateStage {
  idle,
  checking,
  upToDate,
  available,
  downloadingPatch,
  patching,
  fallingBackToFullApk,
  downloadingFullApk,
  verifying,
  permissionRequired,
  readyToInstall,
  error,
}

enum MobileUpdateErrorCode {
  unsupportedPlatform,
  networkTimeout,
  networkUnavailable,
  invalidFeed,
  unsupportedAbi,
  downloadFailed,
  verificationFailed,
  installPermissionDenied,
  installFailed,
  unknown,
}

class MobileUpdateException implements Exception {
  const MobileUpdateException(
    this.code, {
    this.detail,
    this.cause,
  });

  final MobileUpdateErrorCode code;
  final String? detail;
  final Object? cause;

  @override
  String toString() {
    final suffix = detail == null || detail!.isEmpty ? '' : ': $detail';
    return 'MobileUpdateException(${code.name}$suffix)';
  }
}

@immutable
class InstalledAppInfo {
  const InstalledAppInfo({
    required this.versionName,
    required this.buildNumber,
    required this.packageName,
    required this.sourceApkPath,
    required this.sourceApkSha256,
    required this.supportedAbis,
    required this.primaryAbi,
    required this.isSplitApk,
    required this.updatesCacheDir,
  });

  final String versionName;
  final int buildNumber;
  final String packageName;
  final String sourceApkPath;
  final String sourceApkSha256;
  final List<String> supportedAbis;
  final String primaryAbi;
  final bool isSplitApk;
  final String updatesCacheDir;

  String get formattedVersion => 'v$versionName ($buildNumber)';

  factory InstalledAppInfo.fromMap(Map<Object?, Object?> map) {
    final versionName = (map['versionName'] as String?)?.trim();
    final buildNumber = (map['buildNumber'] as num?)?.toInt();
    final packageName = (map['packageName'] as String?)?.trim();
    final sourceApkPath = (map['sourceApkPath'] as String?)?.trim();
    final sourceApkSha256 =
        (map['sourceApkSha256'] as String?)?.trim().toLowerCase();
    final rawAbis = map['supportedAbis'];
    final supportedAbis = rawAbis is List
        ? rawAbis
            .whereType<String>()
            .map((abi) => abi.trim())
            .where((abi) => abi.isNotEmpty)
            .toList(growable: false)
        : const <String>[];
    final primaryAbi = (map['primaryAbi'] as String?)?.trim();
    final isSplitApk = map['isSplitApk'] == true;
    final updatesCacheDir = (map['updatesCacheDir'] as String?)?.trim();

    if (versionName == null ||
        versionName.isEmpty ||
        buildNumber == null ||
        packageName == null ||
        packageName.isEmpty ||
        sourceApkPath == null ||
        sourceApkPath.isEmpty ||
        sourceApkSha256 == null ||
        sourceApkSha256.isEmpty ||
        updatesCacheDir == null ||
        updatesCacheDir.isEmpty) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.unknown,
        detail: 'Incomplete installed APK metadata from Android platform.',
      );
    }

    return InstalledAppInfo(
      versionName: versionName,
      buildNumber: buildNumber,
      packageName: packageName,
      sourceApkPath: sourceApkPath,
      sourceApkSha256: sourceApkSha256,
      supportedAbis: supportedAbis,
      primaryAbi: (primaryAbi != null && primaryAbi.isNotEmpty)
          ? primaryAbi
          : (supportedAbis.isNotEmpty ? supportedAbis.first : 'arm64-v8a'),
      isSplitApk: isSplitApk,
      updatesCacheDir: updatesCacheDir,
    );
  }
}

@immutable
class MobileUpdateAbiAsset {
  const MobileUpdateAbiAsset({
    required this.apkUrl,
    required this.apkSize,
    required this.apkSha256,
    this.versionCode,
  });

  final String apkUrl;
  final int apkSize;
  final String apkSha256;

  /// Actual Android `versionCode` embedded in this split APK (e.g. `2000 + N`
  /// for Flutter `--split-per-abi` `arm64-v8a` builds).
  final int? versionCode;

  static MobileUpdateAbiAsset? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final url = (raw['apkUrl'] as String?)?.trim();
    final size = (raw['apkSize'] as num?)?.toInt();
    final sha256 = (raw['apkSha256'] as String?)?.trim().toLowerCase();
    final versionCode = (raw['versionCode'] as num?)?.toInt();
    if (url == null ||
        url.isEmpty ||
        size == null ||
        size <= 0 ||
        sha256 == null ||
        !_isSha256Hex(sha256)) {
      return null;
    }
    return MobileUpdateAbiAsset(
      apkUrl: url,
      apkSize: size,
      apkSha256: sha256,
      versionCode: versionCode != null && versionCode > 0 ? versionCode : null,
    );
  }
}

@immutable
class MobileUpdatePatch {
  const MobileUpdatePatch({
    required this.abi,
    required this.fromVersion,
    required this.fromBuildNumber,
    required this.fromSha256,
    required this.patchUrl,
    required this.patchSize,
    required this.patchSha256,
    required this.targetSha256,
  });

  final String abi;
  final String fromVersion;
  final int fromBuildNumber;
  final String fromSha256;
  final String patchUrl;
  final int patchSize;
  final String patchSha256;
  final String targetSha256;

  static MobileUpdatePatch? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final abi = (raw['abi'] as String?)?.trim();
    final fromVersion = (raw['fromVersion'] as String?)?.trim();
    final fromBuildNumber = (raw['fromBuildNumber'] as num?)?.toInt();
    final fromSha256 = (raw['fromSha256'] as String?)?.trim().toLowerCase();
    final patchUrl = (raw['patchUrl'] as String?)?.trim();
    final patchSize = (raw['patchSize'] as num?)?.toInt();
    final patchSha256 = (raw['patchSha256'] as String?)?.trim().toLowerCase();
    final targetSha256 = (raw['targetSha256'] as String?)?.trim().toLowerCase();

    if (abi == null ||
        abi.isEmpty ||
        fromVersion == null ||
        fromVersion.isEmpty ||
        fromBuildNumber == null ||
        fromBuildNumber <= 0 ||
        fromSha256 == null ||
        !_isSha256Hex(fromSha256) ||
        patchUrl == null ||
        patchUrl.isEmpty ||
        patchSize == null ||
        patchSize <= 0 ||
        patchSha256 == null ||
        !_isSha256Hex(patchSha256) ||
        targetSha256 == null ||
        !_isSha256Hex(targetSha256)) {
      return null;
    }

    return MobileUpdatePatch(
      abi: abi,
      fromVersion: fromVersion,
      fromBuildNumber: fromBuildNumber,
      fromSha256: fromSha256,
      patchUrl: patchUrl,
      patchSize: patchSize,
      patchSha256: patchSha256,
      targetSha256: targetSha256,
    );
  }
}

@immutable
class MobileUpdateFeed {
  const MobileUpdateFeed({
    required this.version,
    required this.buildNumber,
    required this.channel,
    required this.releaseNotes,
    required this.abis,
    required this.patches,
    this.tag,
    this.publishedAt,
  });

  final String version;
  final int buildNumber;
  final String channel;
  final String releaseNotes;
  final Map<String, MobileUpdateAbiAsset> abis;
  final List<MobileUpdatePatch> patches;
  final String? tag;
  final DateTime? publishedAt;

  String get releaseKey => '$version+$buildNumber';

  factory MobileUpdateFeed.fromJson(Map<String, dynamic> json) {
    final version = (json['version'] as String?)?.trim();
    final buildNumber = (json['buildNumber'] as num?)?.toInt();
    final channel = (json['channel'] as String?)?.trim() ?? 'latest';
    final releaseNotes = (json['releaseNotes'] as String?)?.trim() ?? '';
    final tag = (json['tag'] as String?)?.trim();
    final publishedRaw = (json['publishedAt'] as String?)?.trim();

    if (version == null ||
        version.isEmpty ||
        buildNumber == null ||
        buildNumber <= 0) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.invalidFeed,
        detail: 'Missing version or buildNumber in mobile-update.json.',
      );
    }

    final rawAbis = json['abis'];
    if (rawAbis is! Map || rawAbis.isEmpty) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.invalidFeed,
        detail: 'Missing abis map in mobile-update.json.',
      );
    }

    final abis = <String, MobileUpdateAbiAsset>{};
    for (final entry in rawAbis.entries) {
      final abiKey = entry.key.toString().trim();
      final parsed = MobileUpdateAbiAsset.tryParse(entry.value);
      if (abiKey.isNotEmpty && parsed != null) {
        abis[abiKey] = parsed;
      }
    }
    if (abis.isEmpty) {
      throw const MobileUpdateException(
        MobileUpdateErrorCode.invalidFeed,
        detail: 'No valid ABI APK entries in mobile-update.json.',
      );
    }

    final rawPatches = json['patches'];
    final patches = <MobileUpdatePatch>[];
    if (rawPatches is List) {
      for (final item in rawPatches) {
        final parsed = MobileUpdatePatch.tryParse(item);
        if (parsed != null) {
          patches.add(parsed);
        }
      }
    }

    return MobileUpdateFeed(
      version: version,
      buildNumber: buildNumber,
      channel: channel.isEmpty ? 'latest' : channel,
      releaseNotes: releaseNotes,
      abis: Map.unmodifiable(abis),
      patches: List.unmodifiable(patches),
      tag: tag != null && tag.isNotEmpty ? tag : null,
      publishedAt: publishedRaw != null ? DateTime.tryParse(publishedRaw) : null,
    );
  }
}

@immutable
class MobileUpdatePlan {
  const MobileUpdatePlan({
    required this.feed,
    required this.abi,
    required this.apkAsset,
    this.patch,
  });

  final MobileUpdateFeed feed;
  final String abi;
  final MobileUpdateAbiAsset apkAsset;
  final MobileUpdatePatch? patch;

  bool get hasPatch => patch != null;

  int get preferredDownloadBytes => patch?.patchSize ?? apkAsset.apkSize;
}

@immutable
class BsPatchOutput {
  const BsPatchOutput({
    required this.sha256,
    required this.size,
  });

  final String sha256;
  final int size;
}

@immutable
class MobileUpdateProgress {
  const MobileUpdateProgress({
    required this.stage,
    this.receivedBytes = 0,
    this.totalBytes = 0,
    this.usingFullApkFallback = false,
  });

  final MobileUpdateStage stage;
  final int receivedBytes;
  final int totalBytes;
  final bool usingFullApkFallback;

  double? get fraction {
    if (totalBytes <= 0) return null;
    return (receivedBytes / totalBytes).clamp(0.0, 1.0);
  }
}

bool _isSha256Hex(String value) {
  return RegExp(r'^[0-9a-f]{64}$').hasMatch(value);
}

/// Compares semantic versions (`X.Y.Z` with optional `-beta.N` prerelease).
/// Returns > 0 when [a] is newer than [b], < 0 when older, 0 when equal.
int compareSemVer(String a, String b) {
  final parsedA = _ParsedSemVer.tryParse(a);
  final parsedB = _ParsedSemVer.tryParse(b);
  if (parsedA == null || parsedB == null) {
    return a.trim().compareTo(b.trim());
  }

  if (parsedA.major != parsedB.major) {
    return parsedA.major.compareTo(parsedB.major);
  }
  if (parsedA.minor != parsedB.minor) {
    return parsedA.minor.compareTo(parsedB.minor);
  }
  if (parsedA.patch != parsedB.patch) {
    return parsedA.patch.compareTo(parsedB.patch);
  }

  final preA = parsedA.prerelease;
  final preB = parsedB.prerelease;
  if (preA.isEmpty && preB.isEmpty) return 0;
  // Stable version takes precedence over prerelease of same X.Y.Z.
  if (preA.isEmpty) return 1;
  if (preB.isEmpty) return -1;

  final len = preA.length < preB.length ? preA.length : preB.length;
  for (var i = 0; i < len; i++) {
    final segA = preA[i];
    final segB = preB[i];
    final numA = int.tryParse(segA);
    final numB = int.tryParse(segB);
    if (numA != null && numB != null) {
      if (numA != numB) return numA.compareTo(numB);
    } else if (numA != null) {
      return -1;
    } else if (numB != null) {
      return 1;
    } else {
      final cmp = segA.compareTo(segB);
      if (cmp != 0) return cmp;
    }
  }
  return preA.length.compareTo(preB.length);
}

class _ParsedSemVer {
  const _ParsedSemVer(this.major, this.minor, this.patch, this.prerelease);

  final int major;
  final int minor;
  final int patch;
  final List<String> prerelease;

  static _ParsedSemVer? tryParse(String raw) {
    var trimmed = raw.trim();
    if (trimmed.startsWith('v') || trimmed.startsWith('V')) {
      trimmed = trimmed.substring(1);
    }
    final plusIndex = trimmed.indexOf('+');
    if (plusIndex != -1) {
      trimmed = trimmed.substring(0, plusIndex);
    }
    final dashIndex = trimmed.indexOf('-');
    final core = dashIndex == -1 ? trimmed : trimmed.substring(0, dashIndex);
    final pre = dashIndex == -1
        ? const <String>[]
        : trimmed.substring(dashIndex + 1).split('.');
    final parts = core.split('.');
    if (parts.length != 3) return null;
    final major = int.tryParse(parts[0]);
    final minor = int.tryParse(parts[1]);
    final patch = int.tryParse(parts[2]);
    if (major == null || minor == null || patch == null) return null;
    return _ParsedSemVer(major, minor, patch, pre);
  }
}

/// Flutter's `--split-per-abi` Gradle plugin offsets Android `versionCode` by
/// ABI (`armeabi-v7a`: +1000, `arm64-v8a`: +2000, `x86_64`: +4000).
int flutterSplitAbiVersionCodeOffset(String abi) {
  return switch (abi) {
    'armeabi-v7a' => 1000,
    'arm64-v8a' => 2000,
    'x86_64' => 4000,
    _ => 0,
  };
}

/// Computes the actual Android `versionCode` that will be installed for [abi].
int effectiveRemoteVersionCode(
  MobileUpdateFeed feed, {
  String? abi,
  MobileUpdateAbiAsset? asset,
}) {
  if (asset?.versionCode != null) {
    return asset!.versionCode!;
  }
  if (abi != null) {
    final offset = flutterSplitAbiVersionCodeOffset(abi);
    if (offset > 0 && feed.buildNumber < offset) {
      return offset + feed.buildNumber;
    }
  }
  return feed.buildNumber;
}

/// Returns true only when [feed] can safely upgrade [installed] without an
/// Android versionCode downgrade.
bool isUpdateNewer(
  MobileUpdateFeed feed,
  InstalledAppInfo installed, {
  String? abi,
  MobileUpdateAbiAsset? asset,
}) {
  final effectiveAbi = abi ?? installed.primaryAbi;
  final effectiveAsset = asset ?? feed.abis[effectiveAbi];
  final remoteCode = effectiveRemoteVersionCode(
    feed,
    abi: effectiveAbi,
    asset: effectiveAsset,
  );
  final semVerCompare = compareSemVer(feed.version, installed.versionName);
  if (semVerCompare > 0) {
    return remoteCode >= installed.buildNumber;
  }
  if (semVerCompare == 0) {
    return remoteCode > installed.buildNumber;
  }
  return false;
}

/// Resolves the best ABI asset and optional bsdiff patch baseline for [installed].
MobileUpdatePlan? resolveUpdatePlan(
  MobileUpdateFeed feed,
  InstalledAppInfo installed,
) {
  final candidates = <String>[
    installed.primaryAbi,
    ...installed.supportedAbis,
  ];
  String? matchedAbi;
  MobileUpdateAbiAsset? matchedAsset;
  for (final abi in candidates) {
    final asset = feed.abis[abi];
    if (asset != null) {
      matchedAbi = abi;
      matchedAsset = asset;
      break;
    }
  }
  if (matchedAbi == null || matchedAsset == null) {
    return null;
  }

  MobileUpdatePatch? matchedPatch;
  if (!installed.isSplitApk) {
    final installedSha = installed.sourceApkSha256.toLowerCase();
    for (final candidate in feed.patches) {
      if (candidate.abi == matchedAbi &&
          candidate.fromSha256 == installedSha &&
          candidate.targetSha256 == matchedAsset.apkSha256 &&
          candidate.patchSize < matchedAsset.apkSize) {
        matchedPatch = candidate;
        break;
      }
    }
  }

  return MobileUpdatePlan(
    feed: feed,
    abi: matchedAbi,
    apkAsset: matchedAsset,
    patch: matchedPatch,
  );
}

String shortAbiLabel(String abi) {
  return switch (abi) {
    'arm64-v8a' => 'arm64',
    'armeabi-v7a' => 'armv7',
    'x86_64' => 'x86_64',
    _ => abi,
  };
}

String formatUpdateBytes(int bytes) {
  if (bytes <= 0) return '0 B';
  const kb = 1024.0;
  const mb = 1024.0 * 1024.0;
  if (bytes >= mb) {
    return '${(bytes / mb).toStringAsFixed(1)} MB';
  }
  if (bytes >= kb) {
    return '${(bytes / kb).toStringAsFixed(0)} KB';
  }
  return '$bytes B';
}
