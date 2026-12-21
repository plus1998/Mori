class AcpModelOption {
  const AcpModelOption({
    required this.id,
    required this.displayName,
    required this.current,
    required this.isDefault,
  });

  factory AcpModelOption.fromJson(Map<String, dynamic> json) {
    final id = json['id'];
    final displayName = json['displayName'];
    if (id is! String || id.trim().isEmpty) {
      throw const FormatException('Invalid ACP model id');
    }
    if (displayName is! String || displayName.trim().isEmpty) {
      throw const FormatException('Invalid ACP model display name');
    }
    return AcpModelOption(
      id: id.trim(),
      displayName: displayName.trim(),
      current: json['current'] == true,
      isDefault: json['default'] == true,
    );
  }

  final String id;
  final String displayName;
  final bool current;
  final bool isDefault;
}

typedef GrokModelOption = AcpModelOption;

class AntigravityQuotaWindow {
  const AntigravityQuotaWindow({
    required this.id,
    required this.group,
    required this.name,
    required this.window,
    required this.remainingFraction,
    this.resetAt,
  });

  factory AntigravityQuotaWindow.fromJson(Map<String, dynamic> json) {
    final rawResetAt = json['resetAt'];
    final rawFraction = json['remainingFraction'];
    return AntigravityQuotaWindow(
      id: (json['id'] as String? ?? '').trim(),
      group: (json['group'] as String? ?? '').trim(),
      name: (json['name'] as String? ?? '').trim(),
      window: (json['window'] as String? ?? '').trim(),
      remainingFraction: rawFraction is num
          ? rawFraction.toDouble().clamp(0.0, 1.0)
          : double.nan,
      resetAt: rawResetAt is num && rawResetAt.isFinite
          ? rawResetAt.toInt()
          : null,
    );
  }

  final String id;
  final String group;
  final String name;
  final String window;
  final double remainingFraction;
  final int? resetAt;

  bool get valid => remainingFraction.isFinite;

  double get remainingPercent =>
      valid ? (remainingFraction * 10000).round() / 100.0 : 0.0;

  DateTime? get resetDateTime => resetAt == null || resetAt! <= 0
      ? null
      : DateTime.fromMillisecondsSinceEpoch(resetAt!);
}

class AntigravityQuotaCountedBucket {
  const AntigravityQuotaCountedBucket({
    required this.id,
    required this.group,
    required this.name,
    required this.window,
    required this.remainingAmount,
    this.resetAt,
  });

  factory AntigravityQuotaCountedBucket.fromJson(Map<String, dynamic> json) {
    final rawResetAt = json['resetAt'];
    final rawAmount = json['remainingAmount'];
    return AntigravityQuotaCountedBucket(
      id: (json['id'] as String? ?? '').trim(),
      group: (json['group'] as String? ?? '').trim(),
      name: (json['name'] as String? ?? '').trim(),
      window: (json['window'] as String? ?? '').trim(),
      remainingAmount: rawAmount is num && rawAmount.isFinite
          ? rawAmount.toInt()
          : -1,
      resetAt: rawResetAt is num && rawResetAt.isFinite
          ? rawResetAt.toInt()
          : null,
    );
  }

  final String id;
  final String group;
  final String name;
  final String window;
  final int remainingAmount;
  final int? resetAt;

  bool get valid => id.isNotEmpty && remainingAmount >= 0;

  DateTime? get resetDateTime => resetAt == null || resetAt! <= 0
      ? null
      : DateTime.fromMillisecondsSinceEpoch(resetAt!);
}

class AntigravityQuotaUnavailableBucket {
  const AntigravityQuotaUnavailableBucket({
    required this.id,
    required this.group,
    required this.name,
    required this.window,
    this.resetAt,
  });

  factory AntigravityQuotaUnavailableBucket.fromJson(
    Map<String, dynamic> json,
  ) {
    final rawResetAt = json['resetAt'];
    return AntigravityQuotaUnavailableBucket(
      id: (json['id'] as String? ?? '').trim(),
      group: (json['group'] as String? ?? '').trim(),
      name: (json['name'] as String? ?? '').trim(),
      window: (json['window'] as String? ?? '').trim(),
      resetAt: rawResetAt is num && rawResetAt.isFinite
          ? rawResetAt.toInt()
          : null,
    );
  }

  final String id;
  final String group;
  final String name;
  final String window;
  final int? resetAt;

  bool get valid => id.isNotEmpty;

  DateTime? get resetDateTime => resetAt == null || resetAt! <= 0
      ? null
      : DateTime.fromMillisecondsSinceEpoch(resetAt!);
}

int _antigravityWindowRank(String window) => switch (window.trim().toLowerCase()) {
  '5h' => 0,
  'daily' => 1,
  'weekly' => 2,
  _ => 3,
};

List<T> _sortAntigravityBuckets<T>(
  Iterable<T> buckets,
  String Function(T) groupOf,
  String Function(T) windowOf,
) {
  final list = buckets.toList(growable: false);
  if (list.length <= 1) return list;
  final groupOrder = <String, int>{};
  final indexed = <({T bucket, int groupRank, int windowRank, int index})>[];
  for (var i = 0; i < list.length; i++) {
    final bucket = list[i];
    final groupKey = groupOf(bucket).trim().toLowerCase();
    final groupRank = groupOrder.putIfAbsent(groupKey, () => groupOrder.length);
    indexed.add((
      bucket: bucket,
      groupRank: groupRank,
      windowRank: _antigravityWindowRank(windowOf(bucket)),
      index: i,
    ));
  }
  indexed.sort((a, b) {
    final byGroup = a.groupRank.compareTo(b.groupRank);
    if (byGroup != 0) return byGroup;
    final byWindow = a.windowRank.compareTo(b.windowRank);
    if (byWindow != 0) return byWindow;
    return a.index.compareTo(b.index);
  });
  return indexed.map((entry) => entry.bucket).toList(growable: false);
}

class AntigravityAccountQuota {
  const AntigravityAccountQuota({
    required this.fetchedAt,
    required this.windows,
    this.countedBuckets = const [],
    this.unavailableBuckets = const [],
    this.informationalGroups = const [],
  });

  factory AntigravityAccountQuota.fromJson(Map<String, dynamic> json) {
    final rawFetched = json['fetchedAt'];
    final rawWindows = json['windows'] as List? ?? const [];
    final rawCounted = json['countedBuckets'] as List? ?? const [];
    final rawUnavailable = json['unavailableBuckets'] as List? ?? const [];
    final rawInfoGroups = json['informationalGroups'] as List? ?? const [];
    return AntigravityAccountQuota(
      fetchedAt: rawFetched is num ? rawFetched.toInt() : 0,
      windows: _sortAntigravityBuckets(
        rawWindows
            .whereType<Map>()
            .map(
              (entry) => AntigravityQuotaWindow.fromJson(
                Map<String, dynamic>.from(entry),
              ),
            )
            .where((window) => window.valid),
        (w) => w.group,
        (w) => w.window,
      ),
      countedBuckets: _sortAntigravityBuckets(
        rawCounted
            .whereType<Map>()
            .map(
              (entry) => AntigravityQuotaCountedBucket.fromJson(
                Map<String, dynamic>.from(entry),
              ),
            )
            .where((bucket) => bucket.valid),
        (b) => b.group,
        (b) => b.window,
      ),
      unavailableBuckets: _sortAntigravityBuckets(
        rawUnavailable
            .whereType<Map>()
            .map(
              (entry) => AntigravityQuotaUnavailableBucket.fromJson(
                Map<String, dynamic>.from(entry),
              ),
            )
            .where((bucket) => bucket.valid),
        (b) => b.group,
        (b) => b.window,
      ),
      informationalGroups: rawInfoGroups
          .whereType<String>()
          .map((group) => group.trim())
          .where((group) => group.isNotEmpty)
          .toList(growable: false),
    );
  }

  final int fetchedAt;
  final List<AntigravityQuotaWindow> windows;
  final List<AntigravityQuotaCountedBucket> countedBuckets;
  final List<AntigravityQuotaUnavailableBucket> unavailableBuckets;
  final List<String> informationalGroups;

  bool get hasAnyQuota =>
      windows.isNotEmpty ||
      countedBuckets.isNotEmpty ||
      unavailableBuckets.isNotEmpty ||
      informationalGroups.isNotEmpty;

  List<AntigravityQuotaCountedBucket> countedBucketsForModel({
    String? modelId,
    String? displayName,
  }) {
    final group = vendorQuotaGroup(modelId, displayName: displayName);
    if (group == null) return const [];
    return _sortAntigravityBuckets(
      countedBuckets.where((b) => b.group.trim().toLowerCase() == group),
      (b) => b.group,
      (b) => b.window,
    );
  }

  List<AntigravityQuotaUnavailableBucket> unavailableBucketsForModel({
    String? modelId,
    String? displayName,
  }) {
    final group = vendorQuotaGroup(modelId, displayName: displayName);
    if (group == null) return const [];
    return _sortAntigravityBuckets(
      unavailableBuckets.where((b) => b.group.trim().toLowerCase() == group),
      (b) => b.group,
      (b) => b.window,
    );
  }

  static String? vendorQuotaGroup(String? modelId, {String? displayName}) {
    final text = '${modelId ?? ''} ${displayName ?? ''}'.trim().toLowerCase();
    if (text.isEmpty) return null;
    if (RegExp(r'\bgrok\b').hasMatch(text) || text.contains('xai')) {
      return null;
    }
    if (text.contains('gemini') ||
        text.contains('gemma') ||
        text.contains('google')) {
      return 'gemini models';
    }
    if (text.contains('claude') ||
        text.contains('anthropic') ||
        text.contains('sonnet') ||
        text.contains('opus') ||
        text.contains('haiku') ||
        text.contains('gpt') ||
        text.contains('openai') ||
        text.contains('chatgpt') ||
        RegExp(r'(^|[^a-z])o[1-9]([.-]|$)').hasMatch(text)) {
      return 'claude and gpt models';
    }
    return null;
  }

  /// Windows matching [modelId]/[displayName] (same vendor grouping as Desktop
  /// `AntigravityQuotaControl`). Never silently falls back to another vendor's
  /// quota group unless a caller explicitly requests [fallbackToAllIfNoModel].
  List<AntigravityQuotaWindow> windowsForModel({
    String? modelId,
    String? displayName,
    bool fallbackToAllIfNoModel = false,
  }) {
    final group = vendorQuotaGroup(modelId, displayName: displayName);
    if (group == null) {
      return fallbackToAllIfNoModel
          ? _sortAntigravityBuckets(windows, (w) => w.group, (w) => w.window)
          : const [];
    }
    return _sortAntigravityBuckets(
      windows.where((w) => w.group.trim().toLowerCase() == group),
      (w) => w.group,
      (w) => w.window,
    );
  }

  /// Compact `5h` and `weekly` track remaining percentages (0..100),
  /// matching Desktop `AntigravityQuotaControl` mini bars.
  List<double> miniTrackRemainings({String? modelId, String? displayName}) {
    final scoped = windowsForModel(
      modelId: modelId,
      displayName: displayName,
      fallbackToAllIfNoModel: false,
    );
    final result = <double>[];
    for (final period in const ['5h', 'weekly']) {
      final matches = scoped.where((w) => w.window == period).toList();
      if (matches.isNotEmpty) {
        var minFraction = matches.first.remainingFraction;
        for (final w in matches.skip(1)) {
          if (w.remainingFraction < minFraction) {
            minFraction = w.remainingFraction;
          }
        }
        result.add((minFraction * 10000).round() / 100.0);
      }
    }
    if (result.isEmpty && scoped.isNotEmpty) {
      var minFraction = scoped.first.remainingFraction;
      for (final w in scoped.skip(1)) {
        if (w.remainingFraction < minFraction) {
          minFraction = w.remainingFraction;
        }
      }
      result.add((minFraction * 10000).round() / 100.0);
    }
    return result;
  }

  double? minRemainingPercent({String? modelId, String? displayName}) {
    final scoped = windowsForModel(
      modelId: modelId,
      displayName: displayName,
      fallbackToAllIfNoModel: false,
    );
    if (scoped.isEmpty) return null;
    var minFraction = scoped.first.remainingFraction;
    for (final w in scoped.skip(1)) {
      if (w.remainingFraction < minFraction) {
        minFraction = w.remainingFraction;
      }
    }
    return (minFraction * 10000).round() / 100.0;
  }
}

class AntigravityAccountSummary {
  const AntigravityAccountSummary({
    required this.id,
    required this.name,
    required this.connected,
    this.loginGeneration,
    this.quota,
  });

  factory AntigravityAccountSummary.fromJson(Map<String, dynamic> json) {
    final id = json['id'];
    final name = json['name'];
    if (id is! String || id.trim().isEmpty) {
      throw const FormatException('Invalid Antigravity account id');
    }
    if (name is! String || name.trim().isEmpty) {
      throw const FormatException('Invalid Antigravity account name');
    }
    final generation = json['loginGeneration'];
    final rawQuota = json['quota'];
    return AntigravityAccountSummary(
      id: id.trim(),
      name: name.trim(),
      connected: json['connected'] == true,
      loginGeneration: generation is String && generation.trim().isNotEmpty
          ? generation.trim()
          : null,
      quota: rawQuota is Map
          ? AntigravityAccountQuota.fromJson(
              Map<String, dynamic>.from(rawQuota),
            )
          : null,
    );
  }

  final String id;
  final String name;
  final bool connected;
  final String? loginGeneration;
  final AntigravityAccountQuota? quota;

  AntigravityAccountSummary withQuota(AntigravityAccountQuota nextQuota) =>
      AntigravityAccountSummary(
        id: id,
        name: name,
        connected: connected,
        loginGeneration: loginGeneration,
        quota: nextQuota,
      );
}

class AntigravityModelCatalog {
  const AntigravityModelCatalog({
    required this.models,
    required this.thinkingLevels,
    this.modelId,
    this.currentThinkingLevel,
  });

  factory AntigravityModelCatalog.fromJson(Map<String, dynamic> json) {
    final rawModelId = json['modelId'];
    final modelId = rawModelId is String && rawModelId.trim().isNotEmpty
        ? rawModelId.trim()
        : null;
    final rawModels = json['models'];
    if (rawModels is! List) {
      throw const FormatException('Invalid Antigravity models catalog');
    }
    final models = rawModels
        .map((entry) {
          final map = Map<String, dynamic>.from(entry as Map);
          final parsed = AcpModelOption.fromJson(map);
          if (modelId != null && !parsed.current && parsed.id == modelId) {
            return AcpModelOption(
              id: parsed.id,
              displayName: parsed.displayName,
              current: true,
              isDefault: parsed.isDefault,
            );
          }
          return parsed;
        })
        .toList(growable: false);
    final rawThinking = json['thinkingLevels'];
    final thinkingLevels = <String, String>{
      if (rawThinking is List)
        for (final option in rawThinking)
          option['value'] as String: option['label'] as String,
    };
    final rawCurrentLevel = json['currentThinkingLevel'];
    final currentThinkingLevel =
        rawCurrentLevel is String && rawCurrentLevel.trim().isNotEmpty
        ? rawCurrentLevel.trim()
        : null;
    return AntigravityModelCatalog(
      modelId: modelId,
      models: models,
      thinkingLevels: thinkingLevels,
      currentThinkingLevel: currentThinkingLevel,
    );
  }

  final String? modelId;
  final List<AcpModelOption> models;
  final Map<String, String> thinkingLevels;
  final String? currentThinkingLevel;

  AntigravityThinkingOptions toThinkingOptions() => AntigravityThinkingOptions(
    modelId: modelId,
    levels: thinkingLevels,
    currentLevel: currentThinkingLevel,
  );
}

class AntigravityThinkingOptions {
  const AntigravityThinkingOptions({
    required this.modelId,
    required this.levels,
    this.currentLevel,
  });

  factory AntigravityThinkingOptions.fromJson(Map<String, dynamic> json) {
    final modelId = json['modelId'] as String?;
    final levels = <String, String>{
      for (final option in json['thinkingLevels'] as List)
        option['value'] as String: option['label'] as String,
    };
    if (levels.isNotEmpty && (modelId == null || modelId.isEmpty)) {
      throw const FormatException(
        'Missing model ID for Antigravity thinking levels',
      );
    }
    return AntigravityThinkingOptions(
      modelId: modelId,
      levels: levels,
      currentLevel: json['currentThinkingLevel'] as String?,
    );
  }

  final String? modelId;
  final Map<String, String> levels;
  final String? currentLevel;
}

/// Resolves the effective ACP model `{id, displayName}` for display and quota
/// matching, falling back to the catalog's `current` model only when no explicit
/// [selectedModelId] is stored yet.
({String? id, String? displayName}) resolveAcpSelectedModel(
  List<AcpModelOption> models,
  String? selectedModelId,
) {
  final selected = selectedModelId?.trim();
  if (selected != null && selected.isNotEmpty) {
    for (final model in models) {
      if (model.id == selected) {
        return (id: model.id, displayName: model.displayName);
      }
    }
    return (id: selected, displayName: null);
  }
  for (final model in models) {
    if (model.current) {
      return (id: model.id, displayName: model.displayName);
    }
  }
  return (id: null, displayName: null);
}

String resolveAcpModelDisplayName(
  List<AcpModelOption> models,
  String? selectedModelId, {
  required String defaultName,
}) {
  final resolved = resolveAcpSelectedModel(models, selectedModelId);
  if (resolved.displayName != null && resolved.displayName!.trim().isNotEmpty) {
    return resolved.displayName!;
  }
  if (resolved.id != null && resolved.id!.trim().isNotEmpty) {
    return resolved.id!;
  }
  return defaultName;
}

enum GrokQuotaKind { total, auto, api }

class GrokQuotaSnapshot {
  GrokQuotaSnapshot.fromJson(Map<String, dynamic> account)
    : id = account['id'] as String,
      name = account['name'] as String,
      canRefresh = account['canRefresh'] as bool,
      quota = account['quota'] == null
          ? null
          : GrokQuota.fromJson(account['quota'] as Map<String, dynamic>);

  final String id;
  final String name;
  final bool canRefresh;
  final GrokQuota? quota;
}

class GrokQuota {
  GrokQuota.fromJson(Map<String, dynamic> json)
    : plan = json['planType'] as String,
      fetchedAt = json['fetchedAt'] as int,
      resetAt = json['resetAt'] as int?,
      remaining = {
        for (final bucket in json['buckets'] as List)
          GrokQuotaKind.values.byName(bucket['kind'] as String):
              (100 - (bucket['usedPercent'] as num)).clamp(0, 100).toDouble(),
      };

  final String plan;
  final int fetchedAt;
  final int? resetAt;
  final Map<GrokQuotaKind, double> remaining;
}
