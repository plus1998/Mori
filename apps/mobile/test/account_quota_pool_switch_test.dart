import 'package:eco_mobile/core/models/account_quota_pool_switch.dart';
import 'package:eco_mobile/core/models/acp_models.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/models/thread_runtime_config.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const model = OrchestrationModelRef(
    providerId: 'openai',
    modelId: 'actual-model',
    accountId: 'old',
    thinkingEffort: 'high',
    serviceTier: 'ultrafast',
    persistentMode: true,
  );
  const selection = OrchestrationSelection(
    mainAgentConfigId: '',
    mainModel: model,
    mainPrompt: BuiltinMainAgentPromptSelection(),
    subagents: NoneSubagentSelection(),
  );
  const config = ThreadRuntimeConfig(
    orchestrationSelection: selection,
    mainAgentModelOverride: MainAgentModelOverride(
      providerId: 'openai',
      modelId: 'actual-model',
      thinkingEffort: 'high',
      serviceTier: 'ultrafast',
    ),
    subagentEnabled: {'coder': false},
    sessionMode: 'plan',
    bashReviewMode: 'always',
    mcpServersEnabled: {'my-mcp': false},
  );
  test(
    'Codex same-login switch preserves actual model/options and resets old ultrafast',
    () {
      final nextModel = codexModelForQuotaPoolAccount(model, 'new');
      final next = quotaPoolCodexRuntimeConfig(
        config: config,
        selection: selection,
        model: nextModel,
        preserveCodexOverride: true,
      );
      expect(next.orchestrationSelection!.mainModel!.accountId, 'new');
      expect(next.orchestrationSelection!.mainModel!.modelId, 'actual-model');
      expect(next.orchestrationSelection!.mainModel!.persistentMode, isTrue);
      expect(next.orchestrationSelection!.mainModel!.serviceTier, 'default');
      expect(next.mainAgentModelOverride!.serviceTier, 'default');
      expect(next.mainAgentModelOverride!.thinkingEffort, 'high');
      expect(next.sessionMode, 'plan');
      expect(next.mcpServersEnabled, {'my-mcp': false});
      expect(next.subagentEnabled, {'coder': false});
      expect(quotaPoolIsCodexLogin(config, 'codex'), isTrue);
      expect(
        quotaPoolAccountId(
          coreKind: 'codex',
          acpAgentId: null,
          config: next,
          provider: 'codex',
        ),
        'new',
      );
    },
  );
  test(
    'Codex cross-Harness picks only actual visible catalog and valid effort',
    () {
      expect(
        chooseActualCodexPoolModel([
          {'modelId': 'hidden', 'hidden': true},
        ], 'a'),
        isNull,
      );
      final chosen = chooseActualCodexPoolModel([
        {'modelId': 'hidden', 'hidden': true},
        {
          'modelId': 'available',
          'reasoningEfforts': ['low', 'high'],
          'defaultReasoningEffort': 'high',
        },
      ], 'a')!;
      expect(chosen.modelId, 'available');
      expect(chosen.accountId, 'a');
      expect(chosen.thinkingEffort, 'high');
    },
  );
  test(
    'ACP selection cannot replace the user model silently and Grok account survives wire/copies',
    () {
      const catalog = [
        AcpModelOption(
          id: 'exact',
          displayName: 'Exact',
          current: true,
          isDefault: true,
        ),
      ];
      expect(verifiedPoolAcpModel(catalog, 'missing'), isNull);
      expect(verifiedPoolAcpModel(catalog, 'exact'), 'exact');
      expect(verifiedPoolAcpModel(catalog, null), 'exact');
      final grok = buildAcpRuntimeConfig(
        acpAgentId: 'grok',
        grokAccountId: 'grok-b',
        grokModelId: 'exact',
      );
      final restored = ThreadRuntimeConfig.fromJson(
        grok.toJson(),
      ).copyWith(sessionMode: 'plan');
      expect(restored.grokAccountId, 'grok-b');
      expect(restored.grokModelId, 'exact');
      expect(restored.toJson()['grokAccountId'], 'grok-b');
      expect(restored.copyWith(clearGrokAccountId: true).grokAccountId, isNull);
      final wrong = buildAcpRuntimeConfig(
        acpAgentId: 'antigravity',
        grokAccountId: 'grok-b',
        antigravityAccountId: 'agy',
      );
      expect(wrong.grokAccountId, isNull);
    },
  );
  test('receipts cannot use different thread, account or provider', () {
    final summary = ThreadSummary.fromJson({
      'id': 'thr',
      'coreKind': 'acp',
      'acpAgentId': 'grok',
      'runtimeConfig': buildAcpRuntimeConfig(
        acpAgentId: 'grok',
        grokAccountId: 'good',
        grokModelId: 'exact',
      ).toJson(),
    });
    expect(
      quotaPoolSwitchReceiptMatches(summary, 'thr', 'grok', 'good'),
      isTrue,
    );
    expect(
      quotaPoolSwitchReceiptMatches(summary, 'other', 'grok', 'good'),
      isFalse,
    );
    expect(
      quotaPoolSwitchReceiptMatches(summary, 'thr', 'grok', 'bad'),
      isFalse,
    );
    expect(
      quotaPoolSwitchReceiptMatches(summary, 'thr', 'antigravity', 'good'),
      isFalse,
    );
  });
}
