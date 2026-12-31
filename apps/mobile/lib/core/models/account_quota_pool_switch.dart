import 'dart:convert';

import 'acp_models.dart';
import 'thread_models.dart';

/// No ranking here: the desktop evaluates its existing recommendation and
/// switch policy. This only builds a target using the returned account and
/// the real model catalog; the desktop still performs the actual mutation.
({String coreKind, String? acpAgentId}) quotaPoolTargetHarness(
  String provider,
) => switch (provider) {
  'codex' => (coreKind: 'codex', acpAgentId: null),
  'grok' => (coreKind: 'acp', acpAgentId: 'grok'),
  'antigravity' => (coreKind: 'acp', acpAgentId: 'antigravity'),
  _ => throw const FormatException('Unknown quota-pool provider.'),
};

/// Match the desktop's codex-auth-thread source precedence exactly.
bool quotaPoolIsCodexLogin(ThreadRuntimeConfig config, String? coreKind) {
  if (coreKind != 'codex') return false;
  final provider =
      config.orchestrationSelection?.mainModel?.providerId ??
      config.mainAgentModelOverride?.providerId ??
      config.resolvedOrchestrationSnapshot?.mainAgent.modelRef.providerId;
  return provider == 'openai' ||
      (provider == null &&
          config.orchestrationSelection?.mainAgentConfigId ==
              '__openai_official__');
}

/// Equality over only fields that determine the exact unsent draft route.
/// Other effective composer settings may be enriched from project defaults.
String quotaPoolRouteIdentity(ThreadRuntimeConfig config) {
  final selected =
      config.orchestrationSelection?.mainModel ??
      config.resolvedOrchestrationSnapshot?.mainAgent.modelRef;
  final override = config.mainAgentModelOverride;
  return jsonEncode(<Object?>[
    selected?.providerId,
    selected?.modelId,
    selected?.accountId,
    selected?.candidateModelId,
    selected?.thinkingEffort,
    selected?.serviceTier,
    override?.providerId,
    override?.modelId,
    override?.candidateModelId,
    override?.thinkingEffort,
    override?.serviceTier,
    config.grokAccountId,
    config.grokModelId,
    config.antigravityAccountId,
    config.antigravityModelId,
    config.antigravityLoginGeneration,
    config.antigravityThinkingLevel,
  ]);
}

String? quotaPoolAccountId({
  required String? coreKind,
  required String? acpAgentId,
  required ThreadRuntimeConfig? config,
  required String provider,
}) {
  if (config == null) return null;
  if (provider == 'codex' && quotaPoolIsCodexLogin(config, coreKind)) {
    return config.orchestrationSelection?.mainModel?.accountId ??
        config.resolvedOrchestrationSnapshot?.mainAgent.modelRef.accountId;
  }
  if (provider == 'antigravity' &&
      coreKind == 'acp' &&
      acpAgentId == 'antigravity') {
    return config.antigravityAccountId;
  }
  if (provider == 'grok' && coreKind == 'acp' && acpAgentId != 'antigravity') {
    return config.grokAccountId;
  }
  return null;
}

/// The desktop's Codex Login account update resets account-dependent
/// ultrafast service tier but otherwise preserves the current model/options.
OrchestrationModelRef codexModelForQuotaPoolAccount(
  OrchestrationModelRef base,
  String accountId,
) {
  if (base.providerId != 'openai' || base.modelId.isEmpty) {
    throw const FormatException('Codex Login model is required.');
  }
  return OrchestrationModelRef(
    providerId: 'openai',
    modelId: base.modelId,
    accountId: accountId,
    candidateModelId: base.candidateModelId,
    thinkingEffort: base.thinkingEffort,
    serviceTier: base.serviceTier == 'ultrafast' ? 'default' : base.serviceTier,
    persistentMode: base.persistentMode,
  );
}

OrchestrationModelRef? chooseActualCodexPoolModel(
  List<Map<String, dynamic>> catalog,
  String accountId,
) {
  final row = catalog
      .where(
        (e) =>
            e['hidden'] != true &&
            e['modelId'] is String &&
            (e['modelId'] as String).trim().isNotEmpty,
      )
      .firstOrNull;
  if (row == null) return null;
  final available = (row['reasoningEfforts'] as List? ?? const [])
      .whereType<String>()
      .toList();
  final defaultEffort = row['defaultReasoningEffort'];
  final selected = defaultEffort is String && available.contains(defaultEffort)
      ? defaultEffort
      : available.firstOrNull;
  return OrchestrationModelRef(
    providerId: 'openai',
    modelId: row['modelId'] as String,
    accountId: accountId,
    serviceTier: 'default',
    thinkingEffort:
        const {
          'off',
          'low',
          'medium',
          'high',
          'xhigh',
          'max',
        }.contains(selected)
        ? selected
        : null,
  );
}

ThreadRuntimeConfig quotaPoolCodexRuntimeConfig({
  required ThreadRuntimeConfig config,
  required OrchestrationSelection selection,
  required OrchestrationModelRef model,
  required bool preserveCodexOverride,
}) {
  final override = config.mainAgentModelOverride;
  final keepOverride =
      preserveCodexOverride && override?.providerId == 'openai';
  final nextOverride = keepOverride
      ? MainAgentModelOverride(
          providerId: override!.providerId,
          modelId: override.modelId,
          candidateModelId: override.candidateModelId,
          thinkingEffort: override.thinkingEffort,
          serviceTier: override.serviceTier == 'ultrafast'
              ? 'default'
              : override.serviceTier,
        )
      : null;
  return config.copyWith(
    orchestrationSelection: selection.copyWith(mainModel: model),
    clearOrchestrationSnapshot: true,
    clearMainAgentModelOverride: !keepOverride,
    mainAgentModelOverride: nextOverride,
    clearAntigravityAccountId: true,
    clearAntigravityLoginGeneration: true,
    clearAntigravityModelId: true,
    clearGrokAccountId: true,
    clearGrokModelId: true,
  );
}

/// Require exact selected-provider model compatibility; don't silently send
/// a different model simply because an account has more quota.
String? verifiedPoolAcpModel(List<AcpModelOption> catalog, String? preferred) {
  if (preferred != null && preferred.isNotEmpty) {
    return catalog.any((model) => model.id == preferred) ? preferred : null;
  }
  return resolveAcpSelectedModel(catalog, null).id;
}

bool quotaPoolSwitchReceiptMatches(
  ThreadSummary thread,
  String threadId,
  String provider,
  String accountId,
) {
  final target = quotaPoolTargetHarness(provider);
  return thread.id == threadId &&
      thread.coreKind == target.coreKind &&
      (target.acpAgentId == null ||
          thread.acpAgentId == target.acpAgentId ||
          target.acpAgentId == 'grok' && thread.acpAgentId == null) &&
      quotaPoolAccountId(
            coreKind: thread.coreKind,
            acpAgentId: thread.acpAgentId,
            config: thread.runtimeConfig,
            provider: provider,
          ) ==
          accountId;
}
