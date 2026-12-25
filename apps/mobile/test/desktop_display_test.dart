import 'dart:async';

import 'package:eco_mobile/core/models/display_control_models.dart';
import 'package:eco_mobile/core/models/eco_types.dart';
import 'package:eco_mobile/core/network/desktop_rpc.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/providers/desktop_bind_ready.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/features/settings/desktop_display_monitor_grid.dart';
import 'package:eco_mobile/features/settings/settings_desktop_display_page.dart';
import 'package:eco_mobile/features/threads/thread_providers.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

final _selected = StateProvider<_Rpc>((ref) => _Rpc());

DesktopDisplayState _state({
  bool dimmed = true,
  bool powerControlAvailable = false,
  List<DesktopDisplayMonitor>? displays,
}) => DesktopDisplayState(
  preventAutoLock: true,
  dimmed: dimmed,
  brightnessAvailable: true,
  displays:
      displays ??
      [
        (
          key: '',
          name: 'Display',
          status: dimmed ? 'dimmed' : 'ready',
          internal: false,
          method: 'backlight',
          error: null,
        ),
      ],
  pendingRestores: 0,
  powerControlAvailable: powerControlAvailable,
);

class _Rpc extends DesktopRpc {
  _Rpc() : super(EcoCenterClient(store: CredentialStore()), 'desktop');
  DesktopDisplayState state = _state();
  int reads = 0;
  Object? error;
  Object? setError;
  Completer<DesktopDisplayState>? pending;
  final changes = <(String, bool, String?)>[];
  @override
  Future<DesktopDisplayState> getDisplayControl() async {
    reads++;
    if (error != null) throw error!;
    return pending == null ? state : pending!.future;
  }

  @override
  Future<DesktopDisplayState> setDisplayControl(
    String control,
    bool enabled, {
    String? displayKey,
  }) async {
    changes.add((control, enabled, displayKey));
    if (setError != null) throw setError!;
    return state = _state(dimmed: enabled);
  }
}

class _Client extends EcoCenterClient {
  _Client() : super(store: CredentialStore());
  String? channel;
  List<dynamic>? args;
  Map<String, dynamic> response = {
    'preventAutoLock': true,
    'dimmed': false,
    'brightnessAvailable': true,
    'displays': [
      {'name': 'Display', 'status': 'ready'},
    ],
    'pendingRestores': 0,
  };
  @override
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  }) async {
    this.channel = channel;
    this.args = args;
    return response as T;
  }
}

void main() {
  test(
    'display RPC sends explicit state changes and parses physical display status',
    () async {
      final client = _Client();
      final rpc = DesktopRpc(client, 'desktop');
      expect((await rpc.getDisplayControl()).dimmed, false);
      expect(client.channel, 'display-control:get');
      final legacy = await rpc.setDisplayControl('dimmed', true);
      expect(legacy.displays.single.status, 'ready');
      expect(legacy.displays.single.key, '');
      expect(legacy.displays.single.internal, false);
      expect(legacy.displays.single.method, isNull);
      expect(legacy.powerControlAvailable, false);
      expect(client.channel, 'display-control:set');
      expect(client.args, [
        {'control': 'dimmed', 'enabled': true},
      ]);
    },
  );


  test('displayPower RPC sends displayKey and parses disabled state', () async {
    final client = _Client()
      ..response = {
        'preventAutoLock': true,
        'dimmed': false,
        'brightnessAvailable': true,
        'powerControlAvailable': true,
        'displays': [
          {'key': 'uuid-2', 'name': 'Display 2', 'status': 'disabled'},
        ],
        'pendingRestores': 0,
      };
    final rpc = DesktopRpc(client, 'desktop');
    final state = await rpc.setDisplayControl(
      'displayPower',
      false,
      displayKey: 'uuid-2',
    );
    expect(client.channel, 'display-control:set');
    expect(client.args, [
      {'control': 'displayPower', 'enabled': false, 'displayKey': 'uuid-2'},
    ]);
    expect(state.powerControlAvailable, true);
    expect(state.displays.single.key, 'uuid-2');
    expect(state.displays.single.status, 'disabled');
    expect(state.displays.single.internal, false);
    expect(state.displays.single.method, isNull);
  });


  test('display RPC parses internal and method fields', () async {
    final client = _Client()
      ..response = {
        'preventAutoLock': true,
        'dimmed': false,
        'brightnessAvailable': true,
        'displays': [
          {'key': 'd1', 'name': 'Laptop', 'status': 'ready', 'internal': true, 'method': 'backlight'},
          {'key': 'd2', 'name': 'External', 'status': 'ready', 'internal': false, 'method': 'software'},
        ],
        'pendingRestores': 0,
      };
    final state = await DesktopRpc(client, 'desktop').getDisplayControl();
    expect(state.displays[0].internal, true);
    expect(state.displays[0].method, 'backlight');
    expect(state.displays[1].internal, false);
    expect(state.displays[1].method, 'software');
  });

  Future<ProviderContainer> open(WidgetTester tester, _Rpc rpc) async {
    final container = ProviderContainer(
      overrides: [
        _selected.overrideWith((ref) => rpc),
        desktopRpcProvider.overrideWith((ref) => ref.watch(_selected)),
        desktopBindReadyOverrideProvider.overrideWithValue(true),
      ],
    );
    addTearDown(container.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          locale: const Locale('zh'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: const SettingsDesktopDisplayPage(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    return container;
  }

  testWidgets(
    'patrol detects a restored screen, reactivation works and patrol can stop',
    (tester) async {
      final rpc = _Rpc();
      await open(tester, rpc);
      expect(find.text('已确认处于最低亮度'), findsOneWidget);
      rpc.state = _state(dimmed: false);
      await tester.pump(const Duration(seconds: 5));
      await tester.pumpAndSettle();
      expect(find.text('当前未处于最低亮度，可重新开启'), findsOneWidget);
      await tester.tap(find.text('亮度调至最低'));
      await tester.pumpAndSettle();
      expect(rpc.changes, [('dimmed', true, null)]);
      expect(find.text('已确认处于最低亮度'), findsOneWidget);
      await tester.tap(find.text('巡查'));
      await tester.pumpAndSettle();
      final count = rpc.reads;
      await tester.pump(const Duration(seconds: 10));
      expect(rpc.reads, count);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'disconnection clears confirmed state and old desktop responses cannot overwrite a switch',
    (tester) async {
      final rpc = _Rpc();
      final container = await open(tester, rpc);
      rpc.pending = Completer();
      await tester.pump(const Duration(seconds: 5));
      final next = _Rpc()..state = _state(dimmed: false);
      container.read(_selected.notifier).state = next;
      await tester.pump();
      rpc.pending!.complete(_state());
      await tester.pumpAndSettle();
      expect(find.text('当前未处于最低亮度，可重新开启'), findsOneWidget);
      next.error = EcoCenterException.native('offline');
      await tester.pump(const Duration(seconds: 5));
      await tester.pumpAndSettle();
      expect(find.text('当前状态未确认'), findsNWidgets(2));
      expect(find.text('已确认处于最低亮度'), findsNothing);
      expect(find.text('offline'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('power buttons toggle displays and guard last online display',
      (tester) async {
    final rpc = _Rpc()
      ..state = _state(
        powerControlAvailable: true,
        displays: [
          (key: 'd1', name: 'Display 1', status: 'ready', internal: false, method: 'backlight', error: null),
          (key: 'd2', name: 'Display 2', status: 'ready', internal: false, method: 'backlight', error: null),
        ],
      );
    await open(tester, rpc);
    expect(find.byIcon(Icons.power_settings_new_outlined), findsNWidgets(2));
    await tester.tap(find.byIcon(Icons.power_settings_new_outlined).at(1));
    await tester.pumpAndSettle();
    expect(rpc.changes, [('displayPower', false, 'd2')]);

    rpc.state = _state(
      powerControlAvailable: true,
      displays: [
        (key: 'd1', name: 'Display 1', status: 'ready', internal: false, method: 'backlight', error: null),
        (key: 'd2', name: 'Display 2', status: 'disabled', internal: false, method: 'backlight', error: null),
      ],
    );
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Display 2\n已关闭'), findsOneWidget);
    final buttons = tester.widgetList<IconButton>(find.byType(IconButton)).where((b) => b.tooltip == '关闭此显示器' || b.tooltip == '开启此显示器' || b.tooltip == '至少需保留 1 块开启的显示器').toList();
    expect(buttons, hasLength(2));
    expect(buttons.first.onPressed, isNull);
    expect(buttons.first.tooltip, '至少需保留 1 块开启的显示器');
    expect(buttons.last.onPressed, isNotNull);
    await tester.tap(find.byTooltip('开启此显示器'));
    await tester.pumpAndSettle();
    expect(rpc.changes.last, ('displayPower', true, 'd2'));
    await tester.pumpWidget(const SizedBox());
  });


  testWidgets('renders graphical monitor cards instead of ListTiles', (tester) async {
    final rpc = _Rpc()
      ..state = _state(
        dimmed: false,
        powerControlAvailable: true,
        displays: [
          (key: 'd1', name: 'Display 1', status: 'ready', internal: true, method: 'backlight', error: null),
          (key: 'd2', name: 'Display 2', status: 'disabled', internal: false, method: 'software', error: null),
        ],
      );
    await open(tester, rpc);
    expect(find.byType(ListTile), findsNothing);
    expect(find.byType(DesktopDisplayMonitorGrid), findsOneWidget);
    expect(find.byKey(const ValueKey('display-monitor-card-d1')), findsOneWidget);
    expect(find.byKey(const ValueKey('display-monitor-card-d2')), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    expect(find.byIcon(Icons.wb_sunny_rounded), findsOneWidget);
    expect(find.byIcon(Icons.power_off_rounded), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('no power buttons when powerControlAvailable is false',
      (tester) async {
    final rpc = _Rpc()
      ..state = _state(
        displays: [
          (key: 'd1', name: 'Display 1', status: 'ready', internal: false, method: 'backlight', error: null),
        ],
      );
    await open(tester, rpc);
    expect(find.byIcon(Icons.power_settings_new), findsNothing);
    expect(find.byIcon(Icons.power_settings_new_outlined), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('action failure preserves monitor cards while displaying error',
      (tester) async {
    final rpc = _Rpc()
      ..state = _state(
        dimmed: false,
        powerControlAvailable: true,
        displays: [
          (key: 'd1', name: 'Display 1', status: 'ready', internal: true, method: 'backlight', error: null),
          (key: 'd2', name: 'Display 2', status: 'ready', internal: false, method: 'software', error: null),
        ],
      )
      ..setError = StateError('请先设置恢复快捷键');
    await open(tester, rpc);
    await tester.tap(find.text('亮度调至最低'));
    await tester.pumpAndSettle();
    expect(find.byType(DesktopDisplayMonitorGrid), findsOneWidget);
    expect(find.text('Display 1'), findsOneWidget);
    expect(find.textContaining('请先设置恢复快捷键'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
