import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/models/eco_types.dart';
import '../../core/models/thread_models.dart';
import '../../core/models/conversation_v2_models.dart';
import '../../core/network/desktop_rpc.dart';
import '../../core/network/eco_center_client.dart';
import '../../core/storage/credential_store.dart';
import '../../core/providers/app_providers.dart';
import '../../core/utils/thread_status.dart';
import '../../core/utils/markdown_to_speech_text.dart';
import '../../core/utils/thread_title.dart';
import '../../core/widgets/lifecycle_tracker.dart';
import '../home/setup_status.dart';
import '../projects/project_providers.dart';
import '../settings/settings_disclosure_row.dart';
import 'thread_providers.dart';

const _channel = MethodChannel('eco_mobile/live_activity');

bool get _isIOS => !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;
bool get _isAndroid => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
bool get _supportsLocalLiveActivity => _isIOS || _isAndroid;

typedef ThreadLiveActivity = ({
  String id,
  String threadId,
  String desktopId,
  bool local,
});

typedef AndroidLiveUpdateStatus = ({
  bool notificationsGranted,
  bool promotedSupported,
  bool promotedGranted,
});

ThreadSummary? localLiveActivityRecoveryThread(
  Iterable<ThreadSummary> threads, {
  String? previouslyTracked,
}) {
  ThreadSummary? candidate;
  for (final thread in threads) {
    if (thread.id == previouslyTracked ||
        (!isThreadBusy(thread) && !isThreadWaitingForApproval(thread))) {
      continue;
    }
    if (candidate == null ||
        thread.updatedAt.compareTo(candidate.updatedAt) > 0) {
      candidate = thread;
    }
  }
  return candidate;
}

String? liveActivityHarnessKey(String? coreKind, String? acpAgentId) {
  return switch (coreKind) {
    'claude' => 'claude',
    'codex' => 'codex',
    'pi' => 'pi',
    'cursor' || 'grok' => 'grok',
    'acp' => acpAgentId == 'antigravity' ? 'antigravity' : 'grok',
    _ => null,
  };
}

String? liveActivityReplyPreview(ConversationV2Bootstrap snapshot) {
  final latestRun = snapshot.runs.firstOrNull;
  if (latestRun == null || latestRun.status != 'completed') return null;

  final mainOwners = {
    for (final agent in snapshot.agents)
      if (agent.parentAgentInstanceId == null &&
          (agent.role == 'main' || agent.role == 'planner'))
        agent.agentId,
  };
  ConversationV2Message? answer;
  for (final message in snapshot.messages) {
    final owner = message.agentInstanceId ?? message.agentId;
    if (message.turnId != latestRun.turnId ||
        (message.runId != null && message.runId != latestRun.runId) ||
        message.role != 'assistant' ||
        message.channel != 'answer' ||
        message.status != ConversationV2MessageStatus.finalised ||
        message.isDeleted ||
        (owner != null &&
            !mainOwners.contains(owner) &&
            !owner.startsWith('main:') &&
            !owner.startsWith('planner:')) ||
        message.body.trim().isEmpty) {
      continue;
    }
    if (answer == null || message.createdSeq > answer.createdSeq) {
      answer = message;
    }
  }
  if (answer == null) return null;
  final text = markdownToSpeechText(
    answer.body,
    codeBlockOmitted: '',
  ).replaceAll(RegExp(r'\s+'), ' ').trim();
  if (text.isEmpty) return null;
  final prefix = text.characters.take(160).toString();
  return prefix == text ? prefix : '$prefix…';
}

Future<Map<String, Object?>> _readLocalActivity(
  DesktopRpc rpc,
  String threadId,
) async {
  final thread = await rpc.getThread(threadId);
  final title = thread?.title.trim();
  var phase = thread?.status == 'completed' ? 'completed' : 'interrupted';
  String? pendingId;
  if (thread != null && isThreadWaitingForApproval(thread)) {
    phase = 'waiting';
    pendingId = 'plan:${thread.updatedAt}';
  } else if (thread != null && isThreadBusy(thread)) {
    final pending = await Future.wait<Object?>([
      rpc.getPendingBashApproval(threadId),
      rpc.getPendingClarification(threadId),
    ]);
    final bash = pending[0] as BashApprovalRequest?;
    final clarification = pending[1] as ClarificationRequest?;
    if (bash != null) {
      phase = 'waiting';
      pendingId = 'bash:${bash.toolUseId}';
    } else if (clarification != null) {
      phase = 'waiting';
      pendingId = 'clarification:${clarification.toolUseId}';
    } else {
      phase = 'running';
    }
  }
  final preferences = await SharedPreferences.getInstance();
  String? preview;
  if (phase == 'completed' &&
      preferences.getBool(_localReplyPreviewPreference) == true) {
    try {
      preview = liveActivityReplyPreview(
        await rpc
            .conversationV2Bootstrap(
              threadId,
              pageSize: 12,
              maxBytes: 64 * 1024,
            )
            .timeout(const Duration(seconds: 4)),
      );
    } catch (error) {
      debugPrint('Live Activity reply preview could not be loaded: $error');
    }
  }
  final harness = liveActivityHarnessKey(thread?.coreKind, thread?.acpAgentId);
  return {
    'phase': phase,
    'preview': ?preview,
    'harness': ?harness,
    'pendingId': ?pendingId,
    if (_isAndroid)
      'notifyCompletion':
          preferences.getBool(_localNotifyCompletionPreference) == true,
    if (title != null && !isThreadTitlePending(title))
      'title': title.replaceAll(RegExp(r'\s+'), ' '),
  };
}

Future<Map<String, Object?>?> _readBackgroundActivity(
  EcoCenterClient client,
  Map<Object?, Object?> args, {
  bool initialize = false,
}) async {
  final threadId = args['threadId'];
  final desktopId = args['desktopId'];
  if (threadId is! String || desktopId is! String) return null;
  final preferences = await SharedPreferences.getInstance();
  await preferences.reload();
  if (preferences.getBool(_localActivityPreference) != true) return null;

  if (initialize) await client.initialize();
  if (client.credentials.selectedDesktopId != desktopId ||
      !client.credentials.hasDeviceCredentials) {
    return null;
  }
  await client.connect();
  return _readLocalActivity(DesktopRpc(client, desktopId), threadId);
}

@pragma('vm:entry-point')
void liveActivityBackgroundMain() {
  WidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('eco_mobile/live_activity_background');
  channel.setMethodCallHandler((call) async {
    if (call.method != 'refreshLocal') throw MissingPluginException();
    final client = EcoCenterClient(store: CredentialStore());
    try {
      return await _readBackgroundActivity(
        client,
        Map<Object?, Object?>.from(call.arguments as Map),
        initialize: true,
      );
    } finally {
      await client.dispose();
    }
  });
  unawaited(channel.invokeMethod<void>('ready'));
}

final threadLiveActivityProvider = FutureProvider<ThreadLiveActivity?>((
  ref,
) async {
  if (!_supportsLocalLiveActivity) return null;
  try {
    final data = await _channel.invokeMapMethod<String, String>('current');
    if (data case {
      'id': final String id,
      'threadId': final String threadId,
      'desktopId': final String desktopId,
    }) {
      return (
        id: id,
        threadId: threadId,
        desktopId: desktopId,
        local: data['kind'] == 'local',
      );
    }
  } on MissingPluginException {
    return null;
  }
  return null;
});

final liveActivityAvailableProvider = FutureProvider<bool>((ref) async {
  if (!_isIOS) return false;
  try {
    return await _channel.invokeMethod<bool>('available') ?? false;
  } on MissingPluginException {
    return false;
  }
});

final localLiveActivityAvailableProvider = FutureProvider<bool>((ref) async {
  if (!_supportsLocalLiveActivity) return false;
  try {
    return await _channel.invokeMethod<bool>('localAvailable') ?? false;
  } on MissingPluginException {
    return false;
  }
});

final androidLiveUpdateStatusProvider =
    FutureProvider<AndroidLiveUpdateStatus?>((ref) async {
      if (!_isAndroid) return null;
      try {
        final data = await _channel.invokeMapMethod<String, dynamic>(
          'liveUpdateStatus',
        );
        if (data == null) return null;
        return (
          notificationsGranted: data['notificationsGranted'] == true,
          promotedSupported: data['promotedSupported'] == true,
          promotedGranted: data['promotedGranted'] == true,
        );
      } on MissingPluginException {
        return null;
      }
    });

const _localActivityPreference = 'local_live_activity_enabled';
const _localReplyPreviewPreference = 'local_live_activity_reply_preview';
const _localNotifyCompletionPreference =
    'local_live_activity_notify_completion';

final _localReplyPreviewProvider = FutureProvider<bool>((ref) async {
  return (await SharedPreferences.getInstance()).getBool(
        _localReplyPreviewPreference,
      ) ??
      false;
});

final _localNotifyCompletionProvider = FutureProvider<bool>((ref) async {
  return (await SharedPreferences.getInstance()).getBool(
        _localNotifyCompletionPreference,
      ) ??
      false;
});

class LocalLiveActivityReplySetting extends ConsumerWidget {
  const LocalLiveActivityReplySetting({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final preview = ref.watch(_localReplyPreviewProvider);
    final enabled = ref.watch(_localActivityEnabledProvider);
    final l10n = context.l10n;
    return SettingsSwitchRow(
      title: l10n.liveActivityReplyPreview,
      subtitle: _isAndroid
          ? l10n.liveActivityAndroidReplyPreviewSubtitle
          : l10n.liveActivityReplyPreviewSubtitle,
      value: preview.valueOrNull == true,
      enabled: enabled.valueOrNull == true && preview.hasValue,
      onChanged: (value) async {
        try {
          final preferences = await SharedPreferences.getInstance();
          await preferences.setBool(_localReplyPreviewPreference, value);
          if (context.mounted) ref.invalidate(_localReplyPreviewProvider);
        } catch (error) {
          if (context.mounted) _showActivityError(context, error);
        }
      },
    );
  }
}

class LocalLiveActivityCompletionNotifySetting extends ConsumerWidget {
  const LocalLiveActivityCompletionNotifySetting({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notifyCompletion = ref.watch(_localNotifyCompletionProvider);
    final enabled = ref.watch(_localActivityEnabledProvider);
    return SettingsSwitchRow(
      title: context.l10n.liveActivityNotifyCompletion,
      value: notifyCompletion.valueOrNull == true,
      enabled: enabled.valueOrNull == true && notifyCompletion.hasValue,
      onChanged: (value) async {
        try {
          final preferences = await SharedPreferences.getInstance();
          await preferences.setBool(_localNotifyCompletionPreference, value);
          if (context.mounted) {
            ref.invalidate(_localNotifyCompletionProvider);
          }
        } catch (error) {
          if (context.mounted) _showActivityError(context, error);
        }
      },
    );
  }
}

class AndroidLiveUpdatePromotionSetting extends StatelessWidget {
  const AndroidLiveUpdatePromotionSetting({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return SettingsDisclosureRow(
      title: l10n.liveActivityAndroidPromotion,
      value: l10n.liveActivityAndroidPromotionAction,
      onTap: () async {
        try {
          await _channel.invokeMethod<void>('openPromotionSettings');
        } catch (error) {
          if (context.mounted) _showActivityError(context, error);
        }
      },
    );
  }
}

final _localActivityEnabledProvider = FutureProvider<bool>((ref) async {
  if (!await ref.watch(localLiveActivityAvailableProvider.future)) return false;
  return (await SharedPreferences.getInstance()).getBool(
        _localActivityPreference,
      ) ??
      false;
});

class LocalLiveActivitySetting extends ConsumerWidget {
  const LocalLiveActivitySetting({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final enabled = ref.watch(_localActivityEnabledProvider);
    final l10n = context.l10n;
    return SettingsSwitchRow(
      title: _isAndroid ? l10n.liveActivityAndroidLocal : l10n.liveActivityLocal,
      subtitle: _isAndroid
          ? l10n.liveActivityAndroidLocalSubtitle
          : l10n.liveActivityLocalSubtitle,
      value: enabled.valueOrNull == true,
      enabled: enabled.hasValue,
      onChanged: (value) async {
        try {
          if (value && _isAndroid) {
            final granted =
                await _channel.invokeMethod<bool>(
                  'requestNotificationPermission',
                ) ??
                false;
            if (!context.mounted) return;
            ref.invalidate(androidLiveUpdateStatusProvider);
            if (!granted) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(l10n.liveActivityAndroidPermissionDenied),
                  action: SnackBarAction(
                    label: l10n.liveActivityAndroidPromotionAction,
                    onPressed: () {
                      unawaited(
                        _channel.invokeMethod<void>('openNotificationSettings'),
                      );
                    },
                  ),
                ),
              );
              return;
            }
          }
          final prefs = await SharedPreferences.getInstance();
          await prefs.setBool(_localActivityPreference, value);
          if (context.mounted) {
            ref.invalidate(_localActivityEnabledProvider);
            if (_isAndroid) ref.invalidate(androidLiveUpdateStatusProvider);
          }
        } catch (error) {
          if (context.mounted) _showActivityError(context, error);
        }
      },
    );
  }
}

final liveActivitySettingsProvider =
    FutureProvider.family<Map<String, dynamic>, String>((ref, desktopId) {
      return ref.watch(ecoCenterClientProvider).manageLiveActivity(desktopId, {
        'action': 'settings',
      });
    });

Future<void> stopThreadLiveActivity(
  BuildContext context,
  WidgetRef ref,
  ThreadLiveActivity activity,
) async {
  try {
    if (!activity.local) {
      await ref.read(ecoCenterClientProvider).manageLiveActivity(
        activity.desktopId,
        {'action': 'stop', 'activityId': activity.id},
      );
    }
    await _channel.invokeMethod<void>('stop', {'id': activity.id});
    if (context.mounted) ref.invalidate(threadLiveActivityProvider);
  } catch (error) {
    if (context.mounted) _showActivityError(context, error);
  }
}

void _showActivityError(BuildContext context, Object error) {
  final message = error is PlatformException ? error.message : error.toString();
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(content: Text(message ?? context.l10n.liveActivityUnavailable)),
  );
}

class AutomaticLiveActivitySetting extends ConsumerStatefulWidget {
  const AutomaticLiveActivitySetting({super.key, required this.desktopId});

  final String desktopId;

  @override
  ConsumerState<AutomaticLiveActivitySetting> createState() =>
      _AutomaticLiveActivitySettingState();
}

class _AutomaticLiveActivitySettingState
    extends ConsumerState<AutomaticLiveActivitySetting> {
  bool _saving = false;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final provider = liveActivitySettingsProvider(widget.desktopId);
    final settings = ref.watch(provider);
    if (settings.hasError) {
      return SettingsDisclosureRow(
        title: l10n.liveActivityAutomatic,
        value: l10n.liveActivityUnavailable,
        onTap: () => ref.invalidate(provider),
      );
    }
    return SettingsSwitchRow(
      title: l10n.liveActivityAutomatic,
      subtitle: l10n.liveActivityAutomaticSubtitle,
      value: settings.valueOrNull?['enabled'] == true,
      enabled: settings.hasValue && !_saving,
      onChanged: _setEnabled,
    );
  }

  Future<void> _setEnabled(bool enabled) async {
    final client = ref.read(ecoCenterClientProvider);
    final desktopId = widget.desktopId;
    final language = Localizations.localeOf(context).languageCode;
    setState(() => _saving = true);
    try {
      if (enabled) {
        final options =
            await showDialog<({bool notify, bool completion, bool showTitle})>(
              context: context,
              builder: (_) => const _NotificationOptionsDialog(),
            );
        if (options == null || !mounted) return;
        final centerUrl = normalizeSupabaseProjectUrl(
          client.credentials.supabaseUrl,
        );
        final endpoint = '$centerUrl/functions/v1/mobile-live-activity-token';
        final registration = await _channel.invokeMapMethod<String, String>(
          'registration',
          {
            'endpoint': endpoint,
            'notify': options.notify,
            'requestPermission': true,
          },
        );
        if (registration == null) {
          if (!mounted) return;
          throw StateError(context.l10n.liveActivityUnavailable);
        }
        await client.manageLiveActivity(desktopId, {
          'action': 'enable',
          'language': language,
          'notifyCompletion': options.completion,
          'showTitle': options.showTitle,
          ...registration,
        });
      } else {
        await client.manageLiveActivity(desktopId, {'action': 'disable'});
        await _channel.invokeMethod<void>('clearRegistration');
      }
      if (mounted) {
        ref.invalidate(liveActivitySettingsProvider(desktopId));
        ref.invalidate(threadLiveActivityProvider);
      }
    } catch (error) {
      if (mounted) _showActivityError(context, error);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }
}

class _NotificationOptionsDialog extends StatefulWidget {
  const _NotificationOptionsDialog();

  @override
  State<_NotificationOptionsDialog> createState() =>
      _NotificationOptionsDialogState();
}

class _NotificationOptionsDialogState
    extends State<_NotificationOptionsDialog> {
  bool _notify = true;
  bool _completion = false;
  bool _showTitle = false;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AlertDialog(
      title: Text(l10n.liveActivityAutomatic),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          CheckboxListTile(
            value: _notify,
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.liveActivityNotify),
            onChanged: (value) => setState(() => _notify = value == true),
          ),
          CheckboxListTile(
            value: _notify && _completion,
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.liveActivityNotifyCompletion),
            onChanged: _notify
                ? (value) => setState(() => _completion = value == true)
                : null,
          ),
          CheckboxListTile(
            value: _showTitle,
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.liveActivityShowTitle),
            onChanged: (value) => setState(() => _showTitle = value == true),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.commonCancel),
        ),
        TextButton(
          onPressed: () => Navigator.pop(context, (
            notify: _notify,
            completion: _notify && _completion,
            showTitle: _showTitle,
          )),
          child: Text(l10n.liveActivityStart),
        ),
      ],
    );
  }
}

class ThreadLiveActivityBinder extends ConsumerStatefulWidget {
  const ThreadLiveActivityBinder({
    super.key,
    required this.router,
    required this.child,
  });

  final GoRouter router;
  final Widget child;

  @override
  ConsumerState<ThreadLiveActivityBinder> createState() =>
      _ThreadLiveActivityBinderState();
}

class _ThreadLiveActivityBinderState
    extends ConsumerState<ThreadLiveActivityBinder>
    with WidgetsBindingObserver {
  bool _opening = false;
  bool _refreshing = false;
  Timer? _localHeartbeat;
  Timer? _localDebounce;
  Timer? _backgroundDisconnectTimer;
  bool _localBusy = false;
  bool _discoverLocalActivity = false;
  bool _androidTrackingActive = false;
  String? _trackedLocalThread;
  ({String id, DateTime? startedAt})? _localStart;

  static const _backgroundDisconnectGrace = Duration(minutes: 3);

  bool get _foreground =>
      WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;

  bool get _canSyncLocal => _foreground || (_isAndroid && _androidTrackingActive);

  void _setAndroidTrackingActive(bool active) {
    if (!_isAndroid) return;
    if (_androidTrackingActive == active) return;
    _androidTrackingActive = active;
    AppLifecycleTracker.setBackgroundConnectionHold(active);
    if (!active) {
      _backgroundDisconnectTimer?.cancel();
      _backgroundDisconnectTimer = null;
    }
  }

  void _updateBackgroundDisconnectGuard(EcoConnectionState? state) {
    if (!_isAndroid || !_androidTrackingActive) {
      _backgroundDisconnectTimer?.cancel();
      _backgroundDisconnectTimer = null;
      return;
    }
    if (state == EcoConnectionState.connected || _foreground) {
      _backgroundDisconnectTimer?.cancel();
      _backgroundDisconnectTimer = null;
      return;
    }
    _backgroundDisconnectTimer ??= Timer(_backgroundDisconnectGrace, () {
      _backgroundDisconnectTimer = null;
      if (!mounted || !_androidTrackingActive || _foreground) return;
      final current = ref.read(connectionStatusProvider).valueOrNull?.state;
      if (current != EcoConnectionState.connected) {
        unawaited(_endLocalActivity());
      }
    });
  }

  void _localEvent(EcoEventEnvelope event) {
    if (!_canSyncLocal ||
        ref.read(_localActivityEnabledProvider).valueOrNull != true) {
      return;
    }
    final id = event.threadId;
    final payload = event.payload;
    if (id == null || payload is! Map) return;
    final effect = payload['effect'];
    final change = effect is Map ? effect['effect'] : null;
    final run = change is Map && change['type'] == 'run.upsert'
        ? change['run']
        : null;
    final receivedAt = DateTime.tryParse(event.occurredAt);
    final recordedStart = run is Map && run['startedAt'] is String
        ? DateTime.tryParse(run['startedAt'] as String)
        : null;
    final started =
        payload['type'] == 'thread.started' ||
        (run is Map &&
            run['status'] == 'running' &&
            receivedAt != null &&
            recordedStart != null &&
            receivedAt.difference(recordedStart).abs() <=
                const Duration(seconds: 10));
    final current = ref.read(threadLiveActivityProvider).valueOrNull;
    if (started && current == null && _foreground) {
      _localStart = (id: id, startedAt: recordedStart ?? receivedAt);
    }
    if ((started && _foreground) ||
        (current?.threadId == id &&
            (run != null ||
                payload['type'] == 'thread.title_updated' ||
                const {
                  'thread.lifecycle',
                  'thread.plan',
                  'thread.bash_approval',
                  'thread.clarification',
                }.contains(event.kind)))) {
      _queueLocalSync();
    }
  }

  void _queueLocalSync({bool discover = false}) {
    _discoverLocalActivity |= discover;
    _localDebounce ??= Timer(const Duration(milliseconds: 200), () {
      _localDebounce = null;
      if (_localBusy) {
        _queueLocalSync();
      } else {
        unawaited(_syncLocal());
      }
    });
  }

  Future<void> _syncLocal() async {
    if (!mounted ||
        !_canSyncLocal ||
        ref.read(_localActivityEnabledProvider).valueOrNull != true) {
      return;
    }
    _localBusy = true;
    var start = _foreground ? _localStart : null;
    final discover = _foreground && _discoverLocalActivity;
    _discoverLocalActivity = false;
    _localStart = null;
    try {
      final activity = await ref.refresh(threadLiveActivityProvider.future);
      if (_isAndroid) {
        _setAndroidTrackingActive(activity != null && activity.local);
      }
      if (!mounted || !_canSyncLocal || activity?.local == false) return;
      final rpc = ref.read(desktopRpcProvider);
      final status = ref.read(connectionStatusProvider).valueOrNull;
      if (rpc == null || status?.state != EcoConnectionState.connected) {
        _updateBackgroundDisconnectGuard(status?.state);
        return;
      }
      final desktopId = rpc.desktopDeviceId;
      if (activity != null && activity.desktopId != desktopId) {
        await _channel.invokeMethod<void>('stop', {'id': activity.id});
        _setAndroidTrackingActive(false);
        if (mounted) {
          ref.invalidate(threadLiveActivityProvider);
          if (_foreground) _queueLocalSync(discover: true);
        }
        return;
      }
      if (activity == null && start == null && discover && _foreground) {
        final initial = await rpc.listInitialThreads();
        final candidate = localLiveActivityRecoveryThread(
          initial.threads,
          previouslyTracked: _trackedLocalThread,
        );
        if (candidate != null) start = (id: candidate.id, startedAt: null);
      }
      final threadId = activity?.threadId ?? (_foreground ? start?.id : null);
      if (threadId == null ||
          !mounted ||
          !_canSyncLocal ||
          !identical(ref.read(desktopRpcProvider), rpc)) {
        return;
      }
      final assertion = _isIOS && activity != null
          ? await _channel.invokeMethod<int>('beginLocalRead')
          : null;
      try {
        final snapshot = await _readLocalActivity(rpc, threadId);
        if (!mounted ||
            (!_foreground && activity == null) ||
            !identical(ref.read(desktopRpcProvider), rpc) ||
            ref.read(_localActivityEnabledProvider).valueOrNull != true) {
          return;
        }
        final id = await _channel.invokeMethod<String>('syncLocal', {
          'threadId': threadId,
          'desktopId': desktopId,
          'language': Localizations.localeOf(context).languageCode,
          ...snapshot,
          'assertion': ?assertion,
          'start': _foreground && start != null,
          if (start?.startedAt case final time?)
            'startedAt': time.millisecondsSinceEpoch ~/ 1000,
        });
        if (_isAndroid) {
          _setAndroidTrackingActive(id != null);
        }
        if (id != null) _trackedLocalThread = threadId;
        if (mounted && id != activity?.id) {
          ref.invalidate(threadLiveActivityProvider);
        }
      } finally {
        if (assertion != null) {
          await _channel.invokeMethod<void>('endLocalRead', assertion);
        }
      }
    } catch (error) {
      debugPrint('Local Live Activity update failed: $error');
    } finally {
      _localBusy = false;
    }
  }

  void _setLocalHeartbeat(bool enabled) {
    _localHeartbeat?.cancel();
    _localHeartbeat = null;
    if (!enabled) return;
    _localHeartbeat = Timer.periodic(
      const Duration(seconds: 25),
      (_) => _queueLocalSync(),
    );
    _queueLocalSync(discover: true);
  }

  @override
  void initState() {
    super.initState();
    if (!_supportsLocalLiveActivity) return;
    WidgetsBinding.instance.addObserver(this);
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'linkAvailable') {
        unawaited(_openLink());
      } else if (call.method == 'activityStopped') {
        _setAndroidTrackingActive(false);
        if (mounted) ref.invalidate(threadLiveActivityProvider);
      } else if (call.method == 'registrationChanged' && _isIOS) {
        unawaited(_refreshRegistration());
      } else if (call.method == 'refreshLocal' && _isIOS) {
        // Wait for a read already in progress instead of querying the same run twice.
        if (_localBusy || !mounted) return null;
        _localBusy = true;
        try {
          return await _readBackgroundActivity(
            ref.read(ecoCenterClientProvider),
            Map<Object?, Object?>.from(call.arguments as Map),
          );
        } finally {
          _localBusy = false;
        }
      }
      return null;
    });
    if (_isIOS) {
      unawaited(_channel.invokeMethod<void>('foregroundReady'));
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(_openLink());
      if (_isIOS) unawaited(_refreshRegistration());
    });
  }

  @override
  void dispose() {
    _localHeartbeat?.cancel();
    _localDebounce?.cancel();
    _backgroundDisconnectTimer?.cancel();
    _setAndroidTrackingActive(false);
    if (_supportsLocalLiveActivity) {
      WidgetsBinding.instance.removeObserver(this);
      _channel.setMethodCallHandler(null);
      if (_isIOS) {
        unawaited(_channel.invokeMethod<void>('foregroundGone'));
      }
    }
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      if (_isIOS) ref.invalidate(liveActivityAvailableProvider);
      if (_isAndroid) ref.invalidate(androidLiveUpdateStatusProvider);
      ref.invalidate(localLiveActivityAvailableProvider);
      _updateBackgroundDisconnectGuard(
        ref.read(connectionStatusProvider).valueOrNull?.state,
      );
      _queueLocalSync(discover: true);
      unawaited(_openLink());
      if (_isIOS) unawaited(_refreshRegistration());
    } else if (_isAndroid) {
      _updateBackgroundDisconnectGuard(
        ref.read(connectionStatusProvider).valueOrNull?.state,
      );
    }
  }

  Future<void> _refreshRegistration() async {
    if (!_isIOS ||
        !mounted ||
        _refreshing ||
        ref.read(setupOverviewProvider).direct ||
        !ref.read(setupOverviewProvider).setupComplete) {
      return;
    }
    _refreshing = true;
    try {
      ref.invalidate(threadLiveActivityProvider);
      final desktopId =
          ref.read(selectedDesktopIdProvider) ??
          ref.read(ecoCenterClientProvider).credentials.selectedDesktopId;
      if (desktopId == null ||
          !await ref.read(liveActivityAvailableProvider.future) ||
          !mounted) {
        return;
      }
      final settings = await ref.read(
        liveActivitySettingsProvider(desktopId).future,
      );
      if (settings['enabled'] != true || !mounted) return;
      final native = await _channel.invokeMapMethod<String, String>(
        'registration',
        {'notify': settings['notify'] == true},
      );
      if (native == null || !mounted) return;
      await ref.read(ecoCenterClientProvider).manageLiveActivity(desktopId, {
        'action': 'refresh-start-token',
        ...native,
      });
    } catch (error) {
      debugPrint('Live Activity registration refresh failed: $error');
    } finally {
      _refreshing = false;
    }
  }

  Future<void> _openLink() async {
    if (!mounted ||
        _opening ||
        ref.read(setupOverviewProvider).direct ||
        !ref.read(setupOverviewProvider).setupComplete) {
      return;
    }
    _opening = true;
    try {
      final link = await _channel.invokeMapMethod<String, String>('takeLink');
      if (link == null || !mounted) return;
      final threadId = link['threadId'];
      final desktopId = link['desktopId'];
      if (threadId == null || desktopId == null) return;
      final client = ref.read(ecoCenterClientProvider);
      if (client.credentials.selectedDesktopId != desktopId) {
        final bindings = await ref.read(bindingsProvider.future);
        if (!mounted) return;
        final binding = bindings
            .where(
              (item) =>
                  item.isActive &&
                  item.desktopDeviceId == desktopId &&
                  item.mobileDeviceId == client.credentials.deviceId,
            )
            .firstOrNull;
        if (binding == null) {
          throw StateError(context.l10n.liveActivityUnavailable);
        }
        await client.setSelectedDesktop(desktopId, knownBindingId: binding.id);
        if (!mounted) return;
        ref.read(selectedDesktopIdProvider.notifier).state = desktopId;
        ref.invalidate(credentialsProvider);
        ref.invalidate(desktopPresenceProvider);
        resetDesktopScopedProviders(ref.invalidate);
      }
      widget.router.go(Uri(pathSegments: ['', 'threads', threadId]).toString());
    } on MissingPluginException {
      return;
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(error.toString())));
    } finally {
      _opening = false;
    }
  }

  Future<void> _endLocalActivity() async {
    _setAndroidTrackingActive(false);
    try {
      await _channel.invokeMethod<void>('clearRegistration');
      if (mounted) ref.invalidate(threadLiveActivityProvider);
    } catch (error) {
      debugPrint(
        'Could not end Live Activity after the account changed: $error',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_supportsLocalLiveActivity) {
      ref.listen(_localActivityEnabledProvider, (previous, next) {
        if (!next.hasValue || previous?.valueOrNull == next.valueOrNull) return;
        _setLocalHeartbeat(next.valueOrNull == true);
        if (previous?.valueOrNull == true && next.valueOrNull != true) {
          unawaited(_endLocalActivity());
        }
      });
      if (ref.watch(_localActivityEnabledProvider).valueOrNull == true) {
        ref.listen(ecoEventsProvider, (_, next) {
          final event = next.valueOrNull;
          if (event != null) _localEvent(event);
        });
      }
      ref.listen(connectionStatusProvider, (previous, next) {
        final state = next.valueOrNull?.state;
        _updateBackgroundDisconnectGuard(state);
        if (state == EcoConnectionState.connected &&
            previous?.valueOrNull?.state != EcoConnectionState.connected &&
            _canSyncLocal) {
          _queueLocalSync(discover: _foreground);
        }
      });
      ref.listen(credentialsProvider, (previous, next) {
        final oldDevice = previous?.valueOrNull?.deviceId;
        if (oldDevice != null &&
            next.hasValue &&
            next.valueOrNull?.deviceId != oldDevice) {
          unawaited(_endLocalActivity());
        }
      });
      ref.listen(setupOverviewProvider, (previous, next) {
        if (next.setupComplete && previous?.setupComplete != true) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            unawaited(_openLink());
            if (_isIOS) unawaited(_refreshRegistration());
          });
        }
      });
    }
    return widget.child;
  }
}
