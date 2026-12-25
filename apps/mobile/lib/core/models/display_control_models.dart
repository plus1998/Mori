typedef DesktopDisplayMonitor = ({
  String key,
  String name,
  String status,
  bool internal,
  String? method,
  String? error,
});

class DesktopDisplayState {
  const DesktopDisplayState({
    required this.preventAutoLock,
    required this.dimmed,
    required this.brightnessAvailable,
    required this.displays,
    required this.pendingRestores,
    this.powerControlAvailable = false,
    this.error,
  });

  factory DesktopDisplayState.fromJson(Map<String, dynamic> json) =>
      DesktopDisplayState(
        preventAutoLock: json['preventAutoLock'] as bool,
        dimmed: json['dimmed'] as bool,
        brightnessAvailable: json['brightnessAvailable'] as bool,
        displays: (json['displays'] as List)
            .map(
              (value) => (
                key: value['key'] as String? ?? '',
                name: value['name'] as String,
                status: value['status'] as String,
                internal: value['internal'] as bool? ?? false,
                method: value['method'] as String?,
                error: value['error'] as String?,
              ),
            )
            .toList(),
        pendingRestores: json['pendingRestores'] as int,
        powerControlAvailable: json['powerControlAvailable'] as bool? ?? false,
        error: [
          json['brightnessError'],
          json['error'],
        ].whereType<String>().join('\n').nullIfEmpty,
      );

  final bool preventAutoLock;
  final bool dimmed;
  final bool brightnessAvailable;
  final List<DesktopDisplayMonitor> displays;
  final bool powerControlAvailable;
  final int pendingRestores;
  final String? error;
}

extension on String {
  String? get nullIfEmpty => isEmpty ? null : this;
}
