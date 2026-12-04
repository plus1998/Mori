import 'dart:async';

import 'package:eco_mobile/core/models/eco_types.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:eco_mobile/core/providers/desktop_bind_ready.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/features/projects/project_providers.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _Client extends EcoCenterClient {
  _Client() : super(store: CredentialStore());

  Map<String, dynamic> names = {r'C:\Projects\repo': '工作台'};
  EcoCenterException? namesError;

  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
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
