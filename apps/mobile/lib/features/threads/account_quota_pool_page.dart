import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/account_quota_pool_models.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/widgets/eco_action_sheet.dart';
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
  backgroundColor: ecoColors(context).bgMain,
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
    final inPool =
        view?.accounts.where((a) => a.inPool).toList(growable: false) ??
        const <AccountQuotaPoolAccount>[];
    final outside =
        view?.accounts.where((a) => !a.inPool).toList(growable: false) ??
        const <AccountQuotaPoolAccount>[];
    Widget section(String title, List<AccountQuotaPoolAccount> accounts) =>
        _PoolSection(
          title: title,
          emptyText: l.quotaPoolEmptyMembers,
          rows: [
            for (final account in accounts)
              _AccountRow(
                key: ValueKey('$selected:${account.id}'),
                account: account,
                current: account.id == view?.currentId,
                recommended: account.id == view?.poolRecommendedId,
                disabled: disabled,
                onMembership: snapshot?.pools[selected]?.hasError == true
                    ? null
                    : () => _membership(selected, account),
                onRefresh: account.refreshable
                    ? () => _refreshQuota(selected, account)
                    : null,
                onSwitch:
                    widget.onSwitch != null &&
                        snapshot != null &&
                        snapshot.allows(snapshot.target(selected, account))
                    ? () => _switch(snapshot.target(selected, account))
                    : null,
              ),
          ],
        );
    return SafeArea(
      top: false,
      child: ColoredBox(
        color: eco.bgMain,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const EcoSheetGrabber(),
              Row(
                children: [
                  _QuotaIconAction(
                    icon: EcoIcons.refresh,
                    label: l.commonRefresh,
                    onPressed: disabled
                        ? null
                        : () => _run(() async {
                            await _fresh();
                          }),
                  ),
                  Expanded(
                    child: Text(
                      l.quotaPoolTitle,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                  _QuotaIconAction(
                    icon: EcoIcons.close,
                    label: l.commonClose,
                    onPressed: () => Navigator.of(context).pop(),
                  ),
                ],
              ),
              Text(
                l.quotaPoolDescription,
                textAlign: TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: eco.textMuted),
              ),
              const SizedBox(height: 12),
              _ProviderSegments(
                selected: selected,
                onSelected: _busy
                    ? null
                    : (provider) => setState(() {
                        _selected = provider;
                        _message = null;
                      }),
              ),
              const SizedBox(height: 6),
              // Preserve layout while the real cache or an action is busy.
              SizedBox(
                height: 2,
                child: disabled
                    ? const LinearProgressIndicator(minHeight: 2)
                    : null,
              ),
              if (_message != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Text(
                    _message!,
                    style: Theme.of(
                      context,
                    ).textTheme.bodySmall?.copyWith(color: eco.danger),
                  ),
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
                        key: PageStorageKey('quota-pool-$selected'),
                        padding: const EdgeInsets.only(top: 6, bottom: 12),
                        children: [
                          if (snapshot!.pools[selected]?.hasError == true)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: Text(
                                l.quotaPoolReadFailed,
                                style: TextStyle(color: eco.danger),
                              ),
                            ),
                          if (view.blockedReason != null)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Icon(
                                    EcoIcons.info,
                                    size: 14,
                                    color: eco.textMuted,
                                  ),
                                  const SizedBox(width: 6),
                                  Expanded(
                                    child: Text(
                                      _blockText(context, view.blockedReason!),
                                      style: Theme.of(
                                        context,
                                      ).textTheme.bodySmall,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          if (view.accounts.isEmpty)
                            _PoolSection(
                              title: l.quotaPoolMemberCount('0'),
                              emptyText: l.quotaPoolNoAccounts,
                              rows: const [],
                            )
                          else ...[
                            section(
                              l.quotaPoolMemberCount(inPool.length.toString()),
                              inPool,
                            ),
                            if (outside.isNotEmpty) ...[
                              const SizedBox(height: 16),
                              section(l.quotaPoolOutsideTitle, outside),
                            ],
                          ],
                        ],
                      ),
              ),
            ],
          ),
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

/// Real harness assets, shared by the composer; the selected segment is a
/// quiet native inset control rather than three independently sized chips.
class _ProviderSegments extends StatelessWidget {
  const _ProviderSegments({required this.selected, this.onSelected});
  final String selected;
  final ValueChanged<String>? onSelected;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final theme = Theme.of(context);
    return Material(
      color: eco.cardSurface,
      borderRadius: BorderRadius.circular(12),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: const EdgeInsets.all(3),
        child: Row(
          children: [
            for (final provider in accountQuotaPoolProviders)
              Expanded(
                child: Semantics(
                  button: true,
                  enabled: onSelected != null,
                  onTap: onSelected == null
                      ? null
                      : () => onSelected!(provider),
                  selected: selected == provider,
                  label: accountQuotaProviderLabel(provider),
                  excludeSemantics: true,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(9),
                    onTap: onSelected == null
                        ? null
                        : () => onSelected!(provider),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 120),
                      padding: const EdgeInsets.symmetric(
                        vertical: 7,
                        horizontal: 3,
                      ),
                      decoration: BoxDecoration(
                        color: selected == provider
                            ? eco.accentSoft
                            : Colors.transparent,
                        borderRadius: BorderRadius.circular(9),
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Image.asset(
                            'assets/harness-icons/$provider.png',
                            width: 20,
                            height: 20,
                            excludeFromSemantics: true,
                          ),
                          const SizedBox(height: 3),
                          FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              accountQuotaProviderLabel(provider),
                              maxLines: 1,
                              style: theme.textTheme.labelMedium?.copyWith(
                                fontWeight: selected == provider
                                    ? FontWeight.w600
                                    : FontWeight.w500,
                                color: selected == provider
                                    ? eco.accentText
                                    : eco.textSecondary,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _QuotaIconAction extends StatelessWidget {
  const _QuotaIconAction({
    required this.icon,
    required this.label,
    this.onPressed,
  });
  final IconData icon;
  final String label;
  final VoidCallback? onPressed;
  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: label,
    onPressed: onPressed,
    icon: Icon(icon, size: 19),
    style: IconButton.styleFrom(
      minimumSize: const Size.square(44),
      padding: const EdgeInsets.all(11),
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
    ),
  );
}

class _PoolSection extends StatelessWidget {
  const _PoolSection({
    required this.title,
    required this.rows,
    required this.emptyText,
  });
  final String title, emptyText;
  final List<Widget> rows;
  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final eco = ecoColors(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 2, 12, 6),
          child: Text(
            title,
            style: theme.textTheme.labelMedium?.copyWith(color: eco.textMuted),
          ),
        ),
        EcoGroupedSurface(
          margin: EdgeInsets.zero,
          child: rows.isEmpty
              ? Padding(
                  padding: const EdgeInsets.all(14),
                  child: Text(emptyText, style: theme.textTheme.bodySmall),
                )
              : Column(
                  children: [
                    for (var index = 0; index < rows.length; index++) ...[
                      if (index > 0)
                        const EcoGroupedDivider(indent: 12, soft: true),
                      rows[index],
                    ],
                  ],
                ),
        ),
      ],
    );
  }
}

class _QuotaTextAction extends StatelessWidget {
  const _QuotaTextAction({
    required this.label,
    required this.onPressed,
    this.primary = false,
  });
  final String label;
  final VoidCallback? onPressed;
  final bool primary;
  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    return TextButton(
      onPressed: onPressed,
      style: TextButton.styleFrom(
        minimumSize: const Size(44, 44),
        padding: const EdgeInsets.symmetric(horizontal: 6),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        foregroundColor: primary ? eco.accentText : eco.textSecondary,
        textStyle: Theme.of(context).textTheme.labelMedium?.copyWith(
          fontSize: 13,
          fontWeight: primary ? FontWeight.w600 : FontWeight.w500,
        ),
      ),
      child: Text(label, textAlign: TextAlign.center),
    );
  }
}

class _AccountRow extends StatelessWidget {
  const _AccountRow({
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
    final largeText = MediaQuery.textScalerOf(context).scale(13) >= 17;
    final identity = Wrap(
      alignment: WrapAlignment.start,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: 7,
      runSpacing: 3,
      children: [
        Text(
          account.name,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: theme.textTheme.titleSmall,
        ),
        if (current)
          _StatusLabel(label: l.quotaPoolCurrent, color: eco.textMuted),
        if (recommended && account.inPool && account.eligible)
          _StatusLabel(
            label: l.quotaPoolRecommended,
            color: eco.accentText,
            icon: EcoIcons.checkCircle,
          ),
        if (!account.eligible)
          _StatusLabel(label: l.quotaPoolIneligible, color: eco.danger),
      ],
    );
    final switchAction = onSwitch == null
        ? null
        : _QuotaTextAction(
            label: l.quotaPoolUseAccount,
            primary: true,
            onPressed: disabled ? null : onSwitch,
          );
    final updated = account.quotaFetchedAt == null
        ? const SizedBox.shrink()
        : Text(
            l.codexQuotaUpdatedAt(time(account.quotaFetchedAt!)),
            style: theme.textTheme.labelSmall?.copyWith(color: eco.textMuted),
          );
    final actions = [
      if (onRefresh != null)
        _QuotaIconAction(
          icon: EcoIcons.refresh,
          label: l.codexQuotaRefresh,
          onPressed: disabled ? null : onRefresh,
        ),
      _QuotaTextAction(
        label: account.inPool ? l.quotaPoolRemove : l.quotaPoolAdd,
        primary: !account.inPool,
        onPressed: disabled ? null : onMembership,
      ),
    ];
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 4, 10, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (largeText) ...[
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: identity,
            ),
            if (switchAction != null)
              Align(alignment: Alignment.centerRight, child: switchAction),
          ] else
            Row(
              children: [
                Expanded(child: identity),
                switchAction ?? const SizedBox(height: 40),
              ],
            ),
          if (account.quotaState == 'unknown')
            Padding(
              padding: const EdgeInsets.only(bottom: 5),
              child: Text(
                account.windows.isEmpty
                    ? l.codexQuotaUnknown
                    : l.quotaPoolCachedUnknown,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: eco.textMuted,
                ),
              ),
            )
          else if (account.quotaState == 'blocked')
            Padding(
              padding: const EdgeInsets.only(bottom: 5),
              child: Text(
                l.quotaPoolQuotaBlocked,
                style: theme.textTheme.bodySmall?.copyWith(color: eco.danger),
              ),
            ),
          for (final window in account.windows)
            _AccountQuotaWindow(window: window),
          if (largeText) ...[
            updated,
            Wrap(alignment: WrapAlignment.end, children: actions),
          ] else
            Row(
              children: [
                Expanded(child: updated),
                ...actions,
              ],
            ),
        ],
      ),
    );
  }
}

class _StatusLabel extends StatelessWidget {
  const _StatusLabel({required this.label, required this.color, this.icon});
  final String label;
  final Color color;
  final IconData? icon;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
    decoration: BoxDecoration(
      color: color.withValues(alpha: .09),
      borderRadius: BorderRadius.circular(4),
    ),
    child: Wrap(
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (icon != null) ...[
          Icon(icon, size: 12, color: color),
          const SizedBox(width: 3),
        ],
        Text(
          label,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: color,
            fontSize: 11.5,
            fontWeight: FontWeight.w500,
          ),
        ),
      ],
    ),
  );
}

class _AccountQuotaWindow extends StatelessWidget {
  const _AccountQuotaWindow({required this.window});
  final AccountQuotaPoolWindow window;
  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    final theme = Theme.of(context);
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
    final labelStyle = theme.textTheme.labelMedium?.copyWith(
      color: eco.textSecondary,
      fontWeight: FontWeight.w400,
    );
    final valueStyle = theme.textTheme.labelMedium?.copyWith(
      color: eco.textPrimary,
      fontWeight: FontWeight.w500,
    );
    Widget track() => LinearProgressIndicator(
      value: percent! / 100,
      minHeight: 5,
      color: eco.accent,
      backgroundColor: eco.borderSubtle,
      borderRadius: BorderRadius.circular(99),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 5),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final compact =
              constraints.maxWidth >= 240 &&
              MediaQuery.textScalerOf(context).scale(13) < 17;
          final labelText = Text(label, style: labelStyle);
          final remainingText = Text(
            remaining,
            style: valueStyle,
            textAlign: TextAlign.end,
          );
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    flex: compact && percent != null ? 4 : 6,
                    child: labelText,
                  ),
                  if (compact && percent != null) ...[
                    const SizedBox(width: 8),
                    Expanded(flex: 3, child: track()),
                  ],
                  const SizedBox(width: 8),
                  Flexible(
                    flex: 4,
                    child: Align(
                      alignment: Alignment.centerRight,
                      child: remainingText,
                    ),
                  ),
                ],
              ),
              if (!compact && percent != null) ...[
                const SizedBox(height: 4),
                track(),
              ],
              if (window.resetAt != null)
                Text(
                  l.codexQuotaResetsAt(
                    DateFormat.Md(locale).add_Hm().format(
                      DateTime.fromMillisecondsSinceEpoch(window.resetAt!),
                    ),
                  ),
                  textAlign: TextAlign.end,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: eco.textMuted,
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}
