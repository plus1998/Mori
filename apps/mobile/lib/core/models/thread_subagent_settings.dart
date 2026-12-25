import 'dart:convert';

import 'package:uuid/uuid.dart';

typedef ThreadSubagentJson = Map<String, dynamic>;

ThreadSubagentJson _object(Object? value) => value is Map
    ? Map<String, dynamic>.from(value)
    : throw const FormatException('Invalid SubAgents object.');

List<T> _items<T>(Object? value, T Function(ThreadSubagentJson) parse) {
  if (value == null) return const [];
  if (value is! List) throw const FormatException('Invalid SubAgents list.');
  return value.map((item) => parse(_object(item))).toList(growable: false);
}

List<String> _strings(Object? value) =>
    value == null ? const [] : List<String>.unmodifiable(value as List);

class ThreadSubagentModelRef {
  const ThreadSubagentModelRef({
    required this.providerId,
    required this.modelId,
    this.candidateModelId,
    this.endpointId,
    this.endpointFingerprint,
    this.accountId,
    this.thinkingEffort,
    this.codexReasoningEffort,
    this.codexGatewayReasoningEffort,
  });

  factory ThreadSubagentModelRef.fromJson(ThreadSubagentJson json) =>
      ThreadSubagentModelRef(
        providerId: json['providerId'] as String,
        modelId: json['modelId'] as String,
        candidateModelId: json['candidateModelId'] as String?,
        endpointId: json['endpointId'] as String?,
        endpointFingerprint: json['endpointFingerprint'] as String?,
        accountId: json['accountId'] as String?,
        thinkingEffort: json['thinkingEffort'] as String?,
        codexReasoningEffort: json['codexReasoningEffort'] as String?,
        codexGatewayReasoningEffort:
            json['codexGatewayReasoningEffort'] as String?,
      );

  final String providerId;
  final String modelId;
  final String? candidateModelId;
  final String? endpointId;
  final String? endpointFingerprint;
  final String? accountId;
  final String? thinkingEffort;
  final String? codexReasoningEffort;
  final String? codexGatewayReasoningEffort;

  ThreadSubagentJson toJson() => {
    'providerId': providerId,
    'modelId': modelId,
    'candidateModelId': ?candidateModelId,
    'endpointId': ?endpointId,
    'endpointFingerprint': ?endpointFingerprint,
    'accountId': ?accountId,
    'thinkingEffort': ?thinkingEffort,
    'codexReasoningEffort': ?codexReasoningEffort,
    'codexGatewayReasoningEffort': ?codexGatewayReasoningEffort,
  };

  bool samePublishedRoute(ThreadSubagentModelRef other) =>
      providerId == other.providerId &&
      modelId == other.modelId &&
      candidateModelId == other.candidateModelId &&
      accountId == other.accountId &&
      (other.endpointId == null || endpointId == other.endpointId) &&
      (other.endpointFingerprint == null ||
          endpointFingerprint == other.endpointFingerprint);

  // Build from the approved choice, never inherit a reasoning setting from another route.
  ThreadSubagentModelRef withCodexEffort({String? login, String? gateway}) =>
      ThreadSubagentModelRef(
        providerId: providerId,
        modelId: modelId,
        candidateModelId: candidateModelId,
        endpointId: endpointId,
        endpointFingerprint: endpointFingerprint,
        accountId: accountId,
        codexReasoningEffort: login,
        codexGatewayReasoningEffort: gateway,
      );
}

class ThreadSubagentRole {
  const ThreadSubagentRole({
    required this.roleId,
    this.enabled = false,
    this.model,
    this.disabledCodexFeatures = const [],
  });

  factory ThreadSubagentRole.fromJson(ThreadSubagentJson json) {
    final selection = _object(json['selection']);
    return ThreadSubagentRole(
      roleId: json['roleId'] as String,
      enabled: json['enabled'] as bool,
      model: switch (selection['mode']) {
        'follow-main' => null,
        'explicit' => ThreadSubagentModelRef.fromJson(
          _object(selection['model']),
        ),
        _ => throw const FormatException('Invalid SubAgents model selection.'),
      },
      disabledCodexFeatures: _strings(json['disabledCodexFeatures']),
    );
  }

  final String roleId;
  final bool enabled;
  final ThreadSubagentModelRef? model;
  final List<String> disabledCodexFeatures;

  bool get shellDisabled => disabledCodexFeatures.contains('shell_tool');

  ThreadSubagentRole withEnabled(bool value) => ThreadSubagentRole(
    roleId: roleId,
    enabled: value,
    model: model,
    disabledCodexFeatures: disabledCodexFeatures,
  );

  ThreadSubagentRole withModel(ThreadSubagentModelRef? value) =>
      ThreadSubagentRole(
        roleId: roleId,
        enabled: enabled,
        model: value,
        disabledCodexFeatures: disabledCodexFeatures,
      );

  ThreadSubagentRole withShellDisabled(bool value) => ThreadSubagentRole(
    roleId: roleId,
    enabled: enabled,
    model: model,
    disabledCodexFeatures: [
      ...disabledCodexFeatures.where((feature) => feature != 'shell_tool'),
      if (value) 'shell_tool',
    ],
  );

  ThreadSubagentJson toJson() => {
    'roleId': roleId,
    'enabled': enabled,
    'selection': model == null
        ? {'mode': 'follow-main'}
        : {'mode': 'explicit', 'model': model!.toJson()},
    if (disabledCodexFeatures.isNotEmpty)
      'disabledCodexFeatures': disabledCodexFeatures,
  };

  bool sameSettings(ThreadSubagentRole other) =>
      jsonEncode(toJson()) == jsonEncode(other.toJson());
}

class ThreadSubagentDefinition {
  ThreadSubagentDefinition.fromJson(ThreadSubagentJson json)
    : roleId = json['roleId'] as String,
      name = json['name'] as String,
      nativeCodex = json['source'] == 'codex-native';

  final String roleId;
  final String name;
  final bool nativeCodex;
}

class ThreadSubagentModelChoice {
  const ThreadSubagentModelChoice({
    required this.model,
    required this.label,
    required this.group,
    this.reasoningEfforts = const [],
    this.defaultLoginEffort,
    this.oauth = false,
  });

  factory ThreadSubagentModelChoice.fromJson(ThreadSubagentJson json) =>
      ThreadSubagentModelChoice(
        model: ThreadSubagentModelRef.fromJson(_object(json['model'])),
        label: json['label'] as String,
        group: json['group'] as String,
        reasoningEfforts: _strings(json['reasoningEfforts']),
        oauth: json['source'] == 'oauth',
      );

  final ThreadSubagentModelRef model;
  final String label;
  final String group;
  final List<String> reasoningEfforts;
  final String? defaultLoginEffort;
  final bool oauth;
}

class ThreadSubagentOauthAccount {
  ThreadSubagentOauthAccount.fromJson(ThreadSubagentJson json)
    : id = json['id'] as String,
      name = json['name'] as String;
  final String id;
  final String name;
}

class ThreadSubagentSettings {
  ThreadSubagentSettings.fromJson(ThreadSubagentJson json)
    : threadId = json['threadId'] as String,
      coreKind = json['coreKind'] as String?,
      supported = json['supported'] as bool,
      busy = json['busy'] == true,
      revision = json['revision'] as int? ?? 0,
      draftBinding = json['binding'] as String?,
      roles = _items(json['roles'], ThreadSubagentRole.fromJson),
      definitions = _items(
        json['definitions'],
        ThreadSubagentDefinition.fromJson,
      ),
      issues = Map.unmodifiable(
        Map.fromEntries(
          _items(
            json['issues'],
            (item) =>
                MapEntry(item['roleId'] as String, item['code'] as String),
          ),
        ),
      ),
      apiChoices = _items(
        json['modelChoices'],
        ThreadSubagentModelChoice.fromJson,
      ),
      codexGatewayChoices = _items(
        json['codexGatewayChoices'],
        ThreadSubagentModelChoice.fromJson,
      ),
      codexLoginChoices = _loginChoices(json['codexLoginChoices']),
      hasLoginCatalog = json['codexLoginChoices'] is Map,
      pendingOauthAccounts = _items(
        json['codexGatewayOAuthPending'],
        ThreadSubagentOauthAccount.fromJson,
      ),
      canEditModels = _allows(json, 'canEditModels'),
      canSelectRoles = _allows(json, 'canSelectRoles'),
      canDisableUnavailableRoles = _allows(json, 'canDisableUnavailableRoles'),
      canRestrictShell = _allows(json, 'canRestrictCodexFeatures'),
      canEditExistingCodexSession = _allows(
        json,
        'canEditExistingCodexSession',
      ),
      codexApplicationPhase =
          (json['codexApplication'] as Map?)?['phase'] as String?,
      canRestorePrevious =
          (json['codexApplication'] as Map?)?['canRestorePrevious'] == true {
    if (threadId.isEmpty || revision < 0) {
      throw const FormatException('Invalid SubAgents session identity.');
    }
  }

  static bool _allows(ThreadSubagentJson data, String key) =>
      (data['capability'] as Map?)?[key] == true;

  static List<ThreadSubagentModelChoice> _loginChoices(Object? value) {
    if (value == null) return const [];
    final login = _object(value);
    final accountId = login['accountId'] as String;
    return _items(
      login['models'],
      (model) => ThreadSubagentModelChoice(
        model: ThreadSubagentModelRef(
          providerId: 'openai',
          accountId: accountId,
          modelId: model['modelId'] as String,
          candidateModelId: model['id'] as String,
        ),
        label: model['displayName'] as String,
        group: 'Codex Login',
        reasoningEfforts: _strings(model['supportedReasoningEfforts']),
        defaultLoginEffort: model['defaultReasoningEffort'] as String?,
      ),
    );
  }

  final String threadId;
  final String? coreKind;
  final bool supported;
  final bool busy;
  final int revision;
  final String? draftBinding;
  final List<ThreadSubagentRole> roles;
  final List<ThreadSubagentDefinition> definitions;
  final Map<String, String> issues;
  final List<ThreadSubagentModelChoice> apiChoices;
  final List<ThreadSubagentModelChoice> codexGatewayChoices;
  final List<ThreadSubagentModelChoice> codexLoginChoices;
  final bool hasLoginCatalog;
  final List<ThreadSubagentOauthAccount> pendingOauthAccounts;
  final bool canEditModels;
  final bool canSelectRoles;
  final bool canDisableUnavailableRoles;
  final bool canRestrictShell;
  final bool canEditExistingCodexSession;
  final String? codexApplicationPhase;
  final bool canRestorePrevious;

  bool get canSwitch => canEditModels || canSelectRoles;
  bool get canChangeModel =>
      canEditModels || coreKind == 'codex' && canSelectRoles;

  List<ThreadSubagentModelChoice> get modelChoices => coreKind != 'codex'
      ? apiChoices
      : hasLoginCatalog
      ? codexLoginChoices
      : codexGatewayChoices;

  ThreadSubagentModelChoice? choiceFor(ThreadSubagentModelRef model) {
    for (final choice in modelChoices) {
      if (model.samePublishedRoute(choice.model)) return choice;
    }
    return null;
  }
}

/// A validated override, never a write to the project defaults. Null means
/// inherit; an empty or disabled roster is an explicit draft choice.
class DraftSubagentSelection {
  DraftSubagentSelection({
    required this.draftId,
    required this.projectRevision,
    required this.binding,
    required List<ThreadSubagentRole> roles,
  }) : roles = List.unmodifiable(roles);

  factory DraftSubagentSelection.fromView(ThreadSubagentSettings view) =>
      DraftSubagentSelection(
        draftId: view.threadId,
        projectRevision: view.revision,
        binding: view.draftBinding!,
        roles: view.roles,
      );

  final String draftId, binding;
  final int projectRevision;
  final List<ThreadSubagentRole> roles;

  Map<String, dynamic> toJson() => {
    'draftId': draftId,
    'binding': binding,
    'projectRevision': projectRevision,
    'roles': roles.map((role) => role.toJson()).toList(),
  };
}

/// Whether a new thread's core kind supports Mori-managed draft SubAgents.
bool supportsDraftSubagentCoreKind(String? coreKind) =>
    const {'codex', 'claude', 'pi'}.contains(coreKind);

/// Lifetime follows the unsent composer, not a global or project provider.
class ComposerSubagentDraftScope {
  ComposerSubagentDraftScope({
    required this.hostId,
    required this.workspacePath,
    required this.coreKind,
  });

  final String hostId, workspacePath, coreKind;
  final String draftId = const Uuid().v4();
  bool _active = true;
  DraftSubagentSelection? _selection;

  bool get isActive => _active;
  DraftSubagentSelection? get selection => _selection;
  bool matches(String host, String workspace, String harness) =>
      isActive &&
      host == hostId &&
      workspace == workspacePath &&
      harness == coreKind;

  void setSelection(DraftSubagentSelection? selection) {
    if (_active && (selection == null || selection.draftId == draftId)) {
      _selection = selection;
    }
  }

  void invalidate() {
    _active = false;
    _selection = null;
  }
}
