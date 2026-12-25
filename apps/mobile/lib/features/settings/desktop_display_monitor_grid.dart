import 'package:flutter/material.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/display_control_models.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/eco_grouped_list.dart';

class DesktopDisplayMonitorGrid extends StatelessWidget {
  const DesktopDisplayMonitorGrid({
    super.key,
    required this.state,
    required this.busy,
    required this.onTogglePower,
  });

  final DesktopDisplayState state;
  final bool busy;
  final void Function(String displayKey, bool enabled) onTogglePower;

  @override
  Widget build(BuildContext context) {
    if (state.displays.isEmpty) return const SizedBox.shrink();
    final l = context.l10n;
    final onlineCount =
        state.displays.where((d) => d.status != 'disabled').length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        EcoGroupedSectionHeader(label: l.desktopConnectedDisplays),
        Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: ecoGroupedHorizontalInset,
          ),
          child: GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 2,
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              mainAxisExtent: 126,
            ),
            itemCount: state.displays.length,
            itemBuilder: (context, index) => _DesktopDisplayMonitorCard(
              key: ValueKey(
                'display-monitor-card-${state.displays[index].key.isNotEmpty ? state.displays[index].key : index}',
              ),
              display: state.displays[index],
              index: index,
              state: state,
              busy: busy,
              onlineCount: onlineCount,
              onTogglePower: onTogglePower,
            ),
          ),
        ),
      ],
    );
  }
}

class _DesktopDisplayMonitorCard extends StatelessWidget {
  const _DesktopDisplayMonitorCard({
    super.key,
    required this.display,
    required this.index,
    required this.state,
    required this.busy,
    required this.onlineCount,
    required this.onTogglePower,
  });

  final DesktopDisplayMonitor display;
  final int index;
  final DesktopDisplayState state;
  final bool busy;
  final int onlineCount;
  final void Function(String displayKey, bool enabled) onTogglePower;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final visualStatus =
        (display.status == 'ready' && state.dimmed) ? 'dimmed' : display.status;
    final isDisabled = display.status == 'disabled';
    final isLastOnline = !isDisabled && onlineCount <= 1;
    final displayName = display.name.isNotEmpty
        ? display.name
        : (display.internal
              ? l.desktopInternalDisplay(index + 1)
              : l.desktopExternalDisplay(index + 1));
    final statusLabel =
        display.error ??
        switch (visualStatus) {
          'dimmed' => l.desktopScreenDimmed,
          'ready' => l.desktopScreenNotDimmed,
          'disabled' => l.desktopDisplayDisabled,
          'restorePending' => l.desktopDisplayRestorePending,
          _ => l.desktopDisplayUnsupported,
        };
    final showPowerButton =
        state.powerControlAvailable && display.key.isNotEmpty;

    final (Color bg, Color border) = switch (visualStatus) {
      'dimmed' => (
        Color.lerp(eco.cardSurface, const Color(0xFF7C3AED), isDark ? 0.14 : 0.08)!,
        Color(0xFF7C3AED).withValues(alpha: 0.45),
      ),
      'disabled' => (eco.cardSurface, eco.borderSubtle),
      'restorePending' => (
        eco.cardSurface,
        Color(0xFFD97706).withValues(alpha: 0.45),
      ),
      _ => (eco.cardSurface, eco.borderSubtle),
    };

    final screenBorder = switch (visualStatus) {
      'dimmed' => Color(0xFF7C3AED).withValues(alpha: 0.6),
      'disabled' => eco.textMuted.withValues(alpha: 0.4),
      'restorePending' => Color(0xFFD97706).withValues(alpha: 0.6),
      _ => eco.borderStrong,
    };
    final Decoration screenDecoration = switch (visualStatus) {
      'ready' => BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            eco.accent.withValues(alpha: 0.15),
            eco.accent.withValues(alpha: 0.05),
            eco.bgMain,
          ],
        ),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: screenBorder, width: 1.5),
      ),
      'dimmed' => BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF1F2230), Color(0xFF13151D)],
        ),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: screenBorder, width: 1.5),
      ),
      'disabled' => BoxDecoration(
        color: const Color(0xFF101218),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: screenBorder, width: 1.5),
      ),
      _ => BoxDecoration(
        color: eco.bgElevated,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: screenBorder, width: 1.5),
      ),
    };
    final isDarkScreen = visualStatus == 'dimmed' || isDisabled;
    final dotColor = switch (visualStatus) {
      'ready' => eco.success,
      'dimmed' => const Color(0xFFA78BFA),
      'restorePending' => const Color(0xFFF59E0B),
      _ => eco.textMuted,
    };
    final badge = switch (visualStatus) {
      'disabled' => Icon(
        Icons.power_off_rounded,
        size: 13,
        color: Colors.white.withValues(alpha: 0.6),
      ),
      'unsupported' => Icon(
        Icons.block_rounded,
        size: 13,
        color: eco.textMuted,
      ),
      'restorePending' => const Icon(
        Icons.refresh_rounded,
        size: 13,
        color: Color(0xFFD97706),
      ),
      _ when display.method == 'backlight' => Icon(
        Icons.wb_sunny_rounded,
        size: 13,
        color: isDarkScreen
            ? const Color(0xFFFCD34D)
            : const Color(0xFFF59E0B),
      ),
      _ when display.method == 'software' => Icon(
        Icons.contrast_rounded,
        size: 13,
        color: isDarkScreen
            ? const Color(0xFFC4B5FD)
            : const Color(0xFF7C3AED),
      ),
      _ => null,
    };

    return AnimatedOpacity(
      opacity: isDisabled ? 0.78 : (visualStatus == 'unsupported' ? 0.68 : 1.0),
      duration: const Duration(milliseconds: 200),
      child: Tooltip(
        message: '$displayName\n$statusLabel',
        child: Container(
          padding: const EdgeInsets.fromLTRB(10, 12, 10, 8),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: border),
          ),
          child: Column(
            children: [
              Container(
                width: 78,
                height: 46,
                decoration: screenDecoration,
                child: Stack(
                  children: [
                    Positioned(
                      left: 6,
                      top: 4,
                      child: Text(
                        '${index + 1}',
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w600,
                          fontFeatures: const [FontFeature.tabularFigures()],
                          color: isDarkScreen
                              ? Colors.white.withValues(alpha: 0.7)
                              : eco.textSecondary,
                        ),
                      ),
                    ),
                    Positioned(
                      right: 6,
                      top: 6,
                      child: Container(
                        width: 6,
                        height: 6,
                        decoration: BoxDecoration(
                          color: dotColor,
                          shape: BoxShape.circle,
                        ),
                      ),
                    ),
                    if (badge != null)
                      Positioned(right: 5, bottom: 4, child: badge),
                  ],
                ),
              ),
              if (display.internal)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Container(
                    width: 88,
                    height: 4,
                    decoration: BoxDecoration(
                      color: eco.textSecondary.withValues(alpha: 0.34),
                      borderRadius: const BorderRadius.vertical(
                        bottom: Radius.circular(3),
                      ),
                    ),
                  ),
                )
              else ...[
                Container(
                  width: 10,
                  height: 5,
                  color: eco.textSecondary.withValues(alpha: 0.34),
                ),
                Container(
                  width: 32,
                  height: 3,
                  decoration: BoxDecoration(
                    color: eco.textSecondary.withValues(alpha: 0.34),
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ],
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      displayName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: showPowerButton
                          ? TextAlign.start
                          : TextAlign.center,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: eco.textPrimary,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                  if (showPowerButton) ...[
                    const SizedBox(width: 4),
                    DecoratedBox(
                      decoration: BoxDecoration(
                        color: eco.bgElevated,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: eco.borderSubtle),
                      ),
                      child: SizedBox(
                        width: 28,
                        height: 28,
                        child: IconButton(
                        constraints: const BoxConstraints.tightFor(
                          width: 28,
                          height: 28,
                        ),
                        padding: EdgeInsets.zero,
                        iconSize: 16,
                        icon: Icon(
                          isDisabled
                              ? Icons.power_settings_new
                              : Icons.power_settings_new_outlined,
                          color: isDisabled
                              ? eco.accent
                              : (isLastOnline
                                    ? eco.textMuted.withValues(alpha: 0.45)
                                    : eco.textSecondary),
                        ),
                        tooltip: isDisabled
                            ? l.desktopDisplayTurnOn
                            : (isLastOnline
                                  ? l.desktopDisplayKeepOne
                                  : l.desktopDisplayTurnOff),
                        onPressed: (busy || isLastOnline)
                            ? null
                            : () => onTogglePower(display.key, isDisabled),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
