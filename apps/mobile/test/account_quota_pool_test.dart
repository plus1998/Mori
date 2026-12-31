import 'package:eco_mobile/core/models/account_quota_pool_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/features/composer/account_quota_pool_suggestion.dart';
import 'package:eco_mobile/features/threads/account_quota_pool_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'account_quota_pool_test_support.dart';

void main() {
  test(
    'Codex auto refresh preserves actual desktop reset and view reasons',
    () async {
      final wire = QuotaPoolWire();
      final rpc = DesktopRpc(wire, 'fixture-desktop');
      await rpc.refreshCodexPoolQuota('one', afterReset: true);
      await rpc.refreshCodexPoolQuota('two', afterReset: false);
      expect(wire.calls.map((c) => c.args), [
        [
          {'accountId': 'one', 'reason': 'reset'},
        ],
        [
          {'accountId': 'two', 'reason': 'view'},
        ],
      ]);
    },
  );
  test(
    'wire respects actual desktop order and exact selection; no synthetic ranking',
    () async {
      final wire = QuotaPoolWire();
      final rpc = DesktopRpc(wire, 'fixture-desktop');
      final snapshot = await rpc.mobileQuotaPoolSnapshot(poolRequest);
      expect(wire.calls.single.args, [
        {'threadId': 'fixture-session', 'moriOpen': false},
      ]);
      final view = snapshot.providers['codex']!;
      expect(view.accounts.map((a) => a.id), ['two', 'one', 'three']);
      expect(view.poolRecommendedId, 'two');
      final target = snapshot.target('codex', view.recommended!);
      expect(target.accountId, 'two');
      expect(target.version, 'v2');
      expect(snapshot.allows(target, recommendation: true), isTrue);
      wire.version = 'new';
      expect(
        (await rpc.mobileQuotaPoolSnapshot(poolRequest)).allows(target),
        isFalse,
      );
      await rpc.setMobileQuotaPoolMember(
        'codex',
        'three',
        true,
        expectedMember: false,
      );
      expect(wire.calls.last.args, [
        {
          'provider': 'codex',
          'id': 'three',
          'enabled': true,
          'expectedMember': false,
        },
      ]);
    },
  );

  testWidgets(
    'pool loads three real provider views, changes membership explicitly, preserves unknown/count',
    (tester) async {
      final wire = QuotaPoolWire();
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        quotaPoolFixtureApp(
          wire,
          Builder(
            builder: (context) => TextButton(
              onPressed: () => showAccountQuotaPool(
                context: context,
                request: poolRequest,
                onSwitch: (_) async => true,
              ),
              child: const Text('Open pool'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open pool'));
      await tester.pumpAndSettle();
      expect(find.text('Quota pools'), findsOneWidget);
      expect(find.text('Recommended'), findsOneWidget);
      expect(find.text('80% remaining'), findsOneWidget);
      expect(find.text('Fixture Plus'), findsOneWidget);
      expect(
        wire.calls.every((c) => c.channel == 'quota-pools:mobile-snapshot'),
        isTrue,
      );
      await tester.scrollUntilVisible(
        find.text('Unpooled'),
        200,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.scrollUntilVisible(
        find.text('Add to pool'),
        100,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.ensureVisible(find.text('Add to pool'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add to pool'));
      await tester.pumpAndSettle();
      expect(wire.members['codex'], contains('three'));
      expect(
        wire.calls
            .where((c) => c.channel == 'quota-pools:mobile-set-member')
            .single
            .args
            .single,
        containsPair('expectedMember', false),
      );
      final removeUnpooled = find.descendant(
        of: find.byKey(const ValueKey('codex:three')),
        matching: find.text('Remove from pool'),
      );
      await tester.ensureVisible(removeUnpooled);
      await tester.pumpAndSettle();
      await tester.tap(removeUnpooled);
      await tester.pumpAndSettle();
      expect(wire.members['codex'], isNot(contains('three')));
      expect(
        wire.calls
            .where((c) => c.channel == 'quota-pools:mobile-set-member')
            .last
            .args
            .single,
        containsPair('expectedMember', true),
      );
      await tester.tap(find.text('Antigravity'));
      await tester.pumpAndSettle();
      expect(find.text('22 remaining'), findsOneWidget);
      expect(find.text('Unknown'), findsOneWidget);
      expect(find.text('Use account'), findsNothing);
      await tester.tap(find.text('Grok'));
      await tester.pumpAndSettle();
      expect(find.text('38.5% remaining'), findsOneWidget);
      expect(
        find.text('Cached quota. Current availability is unconfirmed.'),
        findsOneWidget,
      );
      await tester.tap(find.byTooltip('Refresh usage'));
      await tester.pumpAndSettle();
      expect(
        wire.calls
            .where((c) => c.channel == 'grok-account:query-quota')
            .single
            .args,
        ['grok-base'],
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'recommendation never auto switches, accepts exact fresh explicit tap, stale version rejected',
    (tester) async {
      final wire = QuotaPoolWire();
      final accepted = <AccountQuotaPoolSwitchTarget>[];
      await tester.pumpWidget(
        quotaPoolFixtureApp(
          wire,
          AccountQuotaPoolSuggestion(
            request: poolRequest,
            onSwitch: (t) async {
              accepted.add(t);
              return true;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Quota pool suggests switching from Fixture Team to Fixture Plus.',
        ),
        findsOneWidget,
      );
      expect(accepted, isEmpty);
      wire.version = 'stale-race';
      await tester.tap(find.text('Use account'));
      await tester.pumpAndSettle();
      expect(accepted, isEmpty);
      await tester.tap(find.text('Use account'));
      await tester.pumpAndSettle();
      expect(accepted.single.version, 'stale-race');
      expect(accepted.single.expectedCurrentId, 'one');
      expect(find.text('Use account'), findsNothing);
    },
  );

  testWidgets('dismiss hides suggestion and no account is changed', (
    tester,
  ) async {
    final wire = QuotaPoolWire();
    final accepted = <AccountQuotaPoolSwitchTarget>[];
    await tester.pumpWidget(
      quotaPoolFixtureApp(
        wire,
        AccountQuotaPoolSuggestion(
          request: poolRequest,
          onSwitch: (t) async {
            accepted.add(t);
            return true;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Close'));
    await tester.pumpAndSettle();
    expect(find.text('Use account'), findsNothing);
    expect(accepted, isEmpty);
  });

  testWidgets(
    'failed read retries without showing stale Switch actions; busy policy stays blocked',
    (tester) async {
      final wire = QuotaPoolWire()..fail = true;
      await tester.pumpWidget(
        quotaPoolFixtureApp(
          wire,
          Builder(
            builder: (context) => TextButton(
              onPressed: () => showAccountQuotaPool(
                context: context,
                request: poolRequest,
                onSwitch: (_) async => true,
              ),
              child: const Text('Open pool'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open pool'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Could not load the quota pool'),
        findsOneWidget,
      );
      expect(find.text('Use account'), findsNothing);
      wire.fail = false;
      wire.block = true;
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Wait for the current conversation to finish before switching.',
        ),
        findsOneWidget,
      );
      expect(find.text('Use account'), findsNothing);
      expect(find.text('Fixture Plus'), findsOneWidget);
    },
  );

  testWidgets(
    'only visible safe desktop auto-refresh signals query their provider once, even on failures',
    (tester) async {
      final wire = QuotaPoolWire()
        ..recommended = 'missing'
        ..failGrokRefresh = true;
      wire.autoSignals.addAll({
        'two': 'uncached',
        'gemini': 'reset',
        'grok-base': 'uncached',
        'three': 'reset',
      });
      final accepted = <AccountQuotaPoolSwitchTarget>[];
      await tester.pumpWidget(
        quotaPoolFixtureApp(
          wire,
          Column(
            children: [
              AccountQuotaPoolSuggestion(
                request: poolRequest,
                onSwitch: (t) async {
                  accepted.add(t);
                  return true;
                },
              ),
              Builder(
                builder: (context) => TextButton(
                  onPressed: () => showAccountQuotaPool(
                    context: context,
                    request: poolRequest,
                  ),
                  child: const Text('Open pool'),
                ),
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();
      List<List<dynamic>> calls(String channel) => wire.calls
          .where((c) => c.channel == channel)
          .map((c) => c.args)
          .toList();
      expect(calls('openai-accounts:query-quota'), [
        [
          {'accountId': 'two', 'reason': 'view'},
        ],
      ]);
      expect(calls('antigravity:quota-query'), isEmpty);
      expect(calls('grok-account:query-quota'), isEmpty);
      await tester.tap(find.text('Open pool'));
      await tester.pumpAndSettle();
      expect(calls('openai-accounts:query-quota'), hasLength(1));
      await tester.tap(find.text('Antigravity'));
      await tester.pumpAndSettle();
      expect(calls('antigravity:quota-query'), [
        ['gemini', true, 'g1'],
      ]);
      await tester.tap(find.text('Grok'));
      await tester.pumpAndSettle();
      expect(calls('grok-account:query-quota'), [
        ['grok-base'],
      ]);
      await tester.tap(find.text('Codex'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Grok'));
      await tester.pumpAndSettle();
      expect(calls('grok-account:query-quota'), hasLength(1));
      expect(calls('openai-accounts:query-quota'), hasLength(1));
      expect(accepted, isEmpty);
    },
  );

  testWidgets(
    'automatic refresh revalidates actual membership before probing',
    (tester) async {
      final wire = QuotaPoolWire();
      wire.autoSignals['two'] = 'reset';
      wire.onSnapshot = (read) {
        if (read == 2) wire.members['codex']!.remove('two');
      };
      await tester.pumpWidget(
        quotaPoolFixtureApp(
          wire,
          AccountQuotaPoolSuggestion(
            request: poolRequest,
            onSwitch: (_) async => true,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(wire.snapshotReads, greaterThanOrEqualTo(2));
      expect(
        wire.calls.where((c) => c.channel.endsWith('query-quota')),
        isEmpty,
      );
      expect(
        wire.calls.where((c) => c.channel == 'openai-accounts:query-quota'),
        isEmpty,
      );
      expect(find.text('Use account'), findsNothing);
    },
  );

  testWidgets('a retained offstage composer never initiates a quota probe', (
    tester,
  ) async {
    final wire = QuotaPoolWire();
    wire.autoSignals['two'] = 'uncached';
    await tester.pumpWidget(
      quotaPoolFixtureApp(
        wire,
        TickerMode(
          enabled: false,
          child: AccountQuotaPoolSuggestion(
            request: poolRequest,
            onSwitch: (_) async => true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      wire.calls.where((c) => c.channel == 'openai-accounts:query-quota'),
      isEmpty,
    );
  });
}
