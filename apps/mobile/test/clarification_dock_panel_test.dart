import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/features/approvals/approval_sheets.dart';
import 'package:eco_mobile/features/composer/composer_dock_shell.dart';
import 'package:eco_mobile/features/threads/thread_session_layout.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('free-form answers work without options and survive paging', (
    tester,
  ) async {
    List<List<String>>? submitted;
    await tester.pumpWidget(
      _LocalizedTestApp(
        conversationDock: true,
        child: ClarificationDockPanel(
          request: const ClarificationRequest(
            toolUseId: 'text-only',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Describe the issue',
                options: [],
              ),
              ClarificationQuestion(
                question: 'Pick a scope',
                options: [ClarificationQuestionOption(label: 'Mobile')],
              ),
            ],
          ),
          busy: false,
          onSubmit: (answers, {customInputIndices}) async =>
              submitted = answers,
          onDismiss: () async {},
        ),
      ),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.text('Other (write an answer)'), findsNothing);
    expect(tester.widget<TextField>(find.byType(TextField)).autofocus, isFalse);
    expect(tester.testTextInput.isVisible, isFalse);
    await tester.enterText(find.byType(TextField), '  无法输入回答  ');
    await tester.pump();
    await tester.tap(find.text('Confirm'));
    await tester.pump();
    await tester.tap(find.byTooltip('Previous question'));
    await tester.pump();
    expect(find.text('  无法输入回答  '), findsOneWidget);
    await tester.tap(find.byTooltip('Next question'));
    await tester.pump();
    await tester.tap(find.text('Mobile'));
    await tester.pump();
    await tester.tap(find.text('Submit'));
    await tester.pump();
    expect(submitted, [
      ['无法输入回答'],
      ['Mobile'],
    ]);
  });

  testWidgets('keyboard keeps submit and close reachable in the real dock', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(360, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    tester.view.viewInsets = const FakeViewPadding(bottom: 280);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var dismissed = false;
    List<List<String>>? submitted;
    await tester.pumpWidget(
      _LocalizedTestApp(
        conversationDock: true,
        child: ClarificationDockPanel(
          request: const ClarificationRequest(
            toolUseId: 'keyboard',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Describe the issue in detail',
                options: [],
                preserveCustomText: true,
              ),
            ],
          ),
          busy: false,
          onSubmit: (answers, {customInputIndices}) async =>
              submitted = answers,
          onDismiss: () async => dismissed = true,
        ),
      ),
    );
    await tester.pump();
    await tester.enterText(find.byType(TextField), '  keep whitespace\n');
    await tester.pump();
    final submit = find.text('Submit');
    final close = find.byTooltip('Close');
    expect(tester.getBottomRight(submit).dy, lessThanOrEqualTo(360));
    expect(tester.getTopLeft(close).dy, greaterThanOrEqualTo(0));
    await tester.tap(submit);
    await tester.pump();
    expect(submitted, [
      ['  keep whitespace\n'],
    ]);
    await tester.tap(close);
    await tester.pump();
    expect(dismissed, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('custom option accepts text but never submits its UI label', (
    tester,
  ) async {
    List<List<String>>? submitted;
    List<int>? submittedCustomIndices;
    await tester.pumpWidget(
      _LocalizedTestApp(
        conversationDock: true,
        child: ClarificationDockPanel(
          request: const ClarificationRequest(
            toolUseId: 'custom',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Choose one',
                options: [ClarificationQuestionOption(label: 'First option')],
              ),
            ],
          ),
          busy: false,
          onSubmit: (answers, {customInputIndices}) async {
            submitted = answers;
            submittedCustomIndices = customInputIndices;
          },
          onDismiss: () async {},
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('Other (write an answer)'));
    await tester.pump();
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    await tester.enterText(find.byType(TextField), '  another answer  ');
    await tester.pump();
    await tester.tap(find.text('Submit'));
    await tester.pump();
    expect(submitted, [
      ['another answer'],
    ]);
    expect(submittedCustomIndices, [0]);
    expect(tester.takeException(), isNull);
  });

  testWidgets('question remains interactive in the real conversation dock', (
    tester,
  ) async {
    var dismissed = false;
    List<List<String>>? submitted;
    await tester.pumpWidget(
      _LocalizedTestApp(
        conversationDock: true,
        child: ClarificationDockPanel(
          request: ClarificationRequest(
            toolUseId: 'real-dock',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Choose one',
                options: [
                  const ClarificationQuestionOption(label: 'First option'),
                  for (var i = 0; i < 12; i++)
                    ClarificationQuestionOption(
                      label: 'Option $i',
                      description:
                          'A detailed description that wraps across lines on a phone screen.',
                    ),
                ],
              ),
            ],
          ),
          busy: false,
          onSubmit: (answers, {customInputIndices}) async =>
              submitted = answers,
          onDismiss: () async => dismissed = true,
        ),
      ),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(
      tester.getSize(find.byKey(const Key('clarification-dock-panel'))).height,
      lessThanOrEqualTo(600 * 0.72),
    );
    await tester.tap(find.text('First option'));
    await tester.pump();
    await tester.tap(find.text('Submit'));
    await tester.pump();
    expect(submitted, [
      ['First option'],
    ]);
    await tester.tap(find.byTooltip('Close'));
    await tester.pump();
    expect(dismissed, isTrue);
  });

  test('clarification option preserves description from JSON', () {
    final option = ClarificationQuestionOption.fromJson({
      'label': 'Use workspace defaults',
      'description': 'Keeps the current project configuration.',
      'recommended': true,
    });

    expect(option.description, 'Keeps the current project configuration.');
    expect(option.recommended, isTrue);
    final question = ClarificationQuestion.fromJson({
      'question': 'Choose one',
      'options': [],
      'allowCustom': false,
      'preserveCustomText': true,
    });
    expect(question.allowCustom, isFalse);
    expect(question.preserveCustomText, isTrue);
  });

  testWidgets('clarification dock pages questions and submits selections', (
    tester,
  ) async {
    List<List<String>>? submitted;
    const request = ClarificationRequest(
      toolUseId: 'tool-1',
      threadId: 'thread-1',
      questions: [
        ClarificationQuestion(
          question: 'Choose an implementation',
          options: [
            ClarificationQuestionOption(
              label: 'Use workspace defaults (Recommended)',
              description: 'Keeps the current project configuration.',
              recommended: true,
            ),
            ClarificationQuestionOption(label: 'Use custom settings'),
          ],
        ),
        ClarificationQuestion(
          question: 'Choose a validation level',
          options: [
            ClarificationQuestionOption(label: 'Focused tests'),
            ClarificationQuestionOption(label: 'Full test suite'),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      _LocalizedTestApp(
        child: ClarificationDockPanel(
          request: request,
          busy: false,
          onSubmit: (selections, {customInputIndices}) async {
            submitted = selections;
          },
          onDismiss: () async {},
        ),
      ),
    );

    expect(find.text('Choose an implementation'), findsOneWidget);
    expect(find.text('Recommended'), findsOneWidget);
    expect(
      find.text('Keeps the current project configuration.'),
      findsOneWidget,
    );
    expect(find.text('1 / 2'), findsOneWidget);

    await tester.tap(find.text('Use custom settings'));
    await tester.pump();

    expect(find.text('Choose a validation level'), findsOneWidget);
    expect(find.text('2 / 2'), findsOneWidget);

    await tester.tap(find.text('Focused tests'));
    await tester.pump();
    await tester.tap(find.text('Submit'));
    await tester.pump();

    expect(submitted, [
      ['Use custom settings'],
      ['Focused tests'],
    ]);
  });

  testWidgets('multi-select question waits for completion', (tester) async {
    const request = ClarificationRequest(
      toolUseId: 'tool-2',
      threadId: 'thread-1',
      questions: [
        ClarificationQuestion(
          question: 'Select checks',
          multiSelect: true,
          options: [
            ClarificationQuestionOption(label: 'Analyze'),
            ClarificationQuestionOption(label: 'Test'),
          ],
        ),
        ClarificationQuestion(
          question: 'Confirm scope',
          options: [ClarificationQuestionOption(label: 'Current package')],
        ),
      ],
    );

    await tester.pumpWidget(
      _LocalizedTestApp(
        child: ClarificationDockPanel(
          request: request,
          busy: false,
          onSubmit: (_, {customInputIndices}) async {},
          onDismiss: () async {},
        ),
      ),
    );

    expect(find.text('Confirm'), findsOneWidget);
    final completeButton = tester.widget<FilledButton>(
      find.widgetWithText(FilledButton, 'Confirm'),
    );
    expect(completeButton.onPressed, isNull);

    await tester.tap(find.text('Analyze'));
    await tester.pump();

    final enabledButton = tester.widget<FilledButton>(
      find.widgetWithText(FilledButton, 'Confirm'),
    );
    expect(enabledButton.onPressed, isNotNull);

    await tester.tap(find.text('Confirm'));
    await tester.pump();
    expect(find.text('Confirm scope'), findsOneWidget);
  });

  testWidgets('clarification options shrink for short content', (tester) async {
    await tester.pumpWidget(
      _LocalizedTestApp(
        child: ClarificationDockPanel(
          request: const ClarificationRequest(
            toolUseId: 'tool-short',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Choose one',
                allowCustom: false,
                options: [ClarificationQuestionOption(label: 'Only option')],
              ),
            ],
          ),
          busy: false,
          onSubmit: (_, {customInputIndices}) async {},
          onDismiss: () async {},
        ),
      ),
    );

    final optionsHeight = tester
        .getSize(find.byKey(const Key('clarification-options-content')))
        .height;
    expect(optionsHeight, lessThan(80));
  });

  testWidgets('clarification dock uses a borderless composer-style surface', (
    tester,
  ) async {
    await tester.pumpWidget(
      _LocalizedTestApp(
        child: ClarificationDockPanel(
          request: const ClarificationRequest(
            toolUseId: 'tool-surface',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Choose one',
                options: [ClarificationQuestionOption(label: 'Only option')],
              ),
            ],
          ),
          busy: false,
          onSubmit: (_, {customInputIndices}) async {},
          onDismiss: () async {},
        ),
      ),
    );

    final surface = tester.widget<DecoratedBox>(
      find.byKey(const Key('clarification-dock-surface')),
    );
    final decoration = surface.decoration as BoxDecoration;

    expect(decoration.border, isNull);
    expect(decoration.borderRadius, BorderRadius.circular(24));
    expect(find.byType(BackdropFilter), findsOneWidget);
  });

  testWidgets('long options share the question scroll while submit stays fixed', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(360, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      _LocalizedTestApp(
        conversationDock: true,
        child: ClarificationDockPanel(
          request: ClarificationRequest(
            toolUseId: 'tool-long',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Choose one',
                options: [
                  for (var i = 0; i < 12; i++)
                    ClarificationQuestionOption(
                      label: 'Option $i',
                      description:
                          'A complete description that should wrap naturally without truncating the information needed to choose this option.',
                    ),
                ],
              ),
            ],
          ),
          busy: false,
          onSubmit: (_, {customInputIndices}) async {},
          onDismiss: () async {},
        ),
      ),
    );
    await tester.pump();
    expect(find.byType(SingleChildScrollView), findsOneWidget);
    final footerBefore = tester.getRect(
      find.widgetWithText(FilledButton, 'Submit'),
    );
    final scrollable = find.descendant(
      of: find.byKey(const Key('clarification-content-scroll')),
      matching: find.byType(Scrollable),
    );
    await tester.scrollUntilVisible(
      find.text('Option 11'),
      180,
      scrollable: scrollable,
    );
    await tester.tap(find.text('Option 11'));
    await tester.pump();
    expect(
      tester.getRect(find.widgetWithText(FilledButton, 'Submit')),
      footerBefore,
    );
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNotNull,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('clarification dock caps its height on a narrow viewport', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(360, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      _LocalizedTestApp(
        child: ClarificationDockPanel(
          request: ClarificationRequest(
            toolUseId: 'tool-compact',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question:
                    'Mobile clients connecting directly to the service need a secure API key delivery flow. Which approach should be used?',
                header:
                    'Choose the approach that matches the project security requirements.',
                options: [
                  for (var index = 0; index < 5; index++)
                    ClarificationQuestionOption(
                      label: 'Option $index with a long descriptive title',
                      description:
                          'This explanatory text is intentionally long to verify that the option layout remains contained on a narrow screen.',
                      recommended: index == 0,
                    ),
                ],
              ),
            ],
          ),
          busy: false,
          onSubmit: (_, {customInputIndices}) async {},
          onDismiss: () async {},
        ),
      ),
    );

    expect(
      tester.getSize(find.byKey(const Key('clarification-dock-panel'))).height,
      lessThanOrEqualTo(640 * 0.72),
    );
  });

  testWidgets('large text on a small phone wraps options without truncation', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 568));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    const label =
        'A long option title that needs more than two lines on a phone';
    const description =
        'Keep the complete explanation visible so the user can understand the choice before answering, even with larger text enabled.';
    await tester.pumpWidget(
      _LocalizedTestApp(
        textScale: 1.5,
        conversationDock: true,
        child: ClarificationDockPanel(
          request: const ClarificationRequest(
            toolUseId: 'large-text',
            threadId: 'thread-1',
            questions: [
              ClarificationQuestion(
                question: 'Choose how to continue with this request',
                allowCustom: false,
                options: [
                  ClarificationQuestionOption(
                    label: label,
                    description: description,
                    recommended: true,
                  ),
                ],
              ),
            ],
          ),
          busy: false,
          onSubmit: (_, {customInputIndices}) async {},
          onDismiss: () async {},
        ),
      ),
    );
    for (final value in [label, description]) {
      final paragraph = tester.renderObject<RenderParagraph>(find.text(value));
      expect(paragraph.didExceedMaxLines, isFalse);
      expect(tester.widget<Text>(find.text(value)).maxLines, isNull);
    }
    await tester.scrollUntilVisible(
      find.text('Recommended'),
      100,
      scrollable: find.descendant(
        of: find.byKey(const Key('clarification-content-scroll')),
        matching: find.byType(Scrollable),
      ),
    );
    await tester.tap(find.text('Recommended'));
    await tester.pump();
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNotNull,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'ClarificationDockPanel renders form presentation with optional fields, toggleable optional radio, exclusive empty list, and code-point length checks',
    (tester) async {
      List<List<String>>? submittedSelections;
      List<int>? submittedCustomIndices;
      final request = ClarificationRequest.fromJson({
        'toolUseId': 'agy-form-1',
        'threadId': 'thread-1',
        'presentation': 'form',
        'contextMessage': 'Choose your preferences.',
        'questions': [
          {
            'question': 'Required color',
            'options': [
              {'label': 'Blue'},
              {'label': 'Green'},
            ],
            'allowCustom': false,
            'form': {'required': true, 'minSelections': 1, 'maxSelections': 1},
          },
          {
            'question': 'Optional theme',
            'options': [
              {'label': 'Light'},
              {'label': 'Dark'},
            ],
            'allowCustom': false,
            'form': {'required': false, 'minSelections': 1, 'maxSelections': 1},
          },
          {
            'question': 'Tags',
            'multiSelect': true,
            'allowCustom': false,
            'options': [
              {'label': 'Fast'},
              {'label': 'Safe'},
              {'label': '提交空列表', 'kind': 'empty'},
            ],
            'form': {'required': true, 'minSelections': 0},
          },
          {
            'question': 'Other',
            'options': [],
            'allowCustom': true,
            'preserveCustomText': true,
            'form': {
              'required': false,
              'text': {'required': false, 'minLength': 0, 'maxLength': 2},
            },
          },
        ],
      });

      expect(request.presentation, 'form');
      expect(request.contextMessage, 'Choose your preferences.');
      expect(request.questions[2].options[2].kind, 'empty');

      await tester.pumpWidget(
        _LocalizedTestApp(
          child: ClarificationDockPanel(
            request: request,
            busy: false,
            onSubmit: (selections, {customInputIndices}) async {
              submittedSelections = selections;
              submittedCustomIndices = customInputIndices;
            },
            onDismiss: () async {},
          ),
        ),
      );

      expect(find.text('Choose your preferences.'), findsOneWidget);
      // Submit is initially disabled because required fields are empty.
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );

      // Select required radio and toggle optional radio on then off.
      await tester.tap(find.text('Blue'));
      await tester.pump();
      await tester.tap(find.text('Light'));
      await tester.pump();
      await tester.tap(find.text('Light'));
      await tester.pump();

      // Multi-select: picking empty option clears regular choice.
      final formScrollable = find
          .descendant(
            of: find.byKey(const Key('clarification-content-scroll')),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.text('Fast'),
        100,
        scrollable: formScrollable,
      );
      await tester.tap(find.text('Fast'));
      await tester.pump();
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNotNull,
      );
      await tester.scrollUntilVisible(
        find.text('Submit empty list'),
        100,
        scrollable: formScrollable,
      );
      await tester.tap(find.text('Submit empty list'));
      await tester.pump();

      // Optional text left empty: form is valid and submittable!
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNotNull,
      );

      // Unicode code-point check: "a👍" has 2 code points (valid), "ab👍" has 3 (invalid).
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('clarification-custom-3')),
        100,
        scrollable: formScrollable,
      );
      await tester.enterText(
        find.byKey(const ValueKey('clarification-custom-3')),
        'ab👍',
      );
      await tester.pump();
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );

      await tester.enterText(
        find.byKey(const ValueKey('clarification-custom-3')),
        'a👍',
      );
      await tester.pump();
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNotNull,
      );

      await tester.tap(find.byType(FilledButton));
      await tester.pump();
      expect(submittedSelections, [
        ['Blue'],
        [],
        ['提交空列表'],
        ['a👍'],
      ]);
      expect(submittedCustomIndices, [3]);
    },
  );
}

class _LocalizedTestApp extends StatelessWidget {
  const _LocalizedTestApp({
    required this.child,
    this.conversationDock = false,
    this.textScale = 1,
  });

  final Widget child;
  final bool conversationDock;
  final double textScale;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
      locale: const Locale('en'),
      localizationsDelegates: const [
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      supportedLocales: AppLocalizations.supportedLocales,
      home: Builder(
        builder: (context) => Scaffold(
          resizeToAvoidBottomInset: false,
          body: conversationDock
              ? ThreadSessionConversationLayout(
                  feedBuilder: (_, _, _) => const SizedBox.expand(),
                  composer: AnimatedPadding(
                    duration: const Duration(milliseconds: 100),
                    padding: EdgeInsets.only(
                      bottom: MediaQuery.viewInsetsOf(context).bottom,
                    ),
                    child: ComposerDockShell(child: child),
                  ),
                )
              : Align(alignment: Alignment.bottomCenter, child: child),
        ),
      ),
    );
  }
}
