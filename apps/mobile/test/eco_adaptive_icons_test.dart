import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:eco_mobile/core/theme/eco_adaptive_icons.dart';
import 'package:eco_mobile/core/theme/eco_icons.dart';

void main() {
  test('maps the plan menu icon to an SF Symbol', () {
    expect(ecoIconSfSymbol(EcoIcons.planApproval), 'checklist');
  });

  test('maps the notifications icon to an SF Symbol', () {
    expect(ecoIconSfSymbol(EcoIcons.notifications), 'bell');
  });

  test('maps the refresh icon to an SF Symbol', () {
    expect(ecoIconSfSymbol(EcoIcons.refresh), 'arrow.clockwise');
  });

  test('maps live activity stop and subagents menu icons to SF Symbols', () {
    expect(ecoIconSfSymbol(Icons.stop_circle_outlined), 'stop.circle');
    expect(ecoIconSfSymbol(Icons.sensors), 'dot.radiowaves.left.and.right');
    expect(ecoIconSfSymbol(EcoIcons.subagents), 'person.2');
  });

  testWidgets('quota pool icon rasterizes from the bundled Lucide font', (
    tester,
  ) async {
    const name = 'packages/lucide_icons_flutter/Lucide';
    await tester.runAsync(() async {
      final loader = FontLoader(name)
        ..addFont(
          rootBundle.load('packages/lucide_icons_flutter/assets/lucide.ttf'),
        );
      await loader.load();
    });
    final boundaryKey = GlobalKey();
    Future<List<int>> pixels(IconData icon) async {
      await tester.pumpWidget(
        Directionality(
          textDirection: TextDirection.ltr,
          child: Center(
            child: RepaintBoundary(
              key: boundaryKey,
              child: ColoredBox(
                color: Colors.white,
                child: SizedBox.square(
                  dimension: 48,
                  child: Center(
                    child: Icon(icon, color: Colors.black, size: 28),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      final boundary =
          boundaryKey.currentContext!.findRenderObject()!
              as RenderRepaintBoundary;
      final result = await tester.runAsync(() async {
        final image = await boundary.toImage(pixelRatio: 1);
        try {
          final bytes = (await image.toByteData(
            format: ui.ImageByteFormat.rawRgba,
          ))!;
          return bytes.buffer.asUint8List().toList();
        } finally {
          image.dispose();
        }
      });
      return result!;
    }

    final glyph = await pixels(EcoIcons.quotaPool);
    // Ensure the visible registered gauge is neither blank nor a missing-glyph
    // placeholder from a bundled font that lacks the requested codepoint.
    var visiblePixels = 0;
    for (var i = 0; i < glyph.length; i += 4) {
      if (glyph[i] < 210) visiblePixels++;
    }
    expect(visiblePixels, greaterThan(40));
    const missing = IconData(
      0xf0000,
      fontFamily: 'Lucide',
      fontPackage: 'lucide_icons_flutter',
    );
    expect(glyph, isNot(await pixels(missing)));
  });
}
