import 'dart:async';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../core/config/supabase_config.dart';
import 'geo_status.dart';
import 'location_helper.dart';
import 'screens/health_sheet.dart';
import 'tracking_service.dart';

/// Punch In / Punch Out with GPS for the dashboard Punch card (company switch `geo_tracking`).
///
/// Rules (design pack, 12 Dec 2026): location only between Punch In and Punch Out, no geofence,
/// no vehicle choice, no allowance. Punch In is refused while a fake GPS (mock location) app is on –
/// here and on the server. One instance for the whole app, so the card and Live Tracking agree.
class GeoPunch extends ChangeNotifier {
  GeoPunch._();
  static final GeoPunch instance = GeoPunch._();

  GeoStatus? status;

  /// open duty session (geo_attendance row) or null
  Map<String, dynamic>? open;

  /// latest data from the tracking service (km, last saved point, waiting, gps off …)
  Map<String, dynamic> svc = {};
  List<HealthCheck>? health;
  bool busy = false;

  /// progress line while punching ("Finding your location…")
  String? progress;

  /// result / problem of the last punch (shown under the button)
  String? message;
  bool messageIsError = false;

  bool _listening = false;
  Timer? _timer;

  bool get onDuty => open != null;

  /// the Punch card shows for people who are tracked (or still have an open duty)
  bool get showCard => (status?.enabled ?? false) && ((status?.canTrack ?? false) || onDuty);

  /// the Geo Tracking tile shows for tracked people and for those who see their team
  bool get showTile => (status?.enabled ?? false) && ((status?.canTrack ?? false) || (status?.canViewTeam ?? false) || onDuty);

  /// the first thing that can stop tracking (null = all fine)
  HealthCheck? get problem => health?.where((c) => !c.ok).firstOrNull;

  /// call from the dashboard: loads now, then every minute and when the app comes back
  void start() {
    if (!_listening) {
      _listening = true;
      FlutterForegroundTask.addTaskDataCallback(_onServiceData);
    }
    _timer ??= Timer.periodic(const Duration(minutes: 1), (_) => load(quiet: true));
    load(quiet: true);
  }

  void _onServiceData(Object data) {
    if (data is Map) {
      svc = Map<String, dynamic>.from(data);
      notifyListeners();
    }
  }

  void _set(VoidCallback f) {
    f();
    notifyListeners();
  }

  Future<void> load({bool quiet = false}) async {
    // never start/stop the service while a punch is in progress (it would race with it)
    if (busy && quiet) return;
    try {
      final st = await GeoStatus.load();
      // no connection: change nothing (never stop tracking because there is no internet)
      if (st.failed) {
        if (status == null) _set(() => status = st);
        return;
      }
      final o = st.open;
      final running = await FlutterForegroundTask.isRunningService;
      if (busy && quiet) return;
      // on duty but the service is not running (phone restarted, app closed by the phone): start it again
      if (o != null && !running) await _startService(o['upload_token'] as String, st.settings);
      if (o == null && running) await stopTracking();
      status = st;
      open = o;
      notifyListeners();
      if (st.enabled && (st.canTrack || o != null)) await checkHealth();
    } catch (e) {
      if (!quiet) _set(() => _msg('Could not load: $e', error: true));
    }
  }

  Future<void> checkHealth() async {
    final c = await runHealthChecks(onDuty: onDuty, clockOffS: svc['clock_off_s'] as int?, restartTracking: () => load());
    _set(() => health = c);
  }

  void _msg(String? m, {bool error = false}) {
    message = m;
    messageIsError = error;
  }

  Future<Object> _startService(String token, Map<String, dynamic> s) => startTracking(
        token: token,
        url: SupabaseConfig.url,
        anonKey: SupabaseConfig.anonKey,
        intervalS: (s['track_interval_s'] as num? ?? 120).toInt(),
        minMoveM: (s['track_min_move_m'] as num? ?? 100).toInt(),
        maxAccM: (s['max_accuracy_m'] as num? ?? 50).toInt(),
      );

  Future<String> _deviceInfo() async {
    try {
      final a = await DeviceInfoPlugin().androidInfo;
      return '${a.manufacturer} ${a.model} · Android ${a.version.release}';
    } catch (_) {
      return 'unknown device';
    }
  }

  Future<void> punchIn() async {
    if (busy) return;
    _set(() {
      busy = true;
      _msg(null);
      progress = 'Checking location permission…';
    });
    try {
      final perm = await ensurePermissions();
      if (perm != null) {
        _set(() => _msg(perm, error: true));
        return;
      }
      _set(() => progress = 'Finding your location…');
      final Position pos;
      try {
        pos = await bestFix(onProgress: (p) => _set(() => progress = 'Accuracy ±${p.accuracy.round()} m – improving…'));
      } on LocationProblem catch (e) {
        _set(() => _msg(e.message, error: true));
        return;
      }
      // a fake GPS (mock location) app is selected: refused here (and again on the server)
      if (pos.isMocked) {
        _set(() => _msg('A fake GPS (mock location) app is on. Turn it off in Developer options, then punch in.', error: true));
        return;
      }
      _set(() => progress = 'Punching in…');
      final res = Map<String, dynamic>.from(await Supabase.instance.client.rpc('geo_punch_in', params: {
        'p_lat': pos.latitude,
        'p_lng': pos.longitude,
        'p_accuracy': pos.accuracy,
        'p_is_mocked': false,
        'p_device': await _deviceInfo(),
      }) as Map);
      final started = await startTracking(
        token: res['upload_token'] as String,
        url: SupabaseConfig.url,
        anonKey: SupabaseConfig.anonKey,
        intervalS: res['interval_s'] as int,
        minMoveM: res['min_move_m'] as int,
        maxAccM: res['max_accuracy_m'] as int,
      );
      _set(() => started is ServiceRequestFailure
          ? _msg('Punched in, but tracking could not start: ${started.error}. Tap Fix.', error: true)
          : _msg(null));
      await load();
    } on PostgrestException catch (e) {
      _set(() => _msg(e.message, error: true));
    } catch (e) {
      _set(() => _msg('Punch in failed: $e', error: true));
    } finally {
      _set(() {
        busy = false;
        progress = null;
      });
    }
  }

  Future<void> punchOut(BuildContext context) async {
    if (busy) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Punch out?'),
        content: const Text('Your location is not recorded after Punch Out.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC62828)),
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Punch Out'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    _set(() {
      busy = true;
      _msg(null);
      progress = 'Sending your route…';
    });
    try {
      // send what is waiting first (max 20 s), so the km includes it
      final flushed = Completer<int?>();
      void onFlush(Object data) {
        if (data is Map && data[flushDoneKey] == true && !flushed.isCompleted) flushed.complete(data['waiting'] as int?);
      }

      FlutterForegroundTask.addTaskDataCallback(onFlush);
      FlutterForegroundTask.sendDataToTask(TrackCmd.flush);
      final stillWaiting = await flushed.future.timeout(const Duration(seconds: 20), onTimeout: () => null);
      FlutterForegroundTask.removeTaskDataCallback(onFlush);
      _set(() => progress = 'Finding your location…');
      Position? pos;
      try {
        pos = await bestFix(maxWait: const Duration(seconds: 12));
      } catch (_) {}
      final res = Map<String, dynamic>.from(await Supabase.instance.client.rpc('geo_punch_out', params: {
        'p_lat': pos?.latitude,
        'p_lng': pos?.longitude,
        'p_accuracy': pos?.accuracy,
        'p_is_mocked': pos?.isMocked ?? false,
      }) as Map);
      await stopTracking();
      _set(() => _msg(
            'Punched out · ${res['km'] ?? 0} km'
            '${(stillWaiting ?? 1) > 0 ? ' · some points are still on the phone (no internet) and are added automatically later' : ''}',
          ));
      await load();
    } on PostgrestException catch (e) {
      _set(() => _msg(e.message, error: true));
    } catch (e) {
      _set(() => _msg('Punch out failed: $e', error: true));
    } finally {
      _set(() {
        busy = false;
        progress = null;
      });
    }
  }

  /// the checks with Fix buttons (bottom sheet)
  Future<void> openHealth(BuildContext context) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => HealthSheet(onDuty: onDuty, clockOffS: svc['clock_off_s'] as int?, restartTracking: () => load()),
    );
    await load(quiet: true);
  }
}
