import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/models/acp_models.dart';
import '../../core/models/eco_types.dart';
import '../../core/network/desktop_rpc.dart';
import '../../core/providers/app_providers.dart';
import '../../core/providers/desktop_bind_ready.dart';
import '../../core/widgets/lifecycle_tracker.dart';
import 'thread_providers.dart';

typedef AntigravityQuotaRequest = ({
  String accountId,
  String? loginGeneration,
});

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
              unawaited(controller.refresh(force: false, query: false));
            }
          }
        });
      });
      ref.listen(connectionStatusProvider, (previous, next) {
        if (next.valueOrNull?.state == EcoConnectionState.connected &&
            previous?.valueOrNull?.state != EcoConnectionState.connected) {
          unawaited(controller.refresh(force: false));
        }
      });
      unawaited(controller.refresh(force: false));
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
    extends StateNotifier<AsyncValue<AntigravityQuotaSnapshot>> {
  AntigravityQuotaController({
    required this.rpc,
    required this.bindReady,
    required this.accountId,
    this.loginGeneration,
  }) : super(const AsyncLoading()) {
    _timer = Timer.periodic(const Duration(seconds: 2), (_) {
      if (!AppLifecycleTracker.isForeground || _inFlight != null) return;
      if (DateTime.now().difference(_lastQuery) >= const Duration(minutes: 2)) {
        unawaited(refresh(force: false));
      }
    });
  }

  final DesktopRpc? rpc;
  final Future<bool> Function() bindReady;
  final String accountId;
  final String? loginGeneration;
  late final Timer _timer;
  Future<void>? _inFlight;
  bool _again = false;
  bool _againForce = false;
  bool _againQuery = false;
  DateTime _lastQuery = DateTime.fromMillisecondsSinceEpoch(0);

  Future<void> refresh({bool force = true, bool query = true}) {
    if (!mounted) return Future.value();
    if (_inFlight != null) {
      _again = true;
      _againForce |= force;
      _againQuery |= query;
      return _inFlight!;
    }
    final work = _refresh(force: force, query: query);
    _inFlight = work;
    return work.whenComplete(() {
      _inFlight = null;
      if (_again && mounted) {
        final nextForce = _againForce;
        final nextQuery = _againQuery;
        _again = false;
        _againForce = false;
        _againQuery = false;
        unawaited(refresh(force: nextForce, query: nextQuery));
      }
    });
  }

  Future<void> _refresh({required bool force, required bool query}) async {
    if (query) _lastQuery = DateTime.now();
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
      // Publish cached quota immediately while live query runs so UI isn't blank.
      if (account.quota != null && mounted && !state.hasValue) {
        state = AsyncData(
          AntigravityQuotaSnapshot(
            accountId: accountId,
            account: account,
            quota: account.quota,
          ),
        );
      }
      final shouldQuery = force || query || account.quota == null;
      final quota = shouldQuery
          ? await remote.queryAntigravityAccountQuota(
              accountId,
              force: force,
              loginGeneration: loginGeneration ?? account.loginGeneration,
            )
          : account.quota;
      if (!mounted) return;
      final effectiveQuota =
          quota != null &&
              account.quota != null &&
              account.quota!.fetchedAt > quota.fetchedAt
          ? account.quota!
          : quota;
      state = AsyncData(
        AntigravityQuotaSnapshot(
          accountId: accountId,
          account: effectiveQuota == null
              ? account
              : account.withQuota(effectiveQuota),
          quota: effectiveQuota,
        ),
      );
    } catch (error, stack) {
      if (mounted) {
        state = AsyncError(error, stack);
      }
    }
  }

  @override
  void dispose() {
    _timer.cancel();
    super.dispose();
  }
}
