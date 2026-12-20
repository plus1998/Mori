import 'dart:convert';

typedef ComposerMentionQuery = ({int start, String query, String? kind});

/// Keep category aliases and the email/SSH boundary in sync with desktop.
ComposerMentionQuery? parseComposerMentionQuery(String text, int cursor) {
  final before = text.substring(0, cursor.clamp(0, text.length));
  final match = RegExp(
    r'(?:^|[^a-z0-9_.%+@-])@([^@\s{}]*)$',
    caseSensitive: false,
  ).firstMatch(before);
  if (match == null) return null;
  final raw = match.group(1)!;
  final category = RegExp(
    r'^(Multi-Agents|multi_agents|多代理|多智能体|SSH|待办|todo|计划|plan|网页|会话|集成|工具|子代理|MCP|web|conversation|chat|integration|subagent)[:：]?',
    caseSensitive: false,
  ).firstMatch(raw);
  const categories = {
    'multi-agents': 'multi_agents',
    'multi_agents': 'multi_agents',
    '多代理': 'multi_agents',
    '多智能体': 'multi_agents',
    'ssh': 'ssh',
    '待办': 'todo',
    'todo': 'todo',
    '计划': 'plan',
    'plan': 'plan',
    '网页': 'web',
    'web': 'web',
    '会话': 'conversation',
    'conversation': 'conversation',
    'chat': 'conversation',
    '集成': 'integration',
    '工具': 'integration',
    'integration': 'integration',
    '子代理': 'subagent',
    'subagent': 'subagent',
    'mcp': 'mcp',
  };
  return (
    start: before.length - raw.length - 1,
    query: category == null ? raw : raw.substring(category.end),
    kind: categories[category?.group(1)?.toLowerCase()],
  );
}

/// The durable reference format shared with desktop composer-references.ts.
/// Parsing is presentation-only: callers keep the original prompt for sending,
/// copying and editing, since labels do not identify the referenced object.
class ComposerPromptSegment {
  const ComposerPromptSegment.text(this.text)
    : kind = null,
      id = null,
      label = null,
      detail = null;

  const ComposerPromptSegment.reference({
    required this.text,
    required this.kind,
    required this.id,
    required this.label,
    required this.detail,
  });

  final String text;
  final String? kind;
  final String? id;
  final String? label;
  final String? detail;

  bool get isReference => kind != null;
  String get displayText => kind == 'file'
      ? label!
      : isReference
      ? '@$label'
      : text;
}

// Keep this list in sync with the desktop durable reference kinds. In
// particular, `multi_agents` is returned by an unfiltered search and must
// not make the whole mobile picker fail to parse its result.
const composerReferencePatternSource =
    r'@(project|ssh|todo|plan|web|web_selection|conversation|integration|subagent|multi_agents|mcp)\{([^{}\s]+)\}'
    r'|@file\{([^{}\r\n]+)\}';

final _referencePattern = RegExp(composerReferencePatternSource);

List<ComposerPromptSegment> parseComposerPrompt(String text) {
  final segments = <ComposerPromptSegment>[];
  var cursor = 0;
  for (final match in _referencePattern.allMatches(text)) {
    final reference = _parseReference(match);
    if (reference == null) continue;
    if (match.start > cursor) {
      segments.add(
        ComposerPromptSegment.text(text.substring(cursor, match.start)),
      );
    }
    segments.add(reference);
    cursor = match.end;
  }
  if (cursor < text.length || segments.isEmpty) {
    segments.add(ComposerPromptSegment.text(text.substring(cursor)));
  }
  return segments;
}

ComposerPromptSegment? _parseReference(RegExpMatch match) {
  // Desktop file tokens contain a literal absolute path, not encoded JSON.
  final path = match.group(3)?.trim();
  if (path != null) {
    if (!RegExp(r'^(?:/(?!/)|[A-Za-z]:[\\/])').hasMatch(path)) return null;
    final name = path
        .replaceFirst(RegExp(r'[\\/]+$'), '')
        .split(RegExp(r'[\\/]'))
        .last;
    return ComposerPromptSegment.reference(
      text: match.group(0)!,
      kind: 'file',
      id: path,
      label: name.isEmpty ? path : name,
      detail: path,
    );
  }
  try {
    final data = jsonDecode(Uri.decodeComponent(match.group(2)!));
    if (data is! Map<String, dynamic>) return null;
    final id = data['id'];
    final label = data['label'];
    final detail = data['detail'];
    if (id is! String ||
        id.isEmpty ||
        id.length > (match.group(1) == 'project' ? 4096 : 256) ||
        label is! String ||
        detail is! String) {
      return null;
    }
    return ComposerPromptSegment.reference(
      text: match.group(0)!,
      kind: match.group(1)!,
      id: id,
      label: label.length > 500 ? label.substring(0, 500) : label,
      detail: detail.length > 2000 ? detail.substring(0, 2000) : detail,
    );
  } on FormatException {
    // Malformed or unknown tokens stay visible verbatim, like ordinary text.
    return null;
  } on ArgumentError {
    // Uri.decodeComponent rejects malformed percent escapes with ArgumentError.
    return null;
  }
}

String composerPromptDisplayText(String text) =>
    parseComposerPrompt(text).map((segment) => segment.displayText).join();

String composerReferenceToken({
  required String kind,
  required String id,
  required String label,
  required String detail,
}) =>
    '@$kind{${Uri.encodeComponent(jsonEncode({'id': id, 'label': label.length > 500 ? label.substring(0, 500) : label, 'detail': detail.length > 2000 ? detail.substring(0, 2000) : detail}))}}';
