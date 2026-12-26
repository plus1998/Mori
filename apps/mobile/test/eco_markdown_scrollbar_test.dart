import 'package:eco_mobile/core/theme/eco_theme.dart';
import 'package:eco_mobile/core/widgets/eco_markdown.dart';
import 'package:eco_mobile/core/widgets/streaming_eco_markdown.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('chat table header and body reach the right edge of the card', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildEcoLightTheme(),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: const Scaffold(
          body: SizedBox(
            width: 374,
            child: StreamingEcoMarkdown(
              tailStyle: null,
              text:
                  '后端版本更新\n\n| 检查项目 | 结果 |\n| --- | --- |\n'
                  '| 数据库及配置备份 | ✅ 完成 |\n| 数据库迁移 | ✅ 25/25 |\n\n验证通过。',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final table = find.byType(Table);
    final card = find
        .ancestor(of: table, matching: find.byType(ClipRRect))
        .first;
    final bounds = tester.getRect(card);
    expect(bounds.width, 374 - 2); // One logical pixel per border.
    for (final label in ['结果', '✅ 完成', '✅ 25/25']) {
      final cell = find
          .ancestor(of: find.text(label), matching: find.byType(Padding))
          .first;
      expect(tester.getRect(cell).right, bounds.right);
    }
  });

  testWidgets('short tables fill the viewport and wide tables still scroll', (
    tester,
  ) async {
    for (final wide in [false, true]) {
      final result = wide ? 'completed' * 12 : 'OK';
      await tester.pumpWidget(
        MaterialApp(
          theme: buildEcoLightTheme(),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: SizedBox(
              width: 360,
              child: EcoMarkdown(
                text: '| Item | Result |\n| --- | --- |\n| A | $result |',
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final table = find.byType(Table);
      final viewport = find.ancestor(
        of: table,
        matching: find.byType(SingleChildScrollView),
      );
      final width = tester.getSize(viewport).width;
      final controller = tester
          .widget<SingleChildScrollView>(viewport)
          .controller!;
      if (wide) {
        expect(tester.getSize(table).width, greaterThan(width));
        await tester.drag(viewport, const Offset(-100, 0));
        await tester.pumpAndSettle();
        expect(controller.offset, greaterThan(0));
      } else {
        expect(tester.getSize(table).width, width);
        expect(controller.position.maxScrollExtent, 0);
      }
    }
  });

  for (final platform in [TargetPlatform.iOS, TargetPlatform.android]) {
    for (final padding in [
      EdgeInsets.zero,
      const EdgeInsets.only(top: 44, bottom: 34),
      const EdgeInsets.fromLTRB(44, 0, 44, 21),
    ]) {
      testWidgets('code scrollbar stays below text: $platform, $padding', (
        tester,
      ) async {
        await tester.pumpWidget(
          MaterialApp(
            theme: buildEcoLightTheme().copyWith(platform: platform),
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: Scaffold(
              body: MediaQuery(
                data: MediaQueryData(padding: padding, viewPadding: padding),
                child: const Align(
                  alignment: Alignment.topLeft,
                  child: SizedBox(
                    width: 300,
                    child: EcoMarkdown(
                      text: '''
```text
POST /EXT/auth/feature-user/api/primary/mig/qr/prepare
HTTP 403
response body: empty
```
''',
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        final scrollView = find.byWidgetPredicate(
          (widget) =>
              widget is SingleChildScrollView &&
              widget.scrollDirection == Axis.horizontal,
        );
        expect(scrollView, findsOneWidget);
        final controller = tester
            .widget<SingleChildScrollView>(scrollView)
            .controller!;
        expect(controller.position.maxScrollExtent, greaterThan(0));

        // Inspect the thumb while an actual horizontal drag is in progress.
        final gesture = await tester.startGesture(
          tester.getBottomLeft(scrollView) + const Offset(150, -8),
        );
        await gesture.moveBy(const Offset(-24, 0));
        await tester.pump();
        await gesture.moveBy(const Offset(-90, 0));
        await tester.pump(const Duration(milliseconds: 300));
        expect(controller.offset, greaterThan(0));

        final scrollbar = find
            .byWidgetPredicate((widget) => widget is RawScrollbar)
            .last;
        final paintedScrollbar = find.descendant(
          of: scrollbar,
          matching: find.byWidgetPredicate(
            (widget) =>
                widget is CustomPaint &&
                widget.foregroundPainter is ScrollbarPainter,
          ),
        );
        final painter = tester
            .widget<CustomPaint>(paintedScrollbar)
            .foregroundPainter!;
        final size = tester.getSize(paintedScrollbar);
        final textBottom =
            tester.getBottomLeft(find.byType(SelectableText)).dy -
            tester.getTopLeft(scrollbar).dy;
        expect(
          (Canvas canvas) => painter.paint(canvas, size),
          paints..something((method, arguments) {
            if (method != #drawRRect && method != #drawRect) return false;
            if ((arguments[1] as Paint).color.a == 0) return false;
            final thumb = method == #drawRRect
                ? (arguments.first as RRect).outerRect
                : arguments.first as Rect;
            expect(thumb.top, greaterThan(textBottom));
            expect(
              thumb.bottom,
              inInclusiveRange(size.height - 8, size.height),
            );
            expect(thumb.left, greaterThanOrEqualTo(0));
            expect(thumb.right, lessThanOrEqualTo(size.width));
            return true;
          }),
        );
        await gesture.up();
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      });
    }
  }
}
