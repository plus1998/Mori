import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';

import '../utils/device_profile.dart';
import 'remote_control.dart';

class DirectAccessRevoked implements Exception {
  const DirectAccessRevoked();
}

enum DirectFailure implements Exception {
  unreachable,
  identityChanged,
  expired,
  interrupted,
  incompatible,
}

final _hex = RegExp(r'^[a-f0-9]{64}$');
final _magicName = RegExp(r'^[a-z0-9-]+\.[a-z0-9.-]+\.ts\.net$');

bool _tailnet(InternetAddress address) =>
    address.type == InternetAddressType.IPv4 &&
    address.rawAddress[0] == 100 &&
    address.rawAddress[1] >= 64 &&
    address.rawAddress[1] < 128;

class TailscaleTarget {
  TailscaleTarget._(
    this.host,
    this.port,
    this.pin,
    this._token, {
    this.name = '',
    this.paired = false,
    this.dns,
    this.link,
    this.pending = false,
    String? previous,
    this.protocol = 2,
    this.manual = false,
    this.editing = false,
  }) : _previous = previous;

  final String name;
  final bool paired;
  final String host;
  final int port;
  final String pin;
  final String _token;
  final String? dns;
  final String? link;
  final String? _previous;
  final bool pending;
  final int protocol;
  final bool manual;
  final bool editing;

  /// Only an already paired computer may change its network address.
  /// Authentication still uses the original TLS pin and per-phone key.
  TailscaleTarget? withAddress(String input) {
    if (!paired) return null;
    final value = input.trim().toLowerCase().replaceFirst(RegExp(r'\.$'), '');
    final address = InternetAddress.tryParse(value);
    final newHost = address == null ? host : value;
    final newDns = address == null ? value : null;
    if (!_valid(newHost, port, pin, _token, newDns)) return null;
    return TailscaleTarget._(
      newHost,
      port,
      pin,
      _token,
      name: name,
      paired: true,
      dns: newDns,
      link: link,
      pending: pending,
      previous: _previous,
      manual: true,
      editing: true,
    );
  }

  String get desktopId => 'tailscale-$pin';

  Map<String, dynamic> toStorage() {
    if (!paired) throw StateError('Cannot persist a pairing invitation.');
    return {
      'host': host,
      'port': port,
      'pin': pin,
      'credential': _token,
      'name': name,
      if (manual) 'manual': true,
      if (dns != null) 'dns': dns,
      if (link != null) 'link': link,
      if (pending) 'pending': true,
      if (_previous != null) 'previous': _previous,
    };
  }

  factory TailscaleTarget.fromStorage(Map<String, dynamic> data) {
    final host = data['host'] as String;
    final port = data['port'] as int;
    final pin = data['pin'] as String;
    final credential = data['credential'] as String;
    final dns = data['dns'] as String?;
    final link = data['link'] as String?;
    final previous = data['previous'] as String?;
    if (!_valid(host, port, pin, credential, dns) ||
        (link != null && !_hex.hasMatch(link)) ||
        (previous != null && !_hex.hasMatch(previous))) {
      throw const FormatException('Invalid direct pairing.');
    }
    return TailscaleTarget._(
      host,
      port,
      pin,
      credential,
      name: data['name'] as String,
      paired: true,
      dns: dns,
      link: link,
      pending: data['pending'] == true,
      manual: data['manual'] == true,
      previous: previous,
    );
  }

  static TailscaleTarget? parse(Uri uri) {
    if (uri.scheme != 'mori' || uri.host != 'tailscale') return null;
    final query = uri.queryParameters;
    final host = query['host'] ?? '';
    final port = int.tryParse(query['port'] ?? '');
    final pin = query['pin'] ?? '';
    final token = query['token'] ?? '';
    final dns = query['dns'];
    if (port == null || !_valid(host, port, pin, token, dns)) return null;
    return TailscaleTarget._(
      host,
      port,
      pin,
      token,
      dns: dns,
      protocol: query['v'] == '2' ? 2 : 1,
    );
  }

  static bool _valid(
    String host,
    int port,
    String pin,
    String token,
    String? dns,
  ) {
    final ip = InternetAddress.tryParse(host);
    return ip != null &&
        ip.address == host &&
        _tailnet(ip) &&
        port > 0 &&
        port <= 65535 &&
        _hex.hasMatch(pin) &&
        _hex.hasMatch(token) &&
        (dns == null ||
            (dns.length <= 253 &&
                _magicName.hasMatch(dns) &&
                dns
                    .split('.')
                    .every(
                      (label) =>
                          label.isNotEmpty &&
                          label.length <= 63 &&
                          !label.startsWith('-') &&
                          !label.endsWith('-'),
                    )));
  }
}

/// The new credential is durable before the desktop receives confirmation.
/// Until its final reply arrives, retain the previous key for recovery.
class DirectHandshake {
  DirectHandshake(this.target, this.previous, this.persist);
  final TailscaleTarget target;
  final TailscaleTarget? previous;
  final Future<void> Function(TailscaleTarget) persist;
  TailscaleTarget? _staged;

  Map<String, dynamic> hello(String phone, String name) => {
    'phone': phone,
    if (target.paired) ...{
      'credential': target._token,
      if (target._previous != null) 'previous': target._previous,
    } else ...{
      'token': target._token,
      'name': name,
      if (previous != null && previous!.pin == target.pin)
        'previous': previous!._token,
    },
  };

  Future<Map<String, String>> stage(Map<String, dynamic> reply) async {
    if (target.paired || _staged != null || reply['offer'] is! String) {
      throw DirectFailure.incompatible;
    }
    final record = TailscaleTarget.fromStorage({
      'host': target.host,
      'port': target.port,
      'pin': target.pin,
      'dns': target.dns,
      'name': reply['name'],
      'credential': reply['offer'],
      'pending': true,
      if (previous != null && previous!.pin == target.pin)
        'previous': previous!._token,
    });
    await persist(record);
    _staged = record;
    return {'confirm': record._token};
  }

  Future<TailscaleTarget> finish(
    Map<String, dynamic> reply,
    String host,
  ) async {
    final record = _staged ?? target;
    if (!record.paired || reply['ready'] != target.desktopId) {
      throw DirectFailure.incompatible;
    }
    final current = TailscaleTarget.fromStorage({
      'host': host,
      'port': target.port,
      'pin': target.pin,
      'credential': reply['restored'] == true
          ? record._previous
          : record._token,
      'dns': record.manual ? record.dns : reply['dns'],
      'manual': record.manual,
      'name': reply['name'],
      'link': reply['link'],
    });
    if (record.editing ||
        record.pending ||
        record.host != host ||
        record.dns != current.dns ||
        record.name != current.name ||
        record.link != current.link) {
      await persist(current);
    }
    return current;
  }
}

/// One authenticated, newline-delimited JSON-RPC stream per connection.
class TailscaleTransport implements RemoteRpcTransport {
  TailscaleTransport(this.target);
  final TailscaleTarget target;
  SecureSocket? _socket;
  bool _closed = false;
  @override
  bool get connected => _socket != null && !_closed;

  Future<SecureSocket> _connect() async {
    final hosts = <String>{};
    final dns = target.dns;
    if (dns != null) {
      try {
        final addresses = await InternetAddress.lookup(
          dns,
          type: InternetAddressType.IPv4,
        ).timeout(const Duration(seconds: 2));
        hosts.addAll(addresses.where(_tailnet).map((a) => a.address));
      } on SocketException {
        // MagicDNS is optional. The QR also contains a pinned numeric endpoint.
      } on TimeoutException {
        // The numeric endpoint is subject to the same certificate check.
      }
    }
    if (!target.manual || dns == null) hosts.add(target.host);
    bool mismatch = false;
    bool matches(X509Certificate cert) {
      final valid = sha256.convert(cert.der).toString() == target.pin;
      if (!valid) mismatch = true;
      return valid;
    }

    for (final host in hosts) {
      if (_closed) throw DirectFailure.interrupted;
      try {
        final socket = await SecureSocket.connect(
          host,
          target.port,
          context: SecurityContext(withTrustedRoots: false),
          onBadCertificate: matches,
          timeout: const Duration(seconds: 8),
        );
        final cert = socket.peerCertificate;
        if (!_closed && cert != null && matches(cert)) return socket;
        socket.destroy();
      } on HandshakeException {
        if (!mismatch) rethrow;
      } on SocketException {
        // Only try addresses of this same pinned desktop, never another channel.
      }
    }
    throw mismatch ? DirectFailure.identityChanged : DirectFailure.unreachable;
  }

  Future<TailscaleTarget> open(
    void Function(Map<String, dynamic>) receive,
    void Function(Object) lost, {
    required String phone,
    required TailscaleTarget? previous,
    required Future<void> Function(TailscaleTarget) persist,
  }) async {
    if (target.protocol != 2) throw DirectFailure.incompatible;
    final handshake = DirectHandshake(target, previous, persist);
    final hello = handshake.hello(
      phone,
      target.paired ? '' : (await DeviceProfile.collect()).displayName,
    );
    final socket = await _connect();
    final ready = Completer<TailscaleTarget>();
    void fail(Object error) {
      if (_closed) return;
      close();
      if (!ready.isCompleted) {
        ready.completeError(error);
      } else {
        lost(error);
      }
    }

    _socket = socket;
    socket.done.catchError((Object error) {
      fail(error);
      return socket;
    });
    socket
        .cast<List<int>>()
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .asyncMap((line) async {
          if (_closed) return;
          final message = jsonDecode(line) as Map<String, dynamic>;
          if (message['revoked'] == true) {
            if (target.paired || ready.isCompleted) {
              throw const DirectAccessRevoked();
            }
            throw DirectFailure.expired;
          }
          if (ready.isCompleted) {
            receive(message);
          } else if (message.containsKey('offer')) {
            final confirmation = await handshake.stage(message);
            if (!_closed) socket.writeln(jsonEncode(confirmation));
          } else {
            final result = await handshake.finish(
              message,
              socket.remoteAddress.address,
            );
            if (!_closed) ready.complete(result);
          }
        })
        .listen(
          (_) {},
          onError: fail,
          onDone: () => fail(DirectFailure.interrupted),
        );
    socket.writeln(jsonEncode(hello));
    return ready.future.timeout(
      const Duration(seconds: 15),
      onTimeout: () {
        close();
        throw DirectFailure.interrupted;
      },
    );
  }

  @override
  Future<void> send(Map<String, dynamic> message) async {
    if (!connected) throw const SocketException('Tailscale disconnected');
    _socket!.writeln(jsonEncode(message));
  }

  @override
  void close() {
    _closed = true;
    _socket?.destroy();
    _socket = null;
  }
}
