import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/update/mobile_update_models.dart';
import '../../core/update/mobile_update_provider.dart';
import '../../core/widgets/eco_grouped_list.dart';
import 'mobile_update_sheet.dart';
import 'settings_disclosure_row.dart';

class MobileUpdateSettingsSection extends ConsumerWidget {
  const MobileUpdateSettingsSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final updateState = ref.watch(mobileUpdateProvider);
    if (!updateState.supported) {
      return const SizedBox.shrink();
    }

    final eco = ecoColors(context);
    final l10n = context.l10n;
    final currentVersion = updateState.installed?.formattedVersion ?? '—';

    return EcoGroupedSection(
      label: l10n.settingsAboutAndUpdates,
      topSpacing: 28,
      child: Column(
        children: [
          SettingsDisclosureRow(
            leading: _SettingsLeadingBadge(
              icon: EcoIcons.appUpdate,
              backgroundColor: eco.accentSoft,
              foregroundColor: eco.accent,
            ),
            title: l10n.settingsCheckForUpdates,
            trailing: _buildCheckTrailing(context, updateState),
            onTap: () => _handleCheckTap(context, ref),
          ),
          const EcoGroupedDivider(indent: 56),
          SettingsDisclosureRow(
            leading: _SettingsLeadingBadge(
              icon: EcoIcons.info,
              backgroundColor: eco.composerPillBg,
              foregroundColor: eco.textSecondary,
            ),
            title: l10n.settingsCurrentVersion,
            value: currentVersion,
            showChevron: false,
          ),
        ],
      ),
    );
  }

  Widget? _buildCheckTrailing(BuildContext context, MobileUpdateState state) {
    final eco = ecoColors(context);
    final l10n = context.l10n;

    if (state.isChecking) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: 14,
            height: 14,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              valueColor: AlwaysStoppedAnimation<Color>(eco.textMuted),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            l10n.updateStatusChecking,
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(color: eco.textMuted, fontSize: 14),
          ),
        ],
      );
    }

    if (state.isWorking) {
      final fraction = state.progressFraction;
      final label = fraction != null
          ? l10n.updateStatusDownloading((fraction * 100).round().clamp(0, 100))
          : l10n.updateStatusPatching;
      return _TrailingStatusPill(
        label: label,
        backgroundColor: eco.accentSoft,
        foregroundColor: eco.accentText,
      );
    }

    if (state.isReadyToInstall ||
        state.stage == MobileUpdateStage.permissionRequired) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 7,
            height: 7,
            decoration: BoxDecoration(
              color: eco.success,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 6),
          _TrailingStatusPill(
            label: l10n.updateStatusReady,
            backgroundColor: eco.statusAllowBg,
            foregroundColor: eco.statusAllowText,
          ),
        ],
      );
    }

    final plan = state.plan;
    if (plan != null) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 7,
            height: 7,
            decoration: BoxDecoration(
              color: eco.danger,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 6),
          _TrailingStatusPill(
            label: l10n.updateBadgeFound(plan.feed.version),
            backgroundColor: eco.accentSoft,
            foregroundColor: eco.accentText,
          ),
        ],
      );
    }

    if (state.stage == MobileUpdateStage.upToDate) {
      return Text(
        l10n.updateStatusUpToDate,
        style: Theme.of(
          context,
        ).textTheme.bodyMedium?.copyWith(color: eco.textMuted, fontSize: 15),
      );
    }

    return null;
  }

  Future<void> _handleCheckTap(BuildContext context, WidgetRef ref) async {
    final current = ref.read(mobileUpdateProvider);
    if (current.plan != null) {
      await showMobileUpdateSheet(context);
      return;
    }

    final next = await ref
        .read(mobileUpdateProvider.notifier)
        .checkForUpdates(silent: false);
    if (!context.mounted) return;

    final l10n = context.l10n;
    if (next.plan != null) {
      await showMobileUpdateSheet(context);
      return;
    }
    if (next.stage == MobileUpdateStage.upToDate) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(l10n.updateSnackUpToDate)));
      return;
    }
    if (next.stage == MobileUpdateStage.error) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(localizedMobileUpdateError(next.errorCode, l10n)),
          ),
        );
    }
  }
}

class _SettingsLeadingBadge extends StatelessWidget {
  const _SettingsLeadingBadge({
    required this.icon,
    required this.backgroundColor,
    required this.foregroundColor,
  });

  final IconData icon;
  final Color backgroundColor;
  final Color foregroundColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 28,
      height: 28,
      decoration: BoxDecoration(
        color: backgroundColor,
        borderRadius: BorderRadius.circular(8),
      ),
      alignment: Alignment.center,
      child: Icon(icon, size: 16, color: foregroundColor),
    );
  }
}

class _TrailingStatusPill extends StatelessWidget {
  const _TrailingStatusPill({
    required this.label,
    required this.backgroundColor,
    required this.foregroundColor,
  });

  final String label;
  final Color backgroundColor;
  final Color foregroundColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: backgroundColor,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: foregroundColor,
          fontSize: 13,
          fontWeight: FontWeight.w600,
          letterSpacing: -0.1,
        ),
      ),
    );
  }
}
