import 'dart:io';

import 'package:eco_mobile/core/models/account_quota_pool_models.dart';
import 'package:eco_mobile/features/composer/account_quota_pool_suggestion.dart';
import 'package:eco_mobile/features/threads/account_quota_pool_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/account_quota_pool_test_support.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  Future<void> screenshot(String name) async {
    const dir = String.fromEnvironment('MORI_QUOTA_UI_SCREENSHOTS');
    if (dir.isEmpty) return;
    if (!dir.startsWith('/tmp/')) {
      throw ArgumentError('temporary screenshot directory required');
    }
    await Directory(dir).create(recursive: true);
    final bytes = await binding.takeScreenshot(name);
    await File('$dir/$name.png').writeAsBytes(bytes);
  }

  testWidgets(
    'actual mobile quota pool and explicit account reminder, both locales and themes',
    (tester) async {
      for (final language in ['en', 'zh']) {
        final wire = QuotaPoolWire();
        final accepted = <AccountQuotaPoolSwitchTarget>[];
        final zh = language == 'zh';
        await tester.pumpWidget(
          quotaPoolFixtureApp(
            wire,
            Column(
              mainAxisAlignment: MainAxisAlignment.start,
              children: [
                AccountQuotaPoolSuggestion(
                  request: poolRequest,
                  onSwitch: (target) async {
                    accepted.add(target);
                    return true;
                  },
                ),
                Builder(
                  builder: (context) => TextButton(
                    onPressed: () => showAccountQuotaPool(
                      context: context,
                      request: poolRequest,
                      onSwitch: (target) async {
                        accepted.add(target);
                        return true;
                      },
                    ),
                    child: Text(zh ? '打开额度池' : 'Open pool'),
                  ),
                ),
              ],
            ),
            locale: Locale(language),
            dark: zh,
          ),
        );
        await tester.pumpAndSettle();
        expect(accepted, isEmpty);
        expect(
          find.text(
            zh
                ? '额度池建议从 Fixture Team 切换到 Fixture Plus。'
                : 'Quota pool suggests switching from Fixture Team to Fixture Plus.',
          ),
          findsOneWidget,
        );
        await screenshot(
          zh ? 'quota-reminder-zh-dark' : 'quota-reminder-en-light',
        );
        await tester.tap(find.text(zh ? '打开额度池' : 'Open pool'));
        await tester.pumpAndSettle();
        expect(find.text(zh ? '额度池' : 'Quota pools'), findsOneWidget);
        expect(find.text(zh ? '剩余 80%' : '80% remaining'), findsOneWidget);
        await screenshot(zh ? 'quota-codex-zh-dark' : 'quota-codex-en-light');
        final memberText = zh ? '加入额度池' : 'Add to pool';
        await tester.scrollUntilVisible(
          find.text(memberText),
          200,
          scrollable: find.byType(Scrollable).last,
        );
        await tester.ensureVisible(find.text(memberText));
        await tester.pumpAndSettle();
        await tester.tap(find.text(memberText));
        await tester.pumpAndSettle();
        expect(wire.members['codex'], contains('three'));
        await tester.tap(find.text('Antigravity'));
        await tester.pumpAndSettle();
        expect(find.text(zh ? '剩余 22' : '22 remaining'), findsOneWidget);
        await screenshot(
          zh ? 'quota-antigravity-zh-dark' : 'quota-antigravity-en-light',
        );
        await tester.tap(find.text('Grok'));
        await tester.pumpAndSettle();
        expect(
          find.text(
            zh
                ? '缓存额度，当前是否可用尚未确认。'
                : 'Cached quota. Current availability is unconfirmed.',
          ),
          findsOneWidget,
        );
        await screenshot(zh ? 'quota-grok-zh-dark' : 'quota-grok-en-light');
        await tester.tap(find.byTooltip(zh ? '关闭' : 'Close').last);
        await tester.pumpAndSettle();
        await tester.tap(find.text(zh ? '使用此账号' : 'Use account'));
        await tester.pumpAndSettle();
        expect(accepted.single.accountId, 'two');
        expect(accepted.single.version, 'v2');
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
        await tester.pumpAndSettle();
      }
    },
  );
}
