import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:eco_mobile/core/providers/app_providers.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:eco_mobile/core/storage/credential_store.dart';
import 'package:eco_mobile/core/providers/desktop_auto_connect_provider.dart';
import 'package:eco_mobile/core/models/eco_types.dart';
import 'package:eco_mobile/core/network/eco_center_client.dart';
import 'package:eco_mobile/core/network/tailscale_transport.dart';
import 'package:eco_mobile/features/home/setup_status.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final pin = 'a' * 64;
  final token = 'b' * 64;
  final qr =
      'mori://tailscale?host=100.64.1.2&port=32500&pin=$pin&token=$token';

  test(
    'only authenticated link matches can combine routes, even for identical display names',
    () async {
      TailscaleTarget pairing(
        String id,
        String? link, {
        bool pending = false,
      }) => TailscaleTarget.fromStorage({
        'host': '100.64.2.1',
        'port': 35000,
        'pin': id,
        'credential': token,
        'name': 'Laptop',
        'link': link,
        'pending': pending,
      });
      final paired = pairing(pin, 'd' * 64);
      final container = ProviderContainer(
        overrides: [
          desktopLinksProvider.overrideWith(
            (_) async => {'pc1': 'd' * 64, 'pc2': 'e' * 64, 'pc3': 'f' * 64},
          ),
          directPairingsProvider.overrideWith(
            (_) async => [
              paired,
              pairing('b' * 64, null),
              pairing('c' * 64, 'e' * 64, pending: true),
            ],
          ),
        ],
      );
      addTearDown(container.dispose);
      await container.read(desktopLinksProvider.future);
      await container.read(directPairingsProvider.future);
      expect(container.read(linkedDesktopsProvider), {'pc1': paired});
    },
  );

  test(
    'phone identity persists across launches and is scoped to a certificate',
    () async {
      FlutterSecureStorage.setMockInitialValues({});
      final store = CredentialStore();
      final first = await store.phoneIdentity(pin);
      expect(first, hasLength(64));
      expect(await CredentialStore().phoneIdentity(pin), first);
      expect(await store.phoneIdentity('c' * 64), isNot(first));
    },
  );

  test(
    'credentials are written before confirmation, and lost final replies recover',
    () async {
      FlutterSecureStorage.setMockInitialValues({});
      final store = CredentialStore();
      final invite = TailscaleTarget.parse(
        Uri.parse('$qr&v=2&dns=pc.tailnet.ts.net'),
      )!;
      final old = TailscaleTarget.fromStorage({
        'host': invite.host,
        'port': invite.port,
        'pin': pin,
        'credential': 'c' * 64,
        'name': 'old',
      });
      final offer = {'offer': 'd' * 64, 'name': 'new'};
      final failed = DirectHandshake(
        invite,
        old,
        (_) => throw StateError('keyring locked'),
      );
      await expectLater(failed.stage(offer), throwsStateError);
      expect(await store.directPairings(), isEmpty);
      final session = DirectHandshake(invite, old, store.saveDirectPairing);
      final confirmation = await session.stage(offer);
      final staged = (await CredentialStore().directPairings()).single;
      expect(staged.pending, isTrue);
      expect(confirmation['confirm'], staged.toStorage()['credential']);
      expect(staged.toStorage().values, isNot(contains(token)));
      final resume = DirectHandshake(staged, null, store.saveDirectPairing);
      expect(resume.hello('phone', '')['previous'], 'c' * 64);
      final ready = {
        'ready': invite.desktopId,
        'name': 'new',
        'link': 'f' * 64,
        'dns': invite.dns,
      };
      final restored = await resume.finish({
        ...ready,
        'restored': true,
      }, invite.host);
      expect(restored.toStorage()['credential'], 'c' * 64);
      final committed = await resume.finish(ready, '100.70.0.2');
      expect(committed.host, '100.70.0.2');
      expect(committed.dns, invite.dns);
      expect(committed.pending, isFalse);
      expect(committed.toStorage().containsKey('previous'), isFalse);
      expect(committed.toStorage()['credential'], offer['offer']);
      expect((await store.directPairings()).single.link, ready['link']);
      expect(
        TailscaleTarget.parse(Uri.parse('$qr&dns=other.example.com')),
        isNull,
      );
    },
  );

  test(
    'desktop link is scoped by project and account and can be removed',
    () async {
      FlutterSecureStorage.setMockInitialValues({});
      final store = CredentialStore();
      const account = AppCredentials(
        supabaseUrl: 'https://one.example',
        userId: 'me',
      );
      await store.recordDesktopLink(account, 'desktop', pin);
      expect(await store.desktopLinks(account), {'desktop': pin});
      expect(
        await store.desktopLinks(account.copyWith(userId: 'other')),
        isEmpty,
      );
      expect(
        await store.desktopLinks(
          account.copyWith(supabaseUrl: 'https://two.example'),
        ),
        isEmpty,
      );
      await store.recordDesktopLink(account, 'desktop', null);
      expect(await store.desktopLinks(account), isEmpty);
    },
  );

  test(
    'direct QR needs no project and never exposes the token as a device id',
    () {
      final payload = parsePairingQrPayload(qr);
      expect(payload.canConfigureServer, isFalse);
      expect(payload.direct!.desktopId, 'tailscale-$pin');
      expect(payload.direct!.host, '100.64.1.2');
      expect(payload.direct!.port, 32500);
      final overview = SetupOverview(
        steps: const [],
        readyForThreads: true,
        direct: true,
        selectedDesktopId: payload.direct!.desktopId,
      );
      expect(overview.canEnterApp, isTrue);
      expect(overview.hasActiveBinding, isFalse);
    },
  );
  test(
    'malformed credentials and destinations outside the tailnet are rejected',
    () {
      for (final host in [
        '100.63.0.1',
        '100.128.0.1',
        'localhost',
        '127.0.0.1',
        '::1',
        'example.org',
      ]) {
        expect(
          TailscaleTarget.parse(Uri.parse(qr.replaceFirst('100.64.1.2', host))),
          isNull,
        );
      }
      for (final bad in [
        qr.replaceFirst('32500', '65536'),
        qr.replaceFirst(pin, 'invalid'),
        qr.replaceFirst(token, ''),
      ]) {
        expect(
          () => parsePairingQrPayload(bad),
          throwsA(isA<EcoCenterException>()),
        );
      }
    },
  );

  test(
    'pairing survives relaunch independently of Supabase, and forget only removes the selected desktop',
    () async {
      FlutterSecureStorage.setMockInitialValues({});
      SharedPreferences.setMockInitialValues({});
      final store = CredentialStore();
      final invitation = TailscaleTarget.parse(Uri.parse(qr))!;
      expect(invitation.toStorage, throwsStateError);
      TailscaleTarget pairing(String fingerprint) =>
          TailscaleTarget.fromStorage({
            'host': '100.64.1.2',
            'port': 32451,
            'pin': fingerprint,
            'name': 'Mori desktop',
            'credential': 'c' * 64,
          });
      final first = pairing(pin);
      final second = pairing('d' * 64);
      await store.saveDirectPairing(first);
      await store.saveDirectPairing(second);
      await store.saveDirectPairing(first);
      await store.selectLastDirect(first.desktopId);
      await store.clearSession();
      final restarted = CredentialStore();
      final computers = await restarted.directPairings();
      expect(computers.map((t) => t.desktopId), [
        first.desktopId,
        second.desktopId,
      ]);
      expect(computers.first.toStorage(), first.toStorage());
      final prefs = await SharedPreferences.getInstance();
      final launch = DesktopAutoConnectPreference.read(prefs);
      expect(launch.enabled, isTrue);
      expect(launch.directId, first.desktopId);
      expect(
        prefs.getKeys().map((k) => prefs.get(k)).join(),
        isNot(contains('c' * 64)),
      );
      await prefs.setBool(desktopAutoConnectEnabledStorageKey, false);
      expect(DesktopAutoConnectPreference.read(prefs).enabled, isFalse);
      await restarted.forgetDirect(first.desktopId);
      expect(
        (await restarted.directPairings()).single.desktopId,
        second.desktopId,
      );
      expect(DesktopAutoConnectPreference.read(prefs).directId, isNull);
    },
  );
}
