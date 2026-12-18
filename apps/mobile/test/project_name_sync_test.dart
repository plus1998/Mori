import 'dart:async';

import 'package:eco_mobile/core/models/eco_types.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/providers/app_session.dart';
import 'package:eco_mobile/core/providers/desktop_bind_ready.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/features/projects/project_providers.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Client extends EcoCenterClient {
  _Client() : super(store: CredentialStore());

  Map<String, dynamic> names = {r'C:\Projects\repo': '工作台'};
  EcoCenterException? namesError;
  Completer<void>? block;
  String title = 'original';

  @override
  bool get hasActiveBindingChannel => true;

  Map<String, dynamic> thread(String id) => {
    'id': id,
    'title': title,
    'workspacePath': 'C:/Projects/repo',
  };

  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    if (channel == 'thread:list-more') {
      return {
            'threads': [thread('older')],
            'totalCount': 2,
            'hasMore': false,
          }
          as T;
    }
    if (channel == 'thread:list-initial') {
      await block?.future;
      return {
            'threads': [thread('recent')],
            'pages': {
              'C:/Projects/repo': {
                'hasMore': true,
                'totalCount': 2,
                'nextCursor': {'id': 'recent'},
              },
            },
          }
          as T;
    }
    expect(desktopDeviceId, 'desktop');
    expect(args, isEmpty);
    switch (channel) {
      case 'workspace:get-home-path':
        return 'C:/Users/test/.eco/projects/home' as T;
      case 'workspace:get-current':
        return null as T;
      case 'workspace:get-project-names':
        final error = namesError;
        if (error != null) throw error;
        return names as T;
      default:
        throw StateError('Unexpected RPC: $channel');
    }
  }
}

void main() {
  test(
    'same PC reconnect keeps projects and loaded pages while synchronizing',
    () async {
      SharedPreferences.setMockInitialValues({});
      final client = _Client();
      final statuses = StreamController<CenterServerConnectionStatus>();
      final container = ProviderContainer(
        overrides: [
          ecoCenterClientProvider.overrideWithValue(client),
          desktopRpcProvider.overrideWith(
            (ref) => DesktopRpc(client, ref.watch(selectedDesktopIdProvider)!),
          ),
          selectedDesktopIdProvider.overrideWith((ref) => 'desktop'),
          credentialsProvider.overrideWith((ref) async => client.credentials),
          appSessionProvider.overrideWith((ref) async {}),
          desktopBindReadyOverrideProvider.overrideWithValue(true),
          ecoEventsProvider.overrideWith((ref) => const Stream.empty()),
          connectionStatusProvider.overrideWith((ref) => statuses.stream),
        ],
      );
      addTearDown(() async {
        container.dispose();
        await statuses.close();
        client.dispose();
      });
      final history = <bool>[];
      container.listen(
        projectListProvider,
        (_, next) => history.add(next.hasValue),
      );
      statuses.add(
        const CenterServerConnectionStatus(state: EcoConnectionState.connected),
      );
      await container.pump();
      await container.read(threadListProvider.future);
      await container.read(projectWorkspaceContextProvider.future);
      await container
          .read(threadListProvider.notifier)
          .loadMore('C:/Projects/repo');
      await container.pump();
      expect(container.read(projectListProvider).hasValue, isTrue);
      expect(container.read(threadListProvider).requireValue, hasLength(2));
      history.clear();

      client.block = Completer<void>();
      client.title = 'updated';
      statuses.add(
        const CenterServerConnectionStatus(
          state: EcoConnectionState.disconnected,
        ),
      );
      await container.pump();
      expect(container.read(projectListProvider).hasValue, isTrue);
      statuses.add(
        const CenterServerConnectionStatus(state: EcoConnectionState.connected),
      );
      await container.pump();
      expect(container.read(threadListProvider).isLoading, isTrue);
      expect(container.read(projectListProvider).hasValue, isTrue);
      expect(
        container.read(threadListProvider).valueOrNull!.first.title,
        'original',
      );
      expect(
        container.read(threadListPageMetadataProvider).values.single.hasMore,
        isFalse,
      );
      client.block!.complete();
      final rows = await container.read(threadListProvider.future);
      await container.pump();
      expect(rows.map((row) => row.id), ['recent', 'older']);
      expect(rows.first.title, 'updated');
      client.namesError = EcoCenterException.app(
        EcoCenterErrorKind.websocketDisconnected,
      );
      container.invalidate(projectWorkspaceContextProvider);
      await expectLater(
        container.read(projectWorkspaceContextProvider.future),
        throwsA(same(client.namesError)),
      );
      await container.pump();
      expect(container.read(projectListProvider).hasValue, isTrue);
      expect(history, isNot(contains(false)));
      client.namesError = null;

      client.block = Completer<void>();
      container.read(selectedDesktopIdProvider.notifier).state = 'other';
      expect(container.read(projectListProvider).hasValue, isFalse);
      client.block!.complete();
    },
  );

  test(
    'loads desktop names and refreshes after a rename or reconnect',
    () async {
      final client = _Client();
      final events = StreamController<EcoEventEnvelope>();
      final statuses = StreamController<CenterServerConnectionStatus>();
      final container = ProviderContainer(
        overrides: [
          desktopRpcProvider.overrideWithValue(DesktopRpc(client, 'desktop')),
          desktopBindReadyOverrideProvider.overrideWithValue(true),
          ecoEventsProvider.overrideWith((ref) => events.stream),
          connectionStatusProvider.overrideWith((ref) => statuses.stream),
        ],
      );
      addTearDown(() async {
        container.dispose();
        await events.close();
        await statuses.close();
        client.dispose();
      });

      const path = 'C:/Projects/repo';
      Future<Map<String, String>> names() async => (await container.read(
        projectWorkspaceContextProvider.future,
      )).projectNames;
      expect(await names(), {path: '工作台'});

      client.names = {path: '文档工具'};
      events.add(
        const EcoEventEnvelope(
          id: 'rename',
          kind: 'workspace.project_names_changed',
          source: 'desktop',
          occurredAt: '',
          payload: {},
        ),
      );
      await container.pump();
      expect(await names(), {path: '文档工具'});

      client.names = {path: 'repo'};
      statuses.add(
        const CenterServerConnectionStatus(
          state: EcoConnectionState.disconnected,
        ),
      );
      statuses.add(
        const CenterServerConnectionStatus(state: EcoConnectionState.connected),
      );
      await container.pump();
      expect(await names(), {path: 'repo'});
    },
  );

  test(
    'older desktop stays usable while other RPC errors stay visible',
    () async {
      final client = _Client();
      addTearDown(client.dispose);
      final rpc = DesktopRpc(client, 'desktop');
      client.namesError = EcoCenterException.native(
        'Unknown desktop command channel: workspace:get-project-names',
        code: EcoRpcConstants.invalidParams,
      );
      expect(await rpc.getWorkspaceProjectNames(), isEmpty);

      final error = EcoCenterException.app(
        EcoCenterErrorKind.websocketDisconnected,
      );
      client.namesError = error;
      await expectLater(rpc.getWorkspaceProjectNames(), throwsA(same(error)));
    },
  );
}
