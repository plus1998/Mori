import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../core/models/codex_account_models.dart';
import '../../core/models/thread_runtime_config.dart';
import '../../core/network/desktop_rpc.dart';
import '../../core/providers/app_providers.dart';
import '../../core/providers/desktop_bind_ready.dart';
import 'quota_cache_sync.dart';
import 'thread_providers.dart';

// Survives closing/reopening the sheet after an uncertain reset response.
final _resetAttemptsProvider = Provider((ref) => <String, String>{});

final codexQuotaProvider =
    StateNotifierProvider.autoDispose<
      CodexQuotaController,
      AsyncValue<CodexQuotaSnapshot>
    >((ref) {
      final rpc = ref.watch(desktopRpcProvider);
      final accountId = ref.watch(
        runtimeConfigProvider.select((config) {
          final model = config == null ? null : resolveThreadMainModel(config);
          return model?.providerId == 'openai' ? model?.accountId : null;
        }),
      );
      final controller = CodexQuotaController(
        rpc: rpc,
        bindReady: () => ensureDesktopBindReady(ref),
        resetAttempts: ref.watch(_resetAttemptsProvider),
        accountId: accountId,
      );
      ref.listen(ecoEventsProvider, (_, next) {
        next.whenData((event) {
          if (event.kind == 'openai-accounts.changed') {
            unawaited(controller.syncFromDesktop());
          }
        });
      });
      watchQuotaCacheSync(ref, controller.syncFromDesktop);
      unawaited(controller.syncFromDesktop());
      return controller;
    });

class CodexQuotaSnapshot {
  const CodexQuotaSnapshot({required this.accountId, required this.accounts});
  final String? accountId;
  final List<CodexAccount> accounts;
  CodexAccount? get account => accounts
      .where((entry) => entry.id == accountId && entry.canUseCredentials)
      .firstOrNull;
}

class CodexQuotaFailure implements Exception {
  const CodexQuotaFailure(this.code);
  final String code;
  @override
  String toString() => code;
}

/// Bound to the selected session account, independent of other model settings.
class CodexQuotaController extends QuotaController<CodexQuotaSnapshot> {
  CodexQuotaController({
    required this.rpc,
    required this.bindReady,
    required this.resetAttempts,
    required this.accountId,
  });
  final DesktopRpc? rpc;
  final Future<bool> Function() bindReady;
  final Map<String, String> resetAttempts;
  final String? accountId;
  bool _operation = false;

  @override
  Future<void> loadQuota({required bool manual}) async {
    try {
      final remote = rpc;
      if (remote == null || !await bindReady()) {
        throw const CodexQuotaFailure('disconnected');
      }
      final selectedId = accountId;
      if (selectedId == null) {
        if (mounted) {
          state = const AsyncData(
            CodexQuotaSnapshot(accountId: null, accounts: []),
          );
        }
        return;
      }
      var accounts = await remote.listCodexAccounts();
      var account = accounts
          .where((entry) => entry.id == selectedId)
          .firstOrNull;
      if (account == null) {
        throw const CodexQuotaFailure('removed');
      }
      if (!account.canUseCredentials) {
        throw const CodexQuotaFailure('unavailable');
      }
      if (!mounted) return;
      if (!manual) {
        state = AsyncData(
          CodexQuotaSnapshot(accountId: selectedId, accounts: accounts),
        );
        return;
      }
      final quota = await remote.queryCodexAccountQuota(selectedId);
      // Re-read after a remote call so deletion or logout cannot produce stale UI.
      accounts = await remote.listCodexAccounts();
      account = accounts.where((entry) => entry.id == selectedId).firstOrNull;
      if (account == null) {
        throw const CodexQuotaFailure('removed');
      }
      if (!account.canUseCredentials) {
        throw const CodexQuotaFailure('unavailable');
      }
      if (!mounted) return;
      state = AsyncData(
        CodexQuotaSnapshot(
          accountId: selectedId,
          accounts: [
            for (final entry in accounts)
              entry.id == selectedId ? entry.withQuota(quota) : entry,
          ],
        ),
      );
    } catch (error, stack) {
      if (mounted) state = AsyncError(error, stack);
    }
  }

  Future<String> reset() async {
    final current = state.valueOrNull;
    final remote = rpc;
    if (_operation || remote == null || current?.account == null) {
      throw const CodexQuotaFailure('switching');
    }
    final id = current!.account!.id;
    final key = '${remote.desktopDeviceId}:$id';
    _operation = true;
    try {
      final attempt = resetAttempts.putIfAbsent(key, () => const Uuid().v4());
      final outcome = await remote.resetCodexAccountQuota(id, attempt);
      resetAttempts.remove(key);
      await syncFromDesktop();
      return outcome;
    } finally {
      _operation = false;
    }
  }
}
