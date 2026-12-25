import 'dart:convert';

import 'thread_models.dart';

class MultiAgentsModelRef {
  const MultiAgentsModelRef({
    required this.providerId,
    required this.modelId,
    this.accountId,
  });

  factory MultiAgentsModelRef.fromJson(Map<String, dynamic> json) {
    final accountId = json['accountId'];
    return MultiAgentsModelRef(
      providerId: (json['providerId'] as String? ?? '').trim(),
      modelId: (json['modelId'] as String? ?? '').trim(),
      accountId: accountId is String && accountId.trim().isNotEmpty
          ? accountId.trim()
          : null,
    );
  }

  final String providerId;
  final String modelId;
  final String? accountId;

  String get displayLabel {
    final provider = switch (providerId) {
      'openai' => 'ChatGPT Login',
      'eco-coding-chatgpt' => 'ChatGPT OAuth',
      _ => providerId,
    };
    if (provider.isEmpty) return modelId;
    if (modelId.isEmpty) return provider;
    return '$provider · $modelId';
  }
}

class MultiAgentsMember {
  const MultiAgentsMember({
    required this.id,
    required this.name,
    required this.responsibility,
    required this.coreKind,
    this.hasRecommendedAccounts = false,
    this.mainModel,
    this.grokModelId,
    this.antigravityModelId,
  });

  factory MultiAgentsMember.fromJson(Map<String, dynamic> json) {
    final runtime = json['runtimeConfig'] is Map
        ? Map<String, dynamic>.from(json['runtimeConfig'] as Map)
        : const <String, dynamic>{};
    final orchestration = runtime['orchestrationSelection'] is Map
        ? Map<String, dynamic>.from(runtime['orchestrationSelection'] as Map)
        : const <String, dynamic>{};
    final rawMainModel = orchestration['mainModel'];
    final antigravityModel = runtime['antigravityModelId'];
    final grokModel = runtime['grokModelId'] ?? runtime['cursorModelId'];
    return MultiAgentsMember(
      id: (json['id'] as String? ?? '').trim(),
      name: (json['name'] as String? ?? '').trim(),
      responsibility: (json['responsibility'] as String? ?? '').trim(),
      coreKind: json['coreKind'] == 'cursor'
          ? 'acp'
          : (json['coreKind'] as String? ?? 'claude').trim(),
      hasRecommendedAccounts: json['recommendedAccounts'] is Map,
      mainModel: rawMainModel is Map
          ? MultiAgentsModelRef.fromJson(
              Map<String, dynamic>.from(rawMainModel),
            )
          : null,
      antigravityModelId:
          antigravityModel is String && antigravityModel.trim().isNotEmpty
          ? antigravityModel.trim()
          : null,
      grokModelId: grokModel is String && grokModel.trim().isNotEmpty
          ? grokModel.trim()
          : null,
    );
  }

  final String id;
  final String name;
  final String responsibility;
  final String coreKind;
  final bool hasRecommendedAccounts;
  final MultiAgentsModelRef? mainModel;
  final String? grokModelId;
  final String? antigravityModelId;

  String get harnessLabel => switch (coreKind) {
    'codex' => 'Codex',
    'claude' => 'Claude Code',
    'pi' => 'π',
    'acp' when antigravityModelId != null => 'Antigravity · ACP',
    'acp' => 'Grok · ACP',
    _ => coreKind,
  };
}

class MultiAgentsConfig {
  const MultiAgentsConfig({
    required this.id,
    required this.name,
    required this.mode,
    required this.members,
    required this.agentKeys,
    required this.maxConcurrency,
  });

  factory MultiAgentsConfig.fromJson(Map<String, dynamic> json) {
    final rawMembers = json['members'] as List? ?? const [];
    final rawKeys = json['agentKeys'] as List? ?? const [];
    final rawConcurrency = json['maxConcurrency'];
    return MultiAgentsConfig(
      id: (json['id'] as String? ?? '').trim(),
      name: (json['name'] as String? ?? '').trim(),
      mode: (json['mode'] as String? ?? 'sessions').trim(),
      members: rawMembers
          .whereType<Map>()
          .map(
            (entry) =>
                MultiAgentsMember.fromJson(Map<String, dynamic>.from(entry)),
          )
          .toList(growable: false),
      agentKeys: rawKeys
          .whereType<String>()
          .map((e) => e.trim())
          .where((e) => e.isNotEmpty)
          .toList(growable: false),
      maxConcurrency: rawConcurrency is num ? rawConcurrency.toInt() : 1,
    );
  }

  final String id;
  final String name;
  final String mode;
  final List<MultiAgentsMember> members;
  final List<String> agentKeys;
  final int maxConcurrency;

  MultiAgentsMember? memberById(String memberId) {
    for (final member in members) {
      if (member.id == memberId) return member;
    }
    return null;
  }
}

class MultiAgentsTaskAttempt {
  const MultiAgentsTaskAttempt({
    required this.attempt,
    required this.status,
    this.result,
    this.error,
  });

  factory MultiAgentsTaskAttempt.fromJson(Map<String, dynamic> json) {
    final rawAttempt = json['attempt'];
    final result = json['result'];
    final error = json['error'];
    return MultiAgentsTaskAttempt(
      attempt: rawAttempt is num ? rawAttempt.toInt() : 0,
      status: (json['status'] as String? ?? 'queued').trim(),
      result: result is String && result.trim().isNotEmpty
          ? result.trim()
          : null,
      error: error is String && error.trim().isNotEmpty ? error.trim() : null,
    );
  }

  final int attempt;
  final String status;
  final String? result;
  final String? error;
}

class MultiAgentsIntegrationResolution {
  const MultiAgentsIntegrationResolution({
    required this.review,
    required this.workspaceCommit,
  });

  factory MultiAgentsIntegrationResolution.fromJson(Map<String, dynamic> json) {
    return MultiAgentsIntegrationResolution(
      review: (json['review'] as String? ?? '').trim(),
      workspaceCommit: (json['workspaceCommit'] as String? ?? '').trim(),
    );
  }

  final String review;
  final String workspaceCommit;
}

class MultiAgentsTask {
  const MultiAgentsTask({
    required this.id,
    required this.memberId,
    required this.title,
    required this.instructions,
    required this.scope,
    required this.dependsOn,
    required this.acceptance,
    required this.status,
    required this.attempt,
    this.busyState,
    this.branchName,
    this.threadId,
    this.model,
    this.resultCommit,
    this.integratedCommit,
    this.result,
    this.error,
    this.integrationError,
    this.integrationResolution,
    this.history = const [],
  });

  factory MultiAgentsTask.fromJson(Map<String, dynamic> json) {
    final rawScope = json['scope'] as List? ?? const [];
    final rawDeps = json['dependsOn'] as List? ?? const [];
    final rawHistory = json['history'] as List? ?? const [];
    final rawAttempt = json['attempt'];
    final busyState = json['busyState'];
    final branchName = json['branchName'];
    final threadId = json['threadId'];
    final rawModel = json['model'];
    final resultCommit = json['resultCommit'];
    final integratedCommit = json['integratedCommit'];
    final result = json['result'];
    final error = json['error'];
    final integrationError = json['integrationError'];
    final rawResolution = json['integrationResolution'];
    return MultiAgentsTask(
      id: (json['id'] as String? ?? '').trim(),
      memberId: (json['memberId'] as String? ?? '').trim(),
      title: (json['title'] as String? ?? '').trim(),
      instructions: (json['instructions'] as String? ?? '').trim(),
      scope: rawScope
          .whereType<String>()
          .map((e) => e.trim())
          .where((e) => e.isNotEmpty)
          .toList(growable: false),
      dependsOn: rawDeps
          .whereType<String>()
          .map((e) => e.trim())
          .where((e) => e.isNotEmpty)
          .toList(growable: false),
      acceptance: (json['acceptance'] as String? ?? '').trim(),
      status: (json['status'] as String? ?? 'queued').trim(),
      attempt: rawAttempt is num ? rawAttempt.toInt() : 0,
      busyState: busyState is String && busyState.trim().isNotEmpty
          ? busyState.trim()
          : null,
      branchName: branchName is String && branchName.trim().isNotEmpty
          ? branchName.trim()
          : null,
      threadId: threadId is String && threadId.trim().isNotEmpty
          ? threadId.trim()
          : null,
      model: rawModel is Map
          ? MultiAgentsModelRef.fromJson(Map<String, dynamic>.from(rawModel))
          : null,
      resultCommit: resultCommit is String && resultCommit.trim().isNotEmpty
          ? resultCommit.trim()
          : null,
      integratedCommit:
          integratedCommit is String && integratedCommit.trim().isNotEmpty
          ? integratedCommit.trim()
          : null,
      result: result is String && result.trim().isNotEmpty
          ? result.trim()
          : null,
      error: error is String && error.trim().isNotEmpty ? error.trim() : null,
      integrationError:
          integrationError is String && integrationError.trim().isNotEmpty
          ? integrationError.trim()
          : null,
      integrationResolution: rawResolution is Map
          ? MultiAgentsIntegrationResolution.fromJson(
              Map<String, dynamic>.from(rawResolution),
            )
          : null,
      history: rawHistory
          .whereType<Map>()
          .map(
            (entry) => MultiAgentsTaskAttempt.fromJson(
              Map<String, dynamic>.from(entry),
            ),
          )
          .toList(growable: false),
    );
  }

  final String id;
  final String memberId;
  final String title;
  final String instructions;
  final List<String> scope;
  final List<String> dependsOn;
  final String acceptance;
  final String status;
  final int attempt;
  final String? busyState;
  final String? branchName;
  final String? threadId;
  final MultiAgentsModelRef? model;
  final String? resultCommit;
  final String? integratedCommit;
  final String? result;
  final String? error;
  final String? integrationError;
  final MultiAgentsIntegrationResolution? integrationResolution;
  final List<MultiAgentsTaskAttempt> history;

  String displayStatusForRun(String runStatus) {
    if (status == 'running' && busyState == 'awaiting_user') {
      return 'awaiting_plan';
    }
    return runStatus == 'completed' && status == 'succeeded'
        ? 'completed'
        : status;
  }

  bool get isIntegrated =>
      integratedCommit != null &&
      integratedCommit!.isNotEmpty &&
      integratedCommit == resultCommit;

  bool get hasIssue =>
      status == 'failed' ||
      status == 'blocked' ||
      (error != null && error!.isNotEmpty) ||
      (integrationError != null && integrationError!.isNotEmpty);
}

class MultiAgentsStopFailure {
  const MultiAgentsStopFailure({
    required this.threadId,
    required this.message,
  });

  factory MultiAgentsStopFailure.fromJson(Map<String, dynamic> json) {
    return MultiAgentsStopFailure(
      threadId: (json['threadId'] as String? ?? '').trim(),
      message: (json['message'] as String? ?? '').trim(),
    );
  }

  final String threadId;
  final String message;
}

class MultiAgentsTaskSummary {
  const MultiAgentsTaskSummary({
    required this.completed,
    required this.total,
    required this.cancelled,
    required this.needsAttention,
  });

  final int completed;
  final int total;
  final int cancelled;
  final bool needsAttention;
}

class MultiAgentsRun {
  const MultiAgentsRun({
    required this.id,
    required this.sourceThreadId,
    required this.config,
    required this.status,
    required this.tasks,
    required this.workspacePath,
    required this.revision,
    required this.createdAt,
    this.planVersion,
    this.request,
    this.additionalMessage = '',
    this.review,
    this.message,
    this.stopFailures = const [],
  });

  factory MultiAgentsRun.fromJson(Map<String, dynamic> json) {
    final rawConfig = json['config'] is Map
        ? Map<String, dynamic>.from(json['config'] as Map)
        : const <String, dynamic>{};
    final rawTasks = json['tasks'] as List? ?? const [];
    final rawPlan = json['plan'];
    int? planVersion;
    if (rawPlan is Map) {
      final v = rawPlan['version'];
      planVersion = v is num ? v.toInt() : 1;
    }
    final rawStop = json['stop'];
    final rawStopFailures = rawStop is Map && rawStop['failures'] is List
        ? rawStop['failures'] as List
        : const [];
    final rawRevision = json['revision'];
    final request = json['request'];
    final review = json['review'];
    final message = json['message'];
    return MultiAgentsRun(
      id: (json['id'] as String? ?? '').trim(),
      sourceThreadId: (json['sourceThreadId'] as String? ?? '').trim(),
      config: MultiAgentsConfig.fromJson(rawConfig),
      status: (json['status'] as String? ?? 'planning').trim(),
      tasks: rawTasks
          .whereType<Map>()
          .map(
            (entry) =>
                MultiAgentsTask.fromJson(Map<String, dynamic>.from(entry)),
          )
          .toList(growable: false),
      workspacePath: (json['workspacePath'] as String? ?? '').trim(),
      revision: rawRevision is num ? rawRevision.toInt() : 0,
      createdAt: (json['createdAt'] as String? ?? '').trim(),
      planVersion: planVersion,
      request: request is String && request.trim().isNotEmpty
          ? request.trim()
          : null,
      additionalMessage: (json['additionalMessage'] as String? ?? '').trim(),
      review: review is String && review.trim().isNotEmpty
          ? review.trim()
          : null,
      message: message is String && message.trim().isNotEmpty
          ? message.trim()
          : null,
      stopFailures: rawStopFailures
          .whereType<Map>()
          .map(
            (entry) => MultiAgentsStopFailure.fromJson(
              Map<String, dynamic>.from(entry),
            ),
          )
          .where((item) => item.message.isNotEmpty)
          .toList(growable: false),
    );
  }

  final String id;
  final String sourceThreadId;
  final MultiAgentsConfig config;
  final String status;
  final List<MultiAgentsTask> tasks;
  final String workspacePath;
  final int revision;
  final String createdAt;
  final int? planVersion;
  final String? request;
  final String additionalMessage;
  final String? review;
  final String? message;
  final List<MultiAgentsStopFailure> stopFailures;

  MultiAgentsTaskSummary summarizeTasks() {
    final activeTasks = tasks.where((task) => task.status != 'cancelled');
    final effective = activeTasks.isNotEmpty ? activeTasks : tasks;
    final completed = effective.where((task) => task.status == 'succeeded').length;
    final total = effective.length;
    final cancelled = tasks.length - activeTasks.length;
    final needsAttention =
        !isTerminal &&
        (status == 'interrupted' ||
            stopFailures.isNotEmpty ||
            activeTasks.any((task) => task.hasIssue));
    return MultiAgentsTaskSummary(
      completed: completed,
      total: total,
      cancelled: cancelled,
      needsAttention: needsAttention,
    );
  }

  int get succeededCount => summarizeTasks().completed;

  bool get hasIssues =>
      status == 'interrupted' ||
      stopFailures.isNotEmpty ||
      tasks.any((task) => task.status != 'cancelled' && task.hasIssue);

  bool get isTerminal => status == 'completed' || status == 'cancelled';

  bool get isPausedOrInterrupted =>
      status == 'paused' || status == 'interrupted';

  MultiAgentsTask? taskForThread(String threadId) {
    for (final task in tasks) {
      if (task.threadId == threadId) return task;
    }
    return null;
  }
}

class MultiAgentsThreadGroup {
  const MultiAgentsThreadGroup({required this.source, required this.children});

  factory MultiAgentsThreadGroup.fromJson(Map<String, dynamic> json) {
    final source = ThreadSummary.fromJson(
      Map<String, dynamic>.from(json['source'] as Map),
    );
    final rawChildren = json['children'] as List? ?? const [];
    return MultiAgentsThreadGroup(
      source: source,
      children: rawChildren
          .whereType<Map>()
          .map(
            (entry) => ThreadSummary.fromJson(Map<String, dynamic>.from(entry)),
          )
          .toList(growable: false),
    );
  }

  final ThreadSummary source;
  final List<ThreadSummary> children;
}

class MultiAgentsSnapshot {
  const MultiAgentsSnapshot({
    this.configs = const [],
    this.runs = const [],
    this.groups = const [],
  });

  factory MultiAgentsSnapshot.fromJson(Map<String, dynamic> json) {
    final rawConfigs = json['configs'] as List? ?? const [];
    final rawRuns = json['runs'] as List? ?? const [];
    final rawGroups = json['groups'] as List? ?? const [];
    return MultiAgentsSnapshot(
      configs: rawConfigs
          .whereType<Map>()
          .map(
            (entry) =>
                MultiAgentsConfig.fromJson(Map<String, dynamic>.from(entry)),
          )
          .toList(growable: false),
      runs: rawRuns
          .whereType<Map>()
          .map(
            (entry) =>
                MultiAgentsRun.fromJson(Map<String, dynamic>.from(entry)),
          )
          .toList(growable: false),
      groups: rawGroups
          .whereType<Map>()
          .map(
            (entry) => MultiAgentsThreadGroup.fromJson(
              Map<String, dynamic>.from(entry),
            ),
          )
          .toList(growable: false),
    );
  }

  static const empty = MultiAgentsSnapshot();

  final List<MultiAgentsConfig> configs;
  final List<MultiAgentsRun> runs;
  final List<MultiAgentsThreadGroup> groups;

  List<MultiAgentsRun> runsForSourceThread(String threadId) => runs
      .where((run) => run.sourceThreadId == threadId)
      .toList(growable: false);

  List<MultiAgentsRun> runsForThread(String threadId) => runs
      .where(
        (run) =>
            run.sourceThreadId == threadId ||
            run.tasks.any((task) => task.threadId == threadId),
      )
      .toList(growable: false);

  String? sourceThreadTitle(String sourceThreadId) {
    for (final group in groups) {
      if (group.source.id == sourceThreadId) {
        final title = group.source.title.trim();
        if (title.isNotEmpty) return title;
      }
    }
    return null;
  }

  ({MultiAgentsRun run, MultiAgentsTask task, ThreadSummary? sourceThread})?
  memberContextForThread(String threadId) {
    for (final run in runs) {
      final task = run.taskForThread(threadId);
      if (task != null) {
        ThreadSummary? source;
        for (final group in groups) {
          if (group.source.id == run.sourceThreadId) {
            source = group.source;
            break;
          }
        }
        return (run: run, task: task, sourceThread: source);
      }
    }
    return null;
  }

  /// Latest run associated with a source thread (matching desktop sidebar display).
  MultiAgentsRun? latestRunForSource(String sourceThreadId) {
    MultiAgentsRun? latest;
    for (final run in runs) {
      if (run.sourceThreadId == sourceThreadId) {
        latest = run;
      }
    }
    return latest;
  }
}

class GroupedProjectThreadRow {
  const GroupedProjectThreadRow({
    required this.thread,
    required this.depth,
    required this.childCount,
    this.parentId,
    this.multiRun,
    this.memberTask,
    this.memberName,
    this.memberHarness,
    this.isLastChild = false,
  });

  final ThreadSummary thread;
  final int depth;
  final int childCount;
  final String? parentId;
  final MultiAgentsRun? multiRun;
  final MultiAgentsTask? memberTask;
  final String? memberName;
  final String? memberHarness;
  final bool isLastChild;
}

/// Groups project threads into parent/child rows mirroring desktop's
/// `groupSidebarThreads`, preserving one top-level position per root thread.
List<GroupedProjectThreadRow> groupProjectThreads({
  required List<ThreadSummary> visible,
  required List<ThreadSummary> all,
  required MultiAgentsSnapshot snapshot,
  required Set<String> expandedGroupIds,
}) {
  if (snapshot.groups.isEmpty && snapshot.runs.isEmpty) {
    return [
      for (final thread in visible)
        GroupedProjectThreadRow(thread: thread, depth: 0, childCount: 0),
    ];
  }

  final threads = <String, ThreadSummary>{
    for (final thread in all) thread.id: thread,
    for (final thread in visible) thread.id: thread,
  };
  final parent = <String, String>{};
  for (final group in snapshot.groups) {
    threads.putIfAbsent(group.source.id, () => group.source);
    for (final child in group.children) {
      if (child.workspacePath != group.source.workspacePath ||
          child.id == group.source.id) {
        continue;
      }
      threads.putIfAbsent(child.id, () => child);
      parent[child.id] = group.source.id;
    }
  }

  String? findRoot(String id) {
    final seen = <String>{};
    var current = id;
    while (parent.containsKey(current) && !seen.contains(current)) {
      seen.add(current);
      current = parent[current]!;
    }
    return seen.contains(current) ? null : current;
  }

  final rows = <GroupedProjectThreadRow>[];
  final emitted = <String>{};

  void emit(
    String id,
    int depth, {
    String? parentId,
    bool isLastChild = false,
  }) {
    if (emitted.contains(id)) return;
    final thread = threads[id];
    if (thread == null) return;
    emitted.add(id);

    final childIds = <String>[
      for (final entry in parent.entries)
        if (entry.value == id && findRoot(entry.key) != null) entry.key,
    ];

    final run = snapshot.latestRunForSource(id);
    final memberCtx = snapshot.memberContextForThread(id);
    final member = memberCtx?.run.config.memberById(memberCtx.task.memberId);

    rows.add(
      GroupedProjectThreadRow(
        thread: thread,
        depth: depth,
        childCount: childIds.length,
        parentId: parentId,
        multiRun: run,
        memberTask: memberCtx?.task,
        memberName: member?.name,
        memberHarness: member?.harnessLabel,
        isLastChild: isLastChild,
      ),
    );

    if (expandedGroupIds.contains(id)) {
      for (var i = 0; i < childIds.length; i++) {
        emit(
          childIds[i],
          depth + 1,
          parentId: id,
          isLastChild: i == childIds.length - 1,
        );
      }
    }
  }

  for (final thread in visible) {
    emit(findRoot(thread.id) ?? thread.id, 0);
  }
  return rows;
}

/// Parsed Multi-Agents member dispatch prompt (mirrors
/// `apps/desktop/src/shared/multi-agents-task-prompt.ts`).
class MultiAgentsTaskPromptDisplay {
  const MultiAgentsTaskPromptDisplay({
    required this.memberName,
    required this.taskId,
    required this.title,
  });

  final String memberName;
  final String taskId;
  final String title;
}

final _multiAgentsTaskPromptPattern = RegExp(
  r'^你是 Multi-Agents 成员 ([^\n]+)，职责：[^\n]+。仅执行主代理派发的任务，不向其他成员派发任务，不调用主代理的管理工具。\n'
  r'(?:<user_request>\n[\s\S]*?\n</user_request>|<approved_plan version="[^"\n]+" planId="[^"\n]+">\n[\s\S]*?\n</approved_plan>)\n'
  r'用户补充要求：[\s\S]*?\n'
  r'任务 ([a-zA-Z0-9_-]{1,80})：([^\n]+)\n'
  r'[\s\S]+\n'
  r'范围：(\[[^\n]*\])\n'
  r'验收标准：[\s\S]+\n'
  r'依赖结果：(\[[^\n]*\])\n'
  r'在当前隔离工作树执行。不要切换或重置分支，不要操作其他成员或主会话的目录。完成后调用 mori_context\.multi_agents_report[,，] ?result 包含变更、测试证据和未解决事项，然后结束本轮。宿主会回收实际运行状态，主代理统一验收。$',
);

MultiAgentsTaskPromptDisplay? parseMultiAgentsTaskPrompt(String text) {
  final normalized = text.trim().replaceAll('\r\n', '\n');
  final match = _multiAgentsTaskPromptPattern.firstMatch(normalized);
  if (match == null) return null;
  final rawMemberName = match.group(1)?.trim() ?? '';
  final taskId = match.group(2)?.trim() ?? '';
  final rawTitle = match.group(3)?.trim() ?? '';
  final scopeJson = match.group(4);
  final dependenciesJson = match.group(5);
  if (rawMemberName.isEmpty ||
      taskId.isEmpty ||
      rawTitle.isEmpty ||
      scopeJson == null ||
      dependenciesJson == null) {
    return null;
  }
  try {
    final scope = jsonDecode(scopeJson);
    final dependencies = jsonDecode(dependenciesJson);
    if (scope is! List || scope.any((item) => item is! String)) return null;
    if (dependencies is! List) return null;
  } catch (_) {
    return null;
  }
  return MultiAgentsTaskPromptDisplay(
    memberName: rawMemberName,
    taskId: taskId,
    title: rawTitle,
  );
}
