import 'dart:convert';

import 'package:eco_mobile/core/models/thread_runtime_config.dart';
import 'package:eco_mobile/core/platform/image_clipboard.dart';
import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/core/utils/prompt_image_attachment.dart';
import 'package:eco_mobile/features/composer/session_composer.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    testWidgets('paste an image into an empty composer on $platform', (
      tester,
    ) async {
      debugDefaultTargetPlatformOverride = platform;
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      final messenger = tester.binding.defaultBinaryMessenger;
      var reads = 0;
      var hasImage = true;
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.hasStrings') return {'value': !hasImage};
        if (call.method == 'Clipboard.getData') return {'text': 'hello'};
        return null;
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
      );
      messenger.setMockMethodCallHandler(ImageClipboard.channel, (call) async {
        if (call.method == 'hasImage') return hasImage;
        expect(call.method, 'readImage');
        expect(call.arguments['maxBytes'], kPromptImageUploadMaxBytes);
        reads++;
        if (reads == 2) throw PlatformException(code: 'too_large');
        return base64Decode(png);
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(ImageClipboard.channel, null),
      );
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      final results = <PromptImagePickResult>[];
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            desktopRpcProvider.overrideWithValue(null),
            modelSettingsProvider.overrideWith((ref) async => null),
            asrStatusProvider.overrideWith((ref) async => null),
          ],
          child: MaterialApp(
            theme: buildEcoLightTheme(),
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: Scaffold(
              body: SessionComposer(
                controller: controller,
                attachments: const [],
                runtimeConfig: buildDefaultRuntimeConfig(),
                threadId: 'thr_1',
                isRunning: false,
                hasActivity: true,
                onPickImage: () async => false,
                onPasteImage: results.add,
                onRemoveAttachment: (_) {},
                onSend: () {},
                onStop: () {},
                onRuntimeConfigChanged: (_) {},
              ),
            ),
          ),
        ),
      );
      await tester.longPress(find.byType(TextField));
      await tester.pumpAndSettle();
      expect(reads, 0);
      await tester.tap(find.text('Paste'));
      await tester.pumpAndSettle();
      expect(reads, 1);
      expect(results.single.attachment?.data, png);
      expect(results.single.attachment?.mediaType, 'image/png');
      expect(controller.text, isEmpty);
      await tester.longPress(find.byType(TextField));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Paste'));
      await tester.pumpAndSettle();
      expect(results.last.failure, PromptImagePickFailure.tooLarge);

      hasImage = false;
      await tester.longPress(find.byType(TextField));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Paste'));
      await tester.pumpAndSettle();
      expect(controller.text, 'hello');
      expect(reads, 2);
      await tester.enterText(find.byType(TextField), 'draft');
      tester
          .widget<TextField>(find.byType(TextField))
          .contentInsertionConfiguration!
          .onContentInserted(
            KeyboardInsertedContent(
              mimeType: 'image/png',
              uri: 'content://image',
              data: base64Decode(png),
            ),
          );
      expect(results.last.attachment?.data, png);
      expect(results.length, 3);
      expect(controller.text, 'draft');
      debugDefaultTargetPlatformOverride = null;
    });
  }
}
