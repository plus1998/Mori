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
