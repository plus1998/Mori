import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/models/thread_models.dart';
import '../../core/network/desktop_rpc.dart';
import '../../core/providers/app_providers.dart';
import 'thread_providers.dart';

final composerPredictionProvider = StateNotifierProvider.autoDispose
    .family<ComposerPredictionNotifier, ComposerPrediction?, String>((
      ref,
      threadId,
    ) {
      final rpc = ref.watch(desktopRpcProvider);
      final enabled =
          ref.watch(workflowSettingsProvider).valueOrNull?.composerPredictionsEnabled ??
          true;
      final notifier = ComposerPredictionNotifier(
        threadId: threadId,
        rpc: rpc,
        enabled: enabled,
      );
      ref.listen(ecoEventsProvider, (_, next) {
        next.whenData((event) {
          if (event.kind != 'composer.prediction_updated') return;
          final rawPayload = event.payload;
          if (rawPayload is! Map) return;
          try {
            final parsed = ComposerPrediction.fromJson(
              Map<String, dynamic>.from(rawPayload),
            );
            notifier.applyEvent(parsed);
          } catch (error) {
            debugPrint('[codex-prediction] invalid event payload: $error');
          }
        });
      });
      if (enabled && rpc != null && threadId.isNotEmpty) {
        unawaited(notifier.syncFromDesktop());
      }
      return notifier;
    });

class ComposerPredictionNotifier extends StateNotifier<ComposerPrediction?> {
  ComposerPredictionNotifier({
    required this.threadId,
    required this.rpc,
    required this.enabled,
  }) : super(null);

  final String threadId;
  final DesktopRpc? rpc;
  final bool enabled;
  int _generation = 0;

  Future<void> syncFromDesktop() async {
    final currentRpc = rpc;
    if (!enabled || currentRpc == null || threadId.isEmpty) return;
    final generation = ++_generation;
    try {
      final prediction = await currentRpc.getComposerPrediction(threadId);
      if (!mounted || generation != _generation) return;
      state = prediction?.suggestion == null ? null : prediction;
    } catch (error) {
      if (!mounted || generation != _generation) return;
      debugPrint('[codex-prediction] fetch failed thread=$threadId: $error');
    }
  }

  void applyEvent(ComposerPrediction event) {
    if (event.threadId != threadId) return;
    _generation += 1;
    if (!enabled || event.suggestion == null) {
      if (state != null) state = null;
      return;
    }
    state = event;
  }

  void clearLocal() {
    _generation += 1;
    if (state != null) state = null;
  }

  void dismiss({bool cancelInFlight = true}) {
    _generation += 1;
    if (state != null) state = null;
    if (!cancelInFlight) return;
    final currentRpc = rpc;
    if (currentRpc == null || threadId.isEmpty) return;
    unawaited(
      currentRpc.cancelComposerPrediction(threadId).catchError((Object error) {
        debugPrint('[codex-prediction] cancel failed thread=$threadId: $error');
      }),
    );
  }
}
