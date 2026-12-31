import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/models/acp_models.dart';
import '../../core/models/thread_models.dart';
import '../../core/models/thread_runtime_config.dart';
import '../threads/thread_providers.dart';

typedef ComposerRuntimeConfigScope = ({
  ThreadRuntimeConfig runtimeConfig,
  String workspacePath,
});

/// Persist the same integration selection that the composer offers as references.
/// Desktop execution only reads the saved thread config, not project defaults.
final effectiveComposerRuntimeConfigProvider = FutureProvider.autoDispose
    .family<ThreadRuntimeConfig, ComposerRuntimeConfigScope>((
      ref,
      input,
    ) async {
      final config = input.runtimeConfig;
      if (config.integrationsEnabled != null) return config;
      if (ref.watch(desktopRpcProvider) == null) {
        throw StateError('引用服务尚未连接');
      }
      if (input.workspacePath.isNotEmpty) {
        final project = await ref.watch(
          projectIntegrationsSettingsProvider(input.workspacePath).future,
        );
        if (project == null) throw StateError('无法读取项目集成工具设置');
        return config.copyWith(integrationsEnabled: project.enabled);
      }
      final workflow = await ref.watch(workflowSettingsProvider.future);
      if (workflow == null) throw StateError('无法读取集成工具默认设置');
      return config.copyWith(
        integrationsEnabled: workflow.integrationsEnabled ?? const {},
      );
    });

final newThreadComposerRuntimeConfigProvider = FutureProvider.autoDispose
    .family<ThreadRuntimeConfig, ComposerRuntimeConfigScope>((
      ref,
      input,
    ) async {
      final selected = input.runtimeConfig.integrationsEnabled;
      if (selected != null &&
          !selected.containsKey('browser') &&
          input.workspacePath.isNotEmpty) {
        final project = await ref.watch(
          projectIntegrationsSettingsProvider(input.workspacePath).future,
        );
        if (project == null) throw StateError('无法读取项目集成工具设置');
        return input.runtimeConfig.copyWith(
          integrationsEnabled: {
            ...selected,
            'browser': project.enabled['browser'] ?? true,
          },
        );
      }
      final config = await ref.watch(
        effectiveComposerRuntimeConfigProvider(input).future,
      );
      final enabled = config.integrationsEnabled;
      if (enabled?.containsKey('browser') == true) return config;
      return config.copyWith(
        integrationsEnabled: {...?enabled, 'browser': true},
      );
    });

/// Resolve the effective runtime config used by both normal send and scheduled
/// first-message creation for a new thread.
Future<ThreadRuntimeConfigInput> resolveNewThreadSendRuntimeConfig(
  WidgetRef ref, {
  required ThreadRuntimeConfigInput runtimeConfig,
  required String workspacePath,
  required String coreKind,
  String? acpAgentId,
}) async {
  var sendRuntimeConfig = downgradeApprovalDependentFeatures(
    await ref.read(
      newThreadComposerRuntimeConfigProvider((
        runtimeConfig: runtimeConfig,
        workspacePath: workspacePath,
      )).future,
    ),
  );
  if (coreKind == 'acp' && acpAgentId == 'antigravity') {
    if (sendRuntimeConfig.grokModelId != null || sendRuntimeConfig.grokAccountId != null) {
      sendRuntimeConfig = sendRuntimeConfig.copyWith(clearGrokModelId: true, clearGrokAccountId: true);
    }
    if (sendRuntimeConfig.antigravityModelId?.trim().isEmpty ?? true) {
      final accountId = sendRuntimeConfig.antigravityAccountId?.trim() ?? '';
      if (accountId.isNotEmpty) {
        final models =
            ref
                .read(
                  antigravityAccountCatalogProvider((
                    accountId: accountId,
                    modelId: null,
                  )),
                )
                .valueOrNull
                ?.models ??
            const <AcpModelOption>[];
        final resolved = resolveAcpSelectedModel(models, null);
        if (resolved.id != null) {
          sendRuntimeConfig = sendRuntimeConfig.copyWith(
            antigravityModelId: resolved.id,
          );
        }
      }
    }
  }
  return sendRuntimeConfig;
}
