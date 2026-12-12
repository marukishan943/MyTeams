import 'package:flutter/services.dart';

/// Phone settings that make tracking incomplete or untrustworthy (Android only; read by
/// MainActivity.kt). Every value is null when the phone can't tell – that check is then skipped.
class DeviceStatus {
  const DeviceStatus({this.devOptions, this.autoTime, this.batterySaver, this.unusedExempt, this.mockApp});

  /// Developer options switched on (needed by every fake-GPS app)
  final bool? devOptions;

  /// Date & time set automatically from the network
  final bool? autoTime;

  /// Battery saver on (can switch GPS off while the screen is off)
  final bool? batterySaver;

  /// Android 11+: "Pause app activity if unused" is OFF for this app (true = good)
  final bool? unusedExempt;

  /// Developer options → "Select mock location app": the chosen app's name, '' = none chosen
  final String? mockApp;

  /// a fake-GPS app is chosen: punch in is refused and nothing is tracked
  bool get mockAppSelected => mockApp != null && mockApp!.isNotEmpty;
}

class DeviceSettings {
  DeviceSettings._();

  static const _ch = MethodChannel('myteams.geo/device');

  static Future<DeviceStatus> status() async {
    try {
      final m = await _ch.invokeMapMethod<String, dynamic>('status');
      if (m == null) return const DeviceStatus();
      return DeviceStatus(
        devOptions: m['devOptions'] as bool?,
        autoTime: m['autoTime'] as bool?,
        batterySaver: m['batterySaver'] as bool?,
        unusedExempt: m['unusedExempt'] as bool?,
        mockApp: m['mockApp'] as String?,
      );
    } catch (_) {
      return const DeviceStatus(); // not Android / older build: skip these checks
    }
  }

  /// Opens the settings page for: developer | date | batterySaver | unused
  static Future<void> open(String what) async {
    try {
      await _ch.invokeMethod<bool>('open', {'what': what});
    } catch (_) {}
  }
}
