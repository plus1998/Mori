import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/agent_orchestration.dart';
import '../../core/models/eco_types.dart';
import '../../core/models/thread_subagent_settings.dart';
import '../../core/models/thread_models.dart' show ThreadRuntimeConfigInput;
import '../../core/network/desktop_rpc.dart';
import '../threads/thread_providers.dart' show desktopRpcProvider;
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/eco_action_sheet.dart';
import '../../core/widgets/eco_grouped_list.dart';
import '../../l10n/generated/app_localizations.dart';

class ComposerSubagentSettingsSheet extends ConsumerStatefulWidget {
  const ComposerSubagentSettingsSheet({
    super.key,
    required this.threadId,
    required this.canEdit,
    this.cachedRoles = const [],
    this.draftScope,
    this.draftRuntime,
    this.coreKind,
  });

  final String threadId;
  final bool canEdit;
  final List<AgentInstanceConfig> cachedRoles;
  final ComposerSubagentDraftScope? draftScope;
  final ThreadRuntimeConfigInput? draftRuntime;
  final String? coreKind;

  @override
  ConsumerState<ComposerSubagentSettingsSheet> createState() =>
      _ComposerSubagentSettingsSheetState();
}

class _ComposerSubagentSettingsSheetState
    extends ConsumerState<ComposerSubagentSettingsSheet> {
  DesktopRpc? _rpc;
  ThreadSubagentSettings? _view;
  Map<String, ThreadSubagentRole> _draft = {};
  int _generation = 0;
  bool _working = false;
  bool _saved = false;
  bool _reviewDraft = false;
  List<ThreadSubagentRole> _baseline = const [];
  String? _error;

  @override
  void initState() {
    super.initState();
    _rpc = ref.read(desktopRpcProvider);
    unawaited(_reload());
  }

  @override
  void didUpdateWidget(ComposerSubagentSettingsSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.threadId != widget.threadId ||
        !identical(oldWidget.draftScope, widget.draftScope) ||
        oldWidget.draftRuntime != widget.draftRuntime) {
      unawaited(_reload());
    }
  }

  bool _owns(int generation, DesktopRpc rpc, String threadId) =>
      mounted &&
      generation == _generation &&
      identical(rpc, _rpc) &&
      threadId == widget.threadId &&
      (threadId.isNotEmpty || widget.draftScope?.isActive == true);

  bool get _isDraft => widget.threadId.isEmpty && widget.draftScope != null;

  Future<ThreadSubagentSettings> _read(DesktopRpc rpc, String threadId) =>
      _isDraft
      ? rpc.getOrValidateDraftSubagents(
          scope: widget.draftScope!,
          config: widget.draftRuntime!,
        )
      : rpc.getThreadSubagentSettings(threadId);

  void _accept(ThreadSubagentSettings view) {
    _view = view;
    final saved = _isDraft && view.supported
        ? widget.draftScope?.selection
        : null;
    _reviewDraft =
        saved != null &&
        (view.revision != saved.projectRevision ||
            view.draftBinding != saved.binding);
    _baseline = saved?.roles ?? view.roles;
    _draft = {for (final role in _baseline) role.roleId: role};
  }

  bool get _dirty {
    final view = _view;
    return view != null &&
        (_reviewDraft ||
            _draft.length != _baseline.length ||
            _baseline.any(
              (role) => !(_draft[role.roleId]?.sameSettings(role) ?? false),
            ));
  }

  bool get _editable =>
      !_working &&
      widget.canEdit &&
      _view?.supported == true &&
      _view?.busy == false;

  String _loadFailure(Object error, AppLocalizations l10n) {
    final detail = error is EcoCenterException
        ? error.nativeMessage ?? error.message
        : '';
    return detail.contains('Unknown desktop command') ||
            detail.contains('not remote-enabled') ||
            detail.contains('not registered')
        ? l10n.composerSubagentUpgradeHost
        : l10n.composerSubagentLoadFailed;
  }

  Future<void> _reload() async {
    final rpc = _rpc;
    final threadId = widget.threadId;
    final generation = ++_generation;
    setState(() {
      _view = null;
      _draft = {};
      _saved = false;
      _error = null;
      _reviewDraft = false;
      _baseline = const [];
      _working =
          rpc != null &&
          (threadId.isNotEmpty ||
              _isDraft &&
                  widget.draftScope!.isActive &&
                  widget.draftRuntime != null);
    });
    if (!_working || rpc == null) return;
    try {
      final view = await _read(rpc, threadId);
      if (_owns(generation, rpc, threadId)) setState(() => _accept(view));
    } catch (error) {
      if (_owns(generation, rpc, threadId)) {
        setState(() => _error = _loadFailure(error, context.l10n));
      }
    } finally {
      if (_owns(generation, rpc, threadId)) setState(() => _working = false);
    }
  }

  void _edit(ThreadSubagentRole role) {
    if (!_editable) return;
    setState(() {
      final known = _view!.definitions.any(
        (definition) => definition.roleId == role.roleId,
      );
      final stored = _view!.roles.any((old) => old.roleId == role.roleId);
      if (_isDraft && !role.enabled && !known ||
          !_baseline.any((old) => old.roleId == role.roleId) &&
              !stored &&
              role.sameSettings(ThreadSubagentRole(roleId: role.roleId))) {
        _draft.remove(role.roleId);
      } else {
        _draft[role.roleId] = role;
      }
      _saved = false;
      _error = null;
    });
  }

  Future<void> _save({bool restore = false}) async {
    final rpc = _rpc;
    final view = _view;
    if (!_editable ||
        rpc == null ||
        view == null ||
        (restore ? !view.canRestorePrevious || _dirty : !_dirty)) {
      return;
    }
    final l10n = context.l10n;
    final generation = _generation;
    final threadId = widget.threadId;
    setState(() {
      _working = true;
      _error = null;
      _saved = false;
    });
    try {
      final scope = widget.draftScope;
      final roles = _draft.values.toList(growable: false);
      final saved = _isDraft && scope != null
          ? await rpc.getOrValidateDraftSubagents(
              scope: scope,
              config: widget.draftRuntime!,
              selection: DraftSubagentSelection(
                draftId: scope.draftId,
                projectRevision: view.revision,
                binding: view.draftBinding!,
                roles: roles,
              ),
            )
          : await rpc.saveThreadSubagentSettings(
              threadId: threadId,
              expectedRevision: view.revision,
              roles: roles,
              restoreAppliedCodex: restore,
            );
      if (_owns(generation, rpc, threadId)) {
        setState(() {
          if (_isDraft) {
            scope?.setSelection(DraftSubagentSelection.fromView(saved));
          }
          _accept(saved);
          _saved = true;
        });
      }
    } catch (error) {
      // On conflict, or if the reply was lost, verify the host before another
      // write. Never automatically apply a stale phone draft to a newer revision.
      ThreadSubagentSettings? latest;
      try {
        if (_owns(generation, rpc, threadId)) {
          latest = await _read(rpc, threadId);
        }
      } catch (_) {
        // An unverified write is not safe to retry against the old view.
      }
      if (_owns(generation, rpc, threadId)) {
        setState(() {
          if (latest == null) {
            _view = null;
            _draft = {};
            _error = l10n.composerSubagentSaveUncertain;
          } else if (latest.revision != view.revision ||
              latest.draftBinding != view.draftBinding ||
              !latest.supported) {
            // Older local edits aren't replayed automatically against a new
            // project/model. The user may review and submit them again here.
            final pending = _isDraft ? Map.of(_draft) : null;
            _accept(latest);
            if (pending != null && latest.supported) {
              _draft = pending;
              _reviewDraft = true;
            }
            _error = l10n.composerSubagentSaveConflict;
          } else {
            _view = latest;
            final native = error is EcoCenterException
                ? error.nativeMessage?.trim()
                : null;
            // Only surface the existing, deliberately short host validation messages.
            final usable =
                native != null &&
                native.length <= 240 &&
                !native.contains('\n') &&
                (native.contains('SubAgents') || native.contains('子代理')) &&
                !native.contains('://');
            _error = usable ? native : l10n.composerSubagentSaveFailed;
          }
        });
      }
    } finally {
      if (_owns(generation, rpc, threadId)) setState(() => _working = false);
    }
  }

  Future<void> _loadOauth(ThreadSubagentOauthAccount account) async {
    final rpc = _rpc;
    final before = _view;
    if (!_editable ||
        rpc == null ||
        before == null ||
        _dirty ||
        !before.pendingOauthAccounts.any((entry) => entry.id == account.id)) {
      return;
    }
    final generation = _generation;
    final threadId = widget.threadId;
    setState(() {
      _working = true;
      _error = null;
    });
    try {
      await rpc.listChatGptOauthAccountModels(account.id);
      final next = await _read(rpc, threadId);
      if (_owns(generation, rpc, threadId)) setState(() => _accept(next));
    } catch (_) {
      if (_owns(generation, rpc, threadId)) {
        setState(() => _error = context.l10n.composerModelLoadFailed);
      }
    } finally {
      if (_owns(generation, rpc, threadId)) setState(() => _working = false);
    }
  }

  Future<void> _chooseModel(
    ThreadSubagentRole role,
    ThreadSubagentSettings view,
  ) async {
    if (!_editable || !view.canChangeModel) return;
    final generation = _generation;
    final picked = await showEcoActionSheet<_PickedChoice>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _SubagentModelPicker(
        view: view,
        current: role.model,
        reselect: view.issues.containsKey(role.roleId),
      ),
    );
    if (!mounted ||
        picked == null ||
        generation != _generation ||
        !identical(view, _view) ||
        !_editable) {
      return;
    }
    final updated = _draft[role.roleId] ?? role;
    _edit(updated.withModel(picked.model));
  }

  Future<void> _chooseEffort(
    ThreadSubagentRole role,
    ThreadSubagentModelChoice model,
    ThreadSubagentSettings view,
  ) async {
    final generation = _generation;
    final effort = await _pickEffort(
      context,
      model,
      login: view.hasLoginCatalog,
      value: view.hasLoginCatalog
          ? role.model?.codexReasoningEffort
          : role.model?.codexGatewayReasoningEffort,
    );
    if (!mounted ||
        effort == null ||
        generation != _generation ||
        !identical(view, _view) ||
        !_editable) {
      return;
    }
    final updated = _draft[role.roleId] ?? role;
    _edit(
      updated.withModel(
        model.model.withCodexEffort(
          login: view.hasLoginCatalog ? effort : null,
          gateway: !view.hasLoginCatalog && effort.isNotEmpty ? effort : null,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(desktopRpcProvider, (_, next) {
      if (identical(_rpc, next)) return;
      _rpc = next;
      unawaited(_reload());
    });
    final l10n = context.l10n;
    final view = _view;
    final children = <Widget>[];
    if (widget.threadId.isEmpty && !_isDraft) {
      children.add(
        _note(
          widget.coreKind == 'acp'
              ? l10n.composerSubagentHarnessManaged
              : l10n.composerSubagentDraftChooseProject,
        ),
      );
    } else if (view == null) {
      if (_working) {
        children.add(
          const Center(
            child: Padding(
              padding: EdgeInsets.all(20),
              child: CircularProgressIndicator(),
            ),
          ),
        );
      } else {
        children.add(_note(_error ?? l10n.composerSubagentDisconnected));
        if (_rpc != null) {
          children.add(
            TextButton(onPressed: _reload, child: Text(l10n.commonRetry)),
          );
        }
        if (widget.cachedRoles.isNotEmpty) {
          children.add(
            EcoGroupedSection(
              footer: l10n.composerSessionSubagentsReadOnly,
              topSpacing: 6,
              child: Column(
                children: [
                  for (final role in widget.cachedRoles)
                    ListTile(
                      title: Text(role.displayName ?? role.agentKey),
                      subtitle: Text(role.modelRef.modelId),
                    ),
                ],
              ),
            ),
          );
        }
      }
    } else if (!view.supported) {
      children.add(_note(l10n.composerSubagentHarnessManaged));
    } else {
      if (_working) children.add(const LinearProgressIndicator(minHeight: 2));
      if (view.busy || !widget.canEdit) {
        children.add(_note(l10n.composerSubagentWaitForIdle));
      } else if (!_isDraft &&
          view.coreKind == 'codex' &&
          !view.canEditExistingCodexSession) {
        children.add(_note(l10n.composerSubagentCodexReadOnly));
      }
      if (view.codexApplicationPhase == 'pending' &&
          (_saved || view.revision > 1)) {
        children.add(
          _note(
            _saved
                ? l10n.composerSubagentSavedNextTurn
                : l10n.composerSubagentPendingCodex,
          ),
        );
      } else if (view.codexApplicationPhase == 'failed') {
        children.add(_note(l10n.composerSubagentApplyFailed));
      } else if (_saved ||
          _isDraft && widget.draftScope?.selection != null && !_dirty) {
        children.add(
          _note(
            _isDraft
                ? l10n.composerSubagentDraftSaved
                : l10n.composerSubagentSaved,
          ),
        );
      }
      if (_reviewDraft) {
        children.add(_note(l10n.composerSubagentDraftReview, error: true));
      }
      if (_error != null) children.add(_note(_error!, error: true));
      if (view.hasLoginCatalog && view.codexLoginChoices.isEmpty) {
        children.add(_note(l10n.composerSubagentLoginCatalogLoading));
      }
      final definitions = {
        for (final definition in view.definitions)
          definition.roleId: definition,
      };
      final ids = {...definitions.keys, ..._draft.keys};
      if (ids.isEmpty) {
        children.add(_note(l10n.composerSubagentNoAvailableRoles));
      }
      if (ids.isNotEmpty) {
        children.add(
          EcoGroupedSection(
            topSpacing: 6,
            child: Column(
              children: [
                for (final (index, id) in ids.indexed) ...[
                  if (index > 0) const EcoGroupedDivider(),
                  _roleRow(
                    view,
                    definitions[id],
                    _draft[id] ?? ThreadSubagentRole(roleId: id),
                  ),
                ],
              ],
            ),
          ),
        );
      }
      for (final account in view.pendingOauthAccounts) {
        children.add(
          TextButton.icon(
            onPressed: _editable && !_dirty ? () => _loadOauth(account) : null,
            icon: const Icon(Icons.cloud_download_outlined, size: 18),
            label: Text(l10n.composerSubagentLoadOauth(account.name)),
          ),
        );
      }
      if (_isDraft && (widget.draftScope?.selection != null || _dirty)) {
        children.add(
          TextButton(
            key: const ValueKey('subagents-draft-restore'),
            onPressed: !_editable
                ? null
                : () {
                    widget.draftScope!.setSelection(null);
                    unawaited(_reload());
                  },
            child: Text(l10n.composerSubagentDraftRestore),
          ),
        );
      }
      if (view.canRestorePrevious) {
        children.add(
          TextButton(
            onPressed: _editable && !_dirty ? () => _save(restore: true) : null,
            child: Text(l10n.composerSubagentRestore),
          ),
        );
      }
      children.add(
        TextButton.icon(
          onPressed: !_working && !_dirty ? _reload : null,
          icon: const Icon(Icons.refresh, size: 17),
          label: Text(l10n.commonRefresh),
        ),
      );
    }
    return EcoSheetScaffold(
      title: l10n.composerSubagents,
      subtitle: view?.supported != true
          ? null
          : _isDraft
          ? l10n.composerSubagentDraftOnly
          : l10n.composerSessionOnly,
      maxHeightFactor: 0.88,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Flexible(child: ListView(shrinkWrap: true, children: children)),
          if (view?.supported == true &&
              (_dirty ||
                  _editable &&
                      (view!.canSwitch || view.canDisableUnavailableRoles)))
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: FilledButton(
                key: const ValueKey('subagents-save'),
                onPressed: _editable && _dirty ? () => _save() : null,
                child: Text(l10n.commonSave),
              ),
            ),
        ],
      ),
    );
  }

  Widget _note(String text, {bool error = false}) => Padding(
    padding: const EdgeInsets.fromLTRB(20, 5, 20, 9),
    child: Text(
      text,
      style: Theme.of(context).textTheme.bodySmall?.copyWith(
        color: error ? ecoColors(context).danger : ecoColors(context).textMuted,
      ),
    ),
  );

  Widget _roleRow(
    ThreadSubagentSettings view,
    ThreadSubagentDefinition? definition,
    ThreadSubagentRole role,
  ) {
    final l10n = context.l10n;
    final id = role.roleId;
    final issue = view.issues[id];
    final isKnown = definition != null;
    final canDisableOnly =
        role.enabled && view.canDisableUnavailableRoles && issue != null;
    final canToggle =
        _editable &&
        (view.canSwitch && (isKnown || role.enabled) || canDisableOnly);
    final model = role.model;
    final option = model == null ? null : view.choiceFor(model);
    final modelName =
        option?.label ?? model?.modelId ?? l10n.composerSubagentFollowMain;
    final canChangeModel = _editable && isKnown && view.canChangeModel;
    final effort = view.hasLoginCatalog
        ? model?.codexReasoningEffort
        : model?.codexGatewayReasoningEffort;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SwitchListTile.adaptive(
          key: ValueKey('subagents-toggle:$id'),
          title: Text(definition?.name ?? l10n.composerSubagentRemovedRole),
          subtitle: definition?.nativeCodex == true
              ? Text(l10n.composerSubagentCodexBuiltin)
              : null,
          value: role.enabled,
          onChanged: canToggle
              ? (value) => _edit(role.withEnabled(value))
              : null,
        ),
        if (role.enabled || model != null)
          ListTile(
            key: ValueKey('subagents-model:$id'),
            dense: true,
            title: Text(l10n.composerSubagentModel),
            subtitle: Text(
              modelName,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
            trailing: canChangeModel ? const Icon(Icons.chevron_right) : null,
            onTap: canChangeModel ? () => _chooseModel(role, view) : null,
          ),
        if (model != null &&
            view.coreKind == 'codex' &&
            (effort != null || option?.reasoningEfforts.isNotEmpty == true))
          ListTile(
            key: ValueKey('subagents-effort:$id'),
            dense: true,
            title: Text(l10n.composerReasoning),
            subtitle: Text(
              effort == null
                  ? l10n.composerSubagentModelDefault
                  : _effortLabel(effort, l10n),
            ),
            trailing: canChangeModel && option != null
                ? const Icon(Icons.chevron_right)
                : null,
            onTap: canChangeModel && option != null
                ? () => _chooseEffort(role, option, view)
                : null,
          ),
        if (isKnown &&
            (view.canRestrictShell && role.enabled || role.shellDisabled))
          SwitchListTile.adaptive(
            key: ValueKey('subagents-shell:$id'),
            dense: true,
            title: Text(l10n.composerSubagentDisableShell),
            value: role.shellDisabled,
            onChanged: _editable && view.canRestrictShell
                ? (value) => _edit(role.withShellDisabled(value))
                : null,
          ),
        if (issue != null) _note(_issueLabel(issue, l10n), error: true),
      ],
    );
  }
}

class _PickedChoice {
  const _PickedChoice(this.model);
  final ThreadSubagentModelRef? model;
}

class _SubagentModelPicker extends StatefulWidget {
  const _SubagentModelPicker({
    required this.view,
    required this.current,
    required this.reselect,
  });
  final ThreadSubagentSettings view;
  final ThreadSubagentModelRef? current;
  final bool reselect;

  @override
  State<_SubagentModelPicker> createState() => _SubagentModelPickerState();
}

class _SubagentModelPickerState extends State<_SubagentModelPicker> {
  String _query = '';

  Future<void> _pick(ThreadSubagentModelChoice choice) async {
    final view = widget.view;
    var model = choice.model;
    // Picking an unavailable candidate again is a deliberate request to
    // revalidate it, not to preserve a stale endpoint or reasoning setting.
    if (!widget.reselect && widget.current?.samePublishedRoute(model) == true) {
      Navigator.pop(context, _PickedChoice(widget.current));
      return;
    }
    if (view.hasLoginCatalog && choice.reasoningEfforts.isNotEmpty) {
      final defaultEffort = choice.defaultLoginEffort;
      final effort = choice.reasoningEfforts.contains(defaultEffort)
          ? defaultEffort
          : await _pickEffort(context, choice, login: true);
      if (!mounted || effort == null) return;
      model = model.withCodexEffort(login: effort);
    }
    Navigator.pop(context, _PickedChoice(model));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final choices = widget.view.canEditModels
        ? widget.view.modelChoices
              .where(
                (choice) =>
                    '${choice.group} ${choice.label} ${choice.model.modelId}'
                        .toLowerCase()
                        .contains(_query),
              )
              .toList(growable: false)
        : const <ThreadSubagentModelChoice>[];
    return EcoSheetScaffold(
      title: l10n.composerSubagentModel,
      maxHeightFactor: 0.85,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: TextField(
              decoration: InputDecoration(
                prefixIcon: const Icon(Icons.search),
                hintText: l10n.modelCascadeSearchHint,
              ),
              onChanged: (value) =>
                  setState(() => _query = value.trim().toLowerCase()),
            ),
          ),
          Flexible(
            child: ListView.builder(
              shrinkWrap: true,
              itemCount: choices.length + 1,
              itemBuilder: (context, index) {
                if (index == 0) {
                  return EcoSheetOptionTile(
                    title: l10n.composerSubagentFollowMain,
                    selected: widget.current == null,
                    onTap: () =>
                        Navigator.pop(context, const _PickedChoice(null)),
                  );
                }
                final choice = choices[index - 1];
                return EcoSheetOptionTile(
                  key: ValueKey(
                    'subagents-choice:${choice.model.candidateModelId ?? choice.model.accountId}:${choice.model.modelId}',
                  ),
                  title: choice.label,
                  subtitle: choice.oauth
                      ? 'ChatGPT OAuth · ${choice.group}'
                      : choice.group,
                  selected:
                      widget.current?.samePublishedRoute(choice.model) ?? false,
                  onTap: () => _pick(choice),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

Future<String?> _pickEffort(
  BuildContext context,
  ThreadSubagentModelChoice model, {
  required bool login,
  String? value,
}) => showEcoActionSheet<String>(
  context: context,
  isScrollControlled: true,
  builder: (context) {
    final l10n = context.l10n;
    return EcoSheetScaffold(
      title: l10n.composerReasoning,
      child: ListView(
        shrinkWrap: true,
        children: [
          if (!login)
            EcoSheetOptionTile(
              title: l10n.composerSubagentModelDefault,
              selected: value == null,
              onTap: () => Navigator.pop(context, ''),
            ),
          for (final effort in model.reasoningEfforts)
            EcoSheetOptionTile(
              title: _effortLabel(effort, l10n),
              selected: value == effort,
              onTap: () => Navigator.pop(context, effort),
            ),
        ],
      ),
    );
  },
);

String _effortLabel(String effort, AppLocalizations l10n) => switch (effort) {
  'off' || 'none' => l10n.composerReasoningOff,
  'minimal' => l10n.composerSubagentMinimal,
  'low' => l10n.composerReasoningLow,
  'medium' => l10n.composerReasoningMedium,
  'high' => l10n.composerReasoningHigh,
  'xhigh' => l10n.composerReasoningExtraHigh,
  'max' => l10n.composerReasoningMaximum,
  'ultra' => 'Ultra',
  'persistent' => 'Persistent',
  _ => effort,
};

String _issueLabel(String code, AppLocalizations l10n) => switch (code) {
  'role-missing' => l10n.composerSubagentRemovedRole,
  'claude-context-too-small' => l10n.composerSubagentClaudeContext,
  'login-account-mismatch' ||
  'login-provider-mismatch' => l10n.composerSubagentLoginAccount,
  'login-model-catalog-unavailable' => l10n.composerSubagentLoginCatalogLoading,
  'login-reasoning-effort-required' || 'gateway-reasoning-effort-unavailable' =>
    l10n.composerSubagentEffortUnavailable,
  _ => l10n.composerSubagentRouteUnavailable,
};
