import 'package:flutter_test/flutter_test.dart';

import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/models/thread_runtime_config.dart';

MainAgentConfigResource _mainConfig({String id = 'main-1'}) {
  return MainAgentConfigResource(
    id: id,
    name: 'Coding Main',
    agentKey: 'main',
    modelRef: const OrchestrationModelRef(
      providerId: 'provider-1',
      modelId: 'gpt-5.6-sol',
      thinkingEffort: 'high',
    ),
    tools: const ToolPolicy(
      mcp: ToolPolicyMcp(allowedServers: ['mongo']),
      confirmation: 'always',
    ),
  );
}

ModelSettingsSnapshot _settings({
  List<MainAgentConfigResource>? mainAgentConfigs,
}) => ModelSettingsSnapshot(
  mainAgentConfigs: mainAgentConfigs ?? [_mainConfig()],
);

OrchestrationSelection _selection() => const OrchestrationSelection(
  mainAgentConfigId: 'main-1',
  mainPrompt: BuiltinMainAgentPromptSelection(),
  subagents: NoneSubagentSelection(),
);

ThreadRuntimeConfig _runtimeConfig({
  OrchestrationSelection? orchestrationSelection,
  ResolvedOrchestrationSnapshot? resolvedOrchestrationSnapshot,
  MainAgentModelOverride? mainAgentModelOverride,
  Map<String, bool>? integrationsEnabled,
}) {
  return ThreadRuntimeConfig(
    orchestrationSelection: orchestrationSelection ?? _selection(),
    resolvedOrchestrationSnapshot: resolvedOrchestrationSnapshot,
    subagentEnabled: defaultSubagentAvailability(),
    mainAgentModelOverride: mainAgentModelOverride,
    integrationsEnabled: integrationsEnabled,
    sessionMode: 'agent',
    bashReviewMode: 'always',
  );
}

void main() {
  test('old ACP cache restores Grok agent and model with canonical writes', () {
    final workflow = WorkflowSettingsSnapshot.fromJson({
      'defaultCoreKind': 'acp',
      'defaultAcpAgentId': 'cursor',
      'acpCursorModelId': 'legacy-model',
    });
    expect(workflow.defaultAcpAgentId, 'grok');
    expect(workflow.toJson()['acpGrokModelId'], 'legacy-model');
    expect(workflow.toJson().containsKey('acpCursorModelId'), isFalse);
    final thread = ThreadSummary.fromJson({'coreKind': 'cursor'});
    expect(thread.coreKind, 'acp');
    expect(thread.acpAgentId, 'grok');
    expect(
      ThreadSummary.fromJson({
        'coreKind': 'acp',
        'acpAgentId': 'antigravity',
      }).acpAgentId,
      'antigravity',
    );
  });

  test('draft Harness drops saved Codex Login but keeps OpenAI API models', () {
    final selection = _selection().copyWith(
      mainAgentConfigId: '',
      mainModel: const OrchestrationModelRef(
        providerId: 'openai',
        modelId: 'gpt-test',
        accountId: 'account-1',
      ),
    );
    final draft = _runtimeConfig(orchestrationSelection: selection);
    const loginSettings = ModelSettingsSnapshot(
      mainAgentConfigs: [],
      providers: [
        ModelProviderView(
          id: 'openai',
          name: 'ChatGPT Login',
          defaultModel: 'gpt-test',
          enabled: true,
          authMethod: 'auth_json',
        ),
      ],
    );
    for (final coreKind in ['claude', 'pi']) {
      final filtered = clearIncompatibleDraftMainModel(
        draft,
        coreKind: coreKind,
        settings: loginSettings,
      );
      expect(resolveThreadMainModel(filtered), isNull);
      expect(filtered.orchestrationSelection?.mainPrompt, selection.mainPrompt);
      expect(filtered.orchestrationSelection?.subagents, selection.subagents);
      expect(
        isThreadRuntimeConfigReady(loginSettings, filtered, coreKind: coreKind),
        isFalse,
      );
    }

    expect(
      clearIncompatibleDraftMainModel(
        draft,
        coreKind: 'codex',
        settings: loginSettings,
      ),
      same(draft),
    );

    final apiDraft = draft.copyWith(
      orchestrationSelection: selection.copyWith(
        mainModel: const OrchestrationModelRef(
          providerId: 'openai',
          modelId: 'gpt-test',
          candidateModelId: 'openai-api-model',
        ),
      ),
    );
    const apiSettings = ModelSettingsSnapshot(
      mainAgentConfigs: [],
      providers: [
        ModelProviderView(
          id: 'openai',
          name: 'OpenAI API',
          defaultModel: 'gpt-test',
          enabled: true,
          authMethod: 'api_key',
          hasApiKey: true,
        ),
      ],
    );
    expect(
      clearIncompatibleDraftMainModel(
        apiDraft,
        coreKind: 'claude',
        settings: apiSettings,
      ),
      same(apiDraft),
    );
  });

  test('direct account model remains selected without a main-agent config', () {
    const selection = OrchestrationSelection(
      mainAgentConfigId: '',
      mainModel: OrchestrationModelRef(
        providerId: 'openai',
        modelId: 'gpt-6.3-astra',
        accountId: 'account-a',
        thinkingEffort: 'high',
        serviceTier: 'fast',
        persistentMode: true,
      ),
      mainPrompt: BuiltinMainAgentPromptSelection(),
      subagents: NoneSubagentSelection(),
    );
    expect(hasCompleteOrchestrationSelection(selection), isTrue);
    final parsed = OrchestrationSelection.fromJson(selection.toJson());
    expect(parsed.mainModel?.accountId, 'account-a');
    final runtime = buildDefaultRuntimeConfig(
      modelSettings: _settings(mainAgentConfigs: []),
      orchestrationSelection: selection,
    );
    expect(
      runtime.resolvedOrchestrationSnapshot?.mainAgent.modelRef.modelId,
      'gpt-6.3-astra',
    );
    final serialized = runtime.toJson();
    final restored = ThreadRuntimeConfig.fromJson(serialized);
    final main = restored.resolvedOrchestrationSnapshot!.mainAgent;
    expect(main.modelRef.accountId, 'account-a');
    expect(main.modelRef.toJson(), selection.mainModel!.toJson());
    expect(resolveThreadMainModel(restored)?.persistentMode, isTrue);
    expect(main.tools.toJson(), containsPair('bash', {'enabled': true}));
    expect(
      main.tools.toJson(),
      containsPair('filesystem', {'read': 'workspace', 'write': 'workspace'}),
    );
    expect(
      main.tools.toJson(),
      containsPair('network', {'webSearch': true, 'webFetch': true}),
    );
  });
  test('new session defaults to agent even with a legacy plan preference', () {
    const workflow = WorkflowSettingsSnapshot(sessionMode: 'plan');
    expect(buildDefaultRuntimeConfig(workflow: workflow).sessionMode, 'agent');
    expect(
      buildDefaultRuntimeConfig(
        workflow: workflow,
        coreKind: 'acp',
      ).sessionMode,
      'agent',
    );
    expect(
      buildDefaultRuntimeConfig(
        modelSettings: _settings(),
        workflow: workflow,
        orchestrationSelection: _selection(),
        coreKind: 'claude',
      ).sessionMode,
      'agent',
    );
    expect(
      buildAcpRuntimeConfig(
        workflow: workflow,
        sessionMode: 'plan',
      ).sessionMode,
      'plan',
    );
    expect(
      buildAcpRuntimeConfig(
        workflow: workflow,
        acpAgentId: 'antigravity',
        sessionMode: 'plan',
      ).sessionMode,
      'plan',
    );
    expect(
      buildAcpRuntimeConfig(
        workflow: workflow,
        acpAgentId: 'antigravity',
        sessionMode: 'ask',
      ).sessionMode,
      'agent',
    );
  });

  test('Claude subagent window survives mobile snapshot round trip', () {
    final snapshot = ResolvedOrchestrationSnapshot.fromJson({
      'selection': {
        'mainAgentConfigId': 'main-1',
        'mainPrompt': {'mode': 'builtin'},
        'subagents': {'mode': 'none'},
      },
      'mainAgent': {
        'agentKey': 'main',
        'name': 'Main',
        'modelRef': <String, dynamic>{},
        'tools': <String, dynamic>{},
      },
      'agents': [
        {
          'agentKey': 'worker',
          'templateId': 'worker',
          'modelRef': <String, dynamic>{},
          'tools': <String, dynamic>{},
          'enabled': true,
          'claudeAutoCompactWindow': 128000,
        },
      ],
      'strategy': {'kind': 'autonomous'},
    });
    expect(snapshot.agents.single.claudeAutoCompactWindow, 128000);
    final encoded = snapshot.toJson();
    expect(
      (encoded['agents'] as List).single['claudeAutoCompactWindow'],
      128000,
    );
    expect(
      ResolvedOrchestrationSnapshot.fromJson(
        encoded,
      ).agents.single.claudeAutoCompactWindow,
      128000,
    );
  });

  test(
    'retired cloud/project defaults need no combo catalog and grant no roles',
    () {
      final wire = {
        'mainAgentConfigId': 'main-1',
        'mainPrompt': {'mode': 'builtin'},
        'subagents': {'mode': 'orchestration', 'orchestrationId': 'deleted'},
      };
      final catalog = ModelSettingsSnapshot.fromJson({
        // An invalid old row must not prevent opening model settings.
        'subagentOrchestrations': ['retired-format'],
      });
      expect(catalog.mainAgentConfigs, isEmpty);
      final workflow = WorkflowSettingsSnapshot.fromJson({
        'defaultOrchestrationSelection': wire,
        'sessionMode': 'agent',
      });
      for (final fromProject in [true, false]) {
        final config = buildDefaultRuntimeConfig(
          modelSettings: _settings(),
          workflow: fromProject ? null : workflow,
          orchestrationSelection: fromProject
              ? OrchestrationSelection.fromJson(wire)
              : null,
        );
        final snapshot = config.resolvedOrchestrationSnapshot!;
        expect(snapshot.mainAgent.modelRef.modelId, 'gpt-5.6-sol');
        expect(snapshot.agents, isEmpty);
        expect(config.toJson().toString(), isNot(contains('deleted')));
        expect(config.orchestrationSelection!.toJson()['subagents'], {
          'mode': 'none',
        });
      }
    },
  );

  test(
    'old locked snapshots cannot authorize roles after upgrade or on resend',
    () {
      final original = buildDefaultRuntimeConfig(
        modelSettings: _settings(),
        orchestrationSelection: _selection(),
      ).toJson();
      final snapshot =
          original['resolvedOrchestrationSnapshot'] as Map<String, dynamic>;
      final oldSelection = {
        ..._selection().toJson(),
        'subagents': {'mode': 'orchestration', 'orchestrationId': 'old-combo'},
      };
      for (final markerOnly in [false, true]) {
        final upgraded = ThreadRuntimeConfig.fromJson({
          ...original,
          'orchestrationSelection': oldSelection,
          'resolvedOrchestrationSnapshot': {
            ...snapshot,
            'selection': markerOnly ? _selection().toJson() : oldSelection,
            if (markerOnly) 'subagentOrchestrationDisplayName': 'Old combo',
            'strategy': {
              'kind': 'sequential',
              'guidancePrompt': 'old workflow',
            },
            'agents': ['malformed retired row'],
          },
          'sessionMode': 'plan',
          'bashReviewMode': 'always',
        });
        expect(upgraded.resolvedOrchestrationSnapshot!.agents, isEmpty);
        expect(
          upgraded.resolvedOrchestrationSnapshot!.strategy.guidancePrompt,
          isNull,
        );
        expect(
          upgraded.resolvedOrchestrationSnapshot!.mainAgent.name,
          'Coding Main',
        );
        expect(upgraded.sessionMode, 'plan');
        expect(upgraded.toJson().toString(), isNot(contains('old-combo')));
      }
    },
  );

  test(
    'outer-only retired preset drops child rows and disables stale flags',
    () {
      final current = buildDefaultRuntimeConfig(
        modelSettings: _settings(),
        orchestrationSelection: _selection(),
      ).toJson();
      final snapshot =
          current['resolvedOrchestrationSnapshot'] as Map<String, dynamic>;
      final upgraded = ThreadRuntimeConfig.fromJson({
        ...current,
        'orchestrationSelection': {
          ..._selection().toJson(),
          'subagents': {'mode': 'orchestration', 'orchestrationId': 'retired'},
        },
        'resolvedOrchestrationSnapshot': {
          ...snapshot,
          'agents': ['old stored role'],
          'strategy': {'kind': 'sequential'},
        },
        'subagentEnabled': {'explore': true, 'coder': true},
      });
      expect(upgraded.resolvedOrchestrationSnapshot!.agents, isEmpty);
      expect(
        upgraded.resolvedOrchestrationSnapshot!.strategy.kind,
        'autonomous',
      );
      expect(upgraded.subagentEnabled.values, everyElement(false));
      expect(upgraded.toJson()['subagentEnabled'], upgraded.subagentEnabled);
    },
  );

  test('main agent model override JSON round-trips without losing fields', () {
    final config = _runtimeConfig(
      mainAgentModelOverride: const MainAgentModelOverride(
        providerId: ' provider-1 ',
        modelId: ' gpt-5.6-sol ',
        thinkingEffort: 'high',
        candidateModelId: ' candidate-1 ',
      ),
    );

    final restored = ThreadRuntimeConfig.fromJson(config.toJson());

    expect(restored.mainAgentModelOverride?.providerId, 'provider-1');
    expect(restored.mainAgentModelOverride?.modelId, 'gpt-5.6-sol');
    expect(restored.mainAgentModelOverride?.thinkingEffort, 'high');
    expect(restored.mainAgentModelOverride?.candidateModelId, 'candidate-1');
    expect(restored.toJson(), {
      'orchestrationSelection': _selection().toJson(),
      'subagentEnabled': defaultSubagentAvailability(),
      'mainAgentModelOverride': {
        'providerId': 'provider-1',
        'modelId': 'gpt-5.6-sol',
        'thinkingEffort': 'high',
        'candidateModelId': 'candidate-1',
      },
      'sessionMode': 'agent',
      'bashReviewMode': 'always',
    });
  });

  test(
    'integrationsEnabled JSON round-trips without unknown integration ids',
    () {
      final config = _runtimeConfig(
        integrationsEnabled: const {'browser': true, 'imageGeneration': false},
      );

      final restored = ThreadRuntimeConfig.fromJson(config.toJson());

      expect(restored.integrationsEnabled, const {
        'browser': true,
        'imageGeneration': false,
      });
    },
  );

  test('legacy browser MCP flag migrates to integrationsEnabled', () {
    final json = _runtimeConfig().toJson();
    json['mcpServersEnabled'] = {'eco_agent_browser': true, 'docs': false};

    final restored = ThreadRuntimeConfig.fromJson(json);

    expect(restored.integrationsEnabled, const {'browser': true});
    expect(restored.mcpServersEnabled, const {'docs': false});
  });

  test('auxiliary model JSON round-trips through runtime and workflow', () {
    const auxiliaryModel = AuxiliaryModelSelection(
      providerId: 'provider-2',
      modelId: 'fast-model',
      candidateModelId: 'candidate-fast',
    );
    final runtime = _runtimeConfig().copyWith(auxiliaryModel: auxiliaryModel);

    final restoredRuntime = ThreadRuntimeConfig.fromJson(runtime.toJson());
    final workflow = WorkflowSettingsSnapshot.fromJson(
      const WorkflowSettingsSnapshot(
        sessionMode: 'agent',
        defaultAuxiliaryModel: auxiliaryModel,
      ).toJson(),
    );

    expect(restoredRuntime.auxiliaryModel?.providerId, 'provider-2');
    expect(restoredRuntime.auxiliaryModel?.modelId, 'fast-model');
    expect(restoredRuntime.auxiliaryModel?.candidateModelId, 'candidate-fast');
    expect(workflow.defaultAuxiliaryModel?.candidateModelId, 'candidate-fast');
  });

  test('vision model JSON round-trips through runtime and workflow', () {
    const visionModel = VisionModelSelection(
      providerId: 'provider-3',
      modelId: 'vision-model',
      candidateModelId: 'candidate-vision',
    );
    final runtime = _runtimeConfig().copyWith(visionModel: visionModel);

    final restoredRuntime = ThreadRuntimeConfig.fromJson(runtime.toJson());
    final workflow = WorkflowSettingsSnapshot.fromJson(
      const WorkflowSettingsSnapshot(
        sessionMode: 'agent',
        defaultVisionModel: visionModel,
      ).toJson(),
    );

    expect(restoredRuntime.visionModel?.providerId, 'provider-3');
    expect(restoredRuntime.visionModel?.modelId, 'vision-model');
    expect(restoredRuntime.visionModel?.candidateModelId, 'candidate-vision');
    expect(workflow.defaultVisionModel?.candidateModelId, 'candidate-vision');
  });

  test('buildDefaultRuntimeConfig copies default vision model', () {
    final config = buildDefaultRuntimeConfig(
      workflow: const WorkflowSettingsSnapshot(
        sessionMode: 'agent',
        defaultVisionModel: VisionModelSelection(
          providerId: 'provider-3',
          modelId: 'vision-model',
          candidateModelId: 'candidate-vision',
        ),
      ),
    );
    expect(config.visionModel?.modelId, 'vision-model');
  });

  test('buildDefaultRuntimeConfig inherits defaultBashReviewMode', () {
    final config = buildDefaultRuntimeConfig(
      workflow: const WorkflowSettingsSnapshot(
        sessionMode: 'agent',
        defaultBashReviewMode: 'allow_all',
      ),
    );
    expect(config.bashReviewMode, 'allow_all');
  });

  test(
    'WorkflowSettingsSnapshot defaults output to fixed 32K and preserves explicit modes',
    () {
      const fresh = WorkflowSettingsSnapshot(sessionMode: 'agent');
      expect(fresh.maxOutputLimitTokens, 32768);
      final missing = WorkflowSettingsSnapshot.fromJson({
        'sessionMode': 'agent',
      });
      expect(missing.maxOutputLimitTokens, 32768);
      for (final limit in <Object>['dynamic', 65536]) {
        final snapshot = WorkflowSettingsSnapshot.fromJson({
          'sessionMode': 'agent',
          'maxOutputLimitTokens': limit,
        });
        expect(snapshot.maxOutputLimitTokens, limit);
        expect(snapshot.toJson()['maxOutputLimitTokens'], limit);
      }
    },
  );

  test('WorkflowSettingsSnapshot defaults bash review to always', () {
    final snapshot = WorkflowSettingsSnapshot.fromJson(const {
      'sessionMode': 'agent',
    });
    expect(snapshot.defaultBashReviewMode, 'always');
    expect(snapshot.toJson()['defaultBashReviewMode'], 'always');
  });

  test('missing approval model downgrades automatic review to manual', () {
    final automatic = _runtimeConfig().copyWith(bashReviewMode: 'auto');
    final downgraded = downgradeApprovalDependentFeatures(automatic);

    expect(downgraded.bashReviewMode, 'always');
    expect(
      downgradeApprovalDependentFeatures(
        automatic.copyWith(
          approvalModel: const ApprovalModelSelection(
            providerId: 'provider-2',
            modelId: 'fast-model',
            candidateModelId: 'candidate-fast',
          ),
        ),
      ).bashReviewMode,
      'auto',
    );
  });

  test('obsolete profile ids neither block loading nor survive write-back', () {
    final restored = ThreadRuntimeConfig.fromJson({
      'agentProfileId': 'legacy',
      'routeProfileId': 'legacy',
      'subagentOrchestrationId': 'legacy',
      'sessionMode': 'plan',
      'bashReviewMode': 'always',
      'orchestrationSelection': _selection().toJson(),
    });
    expect(restored.toJson().toString(), isNot(contains('legacy')));
    expect(restored.orchestrationSelection?.mainAgentConfigId, 'main-1');
    expect(restored.sessionMode, 'plan');
  });

  test('hasCompleteOrchestrationSelection validates composition', () {
    expect(
      hasCompleteOrchestrationSelection(
        const OrchestrationSelection(
          mainAgentConfigId: 'main-1',
          mainPrompt: BuiltinMainAgentPromptSelection(),
          subagents: NoneSubagentSelection(),
        ),
      ),
      isTrue,
    );
    expect(
      hasCompleteOrchestrationSelection(
        const OrchestrationSelection(
          mainAgentConfigId: '',
          mainPrompt: BuiltinMainAgentPromptSelection(),
          subagents: NoneSubagentSelection(),
        ),
      ),
      isFalse,
    );
  });

  test('model settings parse main agent config resources', () {
    final settings = ModelSettingsSnapshot.fromJson({
      'providers': [
        {
          'id': 'provider-1',
          'name': 'OpenAI',
          'defaultModel': 'gpt-5.6',
          'enabled': true,
        },
      ],
      'mainAgentConfigs': [
        {
          'id': 'main-1',
          'name': 'Coding',
          'agentKey': 'main',
          'modelRef': {
            'providerId': 'provider-1',
            'modelId': 'gpt-5.6-sol',
            'thinkingEffort': 'high',
          },
          'tools': {'allowed': [], 'disallowed': []},
          'skills': [],
          'updatedAt': '2026-01-01T00:00:00.000Z',
          'source': 'user',
        },
      ],
      'mainAgentPrompts': [],
      'subagentOrchestrations': [],
    });

    expect(settings.providers.single.name, 'OpenAI');
    expect(settings.mainAgentConfigs.single.modelRef.modelId, 'gpt-5.6-sol');
    expect(settings.mainAgentConfigs.single.modelRef.thinkingEffort, 'high');
  });

  test('model settings tolerate non-string-keyed nested maps from RPC', () {
    // Realtime/JSON-RPC can deliver nested maps as Map<dynamic, dynamic>.
    final nestedModelRef = <dynamic, dynamic>{
      'providerId': 'provider-1',
      'modelId': 'gpt-5.6-sol',
    };
    final nestedTools = <dynamic, dynamic>{
      'allowed': <dynamic>[],
      'disallowed': <dynamic>[],
    };
    final settings = ModelSettingsSnapshot.fromJson({
      'mainAgentConfigs': [
        <dynamic, dynamic>{
          'id': 'main-1',
          'name': 'Coding',
          'agentKey': 'main',
          'modelRef': nestedModelRef,
          'tools': nestedTools,
        },
      ],
      'mainAgentPrompts': <dynamic>[],
      'subagentOrchestrations': <dynamic>[],
      'providers': <dynamic>[],
    });

    expect(settings.mainAgentConfigs.single.name, 'Coding');
    expect(settings.mainAgentConfigs.single.modelRef.providerId, 'provider-1');
  });

  test(
    'workflow settings keep loading when orchestration map is dynamic-keyed',
    () {
      final workflow = WorkflowSettingsSnapshot.fromJson({
        'sessionMode': 'agent',
        'defaultOrchestrationSelection': <dynamic, dynamic>{
          'mainAgentConfigId': 'main-1',
          'mainPrompt': <dynamic, dynamic>{'mode': 'builtin'},
          'subagents': <dynamic, dynamic>{'mode': 'none'},
        },
      });

      expect(
        workflow.defaultOrchestrationSelection?.mainAgentConfigId,
        'main-1',
      );
    },
  );

  test('remote list summary keeps the session runtime config when omitted', () {
    final session = ThreadSummary(
      id: 'thr_1',
      title: 'Session',
      prompt: 'hello',
      workspacePath: '/tmp/workspace',
      status: 'idle',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      message: '',
      coreKind: 'claude',
      runtimeConfig: _runtimeConfig(
        mainAgentModelOverride: const MainAgentModelOverride(
          providerId: 'provider-1',
          modelId: 'gpt-5.6-sol',
          thinkingEffort: 'high',
        ),
      ),
    );
    final listed = ThreadSummary(
      id: 'thr_1',
      title: 'Session',
      prompt: 'hello',
      workspacePath: '/tmp/workspace',
      status: 'running',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:01.000Z',
      message: '正在启动…',
    );

    final merged = mergeThreadSummaryFromRemoteList(
      current: session,
      listed: listed,
    );

    expect(merged.status, 'running');
    expect(merged.message, '正在启动…');
    expect(merged.coreKind, 'claude');
    expect(
      merged.runtimeConfig?.mainAgentModelOverride?.modelId,
      'gpt-5.6-sol',
    );
  });

  test('switching orchestration clears main agent model override', () {
    final switched = buildRuntimeConfigForSelection(
      settings: _settings(),
      selection: _selection(),
      runtimeConfig: _runtimeConfig(
        mainAgentModelOverride: const MainAgentModelOverride(
          providerId: 'provider-1',
          modelId: 'gpt-5.6-sol',
          thinkingEffort: 'high',
        ),
      ),
      servers: const [],
    );

    expect(switched.mainAgentModelOverride, isNull);
  });

  test(
    'buildDefaultRuntimeConfig returns pending config without complete selection',
    () {
      final config = buildDefaultRuntimeConfig(
        modelSettings: _settings(),
        workflow: const WorkflowSettingsSnapshot(sessionMode: 'agent'),
        mcpServers: const [],
        orchestrationSelection: const OrchestrationSelection(
          mainAgentConfigId: '',
          mainPrompt: BuiltinMainAgentPromptSelection(),
          subagents: NoneSubagentSelection(),
        ),
      );

      expect(config.resolvedOrchestrationSnapshot, isNull);
      expect(isThreadOrchestrationReady(_settings(), config), isFalse);
    },
  );

  test('resolveCommitMainAgentConfigId uses orchestration when present', () {
    expect(resolveCommitMainAgentConfigId(_runtimeConfig()), 'main-1');
  });

  test(
    'resolveCommitMainAgentConfigId is null without orchestration (ACP)',
    () {
      expect(resolveCommitMainAgentConfigId(buildAcpRuntimeConfig()), isNull);
    },
  );

  test('resolveCommitMainAgentConfigId falls back to snapshot selection', () {
    final snapshot = resolveOrchestrationSnapshot(
      _selection(),
      orchestrationResourceLookupFromSettings(_settings()),
    );
    final config = ThreadRuntimeConfig(
      resolvedOrchestrationSnapshot: snapshot,
      subagentEnabled: defaultSubagentAvailability(),
      sessionMode: 'agent',
      bashReviewMode: 'always',
    );

    expect(resolveCommitMainAgentConfigId(config), 'main-1');
  });

  test(
    'ACP runtime config round-trips CLI model and workflow model defaults',
    () {
      const auxiliaryModel = AuxiliaryModelSelection(
        providerId: 'provider-2',
        modelId: 'fast-model',
        candidateModelId: 'candidate-fast',
      );
      const visionModel = VisionModelSelection(
        providerId: 'provider-3',
        modelId: 'vision-model',
        candidateModelId: 'candidate-vision',
      );
      final config = buildDefaultRuntimeConfig(
        modelSettings: _settings(),
        workflow: const WorkflowSettingsSnapshot(
          sessionMode: 'agent',
          defaultCoreKind: 'acp',
          acpGrokModelId: '  auto  ',
          defaultAuxiliaryModel: auxiliaryModel,
          defaultVisionModel: visionModel,
        ),
        orchestrationSelection: _selection(),
        coreKind: 'acp',
      );

      expect(config.grokModelId, 'auto');
      expect(config.orchestrationSelection, isNull);
      expect(config.resolvedOrchestrationSnapshot, isNull);
      expect(config.mainAgentModelOverride, isNull);
      expect(config.auxiliaryModel?.candidateModelId, 'candidate-fast');
      expect(config.visionModel?.candidateModelId, 'candidate-vision');

      final wire = config.toJson();
      expect(wire['grokModelId'], 'auto');
      expect(wire.containsKey('orchestrationSelection'), isFalse);
      expect(wire.containsKey('resolvedOrchestrationSnapshot'), isFalse);
      expect(wire.containsKey('mainAgentModelOverride'), isFalse);
      expect(wire['auxiliaryModel'], auxiliaryModel.toJson());
      expect(wire['visionModel'], visionModel.toJson());

      final decoded = ThreadRuntimeConfig.fromJson(wire);
      expect(decoded.grokModelId, 'auto');
      expect(decoded.orchestrationSelection, isNull);
      expect(decoded.resolvedOrchestrationSnapshot, isNull);
      expect(decoded.auxiliaryModel?.modelId, 'fast-model');
      expect(decoded.visionModel?.modelId, 'vision-model');
      expect(
        isThreadRuntimeConfigReady(null, decoded, coreKind: 'acp'),
        isTrue,
      );
    },
  );

  test(
    'buildGlobalSettingsRuntimeConfig keeps orchestration when default core is ACP',
    () {
      const auxiliaryModel = AuxiliaryModelSelection(
        providerId: 'provider-2',
        modelId: 'fast-model',
        candidateModelId: 'candidate-fast',
      );
      final config = buildGlobalSettingsRuntimeConfig(
        modelSettings: _settings(),
        workflow: WorkflowSettingsSnapshot(
          sessionMode: 'agent',
          defaultCoreKind: 'acp',
          acpGrokModelId: 'auto',
          defaultOrchestrationSelection: _selection(),
          defaultAuxiliaryModel: auxiliaryModel,
        ),
        mcpServers: const [],
      );

      expect(config.orchestrationSelection?.mainAgentConfigId, 'main-1');
      expect(config.resolvedOrchestrationSnapshot, isNotNull);
      expect(config.auxiliaryModel?.modelId, 'fast-model');
      expect(config.grokModelId, isNull);
    },
  );
}
