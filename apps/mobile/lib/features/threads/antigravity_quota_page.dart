import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/acp_models.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/eco_grouped_list.dart';
import '../../l10n/generated/app_localizations.dart';
import 'antigravity_quota_provider.dart';

String _formatQuotaPercent(num value) => value.round().toString();

String _antigravityWindowShortLabel(AntigravityQuotaWindow window) {
  if (window.window == '5h') return '5h';
  if (window.window == 'weekly') return '7d';
  return window.window.isNotEmpty ? window.window : window.name;
}

String _antigravityWindowLongLabel(
  AppLocalizations l10n,
  AntigravityQuotaWindow window,
) {
  final period = switch (window.window) {
    'weekly' => l10n.antigravityQuotaWeekly,
    '5h' => l10n.codexQuotaHours('5'),
    _ => window.name.isNotEmpty ? window.name : window.window,
  };
  if (window.group.isEmpty) return period;
  return '${window.group} · $period';
}

String? _formatResetShort(BuildContext context, AntigravityQuotaWindow window) {
  final resetAt = window.resetDateTime;
  if (resetAt == null) return null;
  return DateFormat.Md(
    Localizations.localeOf(context).toLanguageTag(),
  ).add_Hm().format(resetAt);
}

Color _quotaLevelColor(EcoColors eco, double remaining) {
  if (remaining <= 10) return eco.danger;
  if (remaining <= 25) return eco.statusWarnText;
  return eco.accent;
}

String antigravityQuotaSummaryString(
  BuildContext context,
  AntigravityAccountQuota? quota, {
  String? modelId,
  String? modelDisplayName,
}) {
  final l10n = context.l10n;
  if (quota == null || !quota.hasAnyQuota) return l10n.codexQuotaIdle;
  final windows = quota.windowsForModel(
    modelId: modelId,
    displayName: modelDisplayName,
    fallbackToAllIfNoModel: false,
  );
  if (windows.isEmpty) {
    final counted = quota.countedBucketsForModel(
      modelId: modelId,
      displayName: modelDisplayName,
    );
    if (counted.isNotEmpty) {
      return counted
          .map((bucket) => '${bucket.name}: ${bucket.remainingAmount}')
          .join(' / ');
    }
    return l10n.antigravityQuotaModelUnavailable;
  }
  final parts = <String>[];
  final resets = <String>[];
  final seenShort = <String>{};
  for (final window in windows) {
    final short = _antigravityWindowShortLabel(window);
    if (seenShort.add(short)) {
      parts.add('$short ${_formatQuotaPercent(window.remainingPercent)}%');
      final reset = _formatResetShort(context, window);
      if (reset != null && resets.length < 2 && !resets.contains(reset)) {
        resets.add(reset);
      }
    }
  }
  if (parts.isEmpty) return l10n.antigravityQuotaModelUnavailable;
  final summary = parts.join(' / ');
  return resets.isEmpty ? summary : '$summary · ↻ ${resets.join(' / ')}';
}

/// Compact 1-line quota summary rendered inside the Antigravity account card.
class AntigravityQuotaSummaryText extends StatelessWidget {
  const AntigravityQuotaSummaryText({
    super.key,
    required this.quota,
    this.modelId,
    this.modelDisplayName,
  });

  final AntigravityAccountQuota? quota;
  final String? modelId;
  final String? modelDisplayName;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final text = antigravityQuotaSummaryString(
      context,
      quota,
      modelId: modelId,
      modelDisplayName: modelDisplayName,
    );
    return Text(
      text,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(color: eco.textMuted, fontSize: 11),
    );
  }
}

/// Compact progress bars rendered inside each Antigravity account picker option.
class AntigravityQuotaBarsList extends StatelessWidget {
  const AntigravityQuotaBarsList({
    super.key,
    required this.quota,
    this.modelId,
    this.modelDisplayName,
  });

  final AntigravityAccountQuota? quota;
  final String? modelId;
  final String? modelDisplayName;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    if (quota == null || quota!.windows.isEmpty) {
      return Text(
        l10n.codexQuotaIdle,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(color: eco.textMuted, fontSize: 11),
      );
    }
    final windows = quota!.windowsForModel(
      modelId: modelId,
      displayName: modelDisplayName,
      fallbackToAllIfNoModel: false,
    );
    if (windows.isEmpty) {
      return Text(
        l10n.antigravityQuotaModelUnavailable,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(color: eco.textMuted, fontSize: 11),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < windows.length; i++) ...[
          if (i > 0) const SizedBox(height: 7),
          _CompactQuotaWindowBar(window: windows[i]),
        ],
      ],
    );
  }
}

class _CompactQuotaWindowBar extends StatelessWidget {
  const _CompactQuotaWindowBar({required this.window});

  final AntigravityQuotaWindow window;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final remaining = window.remainingPercent.clamp(0.0, 100.0);
    final reset = _formatResetShort(context, window);
    final label = _antigravityWindowLongLabel(context.l10n, window);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '$label · ${_formatQuotaPercent(remaining)}%',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: eco.textMuted, fontSize: 10.5),
              ),
            ),
            if (reset != null) ...[
              const SizedBox(width: 6),
              Text(
                '↻ $reset',
                style: TextStyle(color: eco.textMuted, fontSize: 10),
              ),
            ],
          ],
        ),
        const SizedBox(height: 4),
        ClipRRect(
          borderRadius: BorderRadius.circular(99),
          child: LinearProgressIndicator(
            value: remaining / 100,
            minHeight: 4,
            backgroundColor: eco.borderSubtle,
            color: _quotaLevelColor(eco, remaining),
          ),
        ),
      ],
    );
  }
}

/// Full Antigravity quota detail tab inside `showThreadContextSheet`
/// (exact parity with `CodexQuotaPage` + Desktop `AntigravityQuotaControl`).
class AntigravityQuotaPage extends ConsumerStatefulWidget {
  const AntigravityQuotaPage({
    super.key,
    required this.accountId,
    this.loginGeneration,
    this.modelId,
    this.modelDisplayName,
  });

  final String accountId;
  final String? loginGeneration;
  final String? modelId;
  final String? modelDisplayName;

  @override
  ConsumerState<AntigravityQuotaPage> createState() =>
      _AntigravityQuotaPageState();
}

class _AntigravityQuotaPageState extends ConsumerState<AntigravityQuotaPage> {
  var _busy = false;
  String? _message;

  AntigravityQuotaRequest get _request =>
      (accountId: widget.accountId, loginGeneration: widget.loginGeneration);

  String _errorText(Object error) {
    final l = context.l10n;
    if (error is AntigravityQuotaFailure) {
      return switch (error.code) {
        'disconnected' => l.codexQuotaDisconnected,
        'removed' => l.codexQuotaRemoved,
        'unavailable' => l.composerAntigravityAccountDisconnected,
        _ => error.toString(),
      };
    }
    return error.toString();
  }

  Future<void> _refresh() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await ref
          .read(antigravityQuotaProvider(_request).notifier)
          .refreshManually();
    } catch (error) {
      if (mounted) setState(() => _message = _errorText(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final usage = ref.watch(antigravityQuotaProvider(_request));
    final snapshot = usage.valueOrNull;
    final eco = ecoColors(context);
    final l = context.l10n;
    final account = snapshot?.account;
    final quota = snapshot?.quota;

    final targetGroup = AntigravityAccountQuota.vendorQuotaGroup(
      widget.modelId,
      displayName: widget.modelDisplayName,
    );
    final primaryWindows = quota == null || targetGroup == null
        ? const <AntigravityQuotaWindow>[]
        : quota.windows
              .where((w) => w.group.trim().toLowerCase() == targetGroup)
              .toList(growable: false);
    final primaryCounted = quota == null
        ? const <AntigravityQuotaCountedBucket>[]
        : quota.countedBucketsForModel(
            modelId: widget.modelId,
            displayName: widget.modelDisplayName,
          );
    final primaryUnavailable = quota == null
        ? const <AntigravityQuotaUnavailableBucket>[]
        : quota.unavailableBucketsForModel(
            modelId: widget.modelId,
            displayName: widget.modelDisplayName,
          );
    final hasPrimaryEntries =
        primaryWindows.isNotEmpty ||
        primaryCounted.isNotEmpty ||
        primaryUnavailable.isNotEmpty;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                l.antigravityQuotaTitle,
                style: Theme.of(
                  context,
                ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w600),
              ),
            ),
            IconButton(
              key: const ValueKey('antigravity-quota-refresh'),
              tooltip: l.codexQuotaRefresh,
              onPressed: _busy || usage.isLoading ? null : _refresh,
              icon: _busy || usage.isLoading
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(EcoIcons.refresh, size: 18),
            ),
          ],
        ),
        if (usage.hasError)
          _QuotaNotice(text: _errorText(usage.error!))
        else if (usage.isLoading && snapshot == null)
          _QuotaNotice(text: l.codexQuotaLoading)
        else if (account == null)
          _QuotaNotice(text: l.composerAntigravityAccountUnavailable)
        else
          EcoGroupedSurface(
            margin: EdgeInsets.zero,
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Icon(EcoIcons.user, size: 20, color: eco.textSecondary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        l.codexQuotaCurrentAccount(account.name),
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 20),
                if (quota == null || !quota.hasAnyQuota)
                  _QuotaNotice(text: l.codexQuotaIdle)
                else if (!hasPrimaryEntries)
                  _QuotaNotice(text: l.antigravityQuotaModelUnavailable)
                else ...[
                  for (final window in primaryWindows)
                    _DetailQuotaWindow(window: window),
                  for (final bucket in primaryCounted)
                    _DetailQuotaStatusRow(
                      label: '${bucket.group} · ${bucket.name}',
                      value: '${bucket.remainingAmount}',
                      resetAt: bucket.resetDateTime,
                    ),
                  for (final bucket in primaryUnavailable)
                    _DetailQuotaStatusRow(
                      label: '${bucket.group} · ${bucket.name}',
                      value: l.antigravityQuotaModelUnavailable,
                      resetAt: bucket.resetDateTime,
                    ),
                ],
                if (quota != null && quota.fetchedAt > 0) ...[
                  const SizedBox(height: 6),
                  Text(
                    l.codexQuotaUpdatedAt(
                      DateFormat.Hm(
                        Localizations.localeOf(context).toLanguageTag(),
                      ).format(
                        DateTime.fromMillisecondsSinceEpoch(quota.fetchedAt),
                      ),
                    ),
                    style: TextStyle(color: eco.textMuted, fontSize: 11),
                  ),
                ],
              ],
            ),
          ),
        if (_message != null) _QuotaNotice(text: _message!),
      ],
    );
  }
}

class _DetailQuotaWindow extends StatelessWidget {
  const _DetailQuotaWindow({required this.window});

  final AntigravityQuotaWindow window;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    final remaining = window.remainingPercent.clamp(0.0, 100.0);
    final resetAt = window.resetDateTime;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                _antigravityWindowLongLabel(l, window),
                style: TextStyle(color: eco.textSecondary, fontSize: 13),
              ),
            ),
            const SizedBox(width: 8),
            Text(
              l.codexQuotaRemaining(_formatQuotaPercent(remaining)),
              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
            ),
          ],
        ),
        const SizedBox(height: 9),
        ClipRRect(
          borderRadius: BorderRadius.circular(99),
          child: LinearProgressIndicator(
            value: remaining / 100,
            minHeight: 6,
            backgroundColor: eco.borderSubtle,
            color: _quotaLevelColor(eco, remaining),
          ),
        ),
        if (resetAt != null) ...[
          const SizedBox(height: 7),
          Text(
            l.codexQuotaResetsAt(
              DateFormat.Md(
                Localizations.localeOf(context).toLanguageTag(),
              ).add_Hm().format(resetAt),
            ),
            style: TextStyle(color: eco.textMuted, fontSize: 11),
          ),
        ],
        const SizedBox(height: 18),
      ],
    );
  }
}

class _DetailQuotaStatusRow extends StatelessWidget {
  const _DetailQuotaStatusRow({
    required this.label,
    required this.value,
    this.resetAt,
  });

  final String label;
  final String value;
  final DateTime? resetAt;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                label,
                style: TextStyle(color: eco.textSecondary, fontSize: 13),
              ),
            ),
            const SizedBox(width: 8),
            Text(
              value,
              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
            ),
          ],
        ),
        if (resetAt != null) ...[
          const SizedBox(height: 5),
          Text(
            l.codexQuotaResetsAt(
              DateFormat.Md(
                Localizations.localeOf(context).toLanguageTag(),
              ).add_Hm().format(resetAt!),
            ),
            style: TextStyle(color: eco.textMuted, fontSize: 11),
          ),
        ],
        const SizedBox(height: 14),
      ],
    );
  }
}

class _QuotaNotice extends StatelessWidget {
  const _QuotaNotice({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 12),
    child: Text(
      text,
      style: TextStyle(
        color: ecoColors(context).textMuted,
        fontSize: 13,
        height: 1.5,
      ),
    ),
  );
}
