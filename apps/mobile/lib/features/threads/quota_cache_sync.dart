import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/models/eco_types.dart';
import '../../core/providers/app_providers.dart';

/// Resuming or reconnecting should only re-read the desktop snapshot.
void watchQuotaCacheSync(Ref ref, void Function() sync) {
  ref.listen(appForegroundProvider, (previous, next) {
    if (previous == false && next) sync();
  });
  ref.listen(connectionStatusProvider, (previous, next) {
    if (next.valueOrNull?.state == EcoConnectionState.connected &&
        previous?.valueOrNull?.state != EcoConnectionState.connected) {
      sync();
    }
  });
}

/// Coalesce cache notifications without losing a manual refresh during a read.
abstract class QuotaController<T> extends StateNotifier<AsyncValue<T>> {
  QuotaController() : super(const AsyncLoading());

  Future<void>? _inFlight;
  bool _syncPending = false;
  bool _manualPending = false;

  Future<void> syncFromDesktop() => _schedule(manual: false);
  Future<void> refreshManually() => _schedule(manual: true);

  Future<void> _schedule({required bool manual}) {
    if (!mounted) return Future.value();
    _syncPending = true;
    _manualPending |= manual;
    return _inFlight ??= _drain().whenComplete(() => _inFlight = null);
  }

  Future<void> _drain() async {
    while (mounted && _syncPending) {
      final manual = _manualPending;
      _syncPending = false;
      _manualPending = false;
      await loadQuota(manual: manual);
    }
  }

  Future<void> loadQuota({required bool manual});
}
