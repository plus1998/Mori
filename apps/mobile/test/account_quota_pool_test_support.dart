import 'package:eco_mobile/core/models/account_quota_pool_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/remote_control.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/threads/account_quota_pool_provider.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

const poolRequest = AccountQuotaPoolRequest(threadId: 'fixture-session');

/// A synthetic wire peer, never a real user account. All production DTO parsing,
/// RPC argument construction, widget actions and policy freshness are exercised.
class QuotaPoolWire implements RemoteControlClient {
  @override
  String? get principalId => 'fixture-mobile';
  final calls = <({String channel, List<dynamic> args})>[];
  final members = <String, Set<String>>{
    'codex': {'one', 'two'},
    'antigravity': {'gemini'},
    'grok': {'grok-base'},
  };
  String recommended = 'two';
  String? current = 'one';
  String version = 'v2';
  bool fail = false, block = false, failGrokRefresh = false;
  final Map<String, String> autoSignals = {};
  int snapshotReads = 0;
  void Function(int)? onSnapshot;

  Map<String, dynamic> get pools => {
    for (final entry in members.entries)
      entry.key: {'ids': entry.value.toList()},
  };

  Map<String, dynamic> account(
    String provider,
    String id,
    String name, {
    String? version,
    String quotaState = 'known',
    List<Map<String, dynamic>> windows = const [],
    bool eligible = true,
  }) => {
    'id': id,
    'name': name,
    'inPool': members[provider]!.contains(id),
    'eligible': eligible,
    'refreshable': eligible,
    'canSwitch': eligible && members[provider]!.contains(id) && !block,
    'version': ?version,
    'quotaState': quotaState,
    'windows': windows,
    'quotaFetchedAt': 1800000000000,
    if (autoSignals.containsKey(id)) 'autoRefreshKey': 'fixture-cycle-$id',
    if (autoSignals.containsKey(id)) 'autoRefreshReason': autoSignals[id],
  };

  Map<String, dynamic> snapshot() => {
    'pools': pools,
    'providers': {
      'codex': {
        'accounts': [
          account(
            'codex',
            'two',
            'Fixture Plus',
            version: version,
            windows: [
              {'kind': 'weekly', 'remainingPercent': 80},
              {'kind': 'fiveHour', 'remainingPercent': 70},
            ],
          ),
          account(
            'codex',
            'one',
            'Fixture Team',
            windows: [
              {'kind': 'fiveHour', 'remainingPercent': 0},
            ],
            quotaState: 'blocked',
          ),
          account('codex', 'three', 'Unpooled', quotaState: 'unknown'),
        ],
        'currentId': current,
        'recommendedId': ifMember(recommended),
        'poolRecommendedId': 'two',
        if (block) 'blockedReason': {'kind': 'conversationBusy'},
      },
      'antigravity': {
        'accounts': [
          account(
            'antigravity',
            'gemini',
            'Fixture Gemini',
            version: 'g1',
            windows: [
              {
                'kind': 'weekly',
                'group': 'Gemini models',
                'label': 'Neon',
                'remainingCount': 22,
              },
              {'kind': 'other', 'label': 'Additional quota'},
            ],
          ),
        ],
        'poolRecommendedId': 'gemini',
        'blockedReason': {
          'kind': 'differentHarness',
          'currentHarnessLabel': 'Codex',
        },
      },
      'grok': {
        'accounts': [
          account(
            'grok',
            'grok-base',
            'Fixture Grok',
            version: 'x1',
            quotaState: 'unknown',
            windows: [
              {'kind': 'total', 'remainingPercent': 38.5},
            ],
          ),
        ],
        'blockedReason': {
          'kind': 'differentHarness',
          'currentHarnessLabel': 'Codex',
        },
      },
    },
    'currentHarness': 'codex',
    'initialTab': 'codex',
    'canSwitchHarness': false,
  };

  String? ifMember(String id) => members['codex']!.contains(id) ? id : null;

  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    if (desktopDeviceId != 'fixture-desktop') throw StateError('wrong desktop');
    calls.add((channel: channel, args: args));
    if (fail) throw StateError('synthetic offline');
    if (channel == 'quota-pools:mobile-snapshot') {
      onSnapshot?.call(++snapshotReads);
      return snapshot() as T;
    }
    if (channel == 'quota-pools:mobile-set-member') {
      final p = args.single as Map;
      final list = members[p['provider']]!;
      if (list.contains(p['id']) != p['expectedMember']) {
        throw StateError('conflict');
      }
      if (p['enabled'] == true) {
        list.add(p['id'] as String);
      } else {
        list.remove(p['id']);
      }
      return pools as T;
    }
    if (channel == 'grok-account:query-quota') {
      return {
            'ok': !failGrokRefresh,
            if (failGrokRefresh) 'code': 'quotaRequestFailed',
          }
          as T;
    }
    if (channel == 'openai-accounts:query-quota') {
      return {
            'planType': 'Plus',
            'email': 'fixture',
            'rateLimit': {
              'allowed': true,
              'limitReached': false,
              'primaryWindow': null,
              'secondaryWindow': null,
            },
            'fetchedAt': 1800000000000,
          }
          as T;
    }
    if (channel == 'antigravity:quota-query') {
      return {'fetchedAt': 1800000000000, 'windows': []} as T;
    }
    throw StateError('unexpected command');
  }
}

Widget quotaPoolFixtureApp(
  QuotaPoolWire wire,
  Widget home, {
  Locale locale = const Locale('en'),
  bool dark = false,
}) {
  final rpc = DesktopRpc(wire, 'fixture-desktop');
  return ProviderScope(
    overrides: [
      appForegroundProvider.overrideWithValue(true),
      desktopRpcProvider.overrideWithValue(rpc),
      accountQuotaPoolSnapshotProvider.overrideWith(
        (ref, request) => rpc.mobileQuotaPoolSnapshot(request),
      ),
    ],
    child: MaterialApp(
      locale: locale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      theme: dark ? buildEcoDarkTheme() : buildEcoLightTheme(),
      home: Scaffold(body: SafeArea(child: home)),
    ),
  );
}
