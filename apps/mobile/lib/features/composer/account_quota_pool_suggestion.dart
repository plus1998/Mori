import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/account_quota_pool_models.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/theme/eco_icons.dart';
import '../threads/account_quota_pool_provider.dart';

/// The only automatic work is a read. Choosing an account always requires
/// a user tap followed by fresh desktop policy and identity validation.
class AccountQuotaPoolSuggestion extends ConsumerStatefulWidget {
  const AccountQuotaPoolSuggestion({
    super.key,
    required this.request,
    required this.onSwitch,
    this.busy = false,
  });
  final AccountQuotaPoolRequest request;
  final Future<bool> Function(AccountQuotaPoolSwitchTarget) onSwitch;
  final bool busy;
  @override
  ConsumerState<AccountQuotaPoolSuggestion> createState() =>
      _AccountQuotaPoolSuggestionState();
}

class _AccountQuotaPoolSuggestionState
    extends ConsumerState<AccountQuotaPoolSuggestion> {
  String? _dismissed, _failed;
  bool _switching = false;

  Future<void> _apply(AccountQuotaPoolSwitchTarget target, String key) async {
    if (_switching || widget.busy) return;
    final request = widget.request;
    setState(() {
      _switching = true;
      _failed = null;
    });
    try {
      final snapshot = await ref.refresh(
        accountQuotaPoolSnapshotProvider(request).future,
      );
      if (!mounted || request != widget.request) return;
      if (!snapshot.allows(target, recommendation: true)) {
        setState(() => _failed = key);
        return;
      }
      final switched = await widget.onSwitch(target);
      if (!mounted || request != widget.request) return;
      if (switched) ref.invalidate(accountQuotaPoolSnapshotProvider(request));
      setState(() {
        if (switched) {
          _dismissed = key;
        } else {
          _failed = key;
        }
      });
    } catch (_) {
      if (mounted && request == widget.request) setState(() => _failed = key);
    } finally {
      if (mounted) setState(() => _switching = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(accountQuotaPoolSnapshotProvider(widget.request));
    if (state.hasError || widget.request.moriOpen) {
      return const SizedBox.shrink();
    }
    final snapshot = state.valueOrNull;
    final provider = snapshot?.currentHarness;
    final view = snapshot?.providers[provider];
    final account = view?.recommended;
    final request = widget.request;
    if (snapshot != null &&
        provider != null &&
        !state.isLoading &&
        !widget.busy &&
        !_switching) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || widget.request != request) return;
        scheduleVisibleQuotaPoolRefresh(
          ref,
          request: request,
          provider: provider,
          suggestion: true,
          stillVisible: () =>
              mounted &&
              TickerMode.valuesOf(context).enabled &&
              ModalRoute.of(context)?.isCurrent != false &&
              widget.request == request &&
              !widget.busy &&
              !_switching &&
              !request.moriOpen &&
              ref
                      .read(accountQuotaPoolSnapshotProvider(request))
                      .valueOrNull
                      ?.currentHarness ==
                  provider,
        );
      });
    }
    if (snapshot == null || provider == null || account == null) {
      return const SizedBox.shrink();
    }
    final target = snapshot.target(provider, account);
    if (!snapshot.allows(target, recommendation: true)) {
      return const SizedBox.shrink();
    }
    final key = [
      widget.request.identity,
      provider,
      target.expectedCurrentId,
      target.accountId,
      target.version,
    ].join(':');
    if (_dismissed == key) return const SizedBox.shrink();
    final l = context.l10n;
    final eco = ecoColors(context);
    final disabled = widget.busy || state.isLoading || _switching;
    final theme = Theme.of(context);
    final message = view?.current == null
        ? l.quotaPoolSuggested(account.name)
        : l.quotaPoolSuggestedSwitch(view!.current!.name, account.name);
    final action = TextButton(
      onPressed: disabled ? null : () => _apply(target, key),
      style: TextButton.styleFrom(
        minimumSize: const Size(44, 44),
        padding: const EdgeInsets.symmetric(horizontal: 6),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        foregroundColor: eco.accentText,
        textStyle: theme.textTheme.labelMedium?.copyWith(
          fontSize: 13,
          fontWeight: FontWeight.w600,
        ),
      ),
      child: Text(l.quotaPoolUseAccount, textAlign: TextAlign.center),
    );
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      padding: const EdgeInsets.fromLTRB(10, 4, 2, 4),
      decoration: BoxDecoration(
        color: eco.composerContextBg,
        border: Border.all(color: eco.borderSubtle),
        borderRadius: BorderRadius.circular(12),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final inline =
              constraints.maxWidth >= 305 &&
              MediaQuery.textScalerOf(context).scale(13) < 17;
          return Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Image.asset(
                'assets/harness-icons/$provider.png',
                width: 22,
                height: 22,
                excludeFromSemantics: true,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      message,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: eco.textPrimary,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    if (_failed == key)
                      Text(
                        l.quotaPoolSelectionChanged,
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: eco.danger,
                        ),
                      ),
                    if (!inline) action,
                  ],
                ),
              ),
              if (inline) ...[const SizedBox(width: 3), action],
              IconButton(
                tooltip: l.commonClose,
                onPressed: _switching
                    ? null
                    : () => setState(() => _dismissed = key),
                style: IconButton.styleFrom(
                  minimumSize: const Size.square(44),
                  padding: const EdgeInsets.all(12),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(EcoIcons.close, size: 17),
              ),
            ],
          );
        },
      ),
    );
  }
}
