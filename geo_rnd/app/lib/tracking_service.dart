import 'dart:async';
import 'dart:convert';

import 'package:battery_plus/battery_plus.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import 'track_filter.dart';

/// Keys shared between the app screen and the tracking service (FlutterForegroundTask storage).
class TrackKeys {
  static const token = 'geo.token';
  static const url = 'geo.url';
  static const anon = 'geo.anon';
  static const intervalS = 'geo.interval_s';
  static const minMoveM = 'geo.min_move_m';
  static const maxAccM = 'geo.max_acc_m';
}

/// Messages app → service.
class TrackCmd {
  static const flush = 'flush';
}

/// Reply service → app after a flush (all waiting points sent, or no internet).
const flushDoneKey = 'flush_done';

/// Points are saved every ~100 m of movement (setting track_min_move_m) and at real corners in
/// between (see TrackFilter), so the km follows the road. While standing still,
/// one point every 10 minutes is saved so "not moving" can be told apart from "tracking stopped" (a gap).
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
  required int maxAccM,
}) async {
  await FlutterForegroundTask.saveData(key: TrackKeys.token, value: token);
  await FlutterForegroundTask.saveData(key: TrackKeys.url, value: url);
  await FlutterForegroundTask.saveData(key: TrackKeys.anon, value: anonKey);
  await FlutterForegroundTask.saveData(key: TrackKeys.intervalS, value: intervalS);
  await FlutterForegroundTask.saveData(key: TrackKeys.minMoveM, value: minMoveM);
  await FlutterForegroundTask.saveData(key: TrackKeys.maxAccM, value: maxAccM);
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
  int _maxAccM = 50;
  final _battery = Battery();

  bool _busy = false;
  bool _uploading = false;
  bool _gpsOff = false;
  bool _permLost = false;
  bool? _saver; // battery saver on? (null = not checked yet)
  DateTime? _lastMockEvent;
  DateTime? _lastFailEvent;

  /// Decides which readings become points: every 100 m + corners (weak readings never count).
  TrackFilter? _filter;

  /// When the last point (any kind) was saved – drives the 10-min "still here" point.
  DateTime _lastSavedAt = DateTime.now();

  /// Phone clock minus server clock in seconds, from the last upload (null = not known yet).
  int? _clockOffsetS;

  DateTime _lastUpload = DateTime.fromMillisecondsSinceEpoch(0);
  StreamSubscription<Position>? _stream;

  // status shown on the app screen
  String _lastFixText = '–';
  String _lastUploadText = '–';
  String? _km;
  int _weak = 0;

  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {
    _token = await FlutterForegroundTask.getData<String>(key: TrackKeys.token);
    _url = await FlutterForegroundTask.getData<String>(key: TrackKeys.url) ?? '';
    _anon = await FlutterForegroundTask.getData<String>(key: TrackKeys.anon) ?? '';
    _minMoveM = await FlutterForegroundTask.getData<int>(key: TrackKeys.minMoveM) ?? 100;
    _maxAccM = await FlutterForegroundTask.getData<int>(key: TrackKeys.maxAccM) ?? 50;
    _filter = TrackFilter(minMoveM: _minMoveM, maxAccM: _maxAccM);
    _queue = await PointQueue.open();
    if (_token == null) {
      // punched out meanwhile: send anything left over, then stop
      await _upload(force: true);
      await FlutterForegroundTask.stopService();
      return;
    }
    await _event(starter == TaskStarter.system ? 'reboot' : 'service_start', {'starter': starter.name});
    // send at once: learns whether the phone clock is right and empties any old queue
    await _upload(force: true, alwaysCall: true);
    await _tick(timestamp);
  }

  /// Regular check (every track_interval_s): GPS on? permission? "still here" point? upload due?
  @override
  void onRepeatEvent(DateTime timestamp) {
    _tick(timestamp);
  }

  @override
  void onReceiveData(Object data) {
    if (data == TrackCmd.flush) {
      _upload(force: true).then((_) async {
        await _report();
        final waiting = await _queue?.count() ?? 0;
        FlutterForegroundTask.sendDataToMain({flushDoneKey: true, 'waiting': waiting});
      });
    }
  }

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async {
    await _stopStream();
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

  // ---- distance-based points: readings every ~2 s while moving; TrackFilter keeps one per
  // 100 m plus the corners. (Asking the phone only every 100 m would hide the corners: the km
  // line would cut across them, ~20 % short in a city with a turn every 150 m.)

  void _startStream() {
    if (_stream != null) return;
    _stream = Geolocator.getPositionStream(
      locationSettings: AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 10, // nothing while standing still (less work, less wobble)
        intervalDuration: const Duration(seconds: 2),
      ),
    ).listen((pos) => _onPosition(pos), onError: (Object e) {
      // GPS turned off / permission removed: the next regular check reports it and restarts the stream
      _stream?.cancel();
      _stream = null;
      _lastFixText = 'GPS stream stopped (${_hm(DateTime.now())})';
    });
  }

  Future<void> _stopStream() async {
    await _stream?.cancel();
    _stream = null;
  }

  /// An old cached location (Android may hand one out first). Only judged when the phone clock is
  /// known to be right – with a wrong clock the fix time cannot be compared, so the reading is kept.
  bool _isStale(Position pos) {
    final off = _clockOffsetS;
    if (off == null || off.abs() > 60) return false;
    return DateTime.now().difference(pos.timestamp).inSeconds > 90;
  }

  /// The point time is when the phone RECEIVED the reading (phone clock); the server corrects
  /// a wrong phone clock at upload. The fix's own timestamp is not used: on some phones it is
  /// satellite time, on others phone time, so it cannot be compared reliably.
  static Fix _fix(Position pos) => Fix(
        lat: pos.latitude,
        lng: pos.longitude,
        acc: pos.accuracy,
        speed: pos.speed.isFinite && pos.speed >= 0 ? pos.speed : 0,
        at: DateTime.now(),
        mock: pos.isMocked,
      );

  Future<void> _onPosition(Position pos) async {
    if (_token == null || _queue == null || _filter == null) return;
    if (_isStale(pos)) return;
    if (pos.isMocked) return _onMock(pos);
    final keep = _filter!.add(_fix(pos));
    if (keep.isEmpty) return;
    for (final (f, kind) in keep) {
      // weak readings are kept (shown on the map as weak) but never count for km or corners
      await _save(f, kind, f.acc > _maxAccM ? 'weak GPS ±${f.acc.round()} m' : (kind == 'turn' ? 'turn' : 'moved'));
    }
    await _upload();
    await _report();
  }

  /// A fake (mock) location: never saved as a route point (it is not where the person is). The admin
  /// gets a "Fake GPS detected" alert (at most every 10 min) and the notification warns the person.
  Future<void> _onMock(Position pos) async {
    final now = DateTime.now();
    if (_lastMockEvent == null || now.difference(_lastMockEvent!) > const Duration(minutes: 10)) {
      _lastMockEvent = now;
      await _event('mock', {'lat': pos.latitude, 'lng': pos.longitude});
      await _upload();
    }
    _lastFixText = '⚠ FAKE GPS – not recorded (${_hm(now)}). Turn off the mock location app';
    await _report();
  }

  /// [src]: 'move' (~100 m), 'turn' (corner while moving) or 'still' (10-min "still here").
  Future<void> _save(Fix f, String src, String label) async {
    final now = DateTime.now();
    int? bat;
    try {
      bat = await _battery.batteryLevel;
    } catch (_) {}
    await _queue!.addPoint(_token!, {
      't': f.at.toUtc().toIso8601String(),
      'lat': f.lat,
      'lng': f.lng,
      'acc': double.parse(f.acc.toStringAsFixed(1)),
      'spd': double.parse(f.speed.toStringAsFixed(2)),
      'bat': bat,
      'mock': f.mock,
      'src': src,
    });
    _lastSavedAt = now;
    if (f.acc > _maxAccM) _weak++;
    _lastFixText = '${_hm(f.at)} · ±${f.acc.round()} m · $label';
  }

  Future<void> _tick(DateTime now) async {
    if (_busy || _queue == null || _token == null) return;
    _busy = true;
    try {
      // 1. GPS switched off?
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) {
        await _stopStream();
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
        await _stopStream();
        if (!_permLost) await _event('permission_lost', {'perm': perm.name});
        _permLost = true;
        _lastFixText = 'Location permission removed';
        return;
      }
      _permLost = false;

      // battery saver can switch GPS off while the screen is off: note it, so a gap has a reason
      try {
        final saver = await _battery.isInBatterySaveMode;
        if (saver != _saver) {
          if (saver) await _event('battery_saver_on');
          if (!saver && _saver == true) await _event('battery_saver_off');
          _saver = saver;
        }
      } catch (_) {}

      // 3. make sure the 100 m stream is running
      _startStream();

      // 4. nothing saved for 10 minutes (standing still): save one "still here" point
      if (DateTime.now().difference(_lastSavedAt) >= _heartbeat) {
        try {
          final pos = await Geolocator.getCurrentPosition(
            locationSettings: AndroidSettings(accuracy: LocationAccuracy.high, timeLimit: const Duration(seconds: 40)),
          );
          // the 100 m stream may have saved a point while we waited – then this one is not needed
          if (pos.isMocked) {
            await _onMock(pos);
          } else if (DateTime.now().difference(_lastSavedAt) >= _heartbeat && !_isStale(pos)) {
            final f = _fix(pos);
            await _save(f, 'still', 'still here');
            _filter?.saved(f);
          }
        } catch (e) {
          if (_lastFailEvent == null || now.difference(_lastFailEvent!) > const Duration(minutes: 10)) {
            _lastFailEvent = now;
            await _event('fix_failed', {'error': e.toString().substring(0, e.toString().length.clamp(0, 200))});
          }
          _lastFixText = 'No GPS fix (${_hm(now)})';
        }
      }

      // 5. upload when due
      await _upload();
    } finally {
      _busy = false;
      await _report();
    }
  }

  /// Sends waiting points/events. Returns quietly on network errors (they stay queued).
  /// [alwaysCall]: call the server even with nothing waiting (to learn the clock offset).
  Future<void> _upload({bool force = false, bool alwaysCall = false}) async {
    final q = _queue;
    if (q == null || _url.isEmpty || _uploading) return;
    final waiting = await q.count();
    if (waiting == 0 && !alwaysCall) return;
    if (!force && waiting < _uploadBatch && DateTime.now().difference(_lastUpload) < _uploadEvery) return;
    _uploading = true;
    try {
      await _uploadRounds(q, alwaysCall);
    } finally {
      _uploading = false;
    }
  }

  Future<void> _uploadRounds(PointQueue q, bool alwaysCall) async {
    for (var round = 0; round < 10; round++) {
      final token = await q.nextToken() ?? (alwaysCall && round == 0 ? _token : null);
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
                'p_device_now': DateTime.now().toUtc().toIso8601String(),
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
        final off = body['clock_offset_s'];
        if (off is num) _clockOffsetS = -off.round(); // server sends server-minus-phone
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
      if (pts.isEmpty && evs.isEmpty) break; // clock check only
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
      'weak': _weak,
      'clock_off_s': _clockOffsetS,
    });
  }

  static String _hm(DateTime t) {
    final l = t.toLocal();
    return '${l.hour.toString().padLeft(2, '0')}:${l.minute.toString().padLeft(2, '0')}';
  }
}
