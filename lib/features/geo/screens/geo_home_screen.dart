import 'dart:async';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:intl/intl.dart';
import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../core/config/supabase_config.dart';
import '../geo_status.dart';
import '../location_helper.dart';
import '../tracking_service.dart';
import 'health_sheet.dart';
import 'history_screen.dart';
import 'live_tracking_screen.dart';

/// Field Tracking home (company switch `geo_tracking`): Punch In / Punch Out with GPS, tracking health,
/// Live tracking and Tracking history. Location is recorded only between Punch In and Punch Out.
class GeoHomeScreen extends StatefulWidget {
  const GeoHomeScreen({super.key});

  @override
  State<GeoHomeScreen> createState() => _GeoHomeScreenState();
}

class _GeoHomeScreenState extends State<GeoHomeScreen> with WidgetsBindingObserver {
  final _db = Supabase.instance.client;
  Map<String, dynamic>? _open; // open geo_attendance row
  GeoStatus? _status;
  Map<String, dynamic> _svc = {};
  bool _busy = false;
  String? _fixText;
  String? _message;
  String _vehicle = 'Bike';
  Timer? _refresh;
  List<HealthCheck>? _health;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    FlutterForegroundTask.addTaskDataCallback(_onServiceData);
    _load().then((_) => _checkHealth());
    _refresh = Timer.periodic(const Duration(seconds: 30), (_) => _load(quiet: true));
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    FlutterForegroundTask.removeTaskDataCallback(_onServiceData);
    _refresh?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load(quiet: true).then((_) => _checkHealth());
  }

  Future<void> _checkHealth() async {
    final c = await runHealthChecks(onDuty: _open != null, clockOffS: _svc['clock_off_s'] as int?);
    if (mounted) setState(() => _health = c);
  }

  Future<void> _openHealth() async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => HealthSheet(
        onDuty: _open != null,
        clockOffS: _svc['clock_off_s'] as int?,
        restartTracking: () => _load(),
      ),
    );
    await _load(quiet: true);
    await _checkHealth();
  }

  void _onServiceData(Object data) {
    if (data is Map && mounted) setState(() => _svc = Map<String, dynamic>.from(data));
  }

  Future<void> _load({bool quiet = false}) async {
    // never auto start/stop tracking while a punch in/out is in progress (it would race with it)
    if (_busy && quiet) return;
    try {
      final st = await GeoStatus.load();
      // could not reach the server: change nothing (never stop tracking because of no internet)
      if (st.failed) throw 'no connection to the server';
      final open = st.open;
      final running = await FlutterForegroundTask.isRunningService;
      if (_busy && quiet) return; // a punch started while we were loading
      // On duty but the service is not running (phone restarted, app force-stopped, Android
      // refused to restart it): start it again from here, while the app is open.
      if (open != null && !running) {
        final s = st.settings;
        await startTracking(
          token: open['upload_token'] as String,
          url: SupabaseConfig.url,
          anonKey: SupabaseConfig.anonKey,
          intervalS: (s['track_interval_s'] as num? ?? 120).toInt(),
          minMoveM: (s['track_min_move_m'] as num? ?? 100).toInt(),
          maxAccM: (s['max_accuracy_m'] as num? ?? 50).toInt(),
        );
      }
      if (open == null && running) await stopTracking();
      if (!mounted) return;
      setState(() {
        _status = st;
        _open = open;
      });
    } catch (e) {
      if (!quiet && mounted) setState(() => _message = 'Could not load: $e');
    }
  }

  Future<String> _deviceInfo() async {
    try {
      final a = await DeviceInfoPlugin().androidInfo;
      return '${a.manufacturer} ${a.model} · Android ${a.version.release}';
    } catch (_) {
      return 'unknown device';
    }
  }

  Future<Position?> _getFix() async {
    setState(() => _fixText = 'Finding your location…');
    try {
      final pos = await bestFix(onProgress: (p) {
        if (mounted) setState(() => _fixText = 'Accuracy ±${p.accuracy.round()} m – improving…');
      });
      setState(() => _fixText = 'Got location ±${pos.accuracy.round()} m${pos.isMocked ? ' (FAKE GPS detected)' : ''}');
      return pos;
    } on LocationProblem catch (e) {
      setState(() => _fixText = e.message);
      return null;
    }
  }

  Future<void> _punchIn() async {
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final problem = await ensurePermissions();
      if (problem != null) {
        setState(() => _message = problem);
        return;
      }
      final pos = await _getFix();
      if (pos == null) return;
      final device = await _deviceInfo();

      // no geofence: punch in works anywhere, location is just recorded
      final res = Map<String, dynamic>.from(await _db.rpc('geo_punch_in', params: {
        'p_lat': pos.latitude,
        'p_lng': pos.longitude,
        'p_accuracy': pos.accuracy,
        'p_is_mocked': pos.isMocked,
        'p_vehicle': _vehicle,
        'p_device': device,
      }) as Map);
      final started = await startTracking(
        token: res['upload_token'] as String,
        url: SupabaseConfig.url,
        anonKey: SupabaseConfig.anonKey,
        intervalS: res['interval_s'] as int,
        minMoveM: res['min_move_m'] as int,
        maxAccM: res['max_accuracy_m'] as int,
      );
      setState(() {
        _message = res['status'] == 'mock'
            ? 'Punched in, but FAKE GPS was detected – flagged for admin.'
            : 'Punched in (location ±${pos.accuracy.round()} m).';
        if (started is ServiceRequestFailure) {
          _message = '${_message!}\n⚠ Tracking could not start: ${started.error}';
        }
      });
      await _load();
    } catch (e) {
      setState(() => _message = 'Punch in failed: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _punchOut() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Punch out?'),
        content: const Text('Location recording stops after punch out.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Punch out')),
        ],
      ),
    );
    if (ok != true) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      // send what is waiting first (and wait for it, max 20 s), so the km shown includes it
      setState(() => _fixText = 'Sending your route…');
      final flushed = Completer<int?>();
      void onFlush(Object data) {
        if (data is Map && data[flushDoneKey] == true && !flushed.isCompleted) {
          flushed.complete(data['waiting'] as int?);
        }
      }
      FlutterForegroundTask.addTaskDataCallback(onFlush);
      FlutterForegroundTask.sendDataToTask(TrackCmd.flush);
      final stillWaiting = await flushed.future.timeout(const Duration(seconds: 20), onTimeout: () => null);
      FlutterForegroundTask.removeTaskDataCallback(onFlush);
      Position? pos;
      try {
        pos = await bestFix(maxWait: const Duration(seconds: 12));
      } catch (_) {}
      final res = Map<String, dynamic>.from(await _db.rpc('geo_punch_out', params: {
        'p_lat': pos?.latitude,
        'p_lng': pos?.longitude,
        'p_accuracy': pos?.accuracy,
        'p_is_mocked': pos?.isMocked ?? false,
      }) as Map);
      await stopTracking();
      setState(() {
        _fixText = null;
        _message = 'Punched out. Distance: ${res['km'] ?? 0} km.'
            '${(stillWaiting ?? 1) > 0 ? '\nSome points are still on the phone (no internet) – they are sent and added automatically later.' : ''}';
      });
      await _load();
    } catch (e) {
      setState(() => _message = 'Punch out failed: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final open = _open;
    final onDuty = open != null;
    final fmt = DateFormat('d MMM, HH:mm');
    final st = _status;
    final canTrack = st?.canTrack ?? false;
    final team = st?.canViewTeam ?? false;
    return Scaffold(
      appBar: AppBar(title: const Text('Field Tracking')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (st != null && !st.enabled)
              const Card(
                child: Padding(
                  padding: EdgeInsets.all(16),
                  child: Text('GPS tracking is not switched on for your company.'),
                ),
              ),
            if (st != null && st.enabled && !canTrack && !onDuty)
              const Card(
                child: Padding(
                  padding: EdgeInsets.all(16),
                  child: Text('GPS tracking is turned off for your account. Your admin can turn it on in Settings → Users.'),
                ),
              ),
            if (canTrack || onDuty) ...[
            _HealthBanner(checks: _health, onTap: _openHealth),
            const SizedBox(height: 12),
            Card(
              color: onDuty ? const Color(0xFFE8F5E9) : null,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(onDuty ? 'ON DUTY' : 'Not punched in',
                      style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: onDuty ? Colors.green[800] : null)),
                  if (onDuty) ...[
                    const SizedBox(height: 8),
                    Text('Since ${fmt.format(DateTime.parse(open['in_at'] as String).toLocal())}'),
                    if (open['in_status'] == 'mock')
                      const Text('⚠ Fake GPS at punch in', style: TextStyle(color: Colors.red)),
                    Text('Distance so far: ${_svc['km'] ?? open['km_total'] ?? 0} km'),
                    Text('Vehicle: ${open['vehicle'] ?? '-'}'),
                    if (_svc['gps_off'] == true) const Text('⚠ GPS is OFF', style: TextStyle(color: Colors.red)),
                    Row(children: [
                      Expanded(
                        child: Text(
                          'Last sent ${_svc['last_upload'] ?? '–'}'
                          '${((_svc['waiting'] as num?) ?? 0) > 0 ? ' · ${_svc['waiting']} waiting on the phone' : ''}',
                          style: const TextStyle(color: Colors.black54, fontSize: 12),
                        ),
                      ),
                      if (((_svc['waiting'] as num?) ?? 0) > 0)
                        TextButton(
                          onPressed: () => FlutterForegroundTask.sendDataToTask(TrackCmd.flush),
                          child: const Text('Send now'),
                        ),
                    ]),
                  ],
                  if (!onDuty) ...[
                    const SizedBox(height: 8),
                    SegmentedButton<String>(
                      segments: const [
                        ButtonSegment(value: 'Bike', label: Text('Bike')),
                        ButtonSegment(value: 'Car', label: Text('Car')),
                        ButtonSegment(value: 'None', label: Text('Other')),
                      ],
                      selected: {_vehicle},
                      onSelectionChanged: (s) => setState(() => _vehicle = s.first),
                    ),
                  ],
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: onDuty ? Colors.red[700] : Colors.green[700],
                        padding: const EdgeInsets.symmetric(vertical: 16),
                      ),
                      onPressed: _busy ? null : (onDuty ? _punchOut : _punchIn),
                      icon: Icon(onDuty ? Icons.logout : Icons.login),
                      label: Text(_busy ? 'Please wait…' : (onDuty ? 'Punch Out' : 'Punch In')),
                    ),
                  ),
                  if (_fixText != null) ...[const SizedBox(height: 8), Text(_fixText!, style: const TextStyle(color: Colors.black54))],
                ]),
              ),
            ),
            if (_message != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(_message!, style: const TextStyle(fontWeight: FontWeight.w600)),
              ),
            ],
            const SizedBox(height: 8),
            if (st != null && st.enabled) ...[
            ListTile(
              leading: const Icon(Icons.map_outlined),
              title: const Text('Live tracking'),
              subtitle: Text(team
                  ? 'Map, tracking status, route list · your team, any day'
                  : 'Map, tracking status, my location, route list'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(builder: (_) => LiveTrackingScreen(restartTracking: () => _load())),
              ),
            ),
            ListTile(
              leading: const Icon(Icons.history),
              title: const Text('Tracking history'),
              subtitle: Text(team ? 'Last 30 days · your team' : 'Last 30 days'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const HistoryScreen())),
            ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Green "ready" / amber "n things to fix" strip; tap opens the checks with Fix buttons.
class _HealthBanner extends StatelessWidget {
  const _HealthBanner({required this.checks, required this.onTap});
  final List<HealthCheck>? checks;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = checks;
    final bad = c?.where((x) => !x.ok).toList() ?? const <HealthCheck>[];
    final ok = c != null && bad.isEmpty;
    final color = c == null ? Colors.grey : (ok ? const Color(0xFF2E7D32) : const Color(0xFFD84315));
    final text = c == null
        ? 'Checking tracking…'
        : ok
            ? 'Tracking ready'
            : bad.length == 1
                ? bad.first.problem
                : '${bad.length} things to fix · ${bad.first.problem}';
    return Material(
      color: color.withValues(alpha: .1),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(children: [
            Icon(ok ? Icons.gps_fixed : Icons.gps_not_fixed, color: color),
            const SizedBox(width: 12),
            Expanded(child: Text(text, style: TextStyle(color: color, fontWeight: FontWeight.w600))),
            Text(ok ? 'Details' : 'Fix', style: TextStyle(color: color, fontWeight: FontWeight.w700)),
            Icon(Icons.chevron_right, color: color),
          ]),
        ),
      ),
    );
  }
}
