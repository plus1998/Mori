/// Business commands depend on a remote identity and an authenticated RPC path.
abstract interface class RemoteControlClient {
  String? get principalId;
  Future<T> invoke<T>(
    String desktopDeviceId,
    String channel,
    List<dynamic> args, {
    int? deadlineMs,
  });
}

/// A live duplex channel. Responses and events enter the same JSON-RPC decoder.
abstract interface class RemoteRpcTransport {
  bool get connected;
  Future<void> send(Map<String, dynamic> message);
  void close();
}
