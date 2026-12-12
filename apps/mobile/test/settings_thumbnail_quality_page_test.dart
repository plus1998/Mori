import 'package:eco_mobile/core/models/image_display_models.dart';
import 'package:eco_mobile/core/providers/image_display_thumbnail_provider.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/features/settings/settings_disclosure_row.dart';
import 'package:eco_mobile/features/settings/settings_thumbnail_quality_page.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('thumbnail quality saves and is restored on launch', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    Widget app() => ProviderScope(
      overrides: [
        imageDisplayThumbnailBootstrapProvider.overrideWithValue(
          readImageDisplayThumbnailQuality(prefs),
        ),
      ],
      child: MaterialApp(
        theme: buildEcoLightTheme(),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('en'),
        home: const SettingsThumbnailQualityPage(),
      ),
    );
    bool selected(String title) => tester
        .widget<SettingsRadioOption>(
          find.ancestor(
            of: find.text(title),
            matching: find.byType(SettingsRadioOption),
          ),
        )
        .selected;

    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(selected('Data saver'), isTrue);
    await tester.tap(find.text('High'));
    await tester.pumpAndSettle();
    expect(selected('High'), isTrue);
    expect(
      readImageDisplayThumbnailQuality(prefs),
      ImageDisplayThumbnailQuality.high,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(selected('High'), isTrue);
  });
}
