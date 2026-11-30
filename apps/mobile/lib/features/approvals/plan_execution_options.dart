import 'package:flutter/material.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/multi_agents_models.dart';
import '../../core/models/plan_execution.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/eco_modal_sheet.dart';

enum PlanExecutionAction { schedule, subagent, multiAgents, newSession }

class PlanExecutionSelection {
  const PlanExecutionSelection(this.action, {this.target});
  final PlanExecutionAction action;
  final PlanExecutionTarget? target;
}

Future<PlanExecutionSelection?> showPlanExecutionOptions(
  BuildContext context, {
  required List<PlanDelegationAgentOption> agents,
  required bool canSchedule,
  required bool canStartNewSession,
  List<MultiAgentsConfig> multiAgentsConfigs = const [],
  String? multiAgentsLoadError,
  bool initialMultiAgents = false,
}) => showEcoModalBottomSheet<PlanExecutionSelection>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  builder: (_) => _PlanExecutionOptions(
    agents: agents,
    canSchedule: canSchedule,
    canStartNewSession: canStartNewSession,
    multiAgentsConfigs: multiAgentsConfigs,
    multiAgentsLoadError: multiAgentsLoadError,
    initialMultiAgents: initialMultiAgents,
  ),
);

enum _ExecutionMenuView { root, agents, multiAgents }

class _PlanExecutionOptions extends StatefulWidget {
  const _PlanExecutionOptions({
    required this.agents,
    required this.canSchedule,
    required this.canStartNewSession,
    required this.multiAgentsConfigs,
    this.multiAgentsLoadError,
    this.initialMultiAgents = false,
  });

  final List<PlanDelegationAgentOption> agents;
  final bool canSchedule;
  final bool canStartNewSession;
  final List<MultiAgentsConfig> multiAgentsConfigs;
  final String? multiAgentsLoadError;
  final bool initialMultiAgents;

  @override
  State<_PlanExecutionOptions> createState() => _PlanExecutionOptionsState();
}

class _PlanExecutionOptionsState extends State<_PlanExecutionOptions> {
  final _message = TextEditingController();
  late _ExecutionMenuView _view = widget.initialMultiAgents
      ? _ExecutionMenuView.multiAgents
      : _ExecutionMenuView.root;

  @override
  void dispose() {
    _message.dispose();
    super.dispose();
  }

  void _select(PlanExecutionAction action, {PlanExecutionTarget? target}) =>
      Navigator.of(context).pop(PlanExecutionSelection(action, target: target));

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final eco = ecoColors(context);
    final media = MediaQuery.of(context);
    final hasMultiAgents =
        widget.multiAgentsConfigs.isNotEmpty ||
        widget.multiAgentsLoadError != null;
    final title = switch (_view) {
      _ExecutionMenuView.root => l.approvalPlanExecutionOptions,
      _ExecutionMenuView.agents => l.approvalPlanDelegateTitle,
      _ExecutionMenuView.multiAgents => l.multiAgentsPlanPickerTitle,
    };

    return Padding(
      padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
      child: SafeArea(
        top: false,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: media.size.height * 0.72),
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 20),
            children: [
              ListTile(
                leading: _view != _ExecutionMenuView.root &&
                        !widget.initialMultiAgents
                    ? IconButton(
                        onPressed: () =>
                            setState(() => _view = _ExecutionMenuView.root),
                        tooltip: l.commonBack,
                        icon: const Icon(Icons.arrow_back),
                      )
                    : null,
                title: Text(
                  title,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
              if (_view == _ExecutionMenuView.root) ...[
                if (widget.canSchedule)
                  ListTile(
                    key: const Key('plan-execution-schedule'),
                    leading: const Icon(Icons.schedule),
                    title: Text(l.approvalPlanScheduleExecution),
                    onTap: () => _select(PlanExecutionAction.schedule),
                  ),
                if (widget.agents.any((agent) => agent.canExecutePlan))
                  ListTile(
                    key: const Key('plan-execution-subagent'),
                    leading: const Icon(Icons.group_outlined),
                    title: Text(l.approvalPlanDelegateTitle),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () =>
                        setState(() => _view = _ExecutionMenuView.agents),
                  ),
                if (hasMultiAgents)
                  ListTile(
                    key: const Key('plan-execution-multi-agents'),
                    leading: const Icon(EcoIcons.subagents),
                    title: Text(l.multiAgentsPlanExecuteAction),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () =>
                        setState(() => _view = _ExecutionMenuView.multiAgents),
                  ),
                if (widget.canStartNewSession)
                  ListTile(
                    key: const Key('plan-execution-new-session'),
                    leading: const Icon(Icons.add_comment_outlined),
                    title: Text(l.approvalPlanExecuteInNewSession),
                    onTap: () => _select(PlanExecutionAction.newSession),
                  ),
              ] else if (_view == _ExecutionMenuView.agents) ...[
                for (final agent in widget.agents)
                  ListTile(
                    key: ValueKey('plan-execution-agent-${agent.agentKey}'),
                    enabled: agent.canExecutePlan,
                    title: Text(agent.displayName),
                    subtitle: !agent.canExecutePlan
                        ? Text(l.approvalPlanDelegateReadOnly)
                        : agent.displayName != agent.agentKey
                        ? Text(agent.agentKey)
                        : null,
                    onTap: agent.canExecutePlan
                        ? () => _select(
                            PlanExecutionAction.subagent,
                            target: PlanExecutionTarget.subagent(
                              agent.agentKey,
                              additionalMessage: _message.text,
                            ),
                          )
                        : null,
                  ),
                Padding(
                  padding: const EdgeInsets.all(16),
                  child: TextField(
                    key: const Key('plan-execution-additional-message'),
                    controller: _message,
                    minLines: 2,
                    maxLines: 4,
                    decoration: InputDecoration(
                      labelText: l.approvalPlanDelegateMessage,
                      hintText: l.approvalPlanDelegateMessageHint,
                      border: const OutlineInputBorder(),
                    ),
                  ),
                ),
              ] else ...[
                if (widget.multiAgentsLoadError != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                    child: Text(
                      '${l.multiAgentsLoadFailed}: ${widget.multiAgentsLoadError}',
                      style: TextStyle(color: eco.danger, fontSize: 13),
                    ),
                  ),
                if (widget.multiAgentsConfigs.isEmpty &&
                    widget.multiAgentsLoadError == null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                    child: Text(
                      l.multiAgentsPlanPickerEmpty,
                      style: TextStyle(color: eco.textMuted, fontSize: 13),
                    ),
                  ),
                for (final config in widget.multiAgentsConfigs)
                  Builder(
                    builder: (context) {
                      final unavailable =
                          config.mode == 'subagents' &&
                          config.agentKeys.any(
                            (key) => !widget.agents.any(
                              (agent) => agent.agentKey == key,
                            ),
                          );
                      final summary = config.mode == 'sessions'
                          ? l.multiAgentsSessionSummary(
                              config.members.length,
                              config.maxConcurrency,
                            )
                          : l.multiAgentsNativeSummary(config.agentKeys.length);
                      return ListTile(
                        key: ValueKey('plan-execution-ma-${config.id}'),
                        enabled: !unavailable,
                        leading: Container(
                          width: 34,
                          height: 34,
                          decoration: BoxDecoration(
                            color: unavailable
                                ? eco.composerPillBg
                                : eco.accentSoft,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Icon(
                            EcoIcons.subagents,
                            size: 17,
                            color: unavailable ? eco.textMuted : eco.accentText,
                          ),
                        ),
                        title: Text(config.name),
                        subtitle: Text(
                          unavailable
                              ? '$summary\n${l.multiAgentsMembersUnavailable}'
                              : summary,
                        ),
                        trailing: const Icon(Icons.chevron_right),
                        onTap: unavailable
                            ? null
                            : () => _select(
                                PlanExecutionAction.multiAgents,
                                target: PlanExecutionTarget.multiAgents(
                                  config.id,
                                  additionalMessage: _message.text,
                                ),
                              ),
                      );
                    },
                  ),
                if (widget.multiAgentsConfigs.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: TextField(
                      key: const Key('plan-execution-multi-agents-message'),
                      controller: _message,
                      minLines: 2,
                      maxLines: 4,
                      decoration: InputDecoration(
                        labelText: l.approvalPlanDelegateMessage,
                        hintText: l.approvalPlanDelegateMessageHint,
                        border: const OutlineInputBorder(),
                      ),
                    ),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
