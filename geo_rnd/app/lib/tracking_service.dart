import 'dart:async';
import 'dart:convert';

import 'package:battery_plus/battery_plus.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

/// Keys shared between the app screen and the tracking service (FlutterForegroundTask storage).
class TrackKeys {
  static const token = 'geo.token';
  static const url = 'geo.url';
  static const anon = 'geo.anon';
  static const intervalS = 'geo.interval_s';
  static const minMoveM = 'geo.min_move_m';
}

/// Messages app → service.
class TrackCmd {
  static const flush = 'flush';
}

/// How often the service stores a point while standing still, so "not moving" can be
/// told apart from "tracking stopped" (a gap).
const _heartbeat = Duration(minutes: 10);

/// Upload at least this often (or sooner when this many points are waiting).
const _uploadEvery = Duration(minutes: 5);
const _uploadBatch = 20;

// ------------------------------------------------------------------------------------------------
// Starting / stopping from the app screen
// ------------------------------------------------------------------------------------------------

void initForegroundTask({int intervalS = 120}) {
  FlutterForegroundTask.init(
    androidNotificationOptions: AndroidNotificationOptions(
      channelId: 'geo_on_duty',
      channelName: 'On duty tracking',
      channelDescription: 'Shown while you are punched in and your location is being recorded.',
      channelImportance: NotificationChannelImportance.LOW,
      priority: NotificationPriority.LOW,
      onlyAlertOnce: true,
    ),
    iosNotificationOptions: const IOSNotificationOptions(showNotification: false, playSound: false),
    foregroundTaskOptions: ForegroundTaskOptions(
      eventAction: ForegroundTaskEventAction.repeat(intervalS * 1000),
      autoRunOnBoot: true,
      autoRunOnMyPackageReplaced: true,
      allowWakeLock: true,
      allowWifiLock: true,
    ),
  );
}

Future<ServiceRequestResult> startTracking({
  required String token,
  required String url,
  required String anonKey,
  required int intervalS,
  required int minMoveM,
}) async {
  await FlutterForegroundTask.saveData(key: TrackKeys.token, value: token);
  await FlutterForegroundTask.saveData(key: TrackKeys.url, value: url);
  await FlutterForegroundTask.saveData(key: TrackKeys.anon, value: anonKey);
  await FlutterForegroundTask.saveData(key: TrackKeys.intervalS, value: intervalS);
  await FlutterForegroundTask.saveData(key: TrackKeys.minMoveM, value: minMoveM);
  initForegroundTask(intervalS: intervalS);
  if (await FlutterForegroundTask.isRunningService) {
    return FlutterForegroundTask.restartService();
  }
  return FlutterForegroundTask.startService(
    serviceId: 4711,
    serviceTypes: [ForegroundServiceTypes.location],
    notificationTitle: 'MyTeams – on duty',
    notificationText: 'Location is recorded until you punch out',
    notificationInitialRoute: '/',
    callback: trackingCallback,
  );
}

Future<void> stopTracking() async {
  await FlutterForegroundTask.removeData(key: TrackKeys.token);
  if (await FlutterForegroundTask.isRunningService) {
    await FlutterForegroundTask.stopService();
  }
}

@pragma('vm:entry-point')
void trackingCallback() {
  FlutterForegroundTask.setTaskHandler(TrackingHandler());
}

// ------------------------------------------------------------------------------------------------
// Offline queue (SQLite, inside the service)
// ------------------------------------------------------------------------------------------------

class PointQueue {
  PointQueue._(this._db);
  final Database _db;

  static Future<PointQueue> open() async {
    final dir = await getDatabasesPath();
    final db = await openDatabase(
      p.join(dir, 'geo_queue.db'),
      version: 1,
      onCreate: (db, _) async {
        await db.execute('CREATE TABLE points (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL, body TEXT NOT NULL)');
        await db.execute('CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL, body TEXT NOT NULL)');
      },
    );
    return PointQueue._(db);
  }

  Future<void> addPoint(String token, Map<String, dynamic> body) =>
      _db.insert('points', {'token': token, 'body': jsonEncode(body)});

  Future<void> addEvent(String token, Map<String, dynamic> body) =>
      _db.insert('events', {'token': token, 'body': jsonEncode(body)});

  Future<int> count() async =>
      Sqflite.firstIntValue(await _db.rawQuery('SELECT (SELECT count(*) FROM points) + (SELECT count(*) FROM events)')) ?? 0;

  /// Oldest token that still has something waiting (old sessions are sent first).
  Future<String?> nextToken() async {
    final r = await _db.rawQuery(
        'SELECT token FROM (SELECT token, min(id) AS m FROM points GROUP BY token UNION ALL SELECT token, min(id) FROM events GROUP BY token) ORDER BY m LIMIT 1');
    return r.isEmpty ? null : r.first['token'] as String;
  }

  Future<List<Map<String, Object?>>> take(String table, String token, int limit) =>
      _db.query(table, where: 'token = ?', whereArgs: [token], orderBy: 'id', limit: limit);

  Future<void> delete(String table, List<int> ids) async {
    if (ids.isEmpty) return;
    await _db.delete(table, where: 'id IN (${List.filled(ids.length, '?').join(',')})', whereArgs: ids);
  }

  Future<void> dropToken(String token) async {
    await _db.delete('points', where: 'token = ?', whereArgs: [token]);
    await _db.delete('events', where: 'token = ?', whereArgs: [token]);
  }
}

// ------------------------------------------------------------------------------------------------
// The service
// ------------------------------------------------------------------------------------------------

class TrackingHandler extends TaskHandler {
  PointQueue? _queue;
  String? _token;
  String _url = '';
  String _anon = '';
  int _minMoveM = 100;
  final _battery = Battery();

  bool _busy = false;
  bool _gpsOff = false;
  bool _permLost = false;
  DateTime? _lastMockEvent;
  DateTime? _lastFailEvent;
  Position? _lastSaved;
  DateTime _lastUpload = DateTime.fromMillisecondsSinceEpoch(0);

  // status shown on the app screen
  String _lastFixText = '–';
  String _lastUploadText = '–';
  String? _km;

  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {
    _token = await FlutterForegroundTask.getData<String>(key: TrackKeys.token);
    _url = await FlutterForegroundTask.getData<String>(key: TrackKeys.url) ?? '';
    _anon = await FlutterForegroundTask.getData<String>(key: TrackKeys.anon) ?? '';
    _minMoveM = await FlutterForegroundTask.getData<int>(key: TrackKeys.minMoveM) ?? 100;
    _queue = await PointQueue.open();
    if (_token == null) {
      // punched out meanwhile: send anything left over, then stop
      await _upload(force: true);
      await FlutterForegroundTask.stopService();
      return;
    }
    await _event(starter == TaskStarter.system ? 'reboot' : 'service_start', {'starter': starter.name});
    await _tick(timestamp);
  }

  @override
  void onRepeatEvent(DateTime timestamp) {
    _tick(timestamp);
  }

  @override
  void onReceiveData(Object data) {
    if (data == TrackCmd.flush) {
      _upload(force: true).then((_) => _report());
    }
  }

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async {
    if (_token != null) {
      await _event('service_stop', {'timeout': isTimeout});
    }
    await _upload(force: true);
  }

  Future<void> _event(String kind, [Map<String, dynamic> detail = const {}]) async {
    final t = _token;
    if (t == null || _queue == null) return;
    await _queue!.addEvent(t, {'t': DateTime.now().toUtc().toIso8601String(), 'kind': kind, 'detail': detail});
  }

  Future<void> _tick(DateTime now) async {
    if (_busy || _queue == null || _token == null) return;
    _busy = true;
    try {
      // 1. GPS switched off?
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) {
        if (!_gpsOff) await _event('gps_off');
        _gpsOff = true;
        _lastFixText = 'GPS is OFF';
        return;
      } else if (_gpsOff) {
        _gpsOff = false;
        await _event('gps_on');
      }

      // 2. permission removed?
      final perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        if (!_permLost) await _event('permission_lost', {'perm': perm.name});
        _permLost = true;
        _lastFixText = 'Location permission removed';
        return;
      }
      _permLost = false;

      // 3. take a fix
      Position pos;
      try {
        pos = await Geolocator.getCurrentPosition(
          locationSettings: AndroidSettings(accuracy: LocationAccuracy.high, timeLimit: const Duration(seconds: 40)),
        );
      } catch (e) {
        if (_lastFailEvent == null || now.difference(_lastFailEvent!) > const Duration(minutes: 10)) {
          _lastFailEvent = now;
          await _event('fix_failed', {'error': e.toString().substring(0, e.toString().length.clamp(0, 200))});
        }
        _lastFixText = 'No GPS fix (${_hm(now)})';
        return;
      }

      if (pos.isMocked &&
          (_lastMockEvent == null || now.difference(_lastMockEvent!) > const Duration(minutes: 30))) {
        _lastMockEvent = now;
        await _event('mock', {'lat': pos.latitude, 'lng': pos.longitude});
      }

      // 4. keep it? (moved enough, or heartbeat while standing still)
      final last = _lastSaved;
      final moved = last == null
          ? double.infinity
          : Geolocator.distanceBetween(last.latitude, last.longitude, pos.latitude, pos.longitude);
      final sinceLast = last == null ? _heartbeat : pos.timestamp.difference(last.timestamp);
      if (moved >= _minMoveM || sinceLast >= _heartbeat) {
        int? bat;
        try {
          bat = await _battery.batteryLevel;
        } catch (_) {}
        await _queue!.addPoint(_token!, {
          't': pos.timestamp.toUtc().toIso8601String(),
          'lat': pos.latitude,
          'lng': pos.longitude,
          'acc': double.parse(pos.accuracy.toStringAsFixed(1)),
          'spd': double.parse(pos.speed.toStringAsFixed(2)),
          'bat': bat,
          'mock': pos.isMocked,
        });
        _lastSaved = pos;
        _lastFixText = '${_hm(now)} · ±${pos.accuracy.round()} m · saved';
      } else {
        _lastFixText = '${_hm(now)} · ±${pos.accuracy.round()} m · not moved (${moved.round()} m)';
      }

      // 5. upload when due
      await _upload();
    } finally {
      _busy = false;
      await _report();
    }
  }

  /// Sends waiting points/events. Returns quietly on network errors (they stay queued).
  Future<void> _upload({bool force = false}) async {
    final q = _queue;
    if (q == null || _url.isEmpty) return;
    final waiting = await q.count();
    if (waiting == 0) return;
    if (!force && waiting < _uploadBatch && DateTime.now().difference(_lastUpload) < _uploadEvery) return;

    for (var round = 0; round < 10; round++) {
      final token = await q.nextToken();
      if (token == null) break;
      final pts = await q.take('points', token, 500);
      final evs = await q.take('events', token, 100);
      try {
        final res = await http
            .post(
              Uri.parse('$_url/rest/v1/rpc/geo_upload'),
              headers: {
                'apikey': _anon,
                'Authorization': 'Bearer $_anon',
                'Content-Type': 'application/json',
              },
              body: jsonEncode({
                'p_token': token,
                'p_points': pts.map((r) => jsonDecode(r['body'] as String)).toList(),
                'p_events': evs.map((r) => jsonDecode(r['body'] as String)).toList(),
              }),
            )
            .timeout(const Duration(seconds: 30));
        if (res.statusCode != 200) {
          _lastUploadText = 'failed (${res.statusCode}) ${_hm(DateTime.now())}';
          return;
        }
        final body = jsonDecode(res.body) as Map<String, dynamic>;
        if (body['ok'] != true) {
          // unknown / too old session: nothing will ever accept these, drop them
          await q.dropToken(token);
          _lastUploadText = 'dropped old data (${body['error']})';
          if (token == _token) {
            _token = null;
            await FlutterForegroundTask.stopService();
            return;
          }
          continue;
        }
        await q.delete('points', pts.map((r) => r['id'] as int).toList());
        await q.delete('events', evs.map((r) => r['id'] as int).toList());
        _lastUpload = DateTime.now();
        _lastUploadText = '${_hm(_lastUpload)} · ${pts.length} pts';
        if (token == _token) {
          _km = body['km']?.toString();
          if (body['open'] == false) {
            // punched out on the server (auto punch-out or other device): stop recording
            _token = null;
            await FlutterForegroundTask.removeData(key: TrackKeys.token);
            await FlutterForegroundTask.stopService();
            return;
          }
        }
      } catch (e) {
        _lastUploadText = 'no internet – kept on phone (${_hm(DateTime.now())})';
        return;
      }
    }
  }

  Future<void> _report() async {
    final waiting = await _queue?.count() ?? 0;
    FlutterForegroundTask.updateService(
      notificationTitle: 'MyTeams – on duty${_km != null ? ' · $_km km' : ''}',
      notificationText: 'Last fix $_lastFixText${waiting > 0 ? ' · $waiting waiting' : ''}',
    );
    FlutterForegroundTask.sendDataToMain({
      'last_fix': _lastFixText,
      'last_upload': _lastUploadText,
      'waiting': waiting,
      'km': _km,
      'gps_off': _gpsOff,
    });
  }

  static String _hm(DateTime t) {
    final l = t.toLocal();
    return '${l.hour.toString().padLeft(2, '0')}:${l.minute.toString().padLeft(2, '0')}';
  }
}
