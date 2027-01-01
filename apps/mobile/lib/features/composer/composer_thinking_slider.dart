import 'package:flutter/material.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/theme/eco_theme.dart';

class ComposerThinkingSlider extends StatelessWidget {
  const ComposerThinkingSlider({
    super.key,
    required this.options,
    required this.value,
    required this.optionLabel,
    this.statusLabel,
    this.leading,
    this.trailing,
    this.onChanged,
    this.onChangeEnd,
  });

  final List<String> options;
  final String? value;
  final String Function(String) optionLabel;
  final String? statusLabel;
  final Widget? leading;
  final Widget? trailing;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onChangeEnd;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final index = options.indexWhere((option) => option == value);
    final lastIndex = options.length - 1;

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 6, 12, 0),
          child: Row(
            children: [
              if (leading != null || trailing != null)
                SizedBox(width: 48, child: leading),
              Expanded(
                child: Column(
                  children: [
                    Text(
                      context.l10n.composerThinkingEffort,
                      style: TextStyle(fontSize: 11, color: eco.textMuted),
                    ),
                    const SizedBox(height: 1),
                    Text(
                      statusLabel ??
                          (index < 0 ? '—' : optionLabel(options[index])),
                      style: TextStyle(
                        color: onChanged == null
                            ? eco.textMuted
                            : eco.accentText,
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.center,
                    ),
                  ],
                ),
              ),
              if (leading != null || trailing != null)
                SizedBox(width: 48, child: trailing),
            ],
          ),
        ),
        if (options.length > 1)
          Opacity(
            opacity: onChanged == null ? 0.6 : 1,
            child: SliderTheme(
              data: SliderTheme.of(context).copyWith(
                trackHeight: 22,
                trackShape: _EffortSliderTrackShape(
                  tickCount: options.length,
                  inactiveDotColor: eco.textMuted.withValues(alpha: 0.72),
                  activeDotColor: Colors.white.withValues(alpha: 0.78),
                ),
                thumbShape: const RoundSliderThumbShape(
                  enabledThumbRadius: 14,
                  disabledThumbRadius: 14,
                  elevation: 1,
                  pressedElevation: 2,
                ),
                overlayShape: const RoundSliderOverlayShape(overlayRadius: 22),
                activeTrackColor: eco.accent,
                inactiveTrackColor: eco.composerPillBg,
                disabledActiveTrackColor: eco.accent,
                disabledInactiveTrackColor: eco.composerPillBg,
                thumbColor: Colors.white,
                disabledThumbColor: Colors.white,
                overlayColor: eco.accent.withValues(alpha: 0.14),
                activeTickMarkColor: Colors.transparent,
                inactiveTickMarkColor: Colors.transparent,
                disabledActiveTickMarkColor: Colors.transparent,
                disabledInactiveTickMarkColor: Colors.transparent,
              ),
              child: Slider(
                value: index.clamp(0, lastIndex).toDouble(),
                max: lastIndex.toDouble(),
                divisions: lastIndex > 0 ? lastIndex : null,
                semanticFormatterCallback: (position) =>
                    optionLabel(options[position.round()]),
                onChanged: onChanged == null
                    ? null
                    : (position) => onChanged?.call(options[position.round()]),
                onChangeEnd: onChangeEnd == null
                    ? null
                    : (position) =>
                          onChangeEnd?.call(options[position.round()]),
              ),
            ),
          ),
      ],
    );
  }
}

class _EffortSliderTrackShape extends RoundedRectSliderTrackShape {
  const _EffortSliderTrackShape({
    required this.tickCount,
    required this.inactiveDotColor,
    required this.activeDotColor,
  });

  final int tickCount;
  final Color inactiveDotColor;
  final Color activeDotColor;

  @override
  void paint(
    PaintingContext context,
    Offset offset, {
    required RenderBox parentBox,
    required SliderThemeData sliderTheme,
    required Animation<double> enableAnimation,
    required TextDirection textDirection,
    required Offset thumbCenter,
    Offset? secondaryOffset,
    bool isDiscrete = false,
    bool isEnabled = false,
    double additionalActiveTrackHeight = 0,
  }) {
    super.paint(
      context,
      offset,
      parentBox: parentBox,
      sliderTheme: sliderTheme,
      enableAnimation: enableAnimation,
      textDirection: textDirection,
      thumbCenter: thumbCenter,
      secondaryOffset: secondaryOffset,
      isDiscrete: isDiscrete,
      isEnabled: isEnabled,
      additionalActiveTrackHeight: additionalActiveTrackHeight,
    );
    if (tickCount < 2) return;

    final trackRect = getPreferredRect(
      parentBox: parentBox,
      offset: offset,
      sliderTheme: sliderTheme,
      isEnabled: isEnabled,
      isDiscrete: isDiscrete,
    );
    final paint = Paint()..style = PaintingStyle.fill;
    final inset = trackRect.width < 26 ? trackRect.width / 2 : 13.0;
    final dotTrackWidth = trackRect.width - inset * 2;
    for (var index = 0; index < tickCount; index++) {
      final progress = index / (tickCount - 1);
      final x = trackRect.left + inset + dotTrackWidth * progress;
      final active = textDirection == TextDirection.ltr
          ? x <= thumbCenter.dx
          : x >= thumbCenter.dx;
      paint.color = active ? activeDotColor : inactiveDotColor;
      context.canvas.drawCircle(Offset(x, trackRect.center.dy), 2.5, paint);
    }
  }
}
