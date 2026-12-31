import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/models/account_quota_pool_models.dart';
import '../../core/providers/app_providers.dart';
import '../../core/providers/desktop_bind_ready.dart';
import 'quota_cache_sync.dart';
import 'thread_providers.dart';

/// Only reads the authenticated desktop's durable pools and cached quotas.
/// Explicit user refresh uses the existing provider-specific quota APIs.
final accountQuotaPoolSnapshotProvider = FutureProvider.autoDispose
    .family<AccountQuotaPoolSnapshot, AccountQuotaPoolRequest>((
      ref,
      request,
    ) async {
      final rpc = ref.watch(desktopRpcProvider);
      watchQuotaCacheSync(ref, ref.invalidateSelf);
      // A reset can become due without a desktop event. While mounted and
      // foregrounded, re-read only the local desktop's cached policy.
      final timer = Timer.periodic(const Duration(minutes: 1), (_) {
        if (ref.read(appForegroundProvider)) ref.invalidateSelf();
      });
      ref.onDispose(timer.cancel);
      ref.listen(ecoEventsProvider, (_, next) {
        final event = next.valueOrNull;
        if (event != null &&
            const {
              'quota-pools.changed',
              'openai-accounts.changed',
              'antigravity-quota.changed',
              'grok-quota.changed',
              'antigravity-accounts.changed',
              'grok-accounts.changed',
            }.contains(event.kind)) {
          ref.invalidateSelf();
        }
      });
      if (rpc == null || !await ensureDesktopBindReady(ref)) {
        throw StateError('disconnected');
      }
      return rpc.mobileQuotaPoolSnapshot(request);
    });

/// This is a presentation-scoped queue, not a recommender. The desktop
/// issues the stable eligibility/refresh reason; each signal may trigger at
/// most once per bound host, account generation and cycle during this app
/// session. Manual refresh remains available even after a failed auto read.
final _poolAutoRefreshQueueProvider = Provider(
  (ref) => _PoolAutoRefreshQueue(),
);

class _PoolAutoRefreshQueue {
  Future<void> _tail = Future.value();
  final Set<String> _attempted = {};
  final Set<String> _queued = {};
  int visibleSheets = 0;

  void enqueue({
    required String key,
    required Future<void> Function(void Function() markAttempt) action,
  }) {
    if (_attempted.contains(key) || !_queued.add(key)) return;
    _tail = _tail.then((_) async {
      try {
        await action(() => _attempted.add(key));
      } catch (_) {
        // A cache read or quota probe failed. Don't poll or replay the
        // same signal. An explicit manual refresh still has its own path.
        _attempted.add(key);
      } finally {
        _queued.remove(key);
      }
    });
  }
}

/// The composer can remain mounted behind the root modal. Only the selected
/// pool tab should trigger a refresh while that sheet is open.
void Function() registerAccountQuotaPoolSheet(WidgetRef ref) {
  final queue = ref.read(_poolAutoRefreshQueueProvider);
  queue.visibleSheets++;
  var closed = false;
  return () {
    if (closed) return;
    closed = true;
    queue.visibleSheets--;
  };
}

/// Invoke only after a visible widget frame. Recheck actual desktop state
/// immediately before the existing quota query, including the exact returned
/// generation/key, and cancel work when the host or visible page changes.
void scheduleVisibleQuotaPoolRefresh(
  WidgetRef ref, {
  required AccountQuotaPoolRequest request,
  required String provider,
  required bool Function() stillVisible,
  bool suggestion = false,
}) {
  if (!stillVisible() || !ref.read(appForegroundProvider)) return;
  final state = ref.read(accountQuotaPoolSnapshotProvider(request));
  final rpc = ref.read(desktopRpcProvider);
  final data = state.valueOrNull;
  if (rpc == null || state.isLoading || state.hasError || data == null) return;
  final view = data.providers[provider];
  if (view == null || data.pools[provider]?.hasError == true) return;
  final queue = ref.read(_poolAutoRefreshQueueProvider);
  bool currentHost() =>
      stillVisible() &&
      ref.read(appForegroundProvider) &&
      (!suggestion || queue.visibleSheets == 0) &&
      identical(ref.read(desktopRpcProvider), rpc);
  if (!currentHost()) return;
  for (final entry in view.accounts) {
    final signal = entry.autoRefreshKey;
    final reason = entry.autoRefreshReason;
    if (!entry.inPool ||
        !entry.eligible ||
        !entry.refreshable ||
        signal == null ||
        signal.isEmpty ||
        (reason != 'reset' && reason != 'uncached')) {
      continue;
    }
    final key = [
      rpc.desktopDeviceId,
      provider,
      entry.id,
      entry.version,
      signal,
    ].join('\u0000');
    queue.enqueue(
      key: key,
      action: (markAttempt) async {
        if (!currentHost()) return;
        final fresh = await rpc.mobileQuotaPoolSnapshot(request);
        if (!currentHost()) return;
        final actual = fresh.providers[provider]?.account(entry.id);
        if (actual == null ||
            fresh.pools[provider]?.hasError == true ||
            !actual.inPool ||
            !actual.eligible ||
            !actual.refreshable ||
            actual.version != entry.version ||
            actual.autoRefreshKey != signal ||
            actual.autoRefreshReason != reason) {
          // Retire this stale signal without probing an account whose scope
          // or current generation is no longer the one originally displayed.
          markAttempt();
          if (currentHost()) {
            ref.invalidate(accountQuotaPoolSnapshotProvider(request));
          }
          return;
        }
        markAttempt();
        try {
          switch (provider) {
            case 'codex':
              await rpc.refreshCodexPoolQuota(
                actual.id,
                afterReset: reason == 'reset',
              );
            case 'antigravity':
              await rpc.queryAntigravityAccountQuota(
                actual.id,
                loginGeneration: actual.version,
              );
            case 'grok':
              await rpc.refreshGrokQuota(actual.id);
          }
        } finally {
          if (currentHost()) {
            ref.invalidate(accountQuotaPoolSnapshotProvider(request));
          }
        }
      },
    );
  }
}
