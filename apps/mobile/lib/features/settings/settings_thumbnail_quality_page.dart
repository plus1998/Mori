import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/image_display_models.dart';
import '../../core/providers/image_display_thumbnail_provider.dart';
import '../../core/widgets/eco_grouped_list.dart';
import 'settings_disclosure_row.dart';
import 'settings_labels.dart';

class SettingsThumbnailQualityPage extends ConsumerStatefulWidget {
  const SettingsThumbnailQualityPage({super.key});

  @override
  ConsumerState<SettingsThumbnailQualityPage> createState() =>
      _SettingsThumbnailQualityPageState();
}

class _SettingsThumbnailQualityPageState
    extends ConsumerState<SettingsThumbnailQualityPage> {
  bool _saving = false;

  Future<void> _save(ImageDisplayThumbnailQuality quality) async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      await ref
          .read(imageDisplayThumbnailQualityProvider.notifier)
          .setQuality(quality);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(context.l10n.settingsThumbnailQualitySaveFailed),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final selected = ref.watch(imageDisplayThumbnailQualityProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.settingsThumbnailQuality)),
      body: ListView(
        padding: EdgeInsets.only(
          bottom: MediaQuery.paddingOf(context).bottom + 24,
        ),
        children: [
          EcoGroupedSection(
            footer: l10n.settingsThumbnailQualityHint,
            child: Column(
              children: [
                for (final quality in ImageDisplayThumbnailQuality.values) ...[
                  if (quality != ImageDisplayThumbnailQuality.values.first)
                    const EcoGroupedDivider(),
                  SettingsRadioOption(
                    title: thumbnailQualityLabel(quality, l10n),
                    subtitle: l10n.settingsThumbnailQualityMaxEdge(
                      quality.maxEdge,
                    ),
                    selected: selected == quality,
                    enabled: !_saving,
                    onTap: () {
                      if (quality != selected) _save(quality);
                    },
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
