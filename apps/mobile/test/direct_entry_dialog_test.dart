import 'package:eco_mobile/core/network/tailscale_transport.dart';
import 'package:eco_mobile/features/pairing/direct_entry_dialog.dart';
import 'package:eco_mobile/l10n/generated/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final pin = 'a' * 64;
  final token = 'b' * 64;
  final link =
      'mori://tailscale?host=100.75.1.8&port=32100&pin=$pin&token=$token&v=2';
  final saved = TailscaleTarget.fromStorage({
    'host': '100.75.1.8',
    'port': 32100,
    'pin': pin,
    'name': 'Desktop',
    'credential': token,
  });

  test(
    'only a paired computer can change addresses and only a verified address is saved',
    () async {
      expect(
        TailscaleTarget.parse(Uri.parse(link))!.withAddress('100.75.1.9'),
        isNull,
      );
      for (final bad in [
        '127.0.0.1',
        '0.0.0.0',
        'example.org',
        'pc..test.ts.net',
        '100.75.1.9:42',
        'https://pc.tail.ts.net',
        '',
      ]) {
        expect(saved.withAddress(bad), isNull);
      }
      final edited = saved.withAddress('PC.Tail.ts.net.')!;
      expect(edited.dns, 'pc.tail.ts.net');
      expect(edited.pin, pin);
      expect(edited.port, saved.port);
      final persisted = <TailscaleTarget>[];
      final handshake = DirectHandshake(edited, null, (record) async {
        persisted.add(record);
      });
      await expectLater(
        handshake.finish({'ready': 'other'}, '100.75.1.9'),
        throwsA(DirectFailure.incompatible),
      );
      expect(persisted, isEmpty);
      await handshake.finish({
        'ready': saved.desktopId,
        'name': 'Desktop',
      }, '100.75.1.9');
      final updated = TailscaleTarget.fromStorage(persisted.single.toStorage());
      expect(updated.host, '100.75.1.9');
      expect(updated.dns, 'pc.tail.ts.net');
      expect(updated.manual, isTrue);
      expect(updated.toStorage()['credential'], token);
      expect(updated.withAddress('100.75.1.10')!.dns, isNull);
    },
  );

  testWidgets(
    'manual entry rejects a bare IP, accepts an invitation and edits a paired IP',
    (tester) async {
      for (final target in [null, saved]) {
        TailscaleTarget? result;
        await tester.pumpWidget(
          MaterialApp(
            locale: const Locale('en'),
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: Builder(
              builder: (context) => Scaffold(
                body: TextButton(
                  onPressed: () async {
                    result = await showDialog<TailscaleTarget>(
                      context: context,
                      builder: (_) => DirectEntryDialog(computer: target),
                    );
                  },
                  child: const Text('Open'),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('Open'));
        await tester.pumpAndSettle();
        final input = find.byType(TextField);
        expect(tester.widget<TextField>(input).obscureText, target == null);
        if (target == null) {
          await tester.enterText(input, '100.75.1.9');
          await tester.tap(find.text('Connect'));
          await tester.pumpAndSettle();
          expect(find.byType(DirectEntryDialog), findsOneWidget);
          expect(result, isNull);
        }
        await tester.enterText(
          input,
          target == null ? ' $link ' : '100.75.1.9',
        );
        await tester.tap(find.text('Connect'));
        await tester.pumpAndSettle();
        expect(result?.pin, pin);
        expect(result?.host, target == null ? '100.75.1.8' : '100.75.1.9');
      }
    },
  );
}
