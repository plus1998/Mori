import 'dart:convert';

import 'thread_models.dart';

const accountQuotaPoolProviders = ['codex', 'antigravity', 'grok'];

/// A session query is resolved against the authoritative desktop thread.
/// A draft uses only the current unsent composer selection. Neither path
/// supplies account rankings or switch policy from the phone.
class AccountQuotaPoolRequest {
  const AccountQuotaPoolRequest({
    this.threadId,
    this.coreKind,
    this.acpAgentId,
    this.runtimeConfig,
    this.moriOpen = false,
  });

  final String? threadId, coreKind, acpAgentId;
  final ThreadRuntimeConfig? runtimeConfig;
  final bool moriOpen;

  Map<String, dynamic> toJson() => {
    if (threadId?.isNotEmpty == true)
      'threadId': threadId
    else if (coreKind != null)
      'draft': {
        'coreKind': coreKind,
        'acpAgentId': ?acpAgentId,
        'runtimeConfig': ?runtimeConfig?.toJson(),
      },
    'moriOpen': moriOpen,
  };

  // Family identity follows the actual serialized context, not a widget's
  // allocation identity. Switching sessions cannot reuse an earlier snapshot.
  String get identity => jsonEncode(toJson());

  @override
  bool operator ==(Object other) =>
      other is AccountQuotaPoolRequest && identity == other.identity;

  @override
  int get hashCode => identity.hashCode;
}

class AccountQuotaPoolMembership {
  AccountQuotaPoolMembership.fromJson(Map<String, dynamic> json)
    : ids = List.unmodifiable((json['ids'] as List).cast<String>()),
      hasError = json['error'] != null;
  final List<String> ids;
  final bool hasError;

  static Map<String, AccountQuotaPoolMembership> parseAll(
    Map<String, dynamic> json,
  ) => Map.unmodifiable({
    for (final provider in accountQuotaPoolProviders)
      provider: AccountQuotaPoolMembership.fromJson(
        Map<String, dynamic>.from(json[provider] as Map),
      ),
  });
}

class AccountQuotaPoolWindow {
  AccountQuotaPoolWindow.fromJson(Map<String, dynamic> json)
    : kind = json['kind'] as String,
      label = json['label'] as String?,
      group = json['group'] as String?,
      remainingPercent = _readPercent(json['remainingPercent']),
      remainingCount = _readCount(json['remainingCount']),
      resetAt = _readTime(json['resetAt']),
      limitWindowSeconds = _readTime(json['limitWindowSeconds']);

  final String kind;
  final String? label, group;
  final double? remainingPercent;
  final num? remainingCount;
  final int? resetAt, limitWindowSeconds;
}

double? _readPercent(Object? value) =>
    value is num && value.isFinite && value >= 0 && value <= 100
    ? value.toDouble()
    : null;

num? _readCount(Object? value) =>
    value is num && value.isFinite && value >= 0 ? value : null;

int? _readTime(Object? value) =>
    value is num && value.isFinite && value > 0 ? value.toInt() : null;

class AccountQuotaPoolAccount {
  AccountQuotaPoolAccount.fromJson(Map<String, dynamic> json)
    : id = json['id'] as String,
      name = json['name'] as String,
      inPool = json['inPool'] == true,
      eligible = json['eligible'] == true,
      canSwitch = json['canSwitch'] == true,
      refreshable = json['refreshable'] == true,
      autoRefreshKey = json['autoRefreshKey'] as String?,
      autoRefreshReason = json['autoRefreshReason'] as String?,
      version = json['version'] as String?,
      quotaState = json['quotaState'] as String? ?? 'unknown',
      quotaFetchedAt = _readTime(json['quotaFetchedAt']),
      windows = List.unmodifiable(
        (json['windows'] as List? ?? const []).map(
          (w) => AccountQuotaPoolWindow.fromJson(
            Map<String, dynamic>.from(w as Map),
          ),
        ),
      );

  final String id, name, quotaState;
  final String? version, autoRefreshKey, autoRefreshReason;
  final bool inPool, eligible, canSwitch, refreshable;
  final int? quotaFetchedAt;
  final List<AccountQuotaPoolWindow> windows;
}

class AccountQuotaPoolBlock {
  AccountQuotaPoolBlock.fromJson(Map<String, dynamic> json)
    : kind = json['kind'] as String,
      currentHarnessLabel = json['currentHarnessLabel'] as String?;
  final String kind;
  final String? currentHarnessLabel;
}

class AccountQuotaPoolProviderView {
  AccountQuotaPoolProviderView.fromJson(Map<String, dynamic> json)
    : accounts = List.unmodifiable(
        (json['accounts'] as List).map(
          (row) => AccountQuotaPoolAccount.fromJson(
            Map<String, dynamic>.from(row as Map),
          ),
        ),
      ),
      currentId = json['currentId'] as String?,
      recommendedId = json['recommendedId'] as String?,
      poolRecommendedId = json['poolRecommendedId'] as String?,
      blockedReason = json['blockedReason'] == null
          ? null
          : AccountQuotaPoolBlock.fromJson(
              Map<String, dynamic>.from(json['blockedReason'] as Map),
            );

  /// The order and recommendation are already computed by Desktop.
  final List<AccountQuotaPoolAccount> accounts;
  final String? currentId, recommendedId, poolRecommendedId;
  final AccountQuotaPoolBlock? blockedReason;

  AccountQuotaPoolAccount? account(String? id) =>
      id == null ? null : accounts.where((a) => a.id == id).firstOrNull;
  AccountQuotaPoolAccount? get recommended => account(recommendedId);
  AccountQuotaPoolAccount? get current => account(currentId);
}

class AccountQuotaPoolSwitchTarget {
  const AccountQuotaPoolSwitchTarget({
    required this.provider,
    required this.accountId,
    this.version,
    this.expectedCurrentId,
    this.expectedCurrentHarness,
  });
  final String provider, accountId;
  final String? version, expectedCurrentId, expectedCurrentHarness;
}

class AccountQuotaPoolSnapshot {
  AccountQuotaPoolSnapshot.fromJson(Map<String, dynamic> json)
    : pools = AccountQuotaPoolMembership.parseAll(
        Map<String, dynamic>.from(json['pools'] as Map),
      ),
      providers = Map.unmodifiable({
        for (final provider in accountQuotaPoolProviders)
          provider: AccountQuotaPoolProviderView.fromJson(
            Map<String, dynamic>.from(
              (json['providers'] as Map)[provider] as Map,
            ),
          ),
      }),
      currentHarness = json['currentHarness'] as String?,
      initialTab = accountQuotaPoolProviders.contains(json['initialTab'])
          ? json['initialTab'] as String
          : 'codex',
      canSwitchHarness = json['canSwitchHarness'] == true;

  final Map<String, AccountQuotaPoolMembership> pools;
  final Map<String, AccountQuotaPoolProviderView> providers;
  final String? currentHarness;
  final String initialTab;
  final bool canSwitchHarness;

  AccountQuotaPoolSwitchTarget target(
    String provider,
    AccountQuotaPoolAccount account,
  ) => AccountQuotaPoolSwitchTarget(
    provider: provider,
    accountId: account.id,
    version: account.version,
    expectedCurrentId: providers[provider]?.currentId,
    expectedCurrentHarness: currentHarness,
  );

  /// UI only verifies the exact returned target and policy; no ranking or
  /// quota threshold is reproduced here.
  bool allows(
    AccountQuotaPoolSwitchTarget target, {
    bool recommendation = false,
  }) {
    final provider = providers[target.provider];
    final account = provider?.account(target.accountId);
    return provider != null &&
        provider.blockedReason == null &&
        currentHarness == target.expectedCurrentHarness &&
        provider.currentId == target.expectedCurrentId &&
        provider.currentId != target.accountId &&
        account != null &&
        account.version == target.version &&
        account.inPool &&
        account.eligible &&
        account.canSwitch &&
        (!recommendation || provider.recommendedId == target.accountId);
  }
}
