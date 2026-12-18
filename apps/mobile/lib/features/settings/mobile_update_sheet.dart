import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/update/mobile_update_models.dart';
import '../../core/update/mobile_update_provider.dart';
import '../../core/widgets/eco_launch_splash.dart';
import '../../core/widgets/eco_markdown.dart';
import '../../core/widgets/eco_modal_sheet.dart';
import '../../core/widgets/eco_surface_card.dart';
import '../../l10n/generated/app_localizations.dart';

String localizedMobileUpdateError(
  MobileUpdateErrorCode? code,
  AppLocalizations l10n,
) {
  return switch (code) {
    MobileUpdateErrorCode.networkTimeout => l10n.updateErrorTimeout,
    MobileUpdateErrorCode.networkUnavailable => l10n.updateErrorNetwork,
    MobileUpdateErrorCode.invalidFeed => l10n.updateErrorInvalidFeed,
    MobileUpdateErrorCode.unsupportedAbi => l10n.updateErrorUnsupportedAbi,
    MobileUpdateErrorCode.downloadFailed => l10n.updateErrorDownloadFailed,
    MobileUpdateErrorCode.verificationFailed =>
      l10n.updateErrorVerificationFailed,
    MobileUpdateErrorCode.installFailed => l10n.updateErrorInstallFailed,
    MobileUpdateErrorCode.installPermissionDenied => l10n.updatePermissionBody,
    MobileUpdateErrorCode.unsupportedPlatform ||
    MobileUpdateErrorCode.unknown ||
    null => l10n.updateErrorGeneric,
  };
}

var _mobileUpdateSheetOpen = false;

Future<void> showMobileUpdateSheet(BuildContext context) async {
  if (_mobileUpdateSheetOpen) return;
  _mobileUpdateSheetOpen = true;
  try {
    await showEcoModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => const MobileUpdateSheet(),
    );
  } finally {
    _mobileUpdateSheetOpen = false;
  }
}

class MobileUpdateSheet extends ConsumerWidget {
  const MobileUpdateSheet({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(mobileUpdateProvider);
    final plan = state.plan;
    if (plan == null) {
      return const SizedBox.shrink();
    }

    final eco = ecoColors(context);
    final l10n = context.l10n;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final innerCardBg = isDark ? eco.bgElevatedHover : eco.bgMain;
    final secondaryBtnBg = isDark ? eco.bgElevatedHover : eco.composerPillBg;

    final currentVersion = state.installed?.versionName ?? '0.0.0';
    final targetVersion = plan.feed.version;
    final abiShort = shortAbiLabel(plan.abi);
    final usingPatch = plan.hasPatch && !state.usingFullApkFallback;

    final title = switch (state.stage) {
      MobileUpdateStage.downloadingPatch ||
      MobileUpdateStage.patching ||
      MobileUpdateStage.fallingBackToFullApk ||
      MobileUpdateStage.downloadingFullApk ||
      MobileUpdateStage.verifying => l10n.updateSheetTitlePreparing,
      MobileUpdateStage.readyToInstall => l10n.updateSheetTitleReady,
      MobileUpdateStage.permissionRequired => l10n.updateSheetTitlePermission,
      _ => l10n.updateSheetTitleAvailable,
    };

    final packageChipLabel = usingPatch
        ? (state.isWorking
              ? l10n.updateChipPatchAbi(abiShort)
              : l10n.updateChipPatch(formatUpdateBytes(plan.patch!.patchSize)))
        : l10n.updateChipFullApk(
            abiShort,
            formatUpdateBytes(plan.apkAsset.apkSize),
          );

    final releaseNotes = plan.feed.releaseNotes.trim().isEmpty
        ? l10n.updateNotesEmpty
        : plan.feed.releaseNotes.trim();

    return SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          10,
          20,
          16 + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 36,
                height: 4,
                decoration: BoxDecoration(
                  color: eco.textMuted.withValues(alpha: 0.35),
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 18),
            Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                _MoriUpdateIcon(borderColor: eco.borderSubtle),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleLarge?.copyWith(
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.3,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          _UpdatePill(
                            label: 'v$currentVersion → v$targetVersion',
                            backgroundColor: eco.accentSoft,
                            foregroundColor: eco.accentText,
                          ),
                          _UpdatePill(
                            label: packageChipLabel,
                            backgroundColor: usingPatch
                                ? eco.statusAllowBg
                                : eco.composerPillBg,
                            foregroundColor: usingPatch
                                ? eco.statusAllowText
                                : eco.composerPillText,
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            EcoSurfaceCard(
              borderColor: eco.cardSurfaceBorder,
              backgroundColor: innerCardBg,
              borderRadius: const BorderRadius.all(Radius.circular(14)),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      l10n.updateNotesTitle,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        color: eco.textPrimary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 8),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 210),
                      child: SingleChildScrollView(
                        child: EcoMarkdown(
                          text: releaseNotes,
                          compact: true,
                          selectable: false,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),
            _buildBottomSection(
              context: context,
              ref: ref,
              state: state,
              plan: plan,
              innerCardBg: innerCardBg,
              secondaryBtnBg: secondaryBtnBg,
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildBottomSection({
    required BuildContext context,
    required WidgetRef ref,
    required MobileUpdateState state,
    required MobileUpdatePlan plan,
    required Color innerCardBg,
    required Color secondaryBtnBg,
  }) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final notifier = ref.read(mobileUpdateProvider.notifier);

    if (state.isWorking) {
      final fraction = state.progressFraction;
      final percentText = fraction == null
          ? null
          : '${(fraction * 100).round().clamp(0, 100)}%';
      final stageLabel = switch (state.stage) {
        MobileUpdateStage.downloadingPatch => l10n.updateStageDownloadingPatch,
        MobileUpdateStage.patching => l10n.updateStagePatching,
        MobileUpdateStage.fallingBackToFullApk =>
          l10n.updateStageFallbackFull,
        MobileUpdateStage.downloadingFullApk =>
          l10n.updateStageDownloadingFull,
        MobileUpdateStage.verifying => l10n.updateStageVerifying,
        _ => l10n.updateStageDownloadingFull,
      };
      final sizeLabel = state.totalBytes > 0 && fraction != null
          ? '${formatUpdateBytes(state.receivedBytes)} / ${formatUpdateBytes(state.totalBytes)}'
          : null;

      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          EcoSurfaceCard(
            borderColor: eco.cardSurfaceBorder,
            backgroundColor: innerCardBg,
            borderRadius: const BorderRadius.all(Radius.circular(14)),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          stageLabel,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                color: eco.textPrimary,
                                fontWeight: FontWeight.w500,
                              ),
                        ),
                      ),
                      if (percentText != null) ...[
                        const SizedBox(width: 8),
                        Text(
                          percentText,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                color: eco.accentText,
                                fontWeight: FontWeight.w600,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 10),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(
                      value: fraction,
                      minHeight: 6,
                      backgroundColor: eco.borderSubtle,
                      valueColor: AlwaysStoppedAnimation<Color>(eco.accent),
                    ),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      if (sizeLabel != null)
                        Text(
                          sizeLabel,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(
                                color: eco.textMuted,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      const Spacer(),
                      Flexible(
                        child: Text(
                          l10n.updateProgressFooter,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.end,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(color: eco.textMuted),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: _SecondaryActionButton(
                  label: l10n.updateActionBackground,
                  backgroundColor: secondaryBtnBg,
                  foregroundColor: eco.textPrimary,
                  onPressed: () => Navigator.of(context).pop(),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _SecondaryActionButton(
                  label: l10n.updateActionCancel,
                  backgroundColor: secondaryBtnBg,
                  foregroundColor: eco.danger,
                  onPressed: notifier.cancelDownload,
                ),
              ),
            ],
          ),
        ],
      );
    }

    if (state.stage == MobileUpdateStage.permissionRequired) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          EcoSurfaceCard(
            borderColor: eco.statusWarnBorder,
            backgroundColor: eco.statusWarnBg,
            borderRadius: const BorderRadius.all(Radius.circular(14)),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Icon(
                      EcoIcons.info,
                      size: 18,
                      color: eco.statusWarnText,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      l10n.updatePermissionBody,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: eco.statusWarnText,
                        height: 1.4,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                flex: 4,
                child: _SecondaryActionButton(
                  label: l10n.updateActionLater,
                  backgroundColor: secondaryBtnBg,
                  foregroundColor: eco.textPrimary,
                  onPressed: () {
                    unawaited(notifier.dismissCurrentUpdate());
                    Navigator.of(context).pop();
                  },
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                flex: 7,
                child: FilledButton(
                  onPressed: () =>
                      unawaited(notifier.openInstallPermissionSettings()),
                  child: Text(l10n.updateActionOpenSettings),
                ),
              ),
            ],
          ),
        ],
      );
    }

    if (state.isReadyToInstall) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          EcoSurfaceCard(
            borderColor: eco.statusAllowBorder,
            backgroundColor: eco.statusAllowBg,
            borderRadius: const BorderRadius.all(Radius.circular(14)),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 11, 14, 11),
              child: Row(
                children: [
                  Icon(
                    EcoIcons.checkCircle,
                    size: 18,
                    color: eco.statusAllowText,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      l10n.updateReadyBanner,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: eco.statusAllowText,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                flex: 4,
                child: _SecondaryActionButton(
                  label: l10n.updateActionLater,
                  backgroundColor: secondaryBtnBg,
                  foregroundColor: eco.textPrimary,
                  onPressed: () {
                    unawaited(notifier.dismissCurrentUpdate());
                    Navigator.of(context).pop();
                  },
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                flex: 7,
                child: FilledButton(
                  onPressed: () => unawaited(notifier.installReadyApk()),
                  child: Text(l10n.updateActionInstallNow),
                ),
              ),
            ],
          ),
        ],
      );
    }

    final downloadSizeText = formatUpdateBytes(plan.preferredDownloadBytes);
    final isRetry = state.stage == MobileUpdateStage.error;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (isRetry && state.errorCode != null) ...[
          EcoSurfaceCard(
            borderColor: eco.statusDenyBorder,
            backgroundColor: eco.statusDenyBg,
            borderRadius: const BorderRadius.all(Radius.circular(12)),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Icon(
                      EcoIcons.error,
                      size: 16,
                      color: eco.statusDenyText,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      localizedMobileUpdateError(state.errorCode, l10n),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: eco.statusDenyText,
                        height: 1.35,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        Row(
          children: [
            Expanded(
              flex: 4,
              child: _SecondaryActionButton(
                label: l10n.updateActionLater,
                backgroundColor: secondaryBtnBg,
                foregroundColor: eco.textPrimary,
                onPressed: () {
                  unawaited(notifier.dismissCurrentUpdate());
                  Navigator.of(context).pop();
                },
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              flex: 7,
              child: FilledButton(
                onPressed: () => unawaited(notifier.startUpdate()),
                child: Text(
                  isRetry
                      ? l10n.updateActionRetry(downloadSizeText)
                      : l10n.updateActionUpdateNow(downloadSizeText),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _MoriUpdateIcon extends StatelessWidget {
  const _MoriUpdateIcon({required this.borderColor});

  final Color borderColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 48,
      height: 48,
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(
        color: ecoLaunchSplashBackground,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: borderColor.withValues(alpha: 0.45),
          width: 0.5,
        ),
      ),
      child: Image.asset(
        'assets/splash-icon.png',
        fit: BoxFit.contain,
        filterQuality: FilterQuality.high,
        excludeFromSemantics: true,
      ),
    );
  }
}

class _UpdatePill extends StatelessWidget {
  const _UpdatePill({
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
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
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
          fontSize: 12,
          fontWeight: FontWeight.w600,
          letterSpacing: -0.1,
        ),
      ),
    );
  }
}

class _SecondaryActionButton extends StatelessWidget {
  const _SecondaryActionButton({
    required this.label,
    required this.backgroundColor,
    required this.foregroundColor,
    required this.onPressed,
  });

  final String label;
  final Color backgroundColor;
  final Color foregroundColor;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: onPressed,
      style: FilledButton.styleFrom(
        backgroundColor: backgroundColor,
        foregroundColor: foregroundColor,
        elevation: 0,
        shadowColor: Colors.transparent,
      ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );
  }
}
