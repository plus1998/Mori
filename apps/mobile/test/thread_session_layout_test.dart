import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:eco_mobile/features/composer/composer_dock_shell.dart';
import 'package:eco_mobile/features/threads/thread_session_layout.dart';

void main() {
  testWidgets(
    'new thread prompt clears the changes pill as keyboard and input grow',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(402, 874);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetViewInsets);
      const prompt = '我们应该在 Mori 中构建什么？';
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            extendBodyBehindAppBar: true,
            appBar: AppBar(),
            resizeToAvoidBottomInset: false,
            body: const ThreadSessionLandingLayout(
              prompt: prompt,
              composer: ComposerKeyboardInset(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SizedBox(height: 48, child: Text('12 个文件已更改')),
                    TextField(maxLines: null),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      final hero = find.text(prompt);
      final pill = find.text('12 个文件已更改');
      final input = find.byType(TextField);
      final initial = tester.getCenter(hero).dy;
      for (final height in [180.0, 358.0, 400.0, 0.0]) {
        tester.view.viewInsets = FakeViewPadding(bottom: height);
        await tester.pump();
        expect(tester.getCenter(hero).dy, closeTo(initial - height / 2, 1));
        expect(
          tester.getBottomLeft(hero).dy,
          lessThan(tester.getTopLeft(pill).dy),
        );
        expect(tester.getBottomLeft(input).dy, 874 - height);
        if (height == 358) {
          final before = tester.getCenter(hero).dy;
          await tester.enterText(input, '第一行\n第二行\n第三行');
          await tester.pump();
          expect(tester.getCenter(hero).dy, lessThan(before));
          expect(
            tester.getBottomLeft(hero).dy,
            lessThan(tester.getTopLeft(pill).dy),
          );
          await tester.enterText(input, '');
          await tester.pump();
        }
      }
    },
  );

  testWidgets('composer follows keyboard height on every frame', (
    tester,
  ) async {
    addTearDown(tester.view.resetViewInsets);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          resizeToAvoidBottomInset: false,
          body: ThreadSessionConversationLayout(
            feedBuilder: (_, _, _) => const SizedBox.expand(),
            composer: const ComposerKeyboardInset(child: TextField()),
          ),
        ),
      ),
    );
    final input = find.byType(TextField);
    final bottom = tester.getBottomLeft(input).dy;
    for (final height in [120.0, 320.0, 360.0, 180.0, 0.0]) {
      tester.view.viewInsets = FakeViewPadding(
        bottom: height * tester.view.devicePixelRatio,
      );
      await tester.pump(const Duration(milliseconds: 16));
      expect(tester.getBottomLeft(input).dy, bottom - height);
    }
  });

  testWidgets(
    'sync notices and banners preserve focus, selection and IME composition',
    (tester) async {
      Future<void> layout({bool notice = false, bool banner = false}) async {
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: ThreadSessionConversationLayout(
                feedBuilder: (_, _, _) => const SizedBox.expand(),
                topBanner: banner ? const Text('agents') : null,
                floatingComposer: notice ? const Text('reconnecting') : null,
                composer: const TextField(),
              ),
            ),
          ),
        );
        await tester.pump();
      }

      await layout();
      final input = find.byType(EditableText);
      await tester.showKeyboard(input);
      final original = tester.state<EditableTextState>(input);
      const editing = TextEditingValue(
        text: '还在 shuru',
        selection: TextSelection.collapsed(offset: 8),
        composing: TextRange(start: 3, end: 8),
      );
      tester.testTextInput.updateEditingValue(editing);
      await tester.pump();
      for (final flags in [
        (true, false),
        (true, true),
        (false, true),
        (false, false),
      ]) {
        await layout(notice: flags.$1, banner: flags.$2);
        expect(tester.state<EditableTextState>(input), same(original));
        expect(original.widget.focusNode.hasFocus, isTrue);
        expect(original.widget.controller.value, editing);
        expect(tester.testTextInput.isVisible, isTrue);
      }
    },
  );

  testWidgets('floating composer height offsets feed controls', (tester) async {
    double? feedBottomInset;
    double? controlsBottomInset;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ThreadSessionConversationLayout(
            feedBuilder: (context, feedInset, controlsInset) {
              feedBottomInset = feedInset;
              controlsBottomInset = controlsInset;
              return const SizedBox.expand();
            },
            composer: const SizedBox(height: 80),
            floatingComposer: const SizedBox(height: 40),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(feedBottomInset, 80 + 40 + threadSessionComposerGap);
    expect(controlsBottomInset, 120);
  });

  testWidgets('foreground covers the full conversation viewport', (
    tester,
  ) async {
    const layoutKey = Key('layout');
    const foregroundKey = Key('foreground');

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ThreadSessionConversationLayout(
            key: layoutKey,
            feedBuilder: (context, feedBottomInset, controlsBottomInset) {
              return const SizedBox.expand();
            },
            composer: const SizedBox(height: 80),
            floatingComposer: const SizedBox(height: 40),
            foreground: const ColoredBox(
              key: foregroundKey,
              color: Colors.transparent,
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(
      tester.getSize(find.byKey(foregroundKey)),
      tester.getSize(find.byKey(layoutKey)),
    );
  });
}
