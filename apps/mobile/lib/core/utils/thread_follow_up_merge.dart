import 'dart:convert';

import 'composer_references.dart';

const mergedFollowUpOpenTag = '<mori_merged_followups>';
const mergedFollowUpCloseTag = '</mori_merged_followups>';

class MergedFollowUpItemSpec {
  const MergedFollowUpItemSpec({
    required this.id,
    required this.prompt,
    required this.imageCount,
  });

  final String id;
  final String prompt;
  final int imageCount;
}

class MergedFollowUpEnvelope {
  const MergedFollowUpEnvelope({
    this.note,
    required this.items,
  });

  final String? note;
  final List<MergedFollowUpItemSpec> items;
}

MergedFollowUpEnvelope? parseMergedFollowUpEnvelope(String text) {
  final trimmed = text.trim();
  if (!trimmed.startsWith(mergedFollowUpOpenTag) ||
      !trimmed.endsWith(mergedFollowUpCloseTag)) {
    return null;
  }
  final inner = trimmed
      .substring(
        mergedFollowUpOpenTag.length,
        trimmed.length - mergedFollowUpCloseTag.length,
      )
      .trim();
  if (inner.isEmpty) return null;
  try {
    final decoded = jsonDecode(inner);
    if (decoded is! Map<String, dynamic>) return null;
    if (decoded['version'] != 1) return null;
    final rawItems = decoded['items'];
    if (rawItems is! List || rawItems.length < 2) return null;
    final rawNote = decoded['note'];
    final note = rawNote is String && rawNote.trim().isNotEmpty
        ? rawNote.trim()
        : null;
    final items = <MergedFollowUpItemSpec>[];
    for (final raw in rawItems) {
      if (raw is! Map<String, dynamic>) return null;
      final id = raw['id'];
      final prompt = raw['prompt'];
      final imageCount = raw['imageCount'];
      if (id is! String ||
          id.trim().isEmpty ||
          prompt is! String ||
          imageCount is! int ||
          imageCount < 0) {
        return null;
      }
      items.add(
        MergedFollowUpItemSpec(
          id: id,
          prompt: prompt,
          imageCount: imageCount,
        ),
      );
    }
    return MergedFollowUpEnvelope(note: note, items: items);
  } catch (_) {
    return null;
  }
}

List<List<T>> sliceMergedFollowUpAttachments<T>(
  List<MergedFollowUpItemSpec> items,
  List<T> attachments,
) {
  final slices = <List<T>>[];
  var cursor = 0;
  for (final item in items) {
    final end = (cursor + item.imageCount).clamp(0, attachments.length);
    final start = cursor.clamp(0, attachments.length);
    slices.add(attachments.sublist(start, end));
    cursor += item.imageCount;
  }
  return slices;
}

String formatMergedFollowUpSummary(MergedFollowUpEnvelope envelope) {
  final snippets = envelope.items
      .map((item) => composerPromptDisplayText(item.prompt).replaceAll(RegExp(r'\s+'), ' ').trim())
      .where((text) => text.isNotEmpty)
      .map((text) => text.length > 22 ? '${text.substring(0, 22)}…' : text)
      .toList();
  final body = snippets.join(' / ');
  if (envelope.note != null && body.isNotEmpty) {
    return '「${envelope.note}」 $body';
  }
  return envelope.note ?? body;
}

String formatMergedFollowUpCopyText(MergedFollowUpEnvelope envelope) {
  final lines = <String>[];
  if (envelope.note != null) {
    lines.add(envelope.note!);
    lines.add('');
  }
  for (var i = 0; i < envelope.items.length; i++) {
    final item = envelope.items[i];
    final text = composerPromptDisplayText(item.prompt).trim();
    lines.add(
      text.isNotEmpty
          ? '${i + 1}. $text'
          : '${i + 1}. [图片 ×${item.imageCount}]',
    );
  }
  return lines.join('\n');
}
