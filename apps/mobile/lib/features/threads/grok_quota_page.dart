import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/acp_models.dart';
import '../../core/providers/app_providers.dart';
import '../../core/providers/desktop_bind_ready.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import 'quota_cache_sync.dart';
import 'thread_providers.dart';

final grokQuotaProvider = FutureProvider.autoDispose
    .family<GrokQuotaSnapshot?, String>((ref, threadId) async {
      final remote = ref.watch(desktopRpcProvider);
      watchQuotaCacheSync(ref, ref.invalidateSelf);
      ref.listen(ecoEventsProvider, (_, next) {
        final event = next.valueOrNull;
        if (event?.kind != 'grok-quota.changed') return;
        final payload = event?.payload;
        final current = ref.state.valueOrNull;
        if (current == null ||
            (payload is Map && payload['accountId'] == current.id)) {
          ref.invalidateSelf();
        }
      });
      if (remote == null || !await ensureDesktopBindReady(ref)) {
        throw StateError('disconnected');
      }
      final draftAccountId = ref.watch(runtimeConfigProvider.select((value) => value?.grokAccountId));
      if (threadId.isEmpty && draftAccountId != null && draftAccountId.isNotEmpty) {
        return remote.grokDraftQuotaSnapshotForAccount(draftAccountId);
      }
      return remote.grokQuotaSnapshot(threadId);
    });

class GrokQuotaPage extends ConsumerStatefulWidget {
  const GrokQuotaPage({super.key, required this.threadId});
  final String threadId;

  @override
  ConsumerState<GrokQuotaPage> createState() => _GrokQuotaPageState();
}

class _GrokQuotaPageState extends ConsumerState<GrokQuotaPage> {
  bool _busy = false;
  String? _error;

  Future<void> _refresh(String accountId) async {
    final rpc = ref.read(desktopRpcProvider);
    if (_busy || rpc == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final error = await rpc.refreshGrokQuota(accountId);
      if (!mounted) return;
      _error = error;
      if (error == null) ref.invalidate(grokQuotaProvider(widget.threadId));
    } catch (error) {
      _error = error.toString();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final usage = ref.watch(grokQuotaProvider(widget.threadId));
    final account = usage.valueOrNull;
    final quota = account?.quota;
    final l = context.l10n;
    final eco = ecoColors(context);
    String time(int ms) => DateFormat.Md(
      Localizations.localeOf(context).toLanguageTag(),
    ).add_Hm().format(DateTime.fromMillisecondsSinceEpoch(ms));
    final message = switch (_error) {
      'quotaLoginRequired' => l.grokQuotaLogin,
      'quotaUnavailable' => l.grokQuotaUnavailable,
      'quotaTimeout' => l.grokQuotaTimeout,
      'quotaRequestFailed' || 'quotaInvalidResponse' => l.grokQuotaFailed,
      _ => _error,
    };
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                l.grokQuotaTitle,
                style: Theme.of(context).textTheme.titleSmall,
              ),
            ),
            IconButton(
              tooltip: l.codexQuotaRefresh,
              onPressed:
                  _busy ||
                      usage.isLoading ||
                      account == null ||
                      !account.canRefresh
                  ? null
                  : () => _refresh(account.id),
              icon: _busy || (usage.isLoading && !usage.hasValue)
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(EcoIcons.refresh, size: 18),
            ),
          ],
        ),
        if (usage.hasError)
          Text(
            usage.error is StateError
                ? l.codexQuotaDisconnected
                : usage.error.toString(),
            style: TextStyle(color: eco.danger),
          )
        else if (account == null && !usage.isLoading)
          Text(l.grokQuotaNoAccount),
        if (account != null) ...[
          Text(
            l.codexQuotaCurrentAccount(
              [account.name, if (quota != null) quota.plan].join(' · '),
            ),
          ),
          const SizedBox(height: 16),
          if (!account.canRefresh)
            Text(l.grokQuotaLogin)
          else if (quota == null || quota.remaining.isEmpty)
            Text(l.codexQuotaUnknown),
          if (quota != null) ...[
            for (final entry in quota.remaining.entries) ...[
              Row(
                children: [
                  Expanded(
                    child: Text(switch (entry.key) {
                      GrokQuotaKind.total => l.grokQuotaTotal,
                      GrokQuotaKind.auto => l.grokQuotaAuto,
                      GrokQuotaKind.api => l.grokQuotaApi,
                    }),
                  ),
                  Text(
                    l.codexQuotaRemaining(
                      NumberFormat('0.#').format(entry.value),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              LinearProgressIndicator(
                value: entry.value / 100,
                minHeight: 6,
                color: eco.accent,
                backgroundColor: eco.borderSubtle,
                borderRadius: BorderRadius.circular(99),
              ),
              const SizedBox(height: 16),
            ],
            if (quota.resetAt != null)
              Text(l.codexQuotaResetsAt(time(quota.resetAt!))),
            Text(
              l.codexQuotaUpdatedAt(time(quota.fetchedAt)),
              style: TextStyle(color: eco.textMuted, fontSize: 12),
            ),
          ],
        ],
        if (message != null) Text(message, style: TextStyle(color: eco.danger)),
      ],
    );
  }
}
