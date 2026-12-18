import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/models/acp_models.dart';
import '../../core/network/desktop_rpc.dart';
import '../../core/providers/app_providers.dart';
import '../../core/providers/desktop_bind_ready.dart';
import 'quota_cache_sync.dart';
import 'thread_providers.dart';

typedef AntigravityQuotaRequest = ({String accountId, String? loginGeneration});

final antigravityQuotaProvider = StateNotifierProvider.autoDispose
    .family<
      AntigravityQuotaController,
      AsyncValue<AntigravityQuotaSnapshot>,
      AntigravityQuotaRequest
    >((ref, request) {
      final rpc = ref.watch(desktopRpcProvider);
      final controller = AntigravityQuotaController(
        rpc: rpc,
        bindReady: () => ensureDesktopBindReady(ref),
        accountId: request.accountId.trim(),
        loginGeneration: request.loginGeneration?.trim().isNotEmpty == true
            ? request.loginGeneration!.trim()
            : null,
      );
      ref.listen(ecoEventsProvider, (_, next) {
        next.whenData((event) {
          if (event.kind == 'antigravity-quota.changed') {
            final payload = event.payload;
            if (payload is! Map ||
                payload['accountId'] == null ||
                payload['accountId'] == request.accountId) {
              unawaited(controller.syncFromDesktop());
            }
          }
        });
      });
      watchQuotaCacheSync(ref, controller.syncFromDesktop);
      unawaited(controller.syncFromDesktop());
      return controller;
    });

class AntigravityQuotaSnapshot {
  const AntigravityQuotaSnapshot({
    required this.accountId,
    required this.account,
    required this.quota,
  });

  final String accountId;
  final AntigravityAccountSummary? account;
  final AntigravityAccountQuota? quota;
}

class AntigravityQuotaFailure implements Exception {
  const AntigravityQuotaFailure(this.code);
  final String code;

  @override
  String toString() => code;
}

class AntigravityQuotaController
    extends QuotaController<AntigravityQuotaSnapshot> {
  AntigravityQuotaController({
    required this.rpc,
    required this.bindReady,
    required this.accountId,
    this.loginGeneration,
  });

  final DesktopRpc? rpc;
  final Future<bool> Function() bindReady;
  final String accountId;
  final String? loginGeneration;

  @override
  Future<void> loadQuota({required bool manual}) async {
    try {
      final remote = rpc;
      if (remote == null || !await bindReady()) {
        throw const AntigravityQuotaFailure('disconnected');
      }
      if (accountId.isEmpty) {
        if (mounted) {
          state = const AsyncData(
            AntigravityQuotaSnapshot(accountId: '', account: null, quota: null),
          );
        }
        return;
      }
      final accounts = await remote.listAntigravityAccounts();
      final account = accounts
          .where((entry) => entry.id == accountId)
          .firstOrNull;
      if (account == null) {
        throw const AntigravityQuotaFailure('removed');
      }
      if (!account.connected) {
        throw const AntigravityQuotaFailure('unavailable');
      }
      if (loginGeneration != null &&
          account.loginGeneration != loginGeneration) {
        throw const AntigravityQuotaFailure('unavailable');
      }
      if (!mounted) return;
      if (!manual) {
        state = AsyncData(
          AntigravityQuotaSnapshot(
            accountId: accountId,
            account: account,
            quota: account.quota,
          ),
        );
        return;
      }
      final quota = await remote.queryAntigravityAccountQuota(
        accountId,
        force: true,
        loginGeneration: loginGeneration ?? account.loginGeneration,
      );
      if (!mounted) return;
      final effectiveQuota =
          account.quota != null && account.quota!.fetchedAt > quota.fetchedAt
          ? account.quota!
          : quota;
      state = AsyncData(
        AntigravityQuotaSnapshot(
          accountId: accountId,
          account: account.withQuota(effectiveQuota),
          quota: effectiveQuota,
        ),
      );
    } catch (error, stack) {
      if (mounted) {
        state = AsyncError(error, stack);
      }
    }
  }
}
