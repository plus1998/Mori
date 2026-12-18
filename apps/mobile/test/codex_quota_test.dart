import 'dart:async';

import 'package:eco_mobile/core/models/codex_account_models.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/features/threads/codex_quota_page.dart';
import 'package:eco_mobile/features/threads/codex_quota_provider.dart';
import 'package:eco_mobile/features/threads/thread_info_sheets.dart';
import 'package:eco_mobile/features/composer/composer_quota_bars.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/intl.dart';

void main() {
  CodexQuotaController controller(
    _Rpc rpc, {
    Map<String, String>? attempts,
    String? accountId = 'a',
  }) {
    final c = CodexQuotaController(
      rpc: rpc,
      bindReady: () async => true,
      resetAttempts: attempts ?? {},
      accountId: accountId,
    );
    addTearDown(() {
      if (c.mounted) c.dispose();
    });
    return c;
  }

  testWidgets(
    'composer bars show remaining quota and preserve unknown versus exhausted',
    (tester) async {
      final rpc = _Rpc();
      final c = controller(rpc);
      await c.refreshManually();
      await tester.pumpWidget(
        _app(c, const Center(child: ComposerQuotaBars())),
      );
      expect(
        tester
            .widgetList<FractionallySizedBox>(find.byType(FractionallySizedBox))
            .map((track) => track.widthFactor),
        [0.8, 0.8],
      );
      rpc.usage['a'] = 100;
      await c.refreshManually();
      await tester.pump();
      expect(
        tester
            .widgetList<FractionallySizedBox>(find.byType(FractionallySizedBox))
            .map((track) => track.widthFactor),
        [0.0, 0.0],
      );
      rpc.queryError = StateError('offline');
      await c.refreshManually();
      await tester.pump();
      expect(find.byIcon(Icons.error_outline), findsOneWidget);
      expect(find.byType(FractionallySizedBox), findsNothing);
    },
  );

  test(
    'renewable credentials retain quota eligibility without claiming a fresh token',
    () {
      for (final authState in [
        'refreshable',
        'refreshing',
        'reauthorization_required',
        'expired',
      ]) {
        final account = CodexAccount.fromJson({
          'id': 'renewable',
          'name': 'Renewable',
          'isLoggedIn': false,
          'authState': authState,
          'quota': _quotaJson(),
        });
        final eligible =
            authState == 'refreshable' || authState == 'refreshing';
        expect(account.isLoggedIn, isFalse);
        expect(account.available, eligible);
        final snapshot = CodexQuotaSnapshot(
          accountId: 'renewable',
          accounts: [account],
        );
        expect(snapshot.account, eligible ? account : isNull);
      }
    },
  );

  test(
    'Ultrafast RPC queries the selected account and reads model IDs',
    () async {
      final client = _WireClient()..result = ['gpt-test'];
      final rpc = DesktopRpc(client, 'desktop');
      expect(await rpc.listCodexUltrafastModels('B'), {'gpt-test'});
      expect(client.channel, 'openai-accounts:ultrafast-models');
      expect(client.args, [
        {'accountId': 'B'},
      ]);
    },
  );

  test('Codex quota RPC carries an explicit account and reset key', () async {
    final client = _WireClient();
    final rpc = DesktopRpc(client, 'desktop');
    client.result = [
      {
        'id': 'a',
        'name': 'Account',
        'isLoggedIn': true,
        'authState': 'configured',
        'quota': _quotaJson(credits: null),
      },
    ];
    final account = (await rpc.listCodexAccounts()).single;
    expect(account.id, 'a');
    expect(account.canUseCredentials, isTrue);
    expect(account.quota!.resetCreditsAvailable, isNull);
    expect(account.quota!.windows.first.remaining, 80);
    expect(client.channel, 'openai-accounts:list');
    client.result = _quotaJson();
    expect((await rpc.queryCodexAccountQuota('a')).windows.first.remaining, 80);
    expect(client.channel, 'openai-accounts:query-quota');
    expect(client.args, [
      {'accountId': 'a'},
    ]);
    client.result = {'outcome': 'alreadyRedeemed'};
    expect(
      await rpc.resetCodexAccountQuota('a', 'reset-key'),
      'alreadyRedeemed',
    );
    expect(client.channel, 'openai-accounts:reset-quota');
    expect(client.args, [
      {'accountId': 'a', 'idempotencyKey': 'reset-key'},
    ]);
    client.result = {'outcome': 'unknown'};
    await expectLater(
      rpc.resetCodexAccountQuota('a', 'reset-key'),
      throwsFormatException,
    );
  });

  test(
    'only Codex login conversations get account usage, not custom APIs or ACP',
    () {
      final login = ThreadRuntimeConfigInput.fromJson({
        'mainAgentModelOverride': {
          'providerId': 'openai',
          'modelId': 'gpt-6.1-sol',
        },
      });
      final api = ThreadRuntimeConfigInput.fromJson({
        'mainAgentModelOverride': {
          'providerId': 'custom',
          'modelId': 'gpt-6.1-sol',
        },
      });
      expect(usesCodexAccount(login, 'codex'), isTrue);
      expect(usesCodexAccount(login, 'acp'), isFalse);
      expect(usesCodexAccount(api, 'codex'), isFalse);
      expect(usesCodexAccount(login, 'claude'), isFalse);
    },
  );

  test(
    'saved account list has no usable quota if blocked, unknown, invalid or exhausted',
    () {
      expect(_account('a').available, isTrue);
      expect(_account('a', used: 100).available, isFalse);
      expect(_account('a', used: -1).available, isFalse);
      expect(_account('a', used: double.nan).available, isFalse);
      final unknown = CodexAccount.fromJson({
        'id': 'a',
        'name': 'A',
        'email': '',
        'isLoggedIn': true,
        'authState': 'configured',
      });
      expect(unknown.available, isFalse);
      expect(
        CodexAccountQuota.fromJson(
          _quotaJson()
            ..['rateLimit'] = {
              'allowed': false,
              'limitReached': true,
              'primaryWindow': null,
              'secondaryWindow': null,
            },
        ).available,
        isFalse,
      );
    },
  );

  test('desktop sync uses one list call even without a cached quota', () async {
    final rpc = _Rpc();
    final c = controller(rpc, accountId: 'empty');
    await c.syncFromDesktop();
    expect(c.state.value!.account!.quota, isNull);
    expect(rpc.listCalls, 1);
    expect(rpc.queries, isEmpty);
  });

  test(
    'fresh quota and cached account signal do not create a refresh feedback loop',
    () async {
      final rpc = _Rpc();
      final c = controller(rpc);
      await c.refreshManually();
      expect(c.state.value!.account!.id, 'a');
      expect(rpc.queries, ['a']);
      await c.syncFromDesktop();
      expect(rpc.queries, ['a']);
      expect(c.state.value!.accountId, 'a');
    },
  );

  test(
    'concurrent sessions query their own account and ignore disposed results',
    () async {
      final rpc = _Rpc();
      final wait = Completer<CodexAccountQuota>();
      rpc.queryWait = wait;
      final first = controller(rpc);
      final pending = first.refreshManually();
      await _until(() => rpc.queries.isNotEmpty);
      first.dispose();
      final second = controller(rpc, accountId: 'b');
      await second.refreshManually();
      wait.complete(_quota(used: 99));
      await pending;
      expect(second.state.value!.account!.id, 'b');
      expect(second.state.value!.account!.quota!.windows.first.remaining, 80);
      expect(rpc.queries, ['a', 'b']);
    },
  );

  test('missing session account never selects another account', () async {
    final rpc = _Rpc();
    final c = controller(rpc, accountId: null);
    await c.refreshManually();
    expect(c.state.value!.account, isNull);
    expect(rpc.queries, isEmpty);
  });

  test(
    'uncertain reset keeps idempotency key even after reopening the sheet',
    () async {
      final rpc = _Rpc()..resetError = StateError('response lost');
      final attempts = <String, String>{};
      final first = CodexQuotaController(
        rpc: rpc,
        bindReady: () async => true,
        resetAttempts: attempts,
        accountId: 'a',
      );
      await first.refreshManually();
      await expectLater(first.reset(), throwsStateError);
      first.dispose();
      expect(attempts, hasLength(1));
      final second = controller(rpc, attempts: attempts);
      await second.refreshManually();
      rpc.resetError = null;
      expect(await second.reset(), 'reset');
      expect(rpc.resetKeys[0], rpc.resetKeys[1]);
      expect(attempts, isEmpty);
      expect(rpc.queries, ['a', 'a']);
    },
  );

  test(
    'disconnection and quota failure remain errors rather than zero quota',
    () async {
      final rpc = _Rpc()..queryError = StateError('quota API unavailable');
      final c = controller(rpc);
      await c.refreshManually();
      expect(c.state.hasError, isTrue);
      expect(c.state.valueOrNull, isNull);
      rpc.queryError = null;
      await c.refreshManually();
      expect(c.state.value!.account!.quota!.windows.first.remaining, 80);
    },
  );

  testWidgets(
    'quota tab shows the session account without a global account switch',
    (tester) async {
      final rpc = _Rpc();
      final c = controller(rpc, accountId: 'b');
      await c.syncFromDesktop();
      await tester.pumpWidget(_app(c, const CodexQuotaPage()));
      expect(find.text('此会话账号：账号 b'), findsOneWidget);
      expect(find.text('剩余 80%'), findsNWidgets(2));
      expect(find.text('切换账号'), findsNothing);
      await tester.pump(const Duration(minutes: 3));
      expect(rpc.queries, isEmpty);
      await tester.tap(find.byTooltip('刷新额度'));
      await tester.pumpAndSettle();
      expect(rpc.queries, ['b']);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'reset expiry groups preserve capped details and explicit non-expiring credits in both locales',
    (tester) async {
      final rpc = _Rpc()
        ..credits = 5
        ..resetCredits = [
          {'id': 'never', 'expiresAt': null},
          {'id': 'later', 'expiresAt': 2000020000},
          {'id': 'sooner', 'expiresAt': 2000000000},
          {'id': 'same-expiry', 'expiresAt': 2000000000},
        ];
      final c = controller(rpc);
      await c.refreshManually();
      for (final locale in ['zh', 'en']) {
        await tester.pumpWidget(
          _app(c, const CodexQuotaPage(), locale: Locale(locale)),
        );
        await tester.pumpAndSettle();
        final date = DateTime.fromMillisecondsSinceEpoch(2000000000000);
        final time =
            '${DateFormat.yMd(locale).add_Hm().format(date)} ${date.timeZoneName}';
        expect(
          find.text(
            locale == 'zh' ? '2 张 · 有效期至 $time' : '2 resets · Expires $time',
          ),
          findsOneWidget,
        );
        expect(
          find.text(locale == 'zh' ? '1 张 · 不过期' : '1 reset · Does not expire'),
          findsOneWidget,
        );
        expect(
          find.text(
            locale == 'zh' ? '1 张 · 有效期未知' : '1 reset · Expiry unknown',
          ),
          findsOneWidget,
        );
        expect(tester.takeException(), isNull);
      }
    },
  );

  testWidgets('count-only reset credits show unknown expiry', (tester) async {
    final c = controller(_Rpc());
    await c.refreshManually();
    await tester.pumpWidget(_app(c, const CodexQuotaPage()));
    expect(find.text('1 张 · 有效期未知'), findsOneWidget);
    expect(find.textContaining('不过期'), findsNothing);
    expect(
      () => CodexResetCredit.fromJson({'id': 'missing-expiry'}),
      throwsFormatException,
    );
  });

  testWidgets(
    'unknown and zero reset credits are distinct and only a positive count enables reset',
    (tester) async {
      final rpc = _Rpc()..credits = null;
      final c = controller(rpc);
      await c.refreshManually();
      await tester.pumpWidget(_app(c, const CodexQuotaPage()));
      final button = find.widgetWithText(FilledButton, '使用重置');
      expect(find.text('暂无重置卡数量'), findsOneWidget);
      expect(find.text('剩余 80%'), findsNWidgets(2));
      expect(find.text('当前账号没有可用重置次数'), findsNothing);
      expect(tester.widget<FilledButton>(button).onPressed, isNull);
      rpc.credits = 0;
      await c.refreshManually();
      await tester.pump();
      expect(find.text('当前账号没有可用重置次数'), findsOneWidget);
      expect(tester.widget<FilledButton>(button).onPressed, isNull);
      rpc.credits = 1;
      await c.refreshManually();
      await tester.pump();
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(rpc.resetKeys, hasLength(1));
      expect(find.text('额度已重置'), findsOneWidget);
    },
  );

  testWidgets(
    'context sheet keeps existing tabs and adds usage only when requested',
    (tester) async {
      tester.view.physicalSize = const Size(375, 812);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final c = controller(_Rpc());
      await c.refreshManually();
      Future<void> open(bool show) async {
        await tester.pumpWidget(
          _app(
            c,
            Builder(
              builder: (context) => TextButton(
                onPressed: () => showThreadContextSheet(
                  context: context,
                  contextSnapshot: null,
                  threadStatus: 'completed',
                  showCodexQuota: show,
                ),
                child: const Text('open'),
              ),
            ),
          ),
        );
        await tester.tap(find.text('open'));
        await tester.pumpAndSettle();
      }

      await open(false);
      expect(find.text('额度'), findsNothing);
      Navigator.of(tester.element(find.text('上下文'))).pop();
      await tester.pumpAndSettle();
      await open(true);
      // Account login composers open quota first; the other tabs remain available.
      expect(find.text('此会话账号：账号 a'), findsOneWidget);
      expect(find.text('上下文'), findsOneWidget);
      expect(
        find.text(
          AppLocalizations.of(tester.element(find.text('上下文'))).billingTitle,
        ),
        findsOneWidget,
      );
      await tester.tap(find.text('额度'));
      await tester.pumpAndSettle();
      expect(find.text('此会话账号：账号 a'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}

Widget _app(
  CodexQuotaController c,
  Widget child, {
  Locale locale = const Locale('zh'),
}) => ProviderScope(
  overrides: [codexQuotaProvider.overrideWith((ref) => c)],
  child: MaterialApp(
    locale: locale,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: Scaffold(body: child),
  ),
);

Future<void> _until(bool Function() done) async {
  for (var i = 0; i < 50 && !done(); i++) {
    await Future<void>.delayed(Duration.zero);
  }
  expect(done(), isTrue);
}

Map<String, dynamic> _quotaJson({double used = 20, int? credits = 1}) => {
  'planType': 'plus',
  'email': 'test@example.com',
  'resetCreditsAvailable': ?credits,
  'fetchedAt': 1792756800000,
  'rateLimit': {
    'allowed': true,
    'limitReached': false,
    'primaryWindow': {
      'usedPercent': used,
      'limitWindowSeconds': 18000,
      'resetAt': 1792774800,
      'resetAfterSeconds': 18000,
    },
    'secondaryWindow': {
      'usedPercent': used,
      'limitWindowSeconds': 604800,
      'resetAt': 1793361600,
      'resetAfterSeconds': 604800,
    },
  },
};
CodexAccountQuota _quota({double used = 20, int? credits = 1}) =>
    CodexAccountQuota.fromJson(_quotaJson(used: used, credits: credits));
CodexAccount _account(String id, {double used = 20, int? credits = 1}) =>
    CodexAccount(
      id: id,
      name: '账号 $id',
      email: '$id@example.com',
      isLoggedIn: true,
      authState: 'configured',
      quota: _quota(used: used, credits: credits),
    );

class _Rpc extends DesktopRpc {
  _Rpc() : super(EcoCenterClient(store: CredentialStore()), 'desktop');
  int? credits = 1;
  List<Map<String, dynamic>>? resetCredits;
  final usage = <String, double>{};
  final queries = <String>[];
  final resetKeys = <String>[];
  Object? resetError;
  Object? queryError;
  Completer<CodexAccountQuota>? queryWait;
  @override
  Future<List<CodexAccount>> listCodexAccounts() async {
    listCalls++;
    return [
      _account('a', used: usage['a'] ?? 20, credits: credits),
      _account('b', used: usage['b'] ?? 20, credits: credits),
      const CodexAccount(
        id: 'empty',
        name: '未查询账号',
        email: '',
        isLoggedIn: true,
        authState: 'configured',
      ),
    ];
  }

  int listCalls = 0;
  @override
  Future<CodexAccountQuota> queryCodexAccountQuota(String id) async {
    queries.add(id);
    if (queryError != null) throw queryError!;
    final wait = queryWait;
    queryWait = null;
    if (wait != null) return wait.future;
    return CodexAccountQuota.fromJson(
      _quotaJson(used: usage[id] ?? 20, credits: credits)
        ..['resetCredits'] = resetCredits,
    );
  }

  @override
  Future<String> resetCodexAccountQuota(String id, String key) async {
    resetKeys.add(key);
    if (resetError != null) throw resetError!;
    return 'reset';
  }
}

class _WireClient extends EcoCenterClient {
  _WireClient() : super(store: CredentialStore());
  dynamic result;
  String? channel;
  List<dynamic>? args;
  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    this.channel = channel;
    this.args = args;
    return result as T;
  }
}
