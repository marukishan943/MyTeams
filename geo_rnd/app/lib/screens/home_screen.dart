import 'dart:async';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../config.dart';
import '../location_helper.dart';
import '../tracking_service.dart';
import 'my_day_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  final _db = Supabase.instance.client;
  Map<String, dynamic>? _open; // open geo_attendance row
  Map<String, dynamic>? _profile;
  Map<String, dynamic> _svc = {};
  bool _serviceRunning = false;
  bool _busy = false;
  String? _fixText;
  String? _message;
  String _vehicle = 'Bike';
  Timer? _refresh;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    FlutterForegroundTask.addTaskDataCallback(_onServiceData);
    _load();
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
    if (state == AppLifecycleState.resumed) _load(quiet: true);
  }

  void _onServiceData(Object data) {
    if (data is Map && mounted) setState(() => _svc = Map<String, dynamic>.from(data));
  }

  Future<void> _load({bool quiet = false}) async {
    try {
      final uid = _db.auth.currentUser!.id;
      final profile = await _db.from('profiles').select().eq('id', uid).maybeSingle();
      final open = await _db
          .from('geo_attendance')
          .select()
          .eq('user_id', uid)
          .isFilter('out_at', null)
          .maybeSingle();
      final running = await FlutterForegroundTask.isRunningService;
      // On duty but the service is not running (phone restarted, app force-stopped, Android
      // refused to restart it): start it again from here, while the app is open.
      if (open != null && !running) {
        final settings = await _db.from('geo_settings').select().eq('id', 1).single();
        await startTracking(
          token: open['upload_token'] as String,
          url: AppConfig.supabaseUrl,
          anonKey: AppConfig.supabaseAnonKey,
          intervalS: settings['track_interval_s'] as int,
          minMoveM: settings['track_min_move_m'] as int,
        );
      }
      if (open == null && running) await stopTracking();
      if (!mounted) return;
      setState(() {
        _profile = profile;
        _open = open;
        _serviceRunning = open != null;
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

      String? reason;
      Map<String, dynamic> res;
      while (true) {
        res = Map<String, dynamic>.from(await _db.rpc('geo_punch_in', params: {
          'p_lat': pos.latitude,
          'p_lng': pos.longitude,
          'p_accuracy': pos.accuracy,
          'p_is_mocked': pos.isMocked,
          'p_reason': reason,
          'p_vehicle': _vehicle,
          'p_device': device,
        }) as Map);
        if (res['need_reason'] == true) {
          if (!mounted) return;
          reason = await _askReason(res);
          if (reason == null || reason.trim().isEmpty) {
            setState(() => _message = 'Punch in cancelled.');
            return;
          }
          continue;
        }
        break;
      }
      if (res['blocked'] == true) {
        setState(() => _message = res['status'] == 'mock'
            ? 'Fake GPS detected. Punch in is not allowed.'
            : 'You are ${_dist(res['distance_m'])} from ${res['office']}. Punch in is only allowed at the office.');
        return;
      }
      final started = await startTracking(
        token: res['upload_token'] as String,
        url: AppConfig.supabaseUrl,
        anonKey: AppConfig.supabaseAnonKey,
        intervalS: res['interval_s'] as int,
        minMoveM: res['min_move_m'] as int,
      );
      setState(() {
        _message = switch (res['status']) {
          'ok' => 'Punched in at ${res['office']} (${_dist(res['distance_m'])}).',
          'outside' => 'Punched in OUTSIDE office – flagged for review.',
          'mock' => 'Punched in, but FAKE GPS was detected – flagged.',
          _ => 'Punched in (no office set up yet).',
        };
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
      // send what is waiting first, so the day's km includes it
      FlutterForegroundTask.sendDataToTask(TrackCmd.flush);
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
      setState(() => _message = 'Punched out. Distance today: ${res['km'] ?? 0} km '
          '(points still on the phone are sent later and added).');
      await _load();
    } catch (e) {
      setState(() => _message = 'Punch out failed: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<String?> _askReason(Map<String, dynamic> res) {
    final c = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Outside office'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          Text('You are ${_dist(res['distance_m'])} from ${res['office']}. Why are you punching in here?'),
          TextField(controller: c, autofocus: true, decoration: const InputDecoration(hintText: 'e.g. Direct customer visit')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, c.text), child: const Text('Punch in')),
        ],
      ),
    );
  }

  static String _dist(Object? m) {
    final v = (m as num?)?.toDouble() ?? 0;
    return v >= 1000 ? '${(v / 1000).toStringAsFixed(1)} km' : '${v.round()} m';
  }

  @override
  Widget build(BuildContext context) {
    final open = _open;
    final onDuty = open != null;
    final fmt = DateFormat('d MMM, HH:mm');
    return Scaffold(
      appBar: AppBar(
        title: const Text('MyTeams Geo Test'),
        actions: [
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout),
            onPressed: onDuty
                ? () => setState(() => _message = 'Punch out before signing out.')
                : () => _db.auth.signOut(),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text('Hi ${_profile?['full_name'] ?? ''} (${_profile?['role'] ?? '…'})',
                style: Theme.of(context).textTheme.titleMedium),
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
                    Text('Punch in: ${open['in_status']}${open['in_office_name'] != null ? ' · ${open['in_office_name']} (${_dist(open['in_distance_m'])})' : ''}'),
                    Text('Distance so far: ${_svc['km'] ?? open['km_total'] ?? 0} km'),
                    Text('Vehicle: ${open['vehicle'] ?? '-'}'),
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
            if (onDuty)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    const Text('Tracking (test details)', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 6),
                    Text('Service: ${_serviceRunning ? 'running' : 'NOT running'}'),
                    Text('Last fix: ${_svc['last_fix'] ?? '–'}'),
                    Text('Last upload: ${_svc['last_upload'] ?? '–'}'),
                    Text('Waiting on phone: ${_svc['waiting'] ?? 0}'),
                    if (_svc['gps_off'] == true) const Text('⚠ GPS is OFF', style: TextStyle(color: Colors.red)),
                    const SizedBox(height: 8),
                    OutlinedButton(
                      onPressed: () => FlutterForegroundTask.sendDataToTask(TrackCmd.flush),
                      child: const Text('Send now'),
                    ),
                  ]),
                ),
              ),
            const SizedBox(height: 8),
            ListTile(
              leading: const Icon(Icons.map_outlined),
              title: const Text('My day on map'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const MyDayScreen())),
            ),
            ListTile(
              leading: const Icon(Icons.battery_alert_outlined),
              title: const Text('Keep tracking running'),
              subtitle: const Text('Turn off battery saving for this app (needed on Xiaomi, Vivo, Oppo, Realme, Samsung)'),
              onTap: () async {
                if (!await FlutterForegroundTask.isIgnoringBatteryOptimizations) {
                  await FlutterForegroundTask.requestIgnoreBatteryOptimization();
                } else if (mounted) {
                  setState(() => _message = 'Battery saving is already off for this app. On Xiaomi/Vivo/Oppo also enable "Autostart" in Settings.');
                }
              },
            ),
          ],
        ),
      ),
    );
  }
}
