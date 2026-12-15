import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/locale/app_error_localizations.dart';
import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/codex_account_models.dart';
import '../../core/constants/bash_review_ui.dart';
import 'composer_toolbar_icon.dart';
import '../../core/models/acp_models.dart';
import '../../core/models/app_error.dart';
import '../../core/models/composer_mcp.dart';
import '../../core/models/integration_models.dart';
import '../../core/models/mcp_models.dart';
import '../../core/models/project_orchestration_settings.dart';
import '../../core/models/skill_models.dart';
import '../../core/models/thread_models.dart';
import '../../core/models/acp_host_ui_features.dart';
import '../../core/models/thread_runtime_config.dart';
import '../../core/models/thread_usage_models.dart';
import '../../core/providers/app_providers.dart';
import '../../core/storage/composer_model_preferences.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/utils/model_id.dart';
import '../../core/utils/acp_model_vendor.dart';
import '../../core/utils/thread_usage_display.dart';
import '../../core/widgets/eco_action_sheet.dart';
import '../../core/widgets/eco_grouped_list.dart';
import '../../core/widgets/eco_model_cascade.dart';
import '../../core/widgets/eco_pressable.dart';
import '../../l10n/generated/app_localizations.dart';
import '../threads/antigravity_quota_page.dart';
import '../threads/thread_info_sheets.dart';
import '../threads/thread_providers.dart';
import 'composer_context_ring.dart';
import 'composer_quota_bars.dart';
import 'composer_main_model_picker.dart';
import 'composer_runtime_config_provider.dart';
import 'composer_thinking_slider.dart';

const _subagentRoleLabels = {
  'explore': 'Explore',
  'architect': 'Architect',
  'coder': 'Coder',
  'reviewer': 'Reviewer',
  'tester': 'Tester',
};

List<({String value, String label})> composerThinkingEffortOptions(
  AppLocalizations l10n,
) => [
  (value: 'off', label: l10n.composerReasoningOff),
  (value: 'low', label: l10n.composerReasoningLow),
  (value: 'medium', label: l10n.composerReasoningMedium),
  (value: 'high', label: l10n.composerReasoningHigh),
  (value: 'xhigh', label: l10n.composerReasoningExtraHigh),
  (value: 'max', label: l10n.composerReasoningMaximum),
];

List<({String value, String label})> _thinkingEffortOptions(
  AppLocalizations l10n,
) => composerThinkingEffortOptions(l10n);

String _thinkingEffortLabel(String? effort, AppLocalizations l10n) {
  final value = effort ?? 'off';
  for (final option in _thinkingEffortOptions(l10n)) {
    if (option.value == value) return option.label;
  }
  return value;
}

String composerThinkingEffortLabel(String? effort, AppLocalizations l10n) =>
    _thinkingEffortLabel(effort, l10n);

String composerModelDisplayName(String modelId) =>
    shortenModelId(formatModelDisplayName(modelId));

Future<void> persistComposerMcpWorkflowDefaults(
  WidgetRef ref, {
  required Map<String, bool> mcpServersEnabled,
}) async {
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) return;
  final workflow = await ref.read(workflowSettingsProvider.future);
  if (workflow == null) return;
  await rpc.saveWorkflowSettings(
    WorkflowSettingsSnapshot(
      sessionMode: workflow.sessionMode,
      defaultCoreKind: workflow.defaultCoreKind,
      defaultAcpAgentId: workflow.defaultAcpAgentId,
      defaultAntigravityAccountId: workflow.defaultAntigravityAccountId,
      acpCursorModelId: workflow.acpCursorModelId,
      showBilling: workflow.showBilling,
      defaultBashReviewMode: workflow.defaultBashReviewMode,
      contextWindowLimitTokens: workflow.contextWindowLimitTokens,
      maxOutputLimitTokens: workflow.maxOutputLimitTokens,
      defaultOrchestrationSelection: workflow.defaultOrchestrationSelection,
      defaultAuxiliaryModel: workflow.defaultAuxiliaryModel,
      defaultApprovalModel: workflow.defaultApprovalModel,
      defaultVisionModel: workflow.defaultVisionModel,
      mcpServersEnabled: mcpServersEnabled,
      integrationsEnabled: workflow.integrationsEnabled,
    ),
  );
  ref.invalidate(workflowSettingsProvider);
}

Future<void> persistAuxiliaryModelWorkflowDefault(
  WidgetRef ref, {
  required AuxiliaryModelSelection? selection,
}) async {
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) return;
  final workflow = await ref.read(workflowSettingsProvider.future);
  if (workflow == null) return;
  await rpc.saveWorkflowSettings(
    WorkflowSettingsSnapshot(
      sessionMode: workflow.sessionMode,
      defaultCoreKind: workflow.defaultCoreKind,
      defaultAcpAgentId: workflow.defaultAcpAgentId,
      defaultAntigravityAccountId: workflow.defaultAntigravityAccountId,
      acpCursorModelId: workflow.acpCursorModelId,
      showBilling: workflow.showBilling,
      defaultBashReviewMode: workflow.defaultBashReviewMode,
      contextWindowLimitTokens: workflow.contextWindowLimitTokens,
      maxOutputLimitTokens: workflow.maxOutputLimitTokens,
      defaultOrchestrationSelection: workflow.defaultOrchestrationSelection,
      defaultAuxiliaryModel: selection,
      defaultApprovalModel: workflow.defaultApprovalModel,
      defaultVisionModel: workflow.defaultVisionModel,
      mcpServersEnabled: workflow.mcpServersEnabled,
      integrationsEnabled: workflow.integrationsEnabled,
    ),
  );
  ref.invalidate(workflowSettingsProvider);
}

Future<void> persistApprovalModelWorkflowDefault(
  WidgetRef ref, {
  required ApprovalModelSelection? selection,
}) async {
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) return;
  final workflow = await ref.read(workflowSettingsProvider.future);
  if (workflow == null) return;
  await rpc.saveWorkflowSettings(
    WorkflowSettingsSnapshot(
      sessionMode: workflow.sessionMode,
      defaultCoreKind: workflow.defaultCoreKind,
      defaultAcpAgentId: workflow.defaultAcpAgentId,
      defaultAntigravityAccountId: workflow.defaultAntigravityAccountId,
      acpCursorModelId: workflow.acpCursorModelId,
      showBilling: workflow.showBilling,
      defaultBashReviewMode: workflow.defaultBashReviewMode,
      contextWindowLimitTokens: workflow.contextWindowLimitTokens,
      maxOutputLimitTokens: workflow.maxOutputLimitTokens,
      defaultOrchestrationSelection: workflow.defaultOrchestrationSelection,
      defaultAuxiliaryModel: workflow.defaultAuxiliaryModel,
      defaultApprovalModel: selection,
      defaultVisionModel: workflow.defaultVisionModel,
      mcpServersEnabled: workflow.mcpServersEnabled,
      integrationsEnabled: workflow.integrationsEnabled,
    ),
  );
  ref.invalidate(workflowSettingsProvider);
}

Future<void> persistVisionModelWorkflowDefault(
  WidgetRef ref, {
  required VisionModelSelection? selection,
}) async {
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) return;
  final workflow = await ref.read(workflowSettingsProvider.future);
  if (workflow == null) return;
  await rpc.saveWorkflowSettings(
    WorkflowSettingsSnapshot(
      sessionMode: workflow.sessionMode,
      defaultCoreKind: workflow.defaultCoreKind,
      defaultAcpAgentId: workflow.defaultAcpAgentId,
      defaultAntigravityAccountId: workflow.defaultAntigravityAccountId,
      acpCursorModelId: workflow.acpCursorModelId,
      showBilling: workflow.showBilling,
      defaultBashReviewMode: workflow.defaultBashReviewMode,
      contextWindowLimitTokens: workflow.contextWindowLimitTokens,
      maxOutputLimitTokens: workflow.maxOutputLimitTokens,
      defaultOrchestrationSelection: workflow.defaultOrchestrationSelection,
      defaultAuxiliaryModel: workflow.defaultAuxiliaryModel,
      defaultApprovalModel: workflow.defaultApprovalModel,
      defaultVisionModel: selection,
      mcpServersEnabled: workflow.mcpServersEnabled,
      integrationsEnabled: workflow.integrationsEnabled,
    ),
  );
  ref.invalidate(workflowSettingsProvider);
}

/// Persist thread runtime config to Desktop.
///
/// Optimistically updates local state, then awaits the RPC. On failure the
/// previous config is restored so the UI does not lie about a save that failed
/// (e.g. busy-thread rejection). On success, syncs from the host response so
/// mobile round-trip drift does not stick in local state.
Future<bool> persistRuntimeConfig(
  WidgetRef ref, {
  required String threadId,
  required ThreadRuntimeConfigInput config,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  ThreadRuntimeConfigInput? previousConfig,
  bool reportFailure = false,
}) async {
  final previous = previousConfig ?? ref.read(runtimeConfigProvider);
  final messenger = reportFailure
      ? ScaffoldMessenger.maybeOf(ref.context)
      : null;
  final failureMessage = reportFailure ? ref.context.l10n.errorRpcFailed : null;
  onChanged(config);
  if (threadId.isEmpty) return true;
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null) return true;
  try {
    final thread = await rpc.updateRuntimeConfig(
      threadId: threadId,
      runtimeConfig: config,
    );
    if (ref.context.mounted) {
      final container = ProviderScope.containerOf(ref.context, listen: false);
      if (container.exists(threadSessionProvider(threadId))) {
        ref
            .read(threadSessionProvider(threadId).notifier)
            .applyThreadSummary(thread);
      } else if (container.exists(threadListProvider)) {
        ref
            .read(threadListProvider.notifier)
            .upsertThread(thread, countAsNew: false);
      }
    }
    final saved = thread.runtimeConfig;
    if (saved != null) {
      onChanged(saved);
    }
    return true;
  } catch (_) {
    if (previous != null) {
      onChanged(previous);
    }
    if (messenger != null && messenger.mounted) {
      messenger.showSnackBar(SnackBar(content: Text(failureMessage!)));
    }
    return false;
  }
}

class OrchestrationCompositionSelectors extends ConsumerWidget {
  const OrchestrationCompositionSelectors({
    super.key,
    required this.settings,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    this.canEditStatelessModels,
    this.isAcp = false,
    this.coreKind,
    required this.onChanged,
    required this.workspacePath,
    this.mcpServers = const [],
    this.rememberedMcp,
    this.showOrchestrationPickers = true,
    this.showAuxiliaryModelPicker = false,
    this.showApprovalModelPicker = false,
    this.showVisionModelPicker = false,
  });

  final ModelSettingsSnapshot settings;
  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final bool? canEditStatelessModels;
  final bool isAcp;
  final String? coreKind;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final String workspacePath;
  final List<McpServerConfigView> mcpServers;
  final Map<String, bool>? rememberedMcp;
  final bool showOrchestrationPickers;
  final bool showAuxiliaryModelPicker;
  final bool showApprovalModelPicker;
  final bool showVisionModelPicker;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mainAgentConfigs = settings.mainAgentConfigs;
    final mainAgentPrompts = settings.mainAgentPrompts
        .where((prompt) => prompt.mode == 'custom_append')
        .toList(growable: false);
    final subagentOrchestrations = settings.subagentOrchestrations;
    final selection =
        runtimeConfig.orchestrationSelection ?? emptyOrchestrationSelection();
    final selectedMainAgentConfigId = selection.mainAgentConfigId;
    final mainAgentConfigId =
        mainAgentConfigs.any((config) => config.id == selectedMainAgentConfigId)
        ? selectedMainAgentConfigId
        : '';
    final selectedMainPromptValue = mainPromptSelectionValue(
      selection.mainPrompt,
    );
    final mainPromptValue =
        selectedMainPromptValue == builtinMainPromptValue ||
            mainAgentPrompts.any(
              (prompt) => prompt.id == selectedMainPromptValue,
            )
        ? selectedMainPromptValue
        : '';
    final subagentsValue = subagentSelectionValue(selection.subagents);
    final subagentOrchestrationId =
        subagentsValue != subagentsNoneValue &&
            subagentOrchestrations.any(
              (orchestration) => orchestration.id == subagentsValue,
            )
        ? subagentsValue
        : subagentsValue == subagentsNoneValue
        ? subagentsNoneValue
        : '';

    Future<void> applyPatch({
      OrchestrationModelRef? mainModel,
      MainAgentPromptSelection? mainPrompt,
      SubagentSelection? subagents,
    }) async {
      final nextConfig = applyOrchestrationSelectionPatch(
        settings: settings,
        runtimeConfig: runtimeConfig,
        servers: mcpServers,
        remembered: rememberedMcp,
        mainModel: mainModel,
        mainPrompt: mainPrompt,
        subagents: subagents,
      );
      final saved = await persistRuntimeConfig(
        ref,
        previousConfig: runtimeConfig,
        reportFailure: true,
        threadId: threadId,
        config: nextConfig,
        onChanged: onChanged,
      );
      if (!saved && mainModel != null) {
        throw StateError('模型保存失败');
      }
      if (!saved) return;
      final selection = nextConfig.orchestrationSelection;
      if (threadId.isEmpty &&
          workspacePath.trim().isNotEmpty &&
          hasCompleteOrchestrationSelection(selection)) {
        unawaited(
          persistProjectOrchestrationSelection(
            ref,
            workspacePath: workspacePath,
            selection: selection!,
          ),
        );
      }
    }

    final selectedMainAgent = mainAgentConfigs
        .where((config) => config.id == mainAgentConfigId)
        .firstOrNull;
    final selectedMainAgentLabel = selection.mainModel == null
        ? selectedMainAgent?.name ?? context.l10n.commonNotConfigured
        : '${selection.mainModel!.modelId} · ${settings.providers.where((p) => p.id == selection.mainModel!.providerId).firstOrNull?.name ?? selection.mainModel!.providerId}';
    final selectedMainAgentDetail = selection.mainModel?.accountId != null
        ? selection.mainModel!.providerId == 'openai'
              ? 'ChatGPT Login'
              : 'ChatGPT OAuth'
        : selectedMainAgent == null
        ? null
        : shortenModelId(selectedMainAgent.modelRef.modelId);

    final selectedPromptLabel = mainPromptValue.isEmpty
        ? context.l10n.commonNotConfigured
        : mainPromptValue == builtinMainPromptValue
        ? context.l10n.composerBuiltinMainAgentPrompt
        : mainAgentPrompts
                  .where((prompt) => prompt.id == mainPromptValue)
                  .firstOrNull
                  ?.name ??
              context.l10n.commonNotConfigured;

    final selectedSubagent = subagentOrchestrations
        .where((orchestration) => orchestration.id == subagentOrchestrationId)
        .firstOrNull;
    final selectedSubagentLabel = subagentOrchestrationId.isEmpty
        ? context.l10n.commonNotConfigured
        : subagentOrchestrationId == subagentsNoneValue
        ? context.l10n.composerNoSubagentOrchestration
        : selectedSubagent?.name ?? context.l10n.commonNotConfigured;
    final selectedSubagentDetail = selectedSubagent == null
        ? null
        : context.l10n.composerAgentsCount(selectedSubagent.agents.length);

    final canEditModels = canEditStatelessModels ?? canEdit;
    final children = <Widget>[];
    if (showOrchestrationPickers) {
      children.addAll([
        _OrchestrationPickerRow(
          label: context.l10n.composerMainModel,
          value: selectedMainAgentLabel,
          detail: selectedMainAgentDetail,
          enabled: canEdit,
          onTap: !canEdit
              ? null
              : () => showComposerMainModelPickerSheet(
                  context,
                  selectedModel:
                      selection.mainModel ?? selectedMainAgent?.modelRef,
                  coreKind:
                      coreKind ??
                      ref
                          .read(workflowSettingsProvider)
                          .valueOrNull
                          ?.defaultCoreKind,
                  onSelected: (model) => applyPatch(mainModel: model),
                ),
        ),
        const EcoGroupedDivider(indent: 16),
        _OrchestrationPickerRow(
          label: context.l10n.composerMainAgentPrompt,
          value: selectedPromptLabel,
          enabled: canEdit,
          onTap: !canEdit
              ? null
              : () => _showOrchestrationOptionSheet(
                  context,
                  title: context.l10n.composerMainAgentPrompt,
                  options: [
                    _OrchestrationPickerOption(
                      value: builtinMainPromptValue,
                      title: context.l10n.composerBuiltinMainAgentPrompt,
                    ),
                    for (final prompt in mainAgentPrompts)
                      _OrchestrationPickerOption(
                        value: prompt.id,
                        title: prompt.name,
                      ),
                  ],
                  selectedValue: mainPromptValue,
                  onSelected: (value) => applyPatch(
                    mainPrompt: value == builtinMainPromptValue
                        ? const BuiltinMainAgentPromptSelection()
                        : CustomAppendMainAgentPromptSelection(promptId: value),
                  ),
                ),
        ),
        const EcoGroupedDivider(indent: 16),
        _OrchestrationPickerRow(
          label: context.l10n.composerSubagentOrchestration,
          value: selectedSubagentLabel,
          detail: selectedSubagentDetail,
          enabled: canEdit,
          onTap: !canEdit
              ? null
              : () => _showOrchestrationOptionSheet(
                  context,
                  title: context.l10n.composerSubagentOrchestration,
                  options: [
                    _OrchestrationPickerOption(
                      value: subagentsNoneValue,
                      title: context.l10n.composerNoSubagentOrchestration,
                    ),
                    for (final orchestration in subagentOrchestrations)
                      _OrchestrationPickerOption(
                        value: orchestration.id,
                        title: orchestration.name,
                        subtitle: context.l10n.composerAgentsCount(
                          orchestration.agents.length,
                        ),
                      ),
                  ],
                  selectedValue: subagentOrchestrationId,
                  onSelected: (value) => applyPatch(
                    subagents: value == subagentsNoneValue
                        ? const NoneSubagentSelection()
                        : OrchestrationSubagentSelection(
                            orchestrationId: value,
                          ),
                  ),
                ),
        ),
      ]);
    }
    if (showAuxiliaryModelPicker) {
      if (children.isNotEmpty) {
        children.add(const EcoGroupedDivider(indent: 16));
      }
      children.add(
        _OrchestrationPickerRow(
          label: context.l10n.composerAuxiliaryModel,
          value: runtimeConfig.auxiliaryModel == null
              ? context.l10n.commonNotConfigured
              : shortenModelId(runtimeConfig.auxiliaryModel!.modelId),
          enabled: canEditModels,
          onTap: !canEditModels
              ? null
              : () => showComposerAuxiliaryModelPickerSheet(
                  context,
                  runtimeConfig: runtimeConfig,
                  threadId: threadId,
                  canEdit: canEditModels,
                  onChanged: onChanged,
                  mainAgentConfigId: mainAgentConfigId,
                  isAcp: isAcp,
                ),
        ),
      );
    }
    if (showApprovalModelPicker) {
      if (children.isNotEmpty) {
        children.add(const EcoGroupedDivider(indent: 16));
      }
      children.add(
        _OrchestrationPickerRow(
          label: context.l10n.composerApprovalModel,
          value: runtimeConfig.approvalModel == null
              ? context.l10n.commonNotConfigured
              : shortenModelId(runtimeConfig.approvalModel!.modelId),
          enabled: canEditModels,
          onTap: !canEditModels
              ? null
              : () => showComposerApprovalModelPickerSheet(
                  context,
                  runtimeConfig: runtimeConfig,
                  threadId: threadId,
                  canEdit: canEditModels,
                  onChanged: onChanged,
                  mainAgentConfigId: mainAgentConfigId,
                  isAcp: isAcp,
                ),
        ),
      );
    }
    if (showVisionModelPicker) {
      if (children.isNotEmpty) {
        children.add(const EcoGroupedDivider(indent: 16));
      }
      children.add(
        _OrchestrationPickerRow(
          label: context.l10n.composerVisionModel,
          value: runtimeConfig.visionModel == null
              ? context.l10n.commonNotConfigured
              : shortenModelId(runtimeConfig.visionModel!.modelId),
          enabled: canEditModels,
          onTap: !canEditModels
              ? null
              : () => showComposerVisionModelPickerSheet(
                  context,
                  runtimeConfig: runtimeConfig,
                  threadId: threadId,
                  canEdit: canEditModels,
                  onChanged: onChanged,
                  mainAgentConfigId: mainAgentConfigId,
                  isAcp: isAcp,
                ),
        ),
      );
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    );
  }
}

class _OrchestrationPickerOption {
  const _OrchestrationPickerOption({
    required this.value,
    required this.title,
    this.subtitle,
  });

  final String value;
  final String title;
  final String? subtitle;
}

class _OrchestrationPickerRow extends StatelessWidget {
  const _OrchestrationPickerRow({
    required this.label,
    required this.value,
    this.detail,
    required this.enabled,
    this.onTap,
  });

  final String label;
  final String value;
  final String? detail;
  final bool enabled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final colors = ecoColors(context);
    final canTap = enabled && onTap != null;
    final valueColor = enabled ? colors.textSecondary : colors.textMuted;

    return EcoGroupedTile(
      onTap: canTap
          ? () {
              HapticFeedback.selectionClick();
              onTap!();
            }
          : null,
      padding: const EdgeInsets.fromLTRB(16, 12, 12, 12),
      child: Row(
        children: [
          Expanded(
            flex: 5,
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                fontSize: 17,
                letterSpacing: -0.2,
                color: enabled ? colors.textPrimary : colors.textMuted,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            flex: 7,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                Flexible(
                  child: Text(
                    value,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.end,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: valueColor,
                      fontSize: 15,
                      letterSpacing: -0.1,
                      height: 1.2,
                    ),
                  ),
                ),
                if (detail != null && detail!.trim().isNotEmpty) ...[
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      detail!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.end,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colors.textMuted,
                        fontSize: 13,
                        letterSpacing: -0.08,
                        height: 1.2,
                      ),
                    ),
                  ),
                ],
                if (canTap) ...[
                  const SizedBox(width: 4),
                  Icon(
                    EcoIcons.chevronRight,
                    size: 16,
                    color: colors.textMuted.withValues(alpha: 0.7),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

Future<void> _showOrchestrationOptionSheet(
  BuildContext context, {
  required String title,
  required List<_OrchestrationPickerOption> options,
  required String selectedValue,
  required ValueChanged<String> onSelected,
}) {
  return showEcoActionSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) => EcoSheetScaffold(
      title: title,
      maxHeightFactor: 0.62,
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 8),
        children: [
          EcoGroupedSection(
            topSpacing: 4,
            child: Column(
              children: [
                for (var i = 0; i < options.length; i++) ...[
                  if (i > 0) const EcoGroupedDivider(indent: 16),
                  EcoSheetOptionTile(
                    title: options[i].title,
                    subtitle: options[i].subtitle,
                    selected: options[i].value == selectedValue,
                    onTap: () {
                      HapticFeedback.selectionClick();
                      onSelected(options[i].value);
                      Navigator.pop(context);
                    },
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

class _ComposerSubagentSwitchList extends ConsumerWidget {
  const _ComposerSubagentSwitchList({
    required this.fallbackConfig,
    required this.threadId,
    required this.snapshot,
    required this.canEdit,
    required this.onChanged,
  });

  final ThreadRuntimeConfigInput fallbackConfig;
  final String threadId;
  final ResolvedOrchestrationSnapshot? snapshot;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final runtimeConfig = watchedComposerRuntimeConfig(ref, fallbackConfig);
    final roles = configuredOrchestrationSubagentRoles(snapshot);
    if (roles.isEmpty) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        child: Text(
          context.l10n.composerNoSubagents,
          style: Theme.of(
            context,
          ).textTheme.bodyMedium?.copyWith(color: ecoColors(context).textMuted),
        ),
      );
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < roles.length; i++) ...[
          if (i > 0) const EcoGroupedDivider(indent: 16),
          Builder(
            builder: (context) {
              final role = roles[i];
              final enabled = isRuntimeSubagentEnabled(
                runtimeConfig.subagentEnabled,
                role,
              );
              final toggleable =
                  canEdit && isSubagentToggleable(snapshot, role);
              final configured = isSubagentConfiguredInSnapshot(snapshot, role);
              return EcoSheetSwitchTile(
                title: _subagentRoleLabels[role] ?? role,
                subtitle: !configured
                    ? context.l10n.composerOrchestrationNotConfigured
                    : enabled
                    ? context.l10n.commonEnabled
                    : context.l10n.commonDisabled,
                value: enabled,
                enabled: toggleable,
                onChanged: !toggleable
                    ? null
                    : (value) {
                        final next = Map<String, bool>.from(
                          normalizedRuntimeSubagentEnabled(
                            runtimeConfig.subagentEnabled,
                          ),
                        );
                        next[role] = value;
                        persistRuntimeConfig(
                          ref,
                          previousConfig: runtimeConfig,
                          reportFailure: true,
                          threadId: threadId,
                          config: runtimeConfig.copyWith(subagentEnabled: next),
                          onChanged: onChanged,
                        );
                      },
              );
            },
          ),
        ],
      ],
    );
  }
}

ThreadRuntimeConfigInput watchedComposerRuntimeConfig(
  WidgetRef ref,
  ThreadRuntimeConfigInput fallback,
) {
  return ref.watch(runtimeConfigProvider) ?? fallback;
}

enum ComposerRouteCategory { integrations, mcp, skills, subagents }

Future<void> showComposerRouteCategorySheet({
  required BuildContext context,
  required ThreadRuntimeConfigInput runtimeConfig,
  required String threadId,
  required bool canEdit,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  required String workspacePath,
  required ComposerRouteCategory category,
}) {
  return showEcoActionSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) => ComposerRouteSheet(
      fallbackConfig: runtimeConfig,
      threadId: threadId,
      canEdit: canEdit,
      onChanged: onChanged,
      workspacePath: workspacePath,
      initialCategory: category,
      lockCategory: true,
    ),
  );
}

class ComposerRouteSheet extends ConsumerStatefulWidget {
  const ComposerRouteSheet({
    super.key,
    required this.fallbackConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    this.workspacePath = '',
    this.initialCategory = ComposerRouteCategory.mcp,
    this.lockCategory = false,
  });

  final ThreadRuntimeConfigInput fallbackConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final String workspacePath;
  final ComposerRouteCategory initialCategory;

  /// When true, hides the category grid and shows only [initialCategory].
  final bool lockCategory;

  @override
  ConsumerState<ComposerRouteSheet> createState() => _ComposerRouteSheetState();
}

class _ComposerRouteSheetState extends ConsumerState<ComposerRouteSheet> {
  late ComposerRouteCategory _selectedCategory = widget.initialCategory;

  ThreadRuntimeConfigInput get fallbackConfig => widget.fallbackConfig;
  String get threadId => widget.threadId;
  bool get canEdit => widget.canEdit;
  ValueChanged<ThreadRuntimeConfigInput> get onChanged => widget.onChanged;
  String get workspacePath => widget.workspacePath;

  @override
  Widget build(BuildContext context) {
    final runtimeConfig = watchedComposerRuntimeConfig(
      ref,
      widget.fallbackConfig,
    );
    final modelSettings = ref.watch(modelSettingsProvider).valueOrNull;
    final workflow = ref.watch(workflowSettingsProvider).valueOrNull;
    final integrationAvailabilityState = ref.watch(
      integrationAvailabilityProvider,
    );
    final integrationAvailability = integrationAvailabilityState.valueOrNull;
    final projectIntegrations = widget.workspacePath.isEmpty
        ? null
        : ref
              .watch(projectIntegrationsSettingsProvider(widget.workspacePath))
              .valueOrNull;
    final integrations =
        integrationAvailability?.integrations ??
        const <IntegrationAvailabilityItem>[];
    final draftConfigProvider = widget.threadId.isEmpty
        ? newThreadComposerRuntimeConfigProvider((
            runtimeConfig: runtimeConfig,
            workspacePath: widget.workspacePath,
          ))
        : null;
    final draftConfig = draftConfigProvider == null
        ? null
        : ref.watch(draftConfigProvider);
    final integrationsEnabled =
        draftConfig?.valueOrNull?.integrationsEnabled ??
        runtimeConfig.integrationsEnabled ??
        projectIntegrations?.enabled ??
        workflow?.integrationsEnabled ??
        const <String, bool>{};
    final integrationsUnavailable =
        (draftConfig?.hasError == true && draftConfig?.hasValue == false) ||
        (integrationAvailabilityState.hasError &&
            !integrationAvailabilityState.hasValue) ||
        (integrationAvailabilityState.hasValue &&
            integrationAvailability == null);
    final integrationsLoading =
        (draftConfig?.isLoading == true && draftConfig?.hasValue == false) ||
        (integrationAvailabilityState.isLoading &&
            !integrationAvailabilityState.hasValue);
    final integrationsSummary = integrationsLoading
        ? '…'
        : integrationsUnavailable
        ? '!'
        : '${integrationsEnabled.values.where((value) => value).length}/${integrations.length}';
    final mcpServers =
        ref.watch(mcpSettingsProvider).valueOrNull?.servers ?? const [];
    final enabledMcpServers = mcpServers
        .where((server) => server.enabled && server.name.trim().isNotEmpty)
        .toList(growable: false);
    final mcpEnabledSettings = resolveComposerMcpSettings(
      servers: mcpServers,
      runtimeConfig: runtimeConfig,
      snapshot: resolveThreadOrchestrationSnapshot(
        modelSettings,
        runtimeConfig,
      ),
      remembered: workflow?.mcpServersEnabled,
    );
    final skillsResult = widget.workspacePath.isEmpty
        ? null
        : ref.watch(composerSkillsProvider(widget.workspacePath)).valueOrNull;
    final projectSkillsSettings = widget.workspacePath.isEmpty
        ? null
        : ref
              .watch(projectSkillsSettingsProvider(widget.workspacePath))
              .valueOrNull;
    final skills = skillsResult?.allSkills ?? const <SkillInfo>[];
    final skillsEnabled = _deriveComposerSkillsEnabled(
      skills,
      runtimeConfig.skillsEnabled,
      projectSkillsSettings?.enabledByPath,
    );
    final snapshot = resolveThreadOrchestrationSnapshot(
      modelSettings,
      runtimeConfig,
    );

    final categories = [
      (
        value: ComposerRouteCategory.integrations,
        label: context.l10n.composerIntegrations,
        summary: integrationsSummary,
        icon: Icons.extension_outlined,
      ),
      (
        value: ComposerRouteCategory.mcp,
        label: context.l10n.composerMcp,
        summary:
            '${mcpEnabledSettings.values.where((value) => value).length}/${enabledMcpServers.length}',
        icon: EcoIcons.mcp,
      ),
      (
        value: ComposerRouteCategory.skills,
        label: context.l10n.composerSkills,
        summary:
            '${skillsEnabled.values.where((value) => value).length}/${skills.length}',
        icon: EcoIcons.skills,
      ),
      (
        value: ComposerRouteCategory.subagents,
        label: context.l10n.composerSubagents,
        summary: _firstEnabledSubagentLabel(
          runtimeConfig,
          snapshot,
          context.l10n,
        ),
        icon: EcoIcons.subagents,
      ),
    ];
    final selected = categories.firstWhere(
      (category) => category.value == _selectedCategory,
    );
    final lockCategory = widget.lockCategory;

    return EcoSheetScaffold(
      title: lockCategory
          ? selected.label
          : context.l10n.composerOrchestrationComponents,
      subtitle: context.l10n.composerSessionOnly,
      maxHeightFactor: 0.86,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!lockCategory)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 2, 16, 12),
              child: GridView.builder(
                shrinkWrap: true,
                primary: false,
                physics: const NeverScrollableScrollPhysics(),
                gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: 2,
                  mainAxisSpacing: 8,
                  crossAxisSpacing: 8,
                  childAspectRatio: 1.25,
                ),
                itemCount: categories.length,
                itemBuilder: (context, index) {
                  final category = categories[index];
                  return _ComposerRouteCategoryTile(
                    label: category.label,
                    summary: category.summary,
                    icon: category.icon,
                    selected: category.value == _selectedCategory,
                    onTap: () {
                      if (category.value == _selectedCategory) return;
                      HapticFeedback.selectionClick();
                      setState(() => _selectedCategory = category.value);
                    },
                  );
                },
              ),
            ),
          if (!lockCategory)
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      selected.label,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                        letterSpacing: -0.25,
                      ),
                    ),
                  ),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 180),
                    child: Text(
                      selected.summary,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.end,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: ecoColors(context).textMuted,
                      ),
                    ),
                  ),
                ],
              ),
            )
          else
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
              child: Align(
                alignment: Alignment.centerRight,
                child: Text(
                  selected.summary,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: ecoColors(context).textMuted,
                  ),
                ),
              ),
            ),
          Expanded(
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 180),
              switchInCurve: Curves.easeOutCubic,
              switchOutCurve: Curves.easeInCubic,
              transitionBuilder: (child, animation) =>
                  FadeTransition(opacity: animation, child: child),
              child: ListView(
                key: ValueKey(_selectedCategory),
                padding: const EdgeInsets.only(bottom: 8),
                children: [
                  if (_selectedCategory == ComposerRouteCategory.subagents)
                    EcoGroupedSection(
                      label: context.l10n.composerSubagents,
                      topSpacing: snapshot == null ? 4 : 20,
                      footer: canEdit
                          ? null
                          : context.l10n.composerOrchestrationLocked,
                      child: Column(
                        children: [
                          EcoGroupedTile(
                            padding: const EdgeInsets.fromLTRB(16, 12, 14, 12),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        context.l10n.composerMainAgent,
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodyLarge
                                            ?.copyWith(
                                              fontSize: 17,
                                              letterSpacing: -0.2,
                                            ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        context.l10n.composerAlwaysEnabled,
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodySmall
                                            ?.copyWith(
                                              color: ecoColors(
                                                context,
                                              ).textMuted,
                                            ),
                                      ),
                                    ],
                                  ),
                                ),
                                DecoratedBox(
                                  decoration: BoxDecoration(
                                    color: ecoColors(context).statusAllowBg,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 4,
                                    ),
                                    child: Text(
                                      context.l10n.commonEnable,
                                      style: TextStyle(
                                        color: ecoColors(
                                          context,
                                        ).statusAllowText,
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const EcoGroupedDivider(indent: 16),
                          _ComposerSubagentSwitchList(
                            fallbackConfig: fallbackConfig,
                            threadId: threadId,
                            snapshot: snapshot,
                            canEdit: canEdit,
                            onChanged: onChanged,
                          ),
                        ],
                      ),
                    ),
                  if (_selectedCategory == ComposerRouteCategory.integrations &&
                      integrationsLoading)
                    _ComposerRouteEmptyState(
                      message: context.l10n.commonLoading,
                    ),
                  if (_selectedCategory == ComposerRouteCategory.integrations &&
                      integrationsUnavailable)
                    _ComposerRouteErrorState(
                      message: context.l10n.composerIntegrationsLoadFailed,
                      onRetry: () {
                        ref.invalidate(integrationAvailabilityProvider);
                        if (draftConfigProvider != null) {
                          if (workspacePath.isEmpty) {
                            ref.invalidate(workflowSettingsProvider);
                          } else {
                            ref.invalidate(
                              projectIntegrationsSettingsProvider(
                                workspacePath,
                              ),
                            );
                          }
                          ref.invalidate(draftConfigProvider);
                        }
                      },
                    ),
                  if (_selectedCategory == ComposerRouteCategory.integrations &&
                      !integrationsLoading &&
                      !integrationsUnavailable &&
                      integrations.isNotEmpty)
                    EcoGroupedSection(
                      label: context.l10n.composerIntegrations,
                      topSpacing: 20,
                      footer: context.l10n.composerIntegrationsHint,
                      child: Column(
                        children: [
                          for (var i = 0; i < integrations.length; i++) ...[
                            if (i > 0) const EcoGroupedDivider(indent: 16),
                            Builder(
                              builder: (context) {
                                final integration = integrations[i];
                                final enabled =
                                    integrationsEnabled[integration.id] ??
                                    false;
                                final title = switch (integration.id) {
                                  'browser' => context.l10n.composerBrowser,
                                  'imageGeneration' =>
                                    context.l10n.composerImageGeneration,
                                  'computerUse' =>
                                    context.l10n.composerComputerUse,
                                  'asr' =>
                                    context.l10n.composerSpeechRecognition,
                                  'tts' =>
                                    context.l10n.composerReferencesSpeech,
                                  _ => integration.id,
                                };
                                return EcoSheetSwitchTile(
                                  title: title,
                                  subtitle: integration.available
                                      ? integration.activeProfileName ??
                                            context.l10n.commonEnabled
                                      : integration.reason ??
                                            context.l10n.commonDisabled,
                                  value: enabled,
                                  enabled: canEdit && integration.available,
                                  onChanged: !canEdit || !integration.available
                                      ? null
                                      : (value) async {
                                          final next = Map<String, bool>.from(
                                            integrationsEnabled,
                                          )..[integration.id] = value;
                                          persistRuntimeConfig(
                                            ref,
                                            previousConfig: runtimeConfig,
                                            reportFailure: true,
                                            threadId: threadId,
                                            config: runtimeConfig.copyWith(
                                              integrationsEnabled: next,
                                            ),
                                            onChanged: onChanged,
                                          );
                                          if (workspacePath.isNotEmpty) {
                                            await ref
                                                .read(desktopRpcProvider)
                                                ?.saveProjectIntegrationsSettings(
                                                  ProjectIntegrationsSettingsSnapshot(
                                                    workspacePath:
                                                        workspacePath,
                                                    enabled: next,
                                                  ),
                                                );
                                            ref.invalidate(
                                              projectIntegrationsSettingsProvider(
                                                workspacePath,
                                              ),
                                            );
                                          }
                                        },
                                );
                              },
                            ),
                          ],
                        ],
                      ),
                    ),
                  if (_selectedCategory == ComposerRouteCategory.integrations &&
                      integrationAvailability != null &&
                      integrations.isEmpty)
                    _ComposerRouteEmptyState(
                      message: context.l10n.composerNoIntegrations,
                    ),
                  if (_selectedCategory == ComposerRouteCategory.mcp &&
                      enabledMcpServers.isNotEmpty)
                    EcoGroupedSection(
                      label: context.l10n.composerMcp,
                      topSpacing: 20,
                      footer: canEdit
                          ? context.l10n.composerMcpDisabledHint
                          : null,
                      child: Column(
                        children: [
                          for (
                            var i = 0;
                            i < enabledMcpServers.length;
                            i++
                          ) ...[
                            if (i > 0) const EcoGroupedDivider(indent: 16),
                            Builder(
                              builder: (context) {
                                final server = enabledMcpServers[i];
                                final serverKey = sanitizeMcpServerName(
                                  server.name,
                                );
                                final enabled =
                                    mcpEnabledSettings[serverKey] ?? false;
                                return EcoSheetSwitchTile(
                                  title: server.name,
                                  subtitle: server.transport,
                                  value: enabled,
                                  enabled: canEdit,
                                  onChanged: !canEdit
                                      ? null
                                      : (value) async {
                                          final nextSettings =
                                              Map<String, bool>.from(
                                                mcpEnabledSettings,
                                              )..[serverKey] = value;
                                          persistRuntimeConfig(
                                            ref,
                                            previousConfig: runtimeConfig,
                                            reportFailure: true,
                                            threadId: threadId,
                                            config: runtimeConfig.copyWith(
                                              mcpServersEnabled: nextSettings,
                                            ),
                                            onChanged: onChanged,
                                          );
                                          await persistComposerMcpWorkflowDefaults(
                                            ref,
                                            mcpServersEnabled: nextSettings,
                                          );
                                        },
                                );
                              },
                            ),
                          ],
                        ],
                      ),
                    ),
                  if (_selectedCategory == ComposerRouteCategory.mcp &&
                      enabledMcpServers.isEmpty)
                    _ComposerRouteEmptyState(
                      message: context.l10n.composerNoMcpServers,
                    ),
                  if (_selectedCategory == ComposerRouteCategory.skills &&
                      skills.isEmpty)
                    _ComposerRouteEmptyState(
                      message: context.l10n.composerNoSkills,
                    ),
                  if (_selectedCategory == ComposerRouteCategory.skills &&
                      skills.isNotEmpty)
                    EcoGroupedSection(
                      label: context.l10n.composerSkills,
                      topSpacing: 20,
                      footer: canEdit ? context.l10n.composerSkillsHint : null,
                      child: Column(
                        children: [
                          for (var i = 0; i < skills.length; i++) ...[
                            if (i > 0) const EcoGroupedDivider(indent: 16),
                            Builder(
                              builder: (context) {
                                final skill = skills[i];
                                final key = skill.settingsId;
                                final enabled = skillsEnabled[key] ?? false;
                                return EcoSheetSwitchTile(
                                  title: skill.name,
                                  subtitle: skill.source == 'project'
                                      ? context.l10n.composerProjectSkill(
                                          skill.layout,
                                        )
                                      : context.l10n.composerUserSkill(
                                          skill.layout,
                                        ),
                                  value: enabled,
                                  enabled: canEdit,
                                  onChanged: !canEdit
                                      ? null
                                      : (value) async {
                                          final nextSettings =
                                              Map<String, bool>.from(
                                                skillsEnabled,
                                              )..[key] = value;
                                          persistRuntimeConfig(
                                            ref,
                                            previousConfig: runtimeConfig,
                                            reportFailure: true,
                                            threadId: threadId,
                                            config: runtimeConfig.copyWith(
                                              skillsEnabled: nextSettings,
                                            ),
                                            onChanged: onChanged,
                                          );
                                          if (workspacePath.isNotEmpty) {
                                            final rpc = ref.read(
                                              desktopRpcProvider,
                                            );
                                            await rpc
                                                ?.saveProjectSkillsSettings(
                                                  ProjectSkillsSettingsSnapshot(
                                                    workspacePath:
                                                        workspacePath,
                                                    enabledByPath: nextSettings,
                                                  ),
                                                );
                                            ref.invalidate(
                                              projectSkillsSettingsProvider(
                                                workspacePath,
                                              ),
                                            );
                                          }
                                        },
                                );
                              },
                            ),
                          ],
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ComposerRouteEmptyState extends StatelessWidget {
  const _ComposerRouteEmptyState({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 24, 16, 0),
      child: Text(
        message,
        style: Theme.of(
          context,
        ).textTheme.bodyMedium?.copyWith(color: ecoColors(context).textMuted),
      ),
    );
  }
}

class _ComposerRouteErrorState extends StatelessWidget {
  const _ComposerRouteErrorState({
    required this.message,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 24, 16, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            message,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: ecoColors(context).textMuted,
            ),
          ),
          const SizedBox(height: 8),
          TextButton.icon(
            onPressed: onRetry,
            icon: const Icon(Icons.refresh, size: 18),
            label: Text(context.l10n.commonRetry),
          ),
        ],
      ),
    );
  }
}

class _ComposerRouteCategoryTile extends StatelessWidget {
  const _ComposerRouteCategoryTile({
    required this.label,
    required this.summary,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final String summary;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = ecoColors(context);
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      child: AnimatedScale(
        scale: selected ? 1 : 0.98,
        duration: const Duration(milliseconds: 160),
        curve: Curves.easeOutCubic,
        child: Material(
          color: selected ? colors.accentSoft : colors.cardSurface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(8),
            side: BorderSide(
              width: 0.5,
              color: selected
                  ? colors.accent.withValues(alpha: 0.3)
                  : colors.cardSurfaceBorder,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 8),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        icon,
                        size: 17,
                        color: selected ? colors.accent : colors.textSecondary,
                      ),
                      const SizedBox(width: 4),
                      Flexible(
                        child: Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: selected
                                    ? colors.accent
                                    : colors.textPrimary,
                                fontSize: 12,
                                fontWeight: selected
                                    ? FontWeight.w600
                                    : FontWeight.w500,
                                letterSpacing: 0,
                              ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 5),
                  Text(
                    summary,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: colors.textMuted,
                      fontSize: 10,
                      fontWeight: FontWeight.w400,
                      letterSpacing: 0,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

String _firstEnabledSubagentLabel(
  ThreadRuntimeConfigInput runtimeConfig,
  ResolvedOrchestrationSnapshot? snapshot,
  AppLocalizations l10n,
) {
  for (final role in configuredOrchestrationSubagentRoles(snapshot)) {
    if (isRuntimeSubagentEnabled(runtimeConfig.subagentEnabled, role)) {
      return _subagentRoleLabels[role] ?? role;
    }
  }
  return l10n.composerNotEnabled;
}

class ComposerAuxiliaryModelSection extends ConsumerWidget {
  const ComposerAuxiliaryModelSection({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    required this.mainAgentConfigId,
    this.closeOnSelect = true,
    this.topSpacing = 20,
    this.showSectionHeader = true,
    this.isAcp = false,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final String mainAgentConfigId;
  final bool closeOnSelect;
  final double topSpacing;
  final bool showSectionHeader;
  final bool isAcp;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    void select(OrchestrationModelRef? option) {
      final selection = option == null
          ? null
          : AuxiliaryModelSelection(
              providerId: option.providerId,
              modelId: option.modelId,
              candidateModelId: option.candidateModelId!,
              accountId: option.accountId,
            );
      var next = option == null
          ? runtimeConfig.copyWith(clearAuxiliaryModel: true)
          : runtimeConfig.copyWith(auxiliaryModel: selection);
      persistRuntimeConfig(
        ref,
        previousConfig: runtimeConfig,
        reportFailure: true,
        threadId: threadId,
        config: next,
        onChanged: onChanged,
      );
      persistAuxiliaryModelWorkflowDefault(
        ref,
        selection: selection,
      ).catchError((_) {});
      if (closeOnSelect) {
        Navigator.pop(context);
      }
    }

    return _auxiliaryModelSection(
      context,
      child: Column(
        children: [
          EcoSheetOptionTile(
            title: context.l10n.commonNotConfigured,
            subtitle: context.l10n.composerAuxiliaryModelManualFallback,
            selected: runtimeConfig.auxiliaryModel == null,
            enabled: canEdit,
            onTap: !canEdit ? null : () => select(null),
          ),
          ComposerStatelessModelPicker(
            selectedModel: runtimeConfig.auxiliaryModel == null
                ? null
                : OrchestrationModelRef(
                    providerId: runtimeConfig.auxiliaryModel!.providerId,
                    modelId: runtimeConfig.auxiliaryModel!.modelId,
                    candidateModelId:
                        runtimeConfig.auxiliaryModel!.candidateModelId,
                    accountId: runtimeConfig.auxiliaryModel!.accountId,
                  ),
            enabled: canEdit,
            mainAgentConfigId: mainAgentConfigId,
            approval: false,
            onSelected: select,
          ),
        ],
      ),
    );
  }

  Widget _auxiliaryModelSection(BuildContext context, {required Widget child}) {
    return EcoGroupedSection(
      label: showSectionHeader ? context.l10n.composerAuxiliaryModel : null,
      caption: showSectionHeader
          ? (isAcp
                ? context.l10n.composerAuxiliaryModelHintAcp
                : context.l10n.composerAuxiliaryModelHint)
          : null,
      topSpacing: topSpacing,
      child: child,
    );
  }
}

Future<void> showComposerAuxiliaryModelPickerSheet(
  BuildContext context, {
  required ThreadRuntimeConfigInput runtimeConfig,
  required String threadId,
  required bool canEdit,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  required String mainAgentConfigId,
  bool isAcp = false,
}) {
  return showEcoActionSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) => EcoSheetScaffold(
      title: context.l10n.composerAuxiliaryModel,
      subtitle: isAcp
          ? context.l10n.composerAuxiliaryModelHintAcp
          : context.l10n.composerAuxiliaryModelHint,
      maxHeightFactor: 0.7,
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 8),
        children: [
          ComposerAuxiliaryModelSection(
            runtimeConfig: runtimeConfig,
            threadId: threadId,
            canEdit: canEdit,
            onChanged: onChanged,
            mainAgentConfigId: mainAgentConfigId,
            topSpacing: 4,
            showSectionHeader: false,
            isAcp: isAcp,
          ),
        ],
      ),
    ),
  );
}

class ComposerApprovalModelSection extends ConsumerWidget {
  const ComposerApprovalModelSection({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    required this.mainAgentConfigId,
    this.closeOnSelect = true,
    this.topSpacing = 20,
    this.showSectionHeader = true,
    this.isAcp = false,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final String mainAgentConfigId;
  final bool closeOnSelect;
  final double topSpacing;
  final bool showSectionHeader;
  final bool isAcp;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    void select(OrchestrationModelRef? option) {
      final selection = option == null
          ? null
          : ApprovalModelSelection(
              providerId: option.providerId,
              modelId: option.modelId,
              candidateModelId: option.candidateModelId!,
              accountId: option.accountId,
            );
      var next = option == null
          ? runtimeConfig.copyWith(clearApprovalModel: true)
          : runtimeConfig.copyWith(approvalModel: selection);
      next = downgradeApprovalDependentFeatures(next);
      persistRuntimeConfig(
        ref,
        previousConfig: runtimeConfig,
        reportFailure: true,
        threadId: threadId,
        config: next,
        onChanged: onChanged,
      );
      persistApprovalModelWorkflowDefault(ref, selection: selection).catchError(
        (Object error) {
          if (context.mounted) {
            ScaffoldMessenger.of(
              context,
            ).showSnackBar(SnackBar(content: Text(error.toString())));
          }
        },
      );
      if (closeOnSelect) {
        Navigator.pop(context);
      }
    }

    return _approvalModelSection(
      context,
      child: Column(
        children: [
          EcoSheetOptionTile(
            title: context.l10n.commonNotConfigured,
            subtitle: context.l10n.composerApprovalModelManualFallback,
            selected: runtimeConfig.approvalModel == null,
            enabled: canEdit,
            onTap: !canEdit ? null : () => select(null),
          ),
          ComposerStatelessModelPicker(
            selectedModel: runtimeConfig.approvalModel == null
                ? null
                : OrchestrationModelRef(
                    providerId: runtimeConfig.approvalModel!.providerId,
                    modelId: runtimeConfig.approvalModel!.modelId,
                    candidateModelId:
                        runtimeConfig.approvalModel!.candidateModelId,
                    accountId: runtimeConfig.approvalModel!.accountId,
                  ),
            enabled: canEdit,
            mainAgentConfigId: mainAgentConfigId,
            approval: true,
            onSelected: select,
          ),
        ],
      ),
    );
  }

  Widget _approvalModelSection(BuildContext context, {required Widget child}) {
    return EcoGroupedSection(
      label: showSectionHeader ? context.l10n.composerApprovalModel : null,
      caption: showSectionHeader
          ? (isAcp
                ? context.l10n.composerApprovalModelHintAcp
                : context.l10n.composerApprovalModelHint)
          : null,
      topSpacing: topSpacing,
      child: child,
    );
  }
}

Future<void> showComposerApprovalModelPickerSheet(
  BuildContext context, {
  required ThreadRuntimeConfigInput runtimeConfig,
  required String threadId,
  required bool canEdit,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  required String mainAgentConfigId,
  bool isAcp = false,
}) {
  return showEcoActionSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) => EcoSheetScaffold(
      title: context.l10n.composerApprovalModel,
      subtitle: isAcp
          ? context.l10n.composerApprovalModelHintAcp
          : context.l10n.composerApprovalModelHint,
      maxHeightFactor: 0.7,
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 8),
        children: [
          ComposerApprovalModelSection(
            runtimeConfig: runtimeConfig,
            threadId: threadId,
            canEdit: canEdit,
            onChanged: onChanged,
            mainAgentConfigId: mainAgentConfigId,
            topSpacing: 4,
            showSectionHeader: false,
            isAcp: isAcp,
          ),
        ],
      ),
    ),
  );
}

class ComposerVisionModelSection extends ConsumerWidget {
  const ComposerVisionModelSection({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    required this.mainAgentConfigId,
    this.closeOnSelect = true,
    this.topSpacing = 20,
    this.isAcp = false,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final String mainAgentConfigId;
  final bool closeOnSelect;
  final double topSpacing;
  final bool isAcp;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    void select(OrchestrationModelRef? option) {
      final selection = option == null
          ? null
          : VisionModelSelection(
              providerId: option.providerId,
              modelId: option.modelId,
              candidateModelId: option.candidateModelId!,
              accountId: option.accountId,
            );
      final next = option == null
          ? runtimeConfig.copyWith(clearVisionModel: true)
          : runtimeConfig.copyWith(visionModel: selection);
      persistRuntimeConfig(
        ref,
        previousConfig: runtimeConfig,
        reportFailure: true,
        threadId: threadId,
        config: next,
        onChanged: onChanged,
      );
      persistVisionModelWorkflowDefault(
        ref,
        selection: selection,
      ).catchError((_) {});
      if (closeOnSelect) {
        Navigator.pop(context);
      }
    }

    return EcoGroupedSection(
      label: context.l10n.composerVisionModel,
      caption: isAcp
          ? context.l10n.composerVisionModelHintAcp
          : context.l10n.composerVisionModelHint,
      topSpacing: topSpacing,
      child: Column(
        children: [
          EcoSheetOptionTile(
            title: context.l10n.commonNotConfigured,
            subtitle: context.l10n.composerVisionModelFollowMain,
            selected: runtimeConfig.visionModel == null,
            enabled: canEdit,
            onTap: !canEdit ? null : () => select(null),
          ),
          ComposerStatelessModelPicker(
            selectedModel: runtimeConfig.visionModel == null
                ? null
                : OrchestrationModelRef(
                    providerId: runtimeConfig.visionModel!.providerId,
                    modelId: runtimeConfig.visionModel!.modelId,
                    candidateModelId:
                        runtimeConfig.visionModel!.candidateModelId,
                    accountId: runtimeConfig.visionModel!.accountId,
                  ),
            enabled: canEdit,
            mainAgentConfigId: mainAgentConfigId,
            approval: false,
            onSelected: select,
          ),
        ],
      ),
    );
  }
}

Future<void> showComposerVisionModelPickerSheet(
  BuildContext context, {
  required ThreadRuntimeConfigInput runtimeConfig,
  required String threadId,
  required bool canEdit,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  required String mainAgentConfigId,
  bool isAcp = false,
}) {
  return showEcoActionSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) => EcoSheetScaffold(
      title: context.l10n.composerVisionModel,
      subtitle: isAcp
          ? context.l10n.composerVisionModelHintAcp
          : context.l10n.composerVisionModelHint,
      maxHeightFactor: 0.7,
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 8),
        children: [
          ComposerVisionModelSection(
            runtimeConfig: runtimeConfig,
            threadId: threadId,
            canEdit: canEdit,
            onChanged: onChanged,
            mainAgentConfigId: mainAgentConfigId,
            topSpacing: 4,
            isAcp: isAcp,
          ),
        ],
      ),
    ),
  );
}

const composerCoreKindOptions = [
  (value: 'claude', label: 'Claude Code', badge: null, icon: EcoIcons.agent),
  (value: 'codex', label: 'Codex', badge: null, icon: EcoIcons.terminalSquare),
  (value: 'pi', label: 'π', badge: null, icon: EcoIcons.pi),
  (value: 'acp', label: 'Grok', badge: 'ACP', icon: EcoIcons.agent),
];

Map<String, bool> _deriveComposerSkillsEnabled(
  List<SkillInfo> skills,
  Map<String, bool>? existing,
  Map<String, bool>? remembered,
) {
  return {
    for (final skill in skills)
      skill.settingsId:
          existing?[skill.settingsId] ??
          remembered?[skill.settingsId] ??
          (skill.source == 'project'),
  };
}

class ComposerContextTrigger extends StatelessWidget {
  const ComposerContextTrigger({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.enabled = true,
    this.compact = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool enabled;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final child = Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: enabled ? onTap : null,
        borderRadius: BorderRadius.circular(8),
        child: Padding(
          padding: EdgeInsets.symmetric(
            horizontal: compact ? 8 : 10,
            vertical: 6,
          ),
          child: Row(
            children: [
              Icon(
                icon,
                size: 15,
                color: enabled
                    ? ecoColors(context).textSecondary
                    : ecoColors(context).textMuted,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: enabled
                        ? ecoColors(context).textPrimary
                        : ecoColors(context).textMuted,
                    fontWeight: FontWeight.w500,
                    fontSize: 12,
                  ),
                ),
              ),
              if (enabled && onTap != null)
                Icon(
                  EcoIcons.expandDown,
                  size: 14,
                  color: ecoColors(context).textMuted,
                ),
            ],
          ),
        ),
      ),
    );

    if (compact) return child;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: ecoColors(context).composerPillBg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(
          width: 0.5,
          color: ecoColors(context).composerPillBorder,
        ),
      ),
      child: child,
    );
  }
}

class ComposerToolbarTrigger extends StatelessWidget {
  const ComposerToolbarTrigger({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.enabled = true,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: enabled ? onTap : null,
        borderRadius: BorderRadius.circular(8),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                icon,
                size: 15,
                color: enabled
                    ? ecoColors(context).textSecondary
                    : ecoColors(context).textMuted,
              ),
              const SizedBox(width: 5),
              Text(
                label,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: enabled
                      ? ecoColors(context).textPrimary
                      : ecoColors(context).textMuted,
                  fontWeight: FontWeight.w500,
                  fontSize: 12,
                ),
              ),
              if (enabled && onTap != null) ...[
                const SizedBox(width: 2),
                Icon(
                  EcoIcons.expandDown,
                  size: 14,
                  color: ecoColors(context).textMuted,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class ComposerCompositionControl extends ConsumerWidget {
  const ComposerCompositionControl({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    this.compact = true,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final bool compact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final modelSettings = ref.watch(modelSettingsProvider).valueOrNull;
    final label = orchestrationCompositionSummary(modelSettings, runtimeConfig);
    final displayLabel = label.isEmpty
        ? context.l10n.composerSelectOrchestration
        : label;

    return ComposerContextTrigger(
      icon: EcoIcons.orchestration,
      label: displayLabel,
      enabled: canEdit,
      compact: compact,
      onTap: canEdit
          ? () => _showCompositionSheet(
              context,
              ref,
              runtimeConfig: runtimeConfig,
              threadId: threadId,
              onChanged: onChanged,
            )
          : null,
    );
  }

  Future<void> _showCompositionSheet(
    BuildContext context,
    WidgetRef ref, {
    required ThreadRuntimeConfigInput runtimeConfig,
    required String threadId,
    required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  }) async {
    final settings = await ref.read(modelSettingsProvider.future);
    final workflow = await ref.read(workflowSettingsProvider.future);
    final mcpServers = await ref.read(mcpSettingsProvider.future);
    if (settings == null || !context.mounted) {
      return;
    }

    await showEcoActionSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (context) => EcoSheetScaffold(
        title: context.l10n.composerSelectOrchestrationSelection,
        maxHeightFactor: 0.7,
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.only(bottom: 8),
          children: [
            EcoGroupedSection(
              topSpacing: 4,
              child: OrchestrationCompositionSelectors(
                settings: settings,
                runtimeConfig: runtimeConfig,
                threadId: threadId,
                canEdit: true,
                onChanged: onChanged,
                workspacePath: '',
                mcpServers: mcpServers?.servers ?? const [],
                rememberedMcp: workflow?.mcpServersEnabled,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

Future<void> persistProjectOrchestrationSelection(
  WidgetRef ref, {
  required String workspacePath,
  required OrchestrationSelection selection,
}) async {
  final rpc = ref.read(desktopRpcProvider);
  if (rpc == null || workspacePath.trim().isEmpty) return;
  try {
    await rpc.saveProjectOrchestrationSettings(
      ProjectOrchestrationSettingsSnapshot(
        workspacePath: workspacePath,
        orchestrationSelection: selection,
      ),
    );
    ref.invalidate(projectOrchestrationSettingsProvider(workspacePath));
  } catch (error) {
    if (ref.context.mounted) {
      ScaffoldMessenger.of(
        ref.context,
      ).showSnackBar(SnackBar(content: Text('新对话模型偏好保存失败：$error')));
    }
  }
}

class ComposerOrchestrationControl extends ConsumerWidget {
  const ComposerOrchestrationControl({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    this.compact = true,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final bool compact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final modelSettings = ref.watch(modelSettingsProvider).valueOrNull;
    final snapshot = resolveThreadOrchestrationSnapshot(
      modelSettings,
      runtimeConfig,
    );
    final enabledCount = countEnabledSubagents(runtimeConfig.subagentEnabled);
    final totalCount = countConfiguredSubagents(snapshot);
    final summary = totalCount > 0
        ? '$enabledCount/$totalCount'
        : '$enabledCount';

    return ComposerContextTrigger(
      icon: EcoIcons.subagents,
      label: compact
          ? summary
          : context.l10n.composerOrchestrationSummary(summary),
      enabled: canEdit,
      compact: compact,
      onTap: canEdit
          ? () => _showOrchestrationSheet(
              context,
              ref,
              runtimeConfig: runtimeConfig,
              threadId: threadId,
              snapshot: snapshot,
              onChanged: onChanged,
            )
          : null,
    );
  }

  Future<void> _showOrchestrationSheet(
    BuildContext context,
    WidgetRef ref, {
    required ThreadRuntimeConfigInput runtimeConfig,
    required String threadId,
    required ResolvedOrchestrationSnapshot? snapshot,
    required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  }) async {
    await showEcoActionSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (context) => EcoSheetScaffold(
        title: context.l10n.composerSubagentOrchestration,
        subtitle: context.l10n.composerSubagentOrchestrationSubtitle,
        maxHeightFactor: 0.7,
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.only(bottom: 8),
          children: [
            EcoGroupedSection(
              label: context.l10n.composerAgents,
              topSpacing: 4,
              child: Column(
                children: [
                  EcoGroupedTile(
                    padding: const EdgeInsets.fromLTRB(16, 12, 14, 12),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                context.l10n.composerMainAgent,
                                style: Theme.of(context).textTheme.bodyLarge
                                    ?.copyWith(
                                      fontSize: 17,
                                      letterSpacing: -0.2,
                                    ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                context.l10n.composerAlwaysEnabled,
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(
                                      color: ecoColors(context).textMuted,
                                    ),
                              ),
                            ],
                          ),
                        ),
                        DecoratedBox(
                          decoration: BoxDecoration(
                            color: ecoColors(context).statusAllowBg,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 4,
                            ),
                            child: Text(
                              context.l10n.commonEnable,
                              style: TextStyle(
                                color: ecoColors(context).statusAllowText,
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const EcoGroupedDivider(indent: 16),
                  _ComposerSubagentSwitchList(
                    fallbackConfig: runtimeConfig,
                    threadId: threadId,
                    snapshot: snapshot,
                    canEdit: canEdit,
                    onChanged: onChanged,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class ComposerRouteSummary extends ConsumerWidget {
  const ComposerRouteSummary({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    this.billing,
    this.contextSnapshot,
    this.threadStatus,
    this.workspacePath = '',
    this.coreKind,
    this.acpAgentId,
    this.onHarnessChanged,
    this.hostUiFeatures = AcpHostUiFeatures.showAll,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final ThreadBillingSnapshot? billing;
  final ThreadContextSnapshot? contextSnapshot;
  final String? threadStatus;
  final String workspacePath;
  final String? coreKind;
  final String? acpAgentId;
  final ComposerHarnessChanged? onHarnessChanged;
  final AcpHostUiFeatures hostUiFeatures;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isAcp = coreKind == 'acp';
    final modelSettings = isAcp
        ? null
        : ref.watch(modelSettingsProvider).valueOrNull;
    final snapshot = resolveThreadOrchestrationSnapshot(
      modelSettings,
      runtimeConfig,
    );
    final themeSource = SubagentThemeSource.fromSnapshot(snapshot);
    final antigravityAccountId = isAcp && acpAgentId == 'antigravity'
        ? runtimeConfig.antigravityAccountId?.trim()
        : null;
    final antigravityModels = isAcp && acpAgentId == 'antigravity'
        ? (threadId.isNotEmpty
                  ? ref.watch(antigravityModelsProvider(threadId)).valueOrNull
                  : (antigravityAccountId != null &&
                        antigravityAccountId.isNotEmpty)
                  ? ref
                        .watch(
                          antigravityAccountCatalogProvider((
                            accountId: antigravityAccountId,
                            modelId: null,
                          )),
                        )
                        .valueOrNull
                        ?.models
                  : const <AcpModelOption>[]) ??
              const <AcpModelOption>[]
        : const <AcpModelOption>[];
    final resolvedAntigravityModel = isAcp && acpAgentId == 'antigravity'
        ? resolveAcpSelectedModel(
            antigravityModels,
            runtimeConfig.antigravityModelId,
          )
        : (id: null, displayName: null);
    final currentMainModelId = isAcp
        ? (acpAgentId == 'antigravity'
              ? resolvedAntigravityModel.id
              : runtimeConfig.cursorModelId)
        : runtimeConfig.mainAgentModelOverride?.modelId ??
              runtimeConfig.orchestrationSelection?.mainModel?.modelId ??
              snapshot?.mainAgent.modelRef.modelId;
    final features = hostUiFeatures;
    final showBilling =
        features.showBilling &&
        (ref.watch(workflowSettingsProvider).valueOrNull?.showBilling ?? true);
    final showContextUsage =
        features.showContextUsage &&
        (acpAgentId != 'antigravity' || contextSnapshot != null);
    final occupancyPct = showContextUsage
        ? resolvePlannerOccupancyPct(contextSnapshot)
        : null;
    final showCodexQuota = usesCodexAccount(
      runtimeConfig,
      coreKind,
      resolvedSnapshot: snapshot,
    );
    final showGrokQuota =
        isAcp && (acpAgentId == 'cursor' || acpAgentId == null);
    final showAntigravityQuota =
        antigravityAccountId != null && antigravityAccountId.isNotEmpty;
    final showRing =
        showCodexQuota ||
        showAntigravityQuota ||
        showGrokQuota ||
        ((showContextUsage || showBilling) &&
            (showContextUsage ? contextSnapshot != null : billing != null));

    final changeHarness = onHarnessChanged;
    final openModelPicker = canEdit && threadId.isEmpty && changeHarness != null
        ? () => _showComposerHarnessModelPicker(
            context,
            ref,
            runtimeConfig: runtimeConfig,
            workspacePath: workspacePath,
            coreKind: coreKind,
            acpAgentId: acpAgentId,
            onHarnessChanged: changeHarness,
            onChanged: onChanged,
          )
        : null;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (isAcp)
          Flexible(
            child: ComposerAcpModelControl(
              runtimeConfig: runtimeConfig,
              threadId: threadId,
              canEdit: canEdit,
              onChanged: onChanged,
              acpAgentId: acpAgentId,
              onOpenPicker: openModelPicker,
            ),
          )
        else
          Flexible(
            child: ComposerDirectMainModelControl(
              runtimeConfig: runtimeConfig,
              threadId: threadId,
              canEdit: canEdit,
              onChanged: onChanged,
              workspacePath: workspacePath,
              coreKind: coreKind,
              onOpenPicker: openModelPicker,
            ),
          ),
        if (showRing)
          ComposerToolbarIconButton(
            onPressed: () => showThreadContextSheet(
              context: context,
              contextSnapshot: showContextUsage ? contextSnapshot : null,
              billing: showBilling ? billing : null,
              showContextUsage: showContextUsage,
              showBilling: showBilling,
              showCodexQuota: showCodexQuota,
              grokThreadId: showGrokQuota ? threadId : null,
              showAntigravityQuota: showAntigravityQuota,
              antigravityAccountId: antigravityAccountId,
              antigravityLoginGeneration:
                  runtimeConfig.antigravityLoginGeneration,
              antigravityModelDisplayName: resolvedAntigravityModel.displayName,
              currentMainModelId: currentMainModelId,
              mainAgentConfigName: snapshot?.mainAgentConfigName,
              threadStatus: threadStatus,
              themeSource: themeSource,
            ),
            tooltip:
                contextSnapshot?.error ??
                (showCodexQuota
                    ? context.l10n.codexQuotaTitle
                    : showGrokQuota
                    ? context.l10n.grokQuotaTitle
                    : showAntigravityQuota
                    ? context.l10n.antigravityQuotaTitle
                    : [
                        if (occupancyPct != null) '$occupancyPct%',
                        if (showBilling) formatBillingPillCost(billing),
                      ].join(' · ')),
            icon: contextSnapshot?.error != null
                ? Icon(
                    Icons.error_outline,
                    color: ecoColors(context).danger,
                    size: kComposerToolbarIconSize,
                  )
                : showCodexQuota
                ? const ComposerQuotaBars()
                : showGrokQuota
                ? ComposerGrokQuotaBars(threadId: threadId)
                : showAntigravityQuota
                ? ComposerAntigravityQuotaBars(
                    accountId: antigravityAccountId,
                    loginGeneration: runtimeConfig.antigravityLoginGeneration,
                    modelId: currentMainModelId,
                    modelDisplayName: resolvedAntigravityModel.displayName,
                  )
                : ComposerContextRing(
                    pct: occupancyPct ?? 0,
                    size: kComposerToolbarIconSize,
                  ),
          ),
      ],
    );
  }
}

typedef ComposerHarnessChanged =
    Future<ThreadRuntimeConfigInput?> Function(
      String coreKind,
      String? acpAgentId,
    );

typedef _Harness = ({String coreKind, String? acpAgentId});

void _showComposerHarnessModelPicker(
  BuildContext context,
  WidgetRef ref, {
  required ThreadRuntimeConfigInput runtimeConfig,
  required String workspacePath,
  required String? coreKind,
  required String? acpAgentId,
  required ComposerHarnessChanged onHarnessChanged,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
}) {
  final initialHarness = (
    coreKind: coreKind ?? '',
    acpAgentId: coreKind != 'acp'
        ? null
        : acpAgentId == 'antigravity'
        ? 'antigravity'
        : 'cursor',
  );
  var harness = initialHarness;
  if (harness.acpAgentId == 'cursor') ref.invalidate(cursorModelsProvider);
  var config = runtimeConfig;
  var switching = false;
  var saving = false;
  Object? switchError;
  unawaited(
    showEcoActionSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (context) => StatefulBuilder(
        builder: (context, setSheetState) {
          void setSaving(bool value) {
            if (context.mounted) setSheetState(() => saving = value);
          }

          void updateConfig(ThreadRuntimeConfigInput next) {
            config = next;
            onChanged(next);
          }

          Future<void> changeHarness(_Harness next) async {
            if (next == harness || switching || saving) return;
            setSheetState(() {
              switching = true;
              switchError = null;
            });
            try {
              final restored = await onHarnessChanged(
                next.coreKind,
                next.acpAgentId,
              );
              if (!context.mounted || restored == null) return;
              if (next.acpAgentId == 'cursor') {
                ref.invalidate(cursorModelsProvider);
              }
              config = restored;
              harness = next;
            } catch (error) {
              switchError = error;
            } finally {
              if (context.mounted) setSheetState(() => switching = false);
            }
          }

          final l10n = context.l10n;
          return Padding(
            padding: EdgeInsets.only(
              bottom: MediaQuery.viewInsetsOf(context).bottom,
            ),
            child: EcoSheetScaffold(
              title: l10n.composerMainModelPickerTitle,
              maxHeightFactor: 0.78,
              bottomPadding: 8,
              child: SizedBox(
                height: MediaQuery.sizeOf(context).height * 0.66,
                child: Column(
                  children: [
                    _HarnessSelector(
                      selected: harness,
                      enabled: !switching && !saving,
                      onSelected: changeHarness,
                    ),
                    if (switchError != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: Text(localizedAppError(switchError!, l10n)),
                      ),
                    Expanded(
                      child: switching
                          ? const Center(child: CircularProgressIndicator())
                          : harness.coreKind == 'acp'
                          ? _ComposerAcpModelPicker(
                              key: ValueKey(harness),
                              runtimeConfig: config,
                              threadId: '',
                              onChanged: updateConfig,
                              isAntigravity:
                                  harness.acpAgentId == 'antigravity',
                              onSavingChanged: setSaving,
                            )
                          : ComposerMainModelPicker(
                              key: ValueKey(harness),
                              embedded: true,
                              selectedModel: resolveThreadMainModel(config),
                              coreKind: harness.coreKind,
                              onSelected: (model) async {
                                setSaving(true);
                                try {
                                  await _saveComposerMainModel(
                                    ref,
                                    model: model,
                                    runtimeConfig: config,
                                    threadId: '',
                                    onChanged: updateConfig,
                                    workspacePath: workspacePath,
                                    coreKind: harness.coreKind,
                                  );
                                } finally {
                                  setSaving(false);
                                }
                              },
                            ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    ),
  );
}

class _HarnessSelector extends StatelessWidget {
  const _HarnessSelector({
    required this.selected,
    required this.enabled,
    required this.onSelected,
  });

  static const _options = [
    (
      harness: (coreKind: 'claude', acpAgentId: null),
      label: 'Claude',
      asset: 'claude',
    ),
    (
      harness: (coreKind: 'codex', acpAgentId: null),
      label: 'Codex',
      asset: 'codex',
    ),
    (harness: (coreKind: 'pi', acpAgentId: null), label: 'π', asset: 'pi'),
    (
      harness: (coreKind: 'acp', acpAgentId: 'cursor'),
      label: 'Grok',
      asset: 'cursor',
    ),
    (
      harness: (coreKind: 'acp', acpAgentId: 'antigravity'),
      label: 'Antigravity',
      asset: 'antigravity',
    ),
  ];

  final _Harness selected;
  final bool enabled;
  final ValueChanged<_Harness> onSelected;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final labelStyle = Theme.of(
      context,
    ).textTheme.labelSmall?.copyWith(fontSize: 11, fontWeight: FontWeight.w600);
    const radius = BorderRadius.all(Radius.circular(10));
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(left: 2, bottom: 6),
            child: Text(
              context.l10n.composerCoreKind,
              style: Theme.of(
                context,
              ).textTheme.labelMedium?.copyWith(color: eco.textSecondary),
            ),
          ),
          Material(
            color: eco.composerPillBg,
            borderRadius: BorderRadius.circular(14),
            clipBehavior: Clip.antiAlias,
            child: Padding(
              padding: const EdgeInsets.all(4),
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final minWidth = MediaQuery.textScalerOf(context).scale(54);
                  final width = (constraints.maxWidth / _options.length)
                      .clamp(minWidth, double.infinity)
                      .toDouble();
                  return SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        for (final option in _options)
                          SizedBox(
                            width: width,
                            child: Semantics(
                              button: true,
                              selected: option.harness == selected,
                              child: Ink(
                                decoration: BoxDecoration(
                                  color: option.harness == selected
                                      ? eco.accentSoft
                                      : Colors.transparent,
                                  borderRadius: radius,
                                ),
                                child: InkWell(
                                  borderRadius: radius,
                                  onTap: enabled
                                      ? () => onSelected(option.harness)
                                      : null,
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(
                                      vertical: 7,
                                    ),
                                    child: Column(
                                      children: [
                                        Image.asset(
                                          'assets/harness-icons/${option.asset}.png',
                                          width: 22,
                                          height: 22,
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          option.label,
                                          maxLines: 1,
                                          style: labelStyle?.copyWith(
                                            color: option.harness == selected
                                                ? eco.accentText
                                                : eco.textSecondary,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class ComposerAcpModelControl extends ConsumerStatefulWidget {
  const ComposerAcpModelControl({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    this.acpAgentId,
    this.onOpenPicker,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final String? acpAgentId;
  final VoidCallback? onOpenPicker;

  @override
  ConsumerState<ComposerAcpModelControl> createState() =>
      _ComposerAcpModelControlState();
}

class _ComposerAcpModelControlState
    extends ConsumerState<ComposerAcpModelControl> {
  @override
  Widget build(BuildContext context) {
    final isAntigravity = widget.acpAgentId == 'antigravity';
    final accountId = widget.runtimeConfig.antigravityAccountId?.trim() ?? '';
    final models = isAntigravity
        ? (widget.threadId.isNotEmpty
                  ? ref
                        .watch(antigravityModelsProvider(widget.threadId))
                        .valueOrNull
                  : accountId.isNotEmpty
                  ? ref
                        .watch(
                          antigravityAccountCatalogProvider((
                            accountId: accountId,
                            modelId: null,
                          )),
                        )
                        .valueOrNull
                        ?.models
                  : const <AcpModelOption>[]) ??
              const <AcpModelOption>[]
        : ref.watch(cursorModelsProvider).valueOrNull ??
              const <AcpModelOption>[];
    final selectedModelId = isAntigravity
        ? widget.runtimeConfig.antigravityModelId
        : widget.runtimeConfig.cursorModelId;
    final modelName =
        isAntigravity && widget.threadId.isEmpty && accountId.isEmpty
        ? context.l10n.composerMainModelPickerSelectAccount
        : resolveAcpModelDisplayName(
            models,
            selectedModelId,
            defaultName: isAntigravity ? 'Antigravity' : 'Grok',
          );
    final fullModelName = selectedModelId?.trim().isNotEmpty == true
        ? selectedModelId!.trim()
        : modelName;
    final eco = ecoColors(context);
    final nameColor = widget.canEdit ? eco.textSecondary : eco.textMuted;
    final labelStyle = Theme.of(context).textTheme.labelSmall?.copyWith(
      color: nameColor,
      fontSize: 14,
      fontWeight: FontWeight.w500,
      height: 1,
      letterSpacing: 0,
    );
    final label = SizedBox(
      height: kComposerToolbarHitSize,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Text(
              modelName,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: labelStyle,
            ),
          ],
        ),
      ),
    );

    final interactive = widget.canEdit
        ? EcoPressable(
            borderRadius: BorderRadius.circular(8),
            scale: 0.96,
            onTap: () {
              HapticFeedback.selectionClick();
              if (widget.onOpenPicker case final openPicker?) {
                openPicker();
                return;
              }
              if (isAntigravity) {
                if (ref.read(antigravityAccountsProvider).hasError) {
                  ref.invalidate(antigravityAccountsProvider);
                }
                if (widget.threadId.isNotEmpty) {
                  final catalog = antigravityModelsProvider(widget.threadId);
                  if (ref.read(catalog).hasError) ref.invalidate(catalog);
                } else if (accountId.isNotEmpty) {
                  final catalog = antigravityAccountCatalogProvider((
                    accountId: accountId,
                    modelId: null,
                  ));
                  if (ref.read(catalog).hasError) ref.invalidate(catalog);
                }
              } else {
                ref.invalidate(cursorModelsProvider);
              }
              unawaited(
                showComposerAcpModelPickerSheet(
                  context,
                  runtimeConfig: widget.runtimeConfig,
                  threadId: widget.threadId,
                  onChanged: widget.onChanged,
                  isAntigravity: isAntigravity,
                  canEdit: widget.canEdit,
                ),
              );
            },
            child: label,
          )
        : label;

    return Semantics(
      button: widget.canEdit,
      label: modelName,
      child: fullModelName.isEmpty
          ? interactive
          : Tooltip(
              message: fullModelName,
              triggerMode: TooltipTriggerMode.longPress,
              child: interactive,
            ),
    );
  }
}

Future<void> showComposerAcpModelPickerSheet(
  BuildContext context, {
  required ThreadRuntimeConfigInput runtimeConfig,
  required String threadId,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  bool isAntigravity = false,
  bool canEdit = true,
}) {
  return showEcoActionSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) => EcoSheetScaffold(
      title: context.l10n.composerSelectModel,
      maxHeightFactor: 0.78,
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.6,
        child: _ComposerAcpModelPicker(
          runtimeConfig: runtimeConfig,
          threadId: threadId,
          onChanged: onChanged,
          isAntigravity: isAntigravity,
          canEdit: canEdit,
        ),
      ),
    ),
  );
}

class _ComposerAcpModelPicker extends ConsumerStatefulWidget {
  const _ComposerAcpModelPicker({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.onChanged,
    required this.isAntigravity,
    this.canEdit = true,
    this.onSavingChanged,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final bool isAntigravity;
  final bool canEdit;
  final ValueChanged<bool>? onSavingChanged;

  @override
  ConsumerState<_ComposerAcpModelPicker> createState() =>
      _ComposerAcpModelPickerState();
}

class _ComposerAcpModelPickerState
    extends ConsumerState<_ComposerAcpModelPicker> {
  late ThreadRuntimeConfigInput currentConfig = widget.runtimeConfig;
  bool saving = false;
  bool refreshing = false;
  Object? refreshError;

  @override
  Widget build(BuildContext context) {
    final threadId = widget.threadId;
    final isAntigravity = widget.isAntigravity;
    final onChanged = widget.onChanged;
    final canEdit = widget.canEdit;
    final isNewThread = threadId.isEmpty;
    final selectedAccountId = currentConfig.antigravityAccountId?.trim() ?? '';
    final hasAccount = selectedAccountId.isNotEmpty;
    final selectedModelId = isAntigravity
        ? currentConfig.antigravityModelId
        : currentConfig.cursorModelId;
    final accountsAsync = isAntigravity
        ? ref.watch(antigravityAccountsProvider)
        : const AsyncValue<List<AntigravityAccountSummary>>.data([]);
    final accounts =
        accountsAsync.valueOrNull ?? const <AntigravityAccountSummary>[];
    final connectedAccounts = accounts
        .where((account) => account.connected)
        .toList(growable: false);
    final selectedAccount = hasAccount
        ? accounts
              .where((account) => account.id == selectedAccountId)
              .firstOrNull
        : null;
    final AsyncValue<List<AcpModelOption>> models = isAntigravity
        ? (!isNewThread
              ? ref.watch(antigravityModelsProvider(threadId))
              : hasAccount
              ? ref
                    .watch(
                      antigravityAccountCatalogProvider((
                        accountId: selectedAccountId,
                        modelId: null,
                      )),
                    )
                    .whenData((catalog) => catalog.models)
              : const AsyncValue<List<AcpModelOption>>.data([]))
        : ref.watch(cursorModelsProvider);
    final resolvedModel = isAntigravity
        ? resolveAcpSelectedModel(
            models.valueOrNull ?? const <AcpModelOption>[],
            selectedModelId,
          )
        : (id: selectedModelId, displayName: null);
    final l10n = context.l10n;
    final enabled = canEdit && !saving && !refreshing;
    final canPickAccount =
        enabled &&
        isNewThread &&
        (accounts.isNotEmpty || accountsAsync.hasError);

    Future<void> pickAccount() async {
      if (!canPickAccount) return;
      if (accountsAsync.hasError) {
        ref.invalidate(antigravityAccountsProvider);
        return;
      }
      final pickedId = await showEcoActionSheet<String>(
        context: context,
        isScrollControlled: true,
        builder: (_) => _AntigravityAccountPickerSheet(
          accounts: accounts,
          selectedAccountId: selectedAccountId,
          selectedModelId: resolvedModel.id,
          selectedModelDisplayName: resolvedModel.displayName,
        ),
      );
      if (!context.mounted ||
          pickedId == null ||
          pickedId == selectedAccountId) {
        return;
      }
      final nextConfig = currentConfig.copyWith(antigravityAccountId: pickedId);
      setState(() {
        currentConfig = nextConfig;
        refreshError = null;
      });
      onChanged(nextConfig);
    }

    Future<void> refreshModels() async {
      if (saving || refreshing) return;
      if (isNewThread && !hasAccount) return;
      setState(() {
        refreshing = true;
        refreshError = null;
      });
      try {
        final rpc = ref.read(desktopRpcProvider);
        if (rpc == null) {
          throw const AppErrorCodeException(AppErrorCode.threadNoPcSelected);
        }
        if (!isNewThread) {
          await rpc.refreshAntigravityModels(threadId);
          if (context.mounted) {
            ref.invalidate(antigravityModelsProvider(threadId));
            ref.invalidate(
              antigravityThinkingOptionsProvider((
                threadId: threadId,
                modelId: selectedModelId,
              )),
            );
          }
        } else {
          await rpc.refreshAntigravityAccountModels(selectedAccountId);
          if (context.mounted) {
            ref.invalidate(antigravityAccountsProvider);
            ref.invalidate(
              antigravityAccountCatalogProvider((
                accountId: selectedAccountId,
                modelId: null,
              )),
            );
            if (selectedModelId != null) {
              ref.invalidate(
                antigravityAccountCatalogProvider((
                  accountId: selectedAccountId,
                  modelId: selectedModelId,
                )),
              );
            }
          }
        }
      } catch (error) {
        refreshError = error;
      } finally {
        if (context.mounted) setState(() => refreshing = false);
      }
    }

    Future<void> save(ThreadRuntimeConfigInput config) async {
      if (saving) return;
      setState(() => saving = true);
      widget.onSavingChanged?.call(true);
      final saved = await persistRuntimeConfig(
        ref,
        threadId: threadId,
        config: config,
        previousConfig: currentConfig,
        onChanged: onChanged,
        reportFailure: true,
      );
      widget.onSavingChanged?.call(false);
      if (!context.mounted) return;
      if (saved) {
        currentConfig = config;
        if (ModalRoute.of(context)?.isCurrent == true) {
          Navigator.of(context).pop();
        } else {
          setState(() => saving = false);
        }
      } else {
        setState(() => saving = false);
      }
    }

    return Column(
      children: [
        if (isAntigravity)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 8, 6),
            child: Row(
              children: [
                Expanded(
                  child: _AntigravityAccountSummaryCard(
                    account: selectedAccount,
                    selectedAccountId: selectedAccountId,
                    selectedModelId: resolvedModel.id,
                    selectedModelDisplayName: resolvedModel.displayName,
                    accountsLoading: accountsAsync.isLoading,
                    accountsError: accountsAsync.error,
                    hasConnectedAccounts: connectedAccounts.isNotEmpty,
                    locked: !isNewThread,
                    enabled: canPickAccount,
                    onTap: canPickAccount ? pickAccount : null,
                  ),
                ),
                const SizedBox(width: 4),
                IconButton(
                  tooltip: l10n.composerRefreshModels,
                  onPressed:
                      enabled &&
                          !models.isLoading &&
                          (!isNewThread || hasAccount)
                      ? refreshModels
                      : null,
                  icon: const Icon(EcoIcons.refresh),
                ),
              ],
            ),
          ),
        if (refreshError != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Text(localizedAppError(refreshError!, l10n)),
          ),
        if (models.hasError)
          Padding(
            padding: const EdgeInsets.all(16),
            child: Text(models.error.toString()),
          ),
        if (models.isLoading || refreshing) const LinearProgressIndicator(),
        if (isAntigravity)
          _AntigravityThinkingPicker(
            threadId: threadId,
            runtimeConfig: currentConfig,
            enabled: enabled && (!isNewThread || hasAccount),
            onChanged: (modelId, level) => save(
              currentConfig.copyWith(
                antigravityModelId: modelId,
                antigravityThinkingLevel: level,
              ),
            ),
          ),
        Expanded(
          child: isAntigravity && isNewThread && !hasAccount
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: accountsAsync.isLoading
                        ? const CircularProgressIndicator()
                        : accountsAsync.hasError
                        ? Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                localizedAppError(accountsAsync.error!, l10n),
                                textAlign: TextAlign.center,
                              ),
                              const SizedBox(height: 8),
                              TextButton(
                                onPressed: () =>
                                    ref.invalidate(antigravityAccountsProvider),
                                child: Text(l10n.commonRetry),
                              ),
                            ],
                          )
                        : Text(
                            connectedAccounts.isEmpty
                                ? l10n.composerMainModelPickerNoAccounts
                                : l10n.composerMainModelPickerSelectAccount,
                            textAlign: TextAlign.center,
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(color: ecoColors(context).textMuted),
                          ),
                  ),
                )
              : EcoModelCascadeList(
                  options: [
                    for (final model
                        in models.valueOrNull ?? const <AcpModelOption>[])
                      ModelCascadeEntry(
                        key: model.id,
                        providerKey: classifyAcpModelVendor(model).toString(),
                        providerName: acpModelVendorLabel(
                          l10n,
                          classifyAcpModelVendor(model),
                        ),
                        modelId: model.id,
                        title: model.displayName,
                        badge: model.current
                            ? l10n.composerAcpModelCurrent
                            : null,
                      ),
                  ],
                  selectedKey: isAntigravity
                      ? resolvedModel.id
                      : selectedModelId,
                  enabled: enabled,
                  layout: EcoModelCascadeLayout.split,
                  height: 400,
                  flexibleBody: true,
                  leading: isAntigravity
                      ? const []
                      : [
                          EcoSheetOptionTile(
                            title: l10n.composerAcpModelDefault,
                            selected: selectedModelId == null,
                            enabled: enabled,
                            onTap: () => save(
                              currentConfig.copyWith(clearCursorModelId: true),
                            ),
                          ),
                        ],
                  onSelected: (id) => save(
                    isAntigravity
                        ? currentConfig.copyWith(antigravityModelId: id)
                        : currentConfig.copyWith(cursorModelId: id),
                  ),
                ),
        ),
      ],
    );
  }
}

class _AntigravityAccountSummaryCard extends StatelessWidget {
  const _AntigravityAccountSummaryCard({
    required this.account,
    required this.selectedAccountId,
    this.selectedModelId,
    this.selectedModelDisplayName,
    required this.accountsLoading,
    required this.accountsError,
    required this.hasConnectedAccounts,
    required this.locked,
    required this.enabled,
    required this.onTap,
  });

  final AntigravityAccountSummary? account;
  final String selectedAccountId;
  final String? selectedModelId;
  final String? selectedModelDisplayName;
  final bool accountsLoading;
  final Object? accountsError;
  final bool hasConnectedAccounts;
  final bool locked;
  final bool enabled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    final title =
        account?.name ??
        (selectedAccountId.isNotEmpty
            ? (accountsLoading
                  ? l10n.settingsAccount
                  : l10n.composerAntigravityAccountUnavailable)
            : hasConnectedAccounts
            ? l10n.composerMainModelPickerSelectAccount
            : l10n.composerMainModelPickerNoAccounts);
    final subtitle = locked
        ? l10n.composerAntigravityAccountLocked
        : accountsError != null
        ? localizedAppError(accountsError!, l10n)
        : (account != null && !account!.connected)
        ? l10n.composerAntigravityAccountDisconnected
        : null;
    final showQuotaSummary =
        account != null && account!.connected && accountsError == null;
    final interactive = enabled && onTap != null;
    return Semantics(
      button: interactive,
      enabled: interactive,
      label: title,
      child: Material(
        color: interactive
            ? eco.composerPillBg
            : eco.composerPillBg.withValues(alpha: 0.45),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: eco.borderSubtle),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: interactive ? onTap : null,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
            child: Row(
              children: [
                Container(
                  width: 30,
                  height: 30,
                  decoration: BoxDecoration(
                    color: eco.cardSurface,
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: Icon(
                    EcoIcons.user,
                    size: 16,
                    color: interactive ? eco.accentText : eco.textMuted,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: eco.textPrimary,
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (showQuotaSummary) ...[
                        const SizedBox(height: 2),
                        AntigravityQuotaSummaryText(
                          quota: account!.quota,
                          modelId: selectedModelId,
                          modelDisplayName: selectedModelDisplayName,
                        ),
                      ],
                      if (subtitle != null) ...[
                        const SizedBox(height: 2),
                        Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: eco.textMuted,
                            fontSize: 11.5,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Icon(
                  locked ? Icons.lock_outline : EcoIcons.chevronRight,
                  size: locked ? 15 : 17,
                  color: interactive
                      ? eco.textMuted
                      : eco.textMuted.withValues(alpha: 0.55),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _AntigravityAccountPickerSheet extends StatelessWidget {
  const _AntigravityAccountPickerSheet({
    required this.accounts,
    required this.selectedAccountId,
    this.selectedModelId,
    this.selectedModelDisplayName,
  });

  final List<AntigravityAccountSummary> accounts;
  final String selectedAccountId;
  final String? selectedModelId;
  final String? selectedModelDisplayName;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    return EcoSheetScaffold(
      title: l10n.settingsAccount,
      maxHeightFactor: 0.72,
      bottomPadding: 8,
      child: ListView.separated(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
        itemCount: accounts.length,
        separatorBuilder: (_, _) => const SizedBox(height: 8),
        itemBuilder: (context, index) {
          final account = accounts[index];
          final selected = account.id == selectedAccountId;
          final selectable = account.connected;
          return Semantics(
            button: selectable,
            enabled: selectable,
            selected: selected,
            child: Material(
              color: selected ? eco.composerPillBg : eco.cardSurface,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: BorderSide(
                  color: selected
                      ? eco.accent.withValues(alpha: 0.58)
                      : eco.borderSubtle,
                ),
              ),
              child: InkWell(
                borderRadius: BorderRadius.circular(16),
                onTap: selectable
                    ? () {
                        HapticFeedback.selectionClick();
                        Navigator.of(context).pop(account.id);
                      }
                    : null,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 11, 12, 11),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              account.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: selectable
                                    ? eco.textPrimary
                                    : eco.textMuted,
                                fontSize: 14,
                                fontWeight: selected
                                    ? FontWeight.w600
                                    : FontWeight.w500,
                              ),
                            ),
                            if (!selectable) ...[
                              const SizedBox(height: 3),
                              Text(
                                l10n.composerAntigravityAccountDisconnected,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: eco.textMuted,
                                  fontSize: 11.5,
                                ),
                              ),
                            ] else ...[
                              const SizedBox(height: 7),
                              AntigravityQuotaBarsList(
                                quota: account.quota,
                                modelId: selectedModelId,
                                modelDisplayName: selectedModelDisplayName,
                              ),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      if (selected)
                        Icon(
                          EcoIcons.checkCircle,
                          size: 19,
                          color: eco.accentText,
                        )
                      else if (selectable)
                        Icon(
                          EcoIcons.chevronRight,
                          size: 18,
                          color: eco.textMuted,
                        ),
                    ],
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _AntigravityThinkingPicker extends ConsumerStatefulWidget {
  const _AntigravityThinkingPicker({
    required this.threadId,
    required this.runtimeConfig,
    required this.enabled,
    required this.onChanged,
  });

  final String threadId;
  final ThreadRuntimeConfigInput runtimeConfig;
  final bool enabled;
  final void Function(String modelId, String level) onChanged;

  @override
  ConsumerState<_AntigravityThinkingPicker> createState() =>
      _AntigravityThinkingPickerState();
}

class _AntigravityThinkingPickerState
    extends ConsumerState<_AntigravityThinkingPicker> {
  String? _previewLevel;

  @override
  void didUpdateWidget(covariant _AntigravityThinkingPicker oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.runtimeConfig.antigravityAccountId !=
            widget.runtimeConfig.antigravityAccountId ||
        oldWidget.runtimeConfig.antigravityModelId !=
            widget.runtimeConfig.antigravityModelId) {
      _previewLevel = null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final isNewThread = widget.threadId.isEmpty;
    final accountId = widget.runtimeConfig.antigravityAccountId?.trim() ?? '';
    if (isNewThread && accountId.isEmpty) {
      return const SizedBox.shrink();
    }
    final options = isNewThread
        ? ref
              .watch(
                antigravityAccountCatalogProvider((
                  accountId: accountId,
                  modelId: widget.runtimeConfig.antigravityModelId,
                )),
              )
              .whenData((catalog) => catalog.toThinkingOptions())
        : ref.watch(
            antigravityThinkingOptionsProvider((
              threadId: widget.threadId,
              modelId: widget.runtimeConfig.antigravityModelId,
            )),
          );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
      child: options.when(
        loading: () => const LinearProgressIndicator(),
        error: (error, _) => Text(
          '${l10n.composerThinkingEffort} · ${localizedAppError(error, l10n)}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
        ),
        data: (options) {
          final modelId = options.modelId;
          if (modelId == null || options.levels.isEmpty) {
            return Text(l10n.composerReasoningUnsupported);
          }
          final level =
              widget.runtimeConfig.antigravityThinkingLevel ??
              options.currentLevel;
          final value = _previewLevel ?? level;
          return ComposerThinkingSlider(
            options: options.levels.keys.toList(growable: false),
            value: value,
            optionLabel: (level) => options.levels[level]!,
            statusLabel: options.levels.containsKey(value)
                ? null
                : l10n.composerSelectThinkingEffort,
            onChanged: widget.enabled
                ? (level) => setState(() => _previewLevel = level)
                : null,
            onChangeEnd: (next) {
              setState(() => _previewLevel = null);
              if (next != level) widget.onChanged(modelId, next);
            },
          );
        },
      ),
    );
  }
}

class ComposerDirectMainModelControl extends ConsumerWidget {
  const ComposerDirectMainModelControl({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.canEdit,
    required this.onChanged,
    required this.workspacePath,
    required this.coreKind,
    this.onOpenPicker,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final bool canEdit;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;
  final String workspacePath;
  final String? coreKind;
  final VoidCallback? onOpenPicker;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final selected = resolveThreadMainModel(runtimeConfig);
    final modelId = selected?.modelId ?? '';
    final effort = selected?.thinkingEffort ?? 'low';
    final login = coreKind == 'codex' && selected?.providerId == 'openai';
    final persistent = login && selected?.persistentMode == true;
    final fast =
        login &&
        (selected?.serviceTier == 'fast' ||
            selected?.serviceTier == 'ultrafast');
    final eco = ecoColors(context);
    final labelStyle = Theme.of(context).textTheme.labelSmall?.copyWith(
      fontSize: 14,
      fontWeight: FontWeight.w500,
      height: 1,
    );
    final label = SizedBox(
      height: kComposerToolbarHitSize,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (fast) ...[
              ComposerSpeedIcon(
                ultrafast: selected?.serviceTier == 'ultrafast',
                size: 14,
                color: eco.accentText,
              ),
              const SizedBox(width: 3),
            ],
            Flexible(
              child: Text(
                modelId.isEmpty
                    ? context.l10n.composerSelectModel
                    : composerModelDisplayName(modelId),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: labelStyle?.copyWith(
                  color: canEdit ? eco.textSecondary : eco.textMuted,
                ),
              ),
            ),
            if (modelId.isNotEmpty) ...[
              const SizedBox(width: 4),
              if (persistent)
                Icon(EcoIcons.persistentMode, size: 16, color: eco.accentText)
              else
                Text(
                  composerThinkingEffortLabel(effort, context.l10n),
                  style: labelStyle?.copyWith(color: eco.accentText),
                ),
            ],
          ],
        ),
      ),
    );
    return Semantics(
      button: canEdit,
      label: modelId.isEmpty
          ? context.l10n.composerSelectModel
          : [
              modelId,
              if (fast) selected!.serviceTier!,
              if (persistent)
                context.l10n.composerPersistentMode
              else
                composerThinkingEffortLabel(effort, context.l10n),
            ].join(' '),
      child: canEdit
          ? EcoPressable(
              borderRadius: BorderRadius.circular(8),
              scale: 0.96,
              onTap:
                  onOpenPicker ??
                  () => unawaited(
                    showComposerMainModelPickerSheet(
                      context,
                      selectedModel: selected,
                      coreKind: coreKind,
                      onSelected: (model) => _saveComposerMainModel(
                        ref,
                        model: model,
                        runtimeConfig: runtimeConfig,
                        threadId: threadId,
                        onChanged: onChanged,
                        workspacePath: workspacePath,
                        coreKind: coreKind,
                      ),
                    ),
                  ),
              child: label,
            )
          : label,
    );
  }
}

Future<void> _saveComposerMainModel(
  WidgetRef ref, {
  required OrchestrationModelRef model,
  required ThreadRuntimeConfigInput runtimeConfig,
  required String threadId,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
  required String workspacePath,
  required String? coreKind,
}) async {
  final settings = await ref.read(modelSettingsProvider.future);
  if (settings == null) throw StateError('模型设置尚未加载');
  final mcp = await ref.read(mcpSettingsProvider.future);
  final workflow = await ref.read(workflowSettingsProvider.future);
  final current = ref.read(runtimeConfigProvider) ?? runtimeConfig;
  final next = applyOrchestrationSelectionPatch(
    settings: settings,
    runtimeConfig: current,
    servers: mcp?.servers ?? const [],
    remembered: workflow?.mcpServersEnabled,
    mainModel: model,
  );
  final saved = await persistRuntimeConfig(
    ref,
    previousConfig: current,
    threadId: threadId,
    config: next,
    onChanged: onChanged,
  );
  if (!saved) throw StateError('保存模型失败');
  if (threadId.isEmpty) {
    await ComposerModelPreferenceScope(
      desktopId: ref.read(selectedDesktopIdProvider) ?? '',
      workspacePath: workspacePath,
      coreKind: coreKind ?? workflow?.defaultCoreKind ?? 'claude',
    ).remember(next);
  }
  if (threadId.isEmpty && workspacePath.trim().isNotEmpty) {
    final selection = next.orchestrationSelection;
    if (selection != null && hasCompleteOrchestrationSelection(selection)) {
      await persistProjectOrchestrationSelection(
        ref,
        workspacePath: workspacePath,
        selection: selection,
      );
    }
  }
}

Future<void> showComposerBashReviewSheet(
  BuildContext context,
  WidgetRef ref, {
  required ThreadRuntimeConfigInput runtimeConfig,
  required String threadId,
  required ValueChanged<ThreadRuntimeConfigInput> onChanged,
}) {
  return showEcoActionSheet<void>(
    context: context,
    builder: (context) => EcoSheetScaffold(
      title: context.l10n.composerBashApproval,
      subtitle: context.l10n.composerBashApprovalSubtitle,
      maxHeightFactor: 0.55,
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 8),
        children: [
          EcoGroupedSection(
            label: context.l10n.composerMode,
            topSpacing: 4,
            child: Column(
              children: [
                for (
                  var i = 0;
                  i < bashReviewUiOptions(context.l10n).length;
                  i++
                ) ...[
                  if (i > 0) const EcoGroupedDivider(indent: 52),
                  EcoSheetOptionTile(
                    leading: ComposerBashReviewToolbarIcon(
                      mode: bashReviewUiOptions(context.l10n)[i].value,
                      size: 22,
                      color:
                          bashReviewUiOptions(context.l10n)[i].value ==
                              runtimeConfig.bashReviewMode
                          ? ecoColors(context).accent
                          : ecoColors(context).textMuted,
                    ),
                    title: bashReviewUiOptions(context.l10n)[i].title,
                    subtitle: bashReviewUiOptions(context.l10n)[i].description,
                    selected:
                        bashReviewUiOptions(context.l10n)[i].value ==
                        runtimeConfig.bashReviewMode,
                    onTap: () async {
                      final option = bashReviewUiOptions(context.l10n)[i];
                      if (option.value == 'auto' &&
                          runtimeConfig.approvalModel == null) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(
                            content: Text(
                              context.l10n.auxiliaryModelRequiredForAutoReview,
                            ),
                          ),
                        );
                        return;
                      }
                      final saved = await persistRuntimeConfig(
                        ref,
                        threadId: threadId,
                        config: runtimeConfig.copyWith(
                          bashReviewMode: option.value,
                        ),
                        onChanged: onChanged,
                      );
                      if (!context.mounted) return;
                      if (!saved) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(content: Text(context.l10n.errorRpcFailed)),
                        );
                        return;
                      }
                      Navigator.pop(context);
                    },
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

class ComposerBashReviewIconButton extends ConsumerWidget {
  const ComposerBashReviewIconButton({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.onChanged,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mode = runtimeConfig.bashReviewMode;

    return ComposerToolbarIconButton(
      onPressed: () => showComposerBashReviewSheet(
        context,
        ref,
        runtimeConfig: runtimeConfig,
        threadId: threadId,
        onChanged: onChanged,
      ),
      tooltip: bashReviewUi(mode, context.l10n).title,
      icon: ComposerBashReviewToolbarIcon(
        mode: mode,
        color: mode == 'allow_all'
            ? ecoColors(context).warnAccent
            : ecoColors(context).textSecondary,
      ),
    );
  }
}

class ComposerBashReviewControl extends ConsumerWidget {
  const ComposerBashReviewControl({
    super.key,
    required this.runtimeConfig,
    required this.threadId,
    required this.onChanged,
  });

  final ThreadRuntimeConfigInput runtimeConfig;
  final String threadId;
  final ValueChanged<ThreadRuntimeConfigInput> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final current = bashReviewUi(runtimeConfig.bashReviewMode, context.l10n);
    final icon = switch (runtimeConfig.bashReviewMode) {
      'auto' => EcoIcons.shieldAuto,
      'allow_all' => EcoIcons.shieldAllowAll,
      _ => EcoIcons.shieldManual,
    };

    return ComposerToolbarTrigger(
      icon: icon,
      label: current.title,
      onTap: () => showComposerBashReviewSheet(
        context,
        ref,
        runtimeConfig: runtimeConfig,
        threadId: threadId,
        onChanged: onChanged,
      ),
    );
  }
}
