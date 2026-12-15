import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/theme/eco_theme.dart';
import '../threads/antigravity_quota_provider.dart';
import '../threads/codex_quota_provider.dart';
import '../threads/grok_quota_page.dart';

/// Same compact, stacked remaining-quota tracks as the desktop composer.
class ComposerQuotaBars extends ConsumerWidget {
  const ComposerQuotaBars({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final usage = ref.watch(codexQuotaProvider);
    final eco = ecoColors(context);
    if (usage.hasError) {
      return Icon(Icons.error_outline, size: 20, color: eco.danger);
    }
    final windows =
        usage.valueOrNull?.account?.quota?.windows
            .where((window) => window.valid)
            .toList() ??
        [];
    return Semantics(
      label: usage.isLoading
          ? context.l10n.codexQuotaLoading
          : windows.isEmpty
          ? context.l10n.codexQuotaIdle
          : windows
                .map(
                  (window) => context.l10n.codexQuotaRemaining(
                    window.remaining.toStringAsFixed(1),
                  ),
                )
                .join(' · '),
      child: SizedBox(
        width: 24,
        height: 20,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            for (
              var i = 0;
              i < (windows.isEmpty ? 1 : windows.length);
              i++
            ) ...[
              if (i > 0) const SizedBox(height: 3),
              _QuotaMiniTrack(
                remaining: windows.isEmpty ? null : windows[i].remaining,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Compact remaining-quota tracks for Antigravity ACP sessions (mirrors
/// `ComposerQuotaBars` and Desktop `AntigravityQuotaControl`).
class ComposerAntigravityQuotaBars extends ConsumerWidget {
  const ComposerAntigravityQuotaBars({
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
  Widget build(BuildContext context, WidgetRef ref) {
    final usage = ref.watch(
      antigravityQuotaProvider((
        accountId: accountId,
        loginGeneration: loginGeneration,
      )),
    );
    final eco = ecoColors(context);
    if (usage.hasError) {
      return Icon(Icons.error_outline, size: 20, color: eco.danger);
    }
    final tracks =
        usage.valueOrNull?.quota?.miniTrackRemainings(
          modelId: modelId,
          displayName: modelDisplayName,
        ) ??
        const <double>[];
    return _QuotaTracks(tracks: tracks, loading: usage.isLoading);
  }
}

class ComposerGrokQuotaBars extends ConsumerWidget {
  const ComposerGrokQuotaBars({super.key, required this.threadId});
  final String threadId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final usage = ref.watch(grokQuotaProvider(threadId));
    if (usage.hasError) {
      return Icon(
        Icons.error_outline,
        size: 20,
        color: ecoColors(context).danger,
      );
    }
    return _QuotaTracks(
      tracks: usage.valueOrNull?.quota?.remaining.values.toList() ?? const [],
      loading: usage.isLoading,
    );
  }
}

class _QuotaTracks extends StatelessWidget {
  const _QuotaTracks({required this.tracks, required this.loading});
  final List<double> tracks;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: loading && tracks.isEmpty
          ? context.l10n.codexQuotaLoading
          : tracks.isEmpty
          ? context.l10n.codexQuotaIdle
          : tracks
                .map(
                  (remaining) => context.l10n.codexQuotaRemaining(
                    remaining.toStringAsFixed(1),
                  ),
                )
                .join(' · '),
      child: SizedBox(
        width: 24,
        height: 20,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            for (var i = 0; i < (tracks.isEmpty ? 1 : tracks.length); i++) ...[
              if (i > 0) const SizedBox(height: 3),
              _QuotaMiniTrack(remaining: tracks.isEmpty ? null : tracks[i]),
            ],
          ],
        ),
      ),
    );
  }
}

class _QuotaMiniTrack extends StatelessWidget {
  const _QuotaMiniTrack({required this.remaining});

  final double? remaining;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final value = remaining;
    final color = value == null
        ? eco.textMuted
        : value <= 10
        ? eco.danger
        : value <= 25
        ? eco.statusWarnText
        : eco.success;
    return Container(
      height: 3,
      decoration: BoxDecoration(
        color: value == 0 ? Colors.transparent : color.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(99),
        border: value == 0 ? Border.all(color: color) : null,
      ),
      clipBehavior: Clip.antiAlias,
      alignment: Alignment.centerLeft,
      child: value == null
          ? null
          : FractionallySizedBox(
              widthFactor: (value / 100).clamp(0.0, 1.0),
              heightFactor: 1,
              child: ColoredBox(color: color),
            ),
    );
  }
}
