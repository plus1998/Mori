import 'package:eco_mobile/core/utils/thread_follow_up_merge.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('parses merged follow-up envelope and slices per-item attachments', () {
    const raw =
        '<mori_merged_followups>\n'
        '{"version":1,"note":"一起处理","items":['
        '{"id":"a","prompt":"第一条","imageCount":0},'
        '{"id":"b","prompt":"第二条","imageCount":2},'
        '{"id":"c","prompt":"第三条","imageCount":1}'
        ']}\n'
        '</mori_merged_followups>';

    final envelope = parseMergedFollowUpEnvelope(raw);
    expect(envelope, isNotNull);
    expect(envelope!.note, '一起处理');
    expect(envelope.items.length, 3);

    final slices = sliceMergedFollowUpAttachments(envelope.items, [
      'img1',
      'img2',
      'img3',
    ]);
    expect(slices, [
      <String>[],
      ['img1', 'img2'],
      ['img3'],
    ]);

    expect(formatMergedFollowUpSummary(envelope), '「一起处理」 第一条 / 第二条 / 第三条');
    expect(
      formatMergedFollowUpCopyText(envelope),
      '一起处理\n\n1. 第一条\n2. 第二条\n3. 第三条',
    );
  });

  test('returns null for ordinary prompts', () {
    expect(parseMergedFollowUpEnvelope('普通消息'), isNull);
  });
}
