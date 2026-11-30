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

typedef CursorModelOption = AcpModelOption;

class AntigravityAccountSummary {
  const AntigravityAccountSummary({
    required this.id,
    required this.name,
    required this.connected,
    this.loginGeneration,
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
    return AntigravityAccountSummary(
      id: id.trim(),
      name: name.trim(),
      connected: json['connected'] == true,
      loginGeneration: generation is String && generation.trim().isNotEmpty
          ? generation.trim()
          : null,
    );
  }

  final String id;
  final String name;
  final bool connected;
  final String? loginGeneration;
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

String resolveAcpModelDisplayName(
  List<AcpModelOption> models,
  String? selectedModelId, {
  required String defaultName,
}) {
  final selected = selectedModelId?.trim();
  if (selected != null && selected.isNotEmpty) {
    for (final model in models) {
      if (model.id == selected) return model.displayName;
    }
    return selected;
  }
  for (final model in models) {
    if (model.current) return model.displayName;
  }
  return defaultName;
}
