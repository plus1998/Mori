import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/account_quota_pool_models.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/eco_grouped_list.dart';
import '../../core/widgets/eco_modal_sheet.dart';
import 'account_quota_pool_provider.dart';
import 'thread_providers.dart';

String accountQuotaProviderLabel(String provider) => switch (provider) {
  'codex' => 'Codex',
  'antigravity' => 'Antigravity',
  'grok' => 'Grok',
  _ => '',
};

Future<void> showAccountQuotaPool({
  required BuildContext context,
  required AccountQuotaPoolRequest request,
  Future<bool> Function(AccountQuotaPoolSwitchTarget)? onSwitch,
}) => showEcoModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  builder: (_) => FractionallySizedBox(
    heightFactor: .92,
    child: AccountQuotaPoolPage(request: request, onSwitch: onSwitch),
  ),
);

class AccountQuotaPoolPage extends ConsumerStatefulWidget {
  const AccountQuotaPoolPage({super.key, required this.request, this.onSwitch});
  final AccountQuotaPoolRequest request;
  final Future<bool> Function(AccountQuotaPoolSwitchTarget)? onSwitch;
  @override
  ConsumerState<AccountQuotaPoolPage> createState() =>
      _AccountQuotaPoolPageState();
}

class _AccountQuotaPoolPageState extends ConsumerState<AccountQuotaPoolPage> {
  String? _selected, _message;
  bool _busy = false;
  late final VoidCallback _releaseSheet;

  @override
  void initState() {
    super.initState();
    _releaseSheet = registerAccountQuotaPoolSheet(ref);
  }

  @override
  void dispose() {
    _releaseSheet();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await action();
    } catch (_) {
      if (mounted) {
        setState(() => _message = context.l10n.quotaPoolActionFailed);
        // A lost write receipt is not evidence of failure or success.
        ref.invalidate(accountQuotaPoolSnapshotProvider(widget.request));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<AccountQuotaPoolSnapshot> _fresh() =>
      ref.refresh(accountQuotaPoolSnapshotProvider(widget.request).future);

  Future<void> _membership(String provider, AccountQuotaPoolAccount account) =>
      _run(() async {
        final rpc = ref.read(desktopRpcProvider);
        if (rpc == null) throw StateError('disconnected');
        final updated = await rpc.setMobileQuotaPoolMember(
          provider,
          account.id,
          !account.inPool,
          expectedMember: account.inPool,
        );
        if (!mounted) return;
        final state = updated[provider];
        if (state == null ||
            state.hasError ||
            state.ids.contains(account.id) == account.inPool) {
          throw StateError('membership unconfirmed');
        }
        await _fresh();
      });

  Future<void> _refreshQuota(
    String provider,
    AccountQuotaPoolAccount account,
  ) => _run(() async {
    final snapshot = await _fresh();
    if (!mounted) return;
    final actual = snapshot.providers[provider]?.account(account.id);
    final rpc = ref.read(desktopRpcProvider);
    if (rpc == null ||
        actual == null ||
        actual.version != account.version ||
        !actual.refreshable) {
      throw StateError('account changed');
    }
    switch (provider) {
      case 'codex':
        await rpc.queryCodexAccountQuota(actual.id);
      case 'grok':
        if (await rpc.refreshGrokQuota(actual.id) != null) {
          throw StateError('quota refresh failed');
        }
      case 'antigravity':
        await rpc.queryAntigravityAccountQuota(
          actual.id,
          loginGeneration: actual.version,
        );
      default:
        throw StateError('unsupported provider');
    }
    if (mounted) await _fresh();
  });

  Future<void> _switch(AccountQuotaPoolSwitchTarget target) => _run(() async {
    final snapshot = await _fresh();
    if (!mounted) return;
    if (!snapshot.allows(target)) {
      setState(() => _message = context.l10n.quotaPoolSelectionChanged);
      return;
    }
    final onSwitch = widget.onSwitch;
    if (onSwitch == null || !await onSwitch(target)) {
      throw StateError('switch not confirmed');
    }
    if (mounted) {
      ref.invalidate(accountQuotaPoolSnapshotProvider(widget.request));
      Navigator.of(context).pop();
    }
  });

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(accountQuotaPoolSnapshotProvider(widget.request));
    final snapshot = state.hasError ? null : state.valueOrNull;
    final selected = _selected ?? snapshot?.initialTab ?? 'codex';
    final view = snapshot?.providers[selected];
    final disabled = _busy || state.isLoading;
    final request = widget.request;
    if (!disabled && view != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || widget.request != request) return;
        scheduleVisibleQuotaPoolRefresh(
          ref,
          request: request,
          provider: selected,
          stillVisible: () =>
              mounted &&
              TickerMode.valuesOf(context).enabled &&
              ModalRoute.of(context)?.isCurrent != false &&
              widget.request == request &&
              !_busy &&
              (_selected ??
                      ref
                          .read(accountQuotaPoolSnapshotProvider(request))
                          .valueOrNull
                          ?.initialTab) ==
                  selected,
        );
      });
    }
    final l = context.l10n;
    final eco = ecoColors(context);
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    l.quotaPoolTitle,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                IconButton(
                  tooltip: l.commonRefresh,
                  onPressed: disabled
                      ? null
                      : () => _run(() async {
                          await _fresh();
                        }),
                  icon: const Icon(Icons.refresh),
                ),
                IconButton(
                  tooltip: l.commonClose,
                  onPressed: () => Navigator.of(context).pop(),
                  icon: const Icon(Icons.close),
                ),
              ],
            ),
            Text(
              l.quotaPoolDescription,
              style: TextStyle(color: eco.textSecondary, fontSize: 13),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                for (final provider in accountQuotaPoolProviders)
                  ChoiceChip(
                    label: Text(accountQuotaProviderLabel(provider)),
                    selected: selected == provider,
                    onSelected: _busy
                        ? null
                        : (_) => setState(() {
                            _selected = provider;
                            _message = null;
                          }),
                  ),
              ],
            ),
            const SizedBox(height: 4),
            SizedBox(
              height: 3,
              child: disabled
                  ? const LinearProgressIndicator(minHeight: 3)
                  : null,
            ),
            if (_message != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(_message!, style: TextStyle(color: eco.danger)),
              ),
            Expanded(
              child: state.hasError
                  ? _PoolEmpty(
                      text: l.quotaPoolReadFailed,
                      retry: () => ref.invalidate(
                        accountQuotaPoolSnapshotProvider(widget.request),
                      ),
                    )
                  : view == null
                  ? _PoolEmpty(text: l.codexQuotaLoading)
                  : ListView(
                      padding: const EdgeInsets.only(top: 10, bottom: 16),
                      children: [
                        Text(
                          l.quotaPoolMemberCount(
                            view.accounts
                                .where((a) => a.inPool)
                                .length
                                .toString(),
                          ),
                          style: Theme.of(context).textTheme.titleSmall,
                        ),
                        if (snapshot!.pools[selected]?.hasError == true)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Text(
                              l.quotaPoolReadFailed,
                              style: TextStyle(color: eco.danger),
                            ),
                          ),
                        if (view.blockedReason != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Text(
                              _blockText(context, view.blockedReason!),
                              style: TextStyle(color: eco.textSecondary),
                            ),
                          ),
                        if (view.accounts.isEmpty)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 20),
                            child: Text(
                              l.quotaPoolNoAccounts,
                              style: TextStyle(color: eco.textSecondary),
                            ),
                          ),
                        for (final account in view.accounts)
                          Padding(
                            padding: const EdgeInsets.only(top: 12),
                            child: _AccountCard(
                              key: ValueKey('$selected:${account.id}'),
                              account: account,
                              current: account.id == view.currentId,
                              recommended: account.id == view.poolRecommendedId,
                              disabled: disabled,
                              onMembership:
                                  snapshot.pools[selected]?.hasError == true
                                  ? null
                                  : () => _membership(selected, account),
                              onRefresh: account.refreshable
                                  ? () => _refreshQuota(selected, account)
                                  : null,
                              onSwitch:
                                  widget.onSwitch != null &&
                                      snapshot.allows(
                                        snapshot.target(selected, account),
                                      )
                                  ? () => _switch(
                                      snapshot.target(selected, account),
                                    )
                                  : null,
                            ),
                          ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

String _blockText(BuildContext context, AccountQuotaPoolBlock block) {
  final l = context.l10n;
  return switch (block.kind) {
    'moriOpen' => l.quotaPoolBlockAssistant,
    'conversationBusy' => l.quotaPoolBlockBusy,
    'codexNonLoginThread' => l.quotaPoolBlockCodexApi,
    'antigravityExistingThread' => l.quotaPoolBlockAntigravity,
    'differentHarness' || 'unsupportedThreadHarness' =>
      l.quotaPoolBlockOtherHarness(block.currentHarnessLabel ?? ''),
    _ => l.quotaPoolBlockUnavailable,
  };
}

class _PoolEmpty extends StatelessWidget {
  const _PoolEmpty({required this.text, this.retry});
  final String text;
  final VoidCallback? retry;
  @override
  Widget build(BuildContext context) => Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(text, textAlign: TextAlign.center),
        if (retry != null)
          TextButton(onPressed: retry, child: Text(context.l10n.commonRetry)),
      ],
    ),
  );
}

class _AccountCard extends StatelessWidget {
  const _AccountCard({
    super.key,
    required this.account,
    required this.current,
    required this.recommended,
    required this.disabled,
    this.onMembership,
    this.onRefresh,
    this.onSwitch,
  });
  final AccountQuotaPoolAccount account;
  final bool current, recommended, disabled;
  final VoidCallback? onMembership, onRefresh, onSwitch;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    final theme = Theme.of(context);
    String time(int ms) => DateFormat.Md(
      Localizations.localeOf(context).toLanguageTag(),
    ).add_Hm().format(DateTime.fromMillisecondsSinceEpoch(ms));
    return EcoGroupedSurface(
      margin: EdgeInsets.zero,
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(account.name, style: theme.textTheme.titleSmall),
          const SizedBox(height: 4),
          Wrap(
            spacing: 6,
            runSpacing: 4,
            children: [
              if (current)
                _Tag(label: l.quotaPoolCurrent, color: eco.textSecondary),
              if (recommended && account.inPool && account.eligible)
                _Tag(label: l.quotaPoolRecommended, color: eco.accent),
              if (!account.eligible)
                _Tag(label: l.quotaPoolIneligible, color: eco.danger),
            ],
          ),
          if (account.quotaState == 'unknown')
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                account.windows.isEmpty
                    ? l.codexQuotaUnknown
                    : l.quotaPoolCachedUnknown,
                style: TextStyle(color: eco.textMuted, fontSize: 12),
              ),
            )
          else if (account.quotaState == 'blocked')
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                l.quotaPoolQuotaBlocked,
                style: TextStyle(color: eco.danger, fontSize: 12),
              ),
            ),
          for (final window in account.windows)
            _AccountQuotaWindow(window: window),
          if (account.quotaFetchedAt != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                l.codexQuotaUpdatedAt(time(account.quotaFetchedAt!)),
                style: TextStyle(color: eco.textMuted, fontSize: 12),
              ),
            ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              OutlinedButton(
                onPressed: disabled ? null : onMembership,
                child: Text(
                  account.inPool ? l.quotaPoolRemove : l.quotaPoolAdd,
                ),
              ),
              if (onRefresh != null)
                TextButton(
                  onPressed: disabled ? null : onRefresh,
                  child: Text(l.codexQuotaRefresh),
                ),
              if (onSwitch != null)
                FilledButton.tonal(
                  onPressed: disabled ? null : onSwitch,
                  child: Text(l.quotaPoolUseAccount),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag({required this.label, required this.color});
  final String label;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
    decoration: BoxDecoration(
      color: color.withValues(alpha: .09),
      borderRadius: BorderRadius.circular(5),
    ),
    child: Text(label, style: TextStyle(color: color, fontSize: 11)),
  );
}

class _AccountQuotaWindow extends StatelessWidget {
  const _AccountQuotaWindow({required this.window});
  final AccountQuotaPoolWindow window;
  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    final percent = window.remainingPercent;
    final count = window.remainingCount;
    final number = NumberFormat('0.#', locale);
    final label = window.label?.trim().isNotEmpty == true
        ? [
            if (window.group?.trim().isNotEmpty == true &&
                window.group != window.label)
              window.group!,
            window.label!,
          ].join(' · ')
        : switch (window.kind) {
            'weekly' => l.quotaPoolWeekly,
            'fiveHour' => l.quotaPoolFiveHour,
            'monthly' => l.quotaPoolMonthly,
            'total' => l.grokQuotaTotal,
            'auto' => l.grokQuotaAuto,
            'api' => l.grokQuotaApi,
            _ =>
              window.limitWindowSeconds == null
                  ? l.quotaPoolOtherWindow
                  : l.quotaPoolWindowMinutes(
                      number.format(window.limitWindowSeconds! / 60),
                    ),
          };
    final remaining = percent != null
        ? l.codexQuotaRemaining(number.format(percent))
        : count != null
        ? l.quotaPoolRemainingCount(number.format(count))
        : l.quotaPoolWindowUnknown;
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(label, style: const TextStyle(fontSize: 12)),
              ),
              const SizedBox(width: 8),
              Text(remaining, style: const TextStyle(fontSize: 12)),
            ],
          ),
          if (percent != null) ...[
            const SizedBox(height: 5),
            LinearProgressIndicator(
              value: percent / 100,
              minHeight: 5,
              color: eco.accent,
              backgroundColor: eco.borderSubtle,
              borderRadius: BorderRadius.circular(99),
            ),
          ],
          if (window.resetAt != null)
            Text(
              l.codexQuotaResetsAt(
                DateFormat.Md(locale).add_Hm().format(
                  DateTime.fromMillisecondsSinceEpoch(window.resetAt!),
                ),
              ),
              style: TextStyle(color: eco.textMuted, fontSize: 11),
            ),
        ],
      ),
    );
  }
}
