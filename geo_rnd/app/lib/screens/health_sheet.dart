import 'dart:async';
import 'dart:io';

import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:material_ui/material_ui.dart';

import '../config.dart';
import '../device_settings.dart';

/// One thing tracking depends on.
class HealthCheck {
  HealthCheck(this.title, this.ok, {required this.problem, required this.hint, this.fixLabel = 'Fix', this.fix});

  /// how it should be ("Location (GPS) is on") – shown when OK
  final String title;
  final bool ok;

  /// what is wrong ("Location (GPS) is off") – shown when not OK
  final String problem;

  /// the line to show for this check right now
  String get label => ok ? title : problem;

  /// what it means / what to do (shown when not OK)
  final String hint;
  final String fixLabel;
  final Future<void> Function()? fix;
}

/// Checks everything tracking needs. [onDuty]: also check the tracking service runs.
/// [clockOffS]: phone clock minus server clock from the last upload (null = unknown).
Future<List<HealthCheck>> runHealthChecks({
  required bool onDuty,
  int? clockOffS,
  Future<void> Function()? restartTracking,
}) async {
  final out = <HealthCheck>[];

  final gpsOn = await Geolocator.isLocationServiceEnabled();
  out.add(HealthCheck('Location (GPS) is on', gpsOn,
      problem: 'Location (GPS) is off',
      hint: 'Turn on Location in the quick settings.', fixLabel: 'Turn on', fix: () async => Geolocator.openLocationSettings()));

  final perm = await Geolocator.checkPermission();
  final permOk = perm == LocationPermission.whileInUse || perm == LocationPermission.always;
  out.add(HealthCheck('Location permission allowed', permOk,
      problem: 'Location permission not allowed',
      hint: 'Allow location "While using the app".',
      fixLabel: 'Allow',
      fix: () async {
        if (perm == LocationPermission.deniedForever) {
          await Geolocator.openAppSettings();
        } else {
          await Geolocator.requestPermission();
        }
      }));

  if (permOk) {
    LocationAccuracyStatus acc = LocationAccuracyStatus.precise;
    try {
      acc = await Geolocator.getLocationAccuracy();
    } catch (_) {}
    out.add(HealthCheck('Precise location is on', acc == LocationAccuracyStatus.precise,
        problem: 'Precise location is off',
        hint: 'App settings → Permissions → Location → turn on "Use precise location". Without it the route is off by ~1 km.',
        fixLabel: 'Open',
        fix: () async => Geolocator.openAppSettings()));
  }

  final notif = await FlutterForegroundTask.checkNotificationPermission();
  out.add(HealthCheck('Notifications allowed', notif == NotificationPermission.granted,
      problem: 'Notifications are blocked',
      hint: 'The "on duty" notification keeps tracking alive. Android stops it without notifications.',
      fixLabel: 'Allow',
      fix: () async => FlutterForegroundTask.requestNotificationPermission()));

  final battery = await FlutterForegroundTask.isIgnoringBatteryOptimizations;
  out.add(HealthCheck('Battery saving off for this app', battery,
      problem: 'Battery saving can stop tracking',
      hint: 'Otherwise the phone may stop tracking when the screen is off. '
          'On Xiaomi / Vivo / Oppo / Realme also turn on "Autostart", and turn off "Pause app activity if unused".',
      fixLabel: 'Turn off',
      fix: () async => FlutterForegroundTask.requestIgnoreBatteryOptimization()));

  var internet = false;
  try {
    final host = Uri.parse(AppConfig.supabaseUrl).host;
    final r = await InternetAddress.lookup(host).timeout(const Duration(seconds: 5));
    internet = r.isNotEmpty;
  } catch (_) {}
  out.add(HealthCheck('Internet is working', internet,
      problem: 'No internet',
      hint: 'No internet right now. Points are kept on the phone and sent automatically later – nothing is lost.'));

  // phone settings that quietly break tracking (the same things field-tracking apps like UpTeams check)
  final dev = await DeviceSettings.status();
  if (dev.mockApp != null) {
    out.add(HealthCheck('No fake GPS app selected', !dev.mockAppSelected,
        problem: 'Fake GPS app selected: ${dev.mockApp}',
        hint: 'Developer options → "Select mock location app" → choose "Nothing". '
            'While a fake GPS app is selected you cannot punch in and no location is recorded.',
        fixLabel: 'Open',
        fix: () => DeviceSettings.open('developer')));
  }
  if (dev.batterySaver != null) {
    out.add(HealthCheck('Battery saver is off', !dev.batterySaver!,
        problem: 'Battery saver is on',
        hint: 'Battery saver can switch GPS off while the screen is off – the route gets gaps and too few km. '
            'Keep it off while on duty.',
        fixLabel: 'Turn off',
        fix: () => DeviceSettings.open('batterySaver')));
  }
  if (dev.unusedExempt != null) {
    out.add(HealthCheck('App is never paused when unused', dev.unusedExempt!,
        problem: 'App can be paused if unused',
        hint: 'Android pauses apps that are not opened for a while and removes their permissions. '
            'Turn off "Pause app activity if unused".',
        fixLabel: 'Open',
        fix: () => DeviceSettings.open('unused')));
  }
  if (dev.autoTime != null) {
    out.add(HealthCheck('Automatic date & time is on', dev.autoTime!,
        problem: 'Automatic date & time is off',
        hint: 'A hand-set clock makes punch times and the route times wrong. Turn on "Set time automatically".',
        fixLabel: 'Turn on',
        fix: () => DeviceSettings.open('date')));
  }
  if (dev.devOptions != null) {
    out.add(HealthCheck('Developer options are off', !dev.devOptions!,
        problem: 'Developer options are on',
        hint: 'Fake-GPS apps only work with developer options on. Turn them off at the top of Developer options. '
            '(Fake locations are flagged for the admin either way.)',
        fixLabel: 'Open',
        fix: () => DeviceSettings.open('developer')));
  }

  if (clockOffS != null && dev.autoTime != false) {
    out.add(HealthCheck('Phone time is correct', clockOffS.abs() <= 120,
        problem: 'Phone time is wrong',
        hint: 'Phone clock is off by ${(clockOffS.abs() / 60).round()} min. Settings → Date & time → "Automatic". '
            '(The server corrects the times, but please fix it.)'));
  }

  if (onDuty) {
    final running = await FlutterForegroundTask.isRunningService;
    out.add(HealthCheck('Tracking is running', running,
        problem: 'Tracking has stopped',
        hint: 'You are on duty but tracking stopped (phone restart or app closed by the phone).',
        fixLabel: 'Restart',
        fix: restartTracking));
  }
  return out;
}

/// Bottom sheet listing the checks with Fix buttons; re-checks when you come back from Settings.
class HealthSheet extends StatefulWidget {
  const HealthSheet({super.key, required this.onDuty, this.clockOffS, this.restartTracking});
  final bool onDuty;
  final int? clockOffS;
  final Future<void> Function()? restartTracking;

  @override
  State<HealthSheet> createState() => _HealthSheetState();
}

class _HealthSheetState extends State<HealthSheet> with WidgetsBindingObserver {
  List<HealthCheck>? _checks;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _run();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _run();
  }

  Future<void> _run() async {
    final c = await runHealthChecks(onDuty: widget.onDuty, clockOffS: widget.clockOffS, restartTracking: widget.restartTracking);
    if (mounted) setState(() => _checks = c);
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final c = _checks;
    final bad = c?.where((x) => !x.ok).length ?? 0;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Tracking health', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 4),
          Text(
            c == null ? 'Checking…' : (bad == 0 ? 'Everything is ready for accurate tracking.' : '$bad thing${bad > 1 ? 's' : ''} to fix for accurate tracking.'),
            style: TextStyle(color: cs.onSurfaceVariant),
          ),
          const SizedBox(height: 12),
          if (c == null)
            const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
          else
            Flexible(
              child: ListView(shrinkWrap: true, children: [
                for (final h in c)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Icon(h.ok ? Icons.check_circle_rounded : Icons.error_rounded,
                          color: h.ok ? const Color(0xFF2E7D32) : const Color(0xFFD84315)),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(h.label, style: const TextStyle(fontWeight: FontWeight.w600)),
                          if (!h.ok) Text(h.hint, style: TextStyle(fontSize: 13, color: cs.onSurfaceVariant)),
                        ]),
                      ),
                      if (!h.ok && h.fix != null)
                        FilledButton.tonal(
                          onPressed: () async {
                            await h.fix!();
                            await _run();
                          },
                          child: Text(h.fixLabel),
                        ),
                    ]),
                  ),
              ]),
            ),
          const SizedBox(height: 8),
          Align(alignment: Alignment.centerRight, child: TextButton(onPressed: () => Navigator.pop(context), child: const Text('Done'))),
        ]),
      ),
    );
  }
}
