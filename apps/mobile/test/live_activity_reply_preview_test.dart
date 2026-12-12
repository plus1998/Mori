import 'package:eco_mobile/core/models/conversation_v2_models.dart';
import 'package:eco_mobile/core/models/thread_models.dart';
import 'package:eco_mobile/core/widgets/lifecycle_tracker.dart';
import 'package:eco_mobile/features/threads/thread_live_activity.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'reconnect finds an active task without reopening the previous activity',
    () {
      final completed = _thread('done', 'completed', '2026-12-08T03:03:00Z');
      final tracked = _thread('tracked', 'running', '2026-12-08T03:02:00Z');
      final waiting = _thread(
        'waiting',
        'awaiting_plan',
        '2026-12-08T03:01:00Z',
      );
      expect(
        localLiveActivityRecoveryThread([waiting, completed, tracked]),
        tracked,
      );
      expect(
        localLiveActivityRecoveryThread([
          completed,
          tracked,
          waiting,
        ], previouslyTracked: 'tracked'),
        waiting,
      );
      expect(
        localLiveActivityRecoveryThread([
          completed,
          tracked,
        ], previouslyTracked: 'tracked'),
        isNull,
      );
    },
  );

  test('uses the latest finalized answer of the completed run', () {
    expect(
      liveActivityReplyPreview(
        _snapshot([
          _message(1, 'Previous task', turn: 'old'),
          _message(
            2,
            '**Fixed** the [issue](https://example.test).',
            owner: 'main:run',
          ),
          _message(3, 'Subagent result', owner: 'child:run'),
          _message(4, 'Thinking', channel: 'thinking'),
          _message(5, 'Partial', status: ConversationV2MessageStatus.streaming),
          _message(6, 'Previous attempt', run: 'previous-run'),
        ]),
      ),
      'Fixed the issue.',
    );
  });

  test('maps thread harness fields to live activity keys', () {
    expect(liveActivityHarnessKey('claude', null), 'claude');
    expect(liveActivityHarnessKey('codex', null), 'codex');
    expect(liveActivityHarnessKey('pi', null), 'pi');
    expect(liveActivityHarnessKey('cursor', null), 'cursor');
    expect(liveActivityHarnessKey('acp', 'cursor'), 'cursor');
    expect(liveActivityHarnessKey('acp', null), 'cursor');
    expect(liveActivityHarnessKey('acp', 'antigravity'), 'antigravity');
    expect(liveActivityHarnessKey(null, null), isNull);
    expect(liveActivityHarnessKey('unknown', null), isNull);
  });

  test('background connection hold keeps network alive only while active', () {
    AppLifecycleTracker.update(AppLifecycleState.paused);
    AppLifecycleTracker.setBackgroundConnectionHold(false);
    expect(AppLifecycleTracker.isForeground, isFalse);
    expect(AppLifecycleTracker.shouldKeepConnectionAlive, isFalse);

    AppLifecycleTracker.setBackgroundConnectionHold(true);
    expect(AppLifecycleTracker.isForeground, isFalse);
    expect(AppLifecycleTracker.shouldKeepConnectionAlive, isTrue);

    AppLifecycleTracker.setBackgroundConnectionHold(false);
    expect(AppLifecycleTracker.shouldKeepConnectionAlive, isFalse);

    AppLifecycleTracker.update(AppLifecycleState.resumed);
    expect(AppLifecycleTracker.isForeground, isTrue);
    expect(AppLifecycleTracker.shouldKeepConnectionAlive, isTrue);
  });

  test('omits previews without a finalized reply for this run', () {
    expect(
      liveActivityReplyPreview(_snapshot([_message(1, 'Old', turn: 'old')])),
      isNull,
    );
    expect(
      liveActivityReplyPreview(
        _snapshot([_message(1, '```sh\necho only-code\n```')]),
      ),
      isNull,
    );
  });
}

ConversationV2Bootstrap _snapshot(List<ConversationV2Message> messages) =>
    ConversationV2Bootstrap(
      protocolVersion: 1,
      storeEpoch: 'epoch',
      conversationId: 'thread',
      snapshotSeq: 8,
      historyRevision: 0,
      messages: messages,
      runs: const [
        ConversationV2Run(
          runId: 'run',
          conversationId: 'thread',
          turnId: 'turn',
          status: 'completed',
          versionSeq: 8,
          timingQuality: 'recorded',
        ),
      ],
      tools: const [],
      olderCursor: null,
      hasOlder: false,
    );

ConversationV2Message _message(
  int seq,
  String body, {
  String turn = 'turn',
  String run = 'run',
  String? owner,
  String channel = 'answer',
  ConversationV2MessageStatus status = ConversationV2MessageStatus.finalised,
}) => ConversationV2Message(
  messageId: 'message-$seq',
  conversationId: 'thread',
  turnId: turn,
  runId: run,
  role: 'assistant',
  channel: channel,
  createdSeq: seq,
  versionSeq: seq,
  contentVersion: 1,
  body: body,
  status: status,
  isDeleted: false,
  agentInstanceId: owner,
);

ThreadSummary _thread(String id, String status, String updatedAt) =>
    ThreadSummary(
      id: id,
      title: id,
      prompt: '',
      workspacePath: '',
      status: status,
      createdAt: updatedAt,
      updatedAt: updatedAt,
      message: '',
    );
