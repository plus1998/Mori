import 'dart:async';

import 'package:eco_mobile/core/models/eco_types.dart';
import 'package:eco_mobile/core/models/scheduling_models.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/remote_control.dart';
import 'package:eco_mobile/features/composer/composer_controls.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/models/thread_subagent_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

const _role = 'fixture/reviewer';
const _toggle = ValueKey('subagents-toggle:$_role');
const _model = ValueKey('subagents-model:$_role');
const _effort = ValueKey('subagents-effort:$_role');
const _shell = ValueKey('subagents-shell:$_role');
const _save = ValueKey('subagents-save');

class _FixtureHost implements RemoteControlClient {
  _FixtureHost(this.sessions);
  final Map<String, Map<String, dynamic>> sessions;
  final writes = <Map<String, dynamic>>[];
  final reads = <String>[];
  final draftReads = <String>[];
  final draftValidations = <Map<String, dynamic>>[];
  final firstStarts = <Map<String, dynamic>>[];
  int draftRevision = 1;
  String get binding => (draftRevision == 1 ? 'a' : 'b') * 64;
  Map<String, dynamic>? nextRead;
  Completer<void>? blockedSave;

  @override
  String get principalId => 'paired-fixture';
  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    // Device frames may run outside Flutter's guarded test zone.
    // The transport enforces shape without calling the widget-test matcher.
    if (desktopDeviceId != 'fixture-desktop') {
      throw StateError('Unexpected fixture desktop');
    }
    final data = Map<String, dynamic>.from(args.single as Map);
    if (channel == 'thread:start') {
      firstStarts.add(data);
      return {
            'thread': {
              'id': 'created-fixture',
              'title': 'Created',
              'prompt': data['prompt'],
              'workspacePath': data['workspacePath'],
              'coreKind': data['coreKind'],
              'status': 'running',
              'createdAt': '2026-12-18T00:00:00Z',
              'updatedAt': '2026-12-18T00:00:00Z',
            },
          }
          as T;
    }
    if (channel == 'thread:subagent-draft') {
      final id = data['draftId'] as String;
      if (data['workspacePath'] != '/fixture/project' ||
          data['coreKind'] != 'pi') {
        throw StateError('Unexpected preview scope');
      }
      draftReads.add(id);
      final view = {
        ..._snapshot(id, core: 'pi'),
        'revision': draftRevision,
        'binding': binding,
      };
      final selection = data['selection'] as Map<String, dynamic>?;
      if (selection != null) {
        draftValidations.add(selection);
        if (selection['draftId'] != id ||
            selection['binding'] != binding ||
            selection['projectRevision'] != draftRevision) {
          throw EcoCenterException.native('SubAgents 的项目设置已经变化。');
        }
        view['roles'] = selection['roles'];
      }
      return view as T;
    }
    final id = data['threadId'] as String;
    if (channel == 'thread:subagent-settings-get') {
      if (data.length != 1) throw StateError('Unexpected read scope');
      reads.add(id);
      final response = nextRead ?? sessions[id]!;
      nextRead = null;
      return Map<String, dynamic>.of(response) as T;
    }
    if (channel != 'thread:subagent-settings-save' ||
        !data.keys.every(
          const {
            'threadId',
            'expectedRevision',
            'roles',
            'restoreAppliedCodex',
          }.contains,
        )) {
      throw StateError('Unexpected write scope');
    }
    writes.add(data);
    await blockedSave?.future;
    final current = sessions[id]!;
    if (data['expectedRevision'] != current['revision']) {
      throw EcoCenterException.native('SubAgents 已在其它窗口修改。');
    }
    if (current['busy'] == true) {
      throw EcoCenterException.native('请等当前 SubAgents 会话结束。');
    }
    final saved = <String, dynamic>{
      ...current,
      'roles': data['roles'],
      'revision': (current['revision'] as int) + 1,
      if (current['coreKind'] == 'codex')
        'codexApplication': {'phase': 'pending', 'canRestorePrevious': true},
    };
    sessions[id] = saved;
    return saved as T;
  }
}

Map<String, dynamic> _snapshot(
  String id, {
  String core = 'claude',
  bool enabled = false,
  bool editable = true,
  bool busy = false,
}) => {
  'threadId': id,
  'coreKind': core,
  'supported': true,
  'busy': busy,
  'revision': 1,
  'roles': [
    {
      'roleId': _role,
      'enabled': enabled,
      'selection': {'mode': 'follow-main'},
    },
  ],
  'definitions': [
    {
      'roleId': _role,
      'name': 'Fixture reviewer',
      if (core == 'codex') 'source': 'codex-native',
    },
  ],
  'issues': const [],
  'capability': {
    'canEditModels': editable,
    'canSelectRoles': editable,
    'canDispatch': true,
    if (core == 'codex') ...{
      'canRestrictCodexFeatures': editable,
      'canEditExistingCodexSession': editable,
    },
  },
  'modelChoices': [
    {
      'label': 'Approved worker',
      'group': 'Fixture provider · Messages',
      'model': {
        'providerId': 'fixture-api',
        'modelId': 'worker',
        'candidateModelId': 'allowed',
      },
    },
  ],
};

class _ObservedFixtureRpc extends DesktopRpc {
  _ObservedFixtureRpc(_FixtureHost host) : super(host, 'fixture-desktop');

  @override
  Future<ThreadSubagentSettings> getThreadSubagentSettings(
    String threadId,
  ) async {
    try {
      return await super.getThreadSubagentSettings(threadId);
    } catch (error) {
      debugPrint('Fixture SubAgents read failed: $error');
      rethrow;
    }
  }
}

Widget _app(
  _FixtureHost host, {
  bool canEdit = true,
  ComposerSubagentDraftScope? draft,
  ComposerSubagentDraftScope? second,
}) => ProviderScope(
  overrides: [desktopRpcProvider.overrideWithValue(_ObservedFixtureRpc(host))],
  child: MaterialApp(
    locale: const Locale('en'),
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: Scaffold(
      body: SafeArea(
        child: Builder(
          builder: (context) => Column(
            children: [
              for (final (label, id, scope) in [
                ('Open A', 'session-a', null),
                ('Open B', 'session-b', null),
                ('New draft', '', draft),
                if (second != null) ('Other draft', '', second),
              ])
                TextButton(
                  onPressed: () => showComposerRouteCategorySheet(
                    context: context,
                    runtimeConfig: const ThreadRuntimeConfig(
                      subagentEnabled: {},
                      sessionMode: 'agent',
                      bashReviewMode: 'always',
                    ),
                    threadId: id,
                    workspacePath: '/fixture/project',
                    canEdit: canEdit,
                    onChanged: (_) => fail(
                      'must not write legacy or project runtime settings',
                    ),
                    category: ComposerRouteCategory.subagents,
                    subagentDraft: scope,
                  ),
                  child: Text(label),
                ),
            ],
          ),
        ),
      ),
    ),
  ),
);

Future<void> _tap(WidgetTester tester, Finder target) async {
  // A real device can present the modal before the fake transport's reply
  // paints its second frame. Wait for the requested control, not a fixed delay.
  for (
    var attempts = 0;
    target.evaluate().isEmpty && attempts < 12;
    attempts++
  ) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  expect(
    target,
    findsOneWidget,
    reason: () {
      final visible = tester
          .widgetList<Text>(find.byType(Text))
          .map((text) => text.data)
          .whereType<String>();
      return 'Visible labels: ${visible.join(" | ")}';
    }(),
  );
  await tester.ensureVisible(target);
  await tester.tap(target);
  await tester.pump();
  await tester.pumpAndSettle();
}

Future<void> _close(WidgetTester tester) async {
  await tester.binding.handlePopRoute();
  await tester.pumpAndSettle();
}

ComposerSubagentDraftScope _scope() => ComposerSubagentDraftScope(
  hostId: 'fixture-desktop',
  workspacePath: '/fixture/project',
  coreKind: 'pi',
);

void main() {
  testWidgets(
    'unsent draft selects a model, reopens and clears without modifying other drafts',
    (tester) async {
      final draft = _scope(), second = _scope();
      final host = _FixtureHost({});
      await tester.pumpWidget(_app(host, draft: draft, second: second));
      await _tap(tester, find.text('New draft'));
      expect(find.text('SubAgents'), findsOneWidget);
      expect(
        find.text('Only this draft. Project defaults stay unchanged.'),
        findsOneWidget,
      );
      await _tap(tester, find.byKey(_toggle));
      await _tap(tester, find.byKey(_model));
      await _tap(tester, find.text('Approved worker'));
      await _tap(tester, find.byKey(_save));
      expect(draft.selection?.roles.single.model?.candidateModelId, 'allowed');
      expect(host.writes, isEmpty);
      expect(host.draftValidations.single['draftId'], draft.draftId);
      await _close(tester);
      await _tap(tester, find.text('Other draft'));
      expect(find.text('Approved worker'), findsNothing);
      expect(second.selection, isNull);
      await _close(tester);
      await _tap(tester, find.text('New draft'));
      expect(find.text('Approved worker'), findsOneWidget);
      await _tap(tester, find.byKey(const ValueKey('subagents-draft-restore')));
      expect(draft.selection, isNull);
      expect(find.text('Approved worker'), findsNothing);
      expect(
        host.draftReads,
        containsAllInOrder([draft.draftId, second.draftId, draft.draftId]),
      );
    },
  );

  testWidgets(
    'late preview cannot overwrite a new project revision and is only saved after review',
    (tester) async {
      final draft = _scope();
      final host = _FixtureHost({});
      await tester.pumpWidget(_app(host, draft: draft));
      await _tap(tester, find.text('New draft'));
      await _tap(tester, find.byKey(_toggle));
      host.draftRevision = 2;
      await _tap(tester, find.byKey(_save));
      expect(draft.selection, isNull);
      expect(
        find.text(
          'The project, SubAgents, or main model changed. Review and save these selections again.',
        ),
        findsOneWidget,
      );
      await _tap(tester, find.byKey(_save));
      expect(draft.selection?.projectRevision, 2);
      expect(draft.selection?.roles.single.enabled, true);
      expect(host.writes, isEmpty);
    },
  );

  test(
    'normal and scheduled first message serialize explicit empty cuts, old clients omit the field',
    () async {
      final draft = _scope();
      final host = _FixtureHost({});
      final rpc = _ObservedFixtureRpc(host);
      const config = ThreadRuntimeConfig(
        subagentEnabled: {},
        sessionMode: 'agent',
        bashReviewMode: 'always',
      );
      final empty = DraftSubagentSelection(
        draftId: draft.draftId,
        projectRevision: 1,
        binding: host.binding,
        roles: const [],
      );
      draft.setSelection(empty);
      final scheduled = ScheduledMessageNewThread(
        workspacePath: draft.workspacePath,
        coreKind: draft.coreKind,
        runtimeConfig: config,
        draftSubagents: draft.selection,
      ).toJson();
      expect(scheduled['draftSubagents'], empty.toJson());
      expect((scheduled['draftSubagents'] as Map)['roles'], isEmpty);
      await rpc.startThread(
        workspacePath: draft.workspacePath,
        coreKind: draft.coreKind,
        prompt: 'First',
        runtimeConfig: config,
        draftSubagents: empty,
      );
      expect(host.firstStarts.single['draftSubagents'], empty.toJson());
      await rpc.startThread(
        workspacePath: draft.workspacePath,
        coreKind: draft.coreKind,
        prompt: 'Old',
        runtimeConfig: config,
      );
      expect(host.firstStarts.last.containsKey('draftSubagents'), isFalse);
      draft.invalidate();
      draft.setSelection(empty);
      expect(draft.selection, isNull);
      expect(
        draft.matches('fixture-desktop', '/fixture/project', 'pi'),
        isFalse,
      );
    },
  );

  testWidgets(
    'current session selection and approved model survive closing and B is unchanged',
    (tester) async {
      final host = _FixtureHost({
        'session-a': _snapshot('session-a'),
        'session-b': _snapshot('session-b'),
      });
      await tester.pumpWidget(_app(host));
      await _tap(tester, find.text('Open A'));
      await _tap(tester, find.byKey(_toggle));
      await _tap(tester, find.byKey(_model));
      await _tap(
        tester,
        find.byKey(const ValueKey('subagents-choice:allowed:worker')),
      );
      expect(host.writes, isEmpty);
      await _tap(tester, find.byKey(_save));
      expect(host.writes.single, {
        'threadId': 'session-a',
        'expectedRevision': 1,
        'roles': [
          {
            'roleId': _role,
            'enabled': true,
            'selection': {
              'mode': 'explicit',
              'model': {
                'providerId': 'fixture-api',
                'modelId': 'worker',
                'candidateModelId': 'allowed',
              },
            },
          },
        ],
      });
      expect(find.text('Saved to this conversation.'), findsOneWidget);
      await _close(tester);
      await _tap(tester, find.text('Open A'));
      expect(find.text('Approved worker'), findsOneWidget);
      expect(tester.widget<SwitchListTile>(find.byKey(_toggle)).value, isTrue);
      await _close(tester);
      await _tap(tester, find.text('Open B'));
      expect(tester.widget<SwitchListTile>(find.byKey(_toggle)).value, isFalse);
      expect(find.text('Approved worker'), findsNothing);
      expect(host.reads, ['session-a', 'session-a', 'session-b']);
    },
  );

  testWidgets('a late phone write does not overwrite a newer desktop revision', (
    tester,
  ) async {
    final host = _FixtureHost({'session-a': _snapshot('session-a')});
    await tester.pumpWidget(_app(host));
    await _tap(tester, find.text('Open A'));
    await _tap(tester, find.byKey(_toggle));
    host.sessions['session-a'] = {
      ..._snapshot('session-a', enabled: true),
      'revision': 2,
    };
    await _tap(tester, find.byKey(_save));
    expect(host.sessions['session-a']!['revision'], 2);
    expect(
      find.text(
        'The desktop has a newer configuration. Review it before making more changes.',
      ),
      findsOneWidget,
    );
    expect(tester.widget<SwitchListTile>(find.byKey(_toggle)).value, isTrue);
    expect(host.writes.length, 1);
    await _tap(tester, find.byKey(_model));
    await _tap(
      tester,
      find.byKey(const ValueKey('subagents-choice:allowed:worker')),
    );
    await _tap(tester, find.byKey(_save));
    expect(host.writes.last['expectedRevision'], 2);
    expect(host.sessions['session-a']!['revision'], 3);
  });

  testWidgets(
    'Codex Login uses the exact account, model and chosen reasoning level',
    (tester) async {
      final host = _FixtureHost({
        'session-a': {
          ..._snapshot('session-a', core: 'codex', enabled: true),
          'codexApplication': {'phase': 'pending', 'canRestorePrevious': false},
          'codexLoginChoices': {
            'accountId': 'only-this-account',
            'models': [
              {
                'id': 'login-candidate',
                'modelId': 'login-model',
                'displayName': 'Login worker',
                'supportedReasoningEfforts': ['low', 'high'],
              },
            ],
          },
        },
      });
      await tester.pumpWidget(_app(host));
      await _tap(tester, find.text('Open A'));
      expect(find.text('Built into Codex'), findsOneWidget);
      expect(
        find.text(
          'The saved changes are waiting for a turn that can delegate.',
        ),
        findsNothing,
      );
      await _tap(tester, find.byKey(_model));
      expect(find.text('Approved worker'), findsNothing);
      await _tap(tester, find.text('Login worker'));
      expect(host.writes, isEmpty);
      await _tap(tester, find.text('High'));
      await _tap(tester, find.byKey(_save));
      expect((host.writes.single['roles'] as List).single['selection'], {
        'mode': 'explicit',
        'model': {
          'providerId': 'openai',
          'modelId': 'login-model',
          'candidateModelId': 'login-candidate',
          'accountId': 'only-this-account',
          'codexReasoningEffort': 'high',
        },
      });
      expect(
        find.text(
          'Saved. Codex will apply the changes on the next turn that can delegate.',
        ),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'Codex API keeps the exact route while choosing verified effort and tightening Shell',
    (tester) async {
      final host = _FixtureHost({
        'session-a': {
          ..._snapshot('session-a', core: 'codex', enabled: true),
          'codexGatewayChoices': [
            {
              'source': 'api',
              'label': 'Responses worker',
              'group': 'Fixture Responses',
              'reasoningEfforts': ['high'],
              'model': {
                'providerId': 'response-fixture',
                'modelId': 'worker',
                'candidateModelId': 'gw-worker',
                'endpointId': 'fixture-responses',
                'endpointFingerprint': 'a' * 64,
              },
            },
          ],
        },
      });
      await tester.pumpWidget(_app(host));
      await _tap(tester, find.text('Open A'));
      await _tap(tester, find.byKey(_model));
      expect(find.text('Approved worker'), findsNothing);
      await _tap(tester, find.text('Responses worker'));
      await _tap(tester, find.byKey(_effort));
      await _tap(tester, find.text('High'));
      await _tap(tester, find.byKey(_shell));
      await _tap(tester, find.byKey(_save));
      expect((host.writes.single['roles'] as List).single, {
        'roleId': _role,
        'enabled': true,
        'disabledCodexFeatures': ['shell_tool'],
        'selection': {
          'mode': 'explicit',
          'model': {
            'providerId': 'response-fixture',
            'modelId': 'worker',
            'candidateModelId': 'gw-worker',
            'endpointId': 'fixture-responses',
            'endpointFingerprint': 'a' * 64,
            'codexGatewayReasoningEffort': 'high',
          },
        },
      });
    },
  );

  testWidgets(
    'unstarted drafts, native-only Harnesses and busy sessions never write',
    (tester) async {
      final host = _FixtureHost({
        'session-a': {
          'threadId': 'session-a',
          'coreKind': 'acp',
          'supported': false,
        },
        'session-b': _snapshot(
          'session-b',
          core: 'pi',
          enabled: true,
          busy: true,
        ),
      });
      await tester.pumpWidget(_app(host));
      await _tap(tester, find.text('New draft'));
      expect(
        find.text('Choose a project to configure SubAgents for this draft.'),
        findsOneWidget,
      );
      expect(host.reads, isEmpty);
      await _close(tester);
      await _tap(tester, find.text('Open A'));
      expect(
        find.text(
          'This Harness manages its own roles. They cannot be configured here.',
        ),
        findsOneWidget,
      );
      expect(find.byKey(_save), findsNothing);
      await _close(tester);
      await _tap(tester, find.text('Open B'));
      expect(
        tester.widget<SwitchListTile>(find.byKey(_toggle)).onChanged,
        isNull,
      );
      expect(tester.widget<ListTile>(find.byKey(_model)).onTap, isNull);
      expect(host.writes, isEmpty);
    },
  );

  testWidgets(
    'reselecting an unavailable API candidate asks the host to rebind it',
    (tester) async {
      final host = _FixtureHost({
        'session-a': {
          ..._snapshot('session-a', enabled: true),
          'issues': [
            {'roleId': _role, 'code': 'endpoint-mismatch'},
          ],
          'roles': [
            {
              'roleId': _role,
              'enabled': true,
              'selection': {
                'mode': 'explicit',
                'model': {
                  'providerId': 'fixture-api',
                  'modelId': 'worker',
                  'candidateModelId': 'allowed',
                  'endpointId': 'former-endpoint',
                  'endpointFingerprint': 'a' * 64,
                },
              },
            },
          ],
        },
      });
      await tester.pumpWidget(_app(host));
      await _tap(tester, find.text('Open A'));
      await _tap(tester, find.byKey(_model));
      await _tap(
        tester,
        find.byKey(const ValueKey('subagents-choice:allowed:worker')),
      );
      await _tap(tester, find.byKey(_save));
      expect((host.writes.single['roles'] as List).single['selection'], {
        'mode': 'explicit',
        'model': {
          'providerId': 'fixture-api',
          'modelId': 'worker',
          'candidateModelId': 'allowed',
        },
      });
    },
  );

  test(
    'an unrelated reply cannot supply a roster to a different conversation',
    () async {
      final host = _FixtureHost({'session-a': _snapshot('session-a')})
        ..nextRead = _snapshot('session-b');
      await expectLater(
        DesktopRpc(
          host,
          'fixture-desktop',
        ).getThreadSubagentSettings('session-a'),
        throwsFormatException,
      );
    },
  );
}
