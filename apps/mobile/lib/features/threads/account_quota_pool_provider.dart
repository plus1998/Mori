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
