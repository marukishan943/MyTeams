import 'dart:async';

import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:intl/intl.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../address_service.dart';
import '../location_helper.dart';
import '../route_data.dart';
import 'health_sheet.dart';
import 'history_screen.dart' show StaffPicker, initials;
import 'route_list_screen.dart';

/// One screen for the whole tracking picture: pick a day (and, for the admin, a person), see the
/// route and last position on the map, whether tracking is working, check your own location and
/// settings, and open the route list.
class LiveTrackingScreen extends StatefulWidget {
  const LiveTrackingScreen({super.key, this.restartTracking, this.demo});

  /// restarts the tracking service when the checks find it stopped while on duty
  final Future<void> Function()? restartTracking;

  /// for screenshots/tests only: (me, staff, day loader) instead of Supabase and the phone
  @visibleForTesting
  final ({
    Map<String, dynamic> me,
    List<Map<String, dynamic>> staff,
    Future<List<dynamic>> Function(String userId, DateTime date) loader,
  })? demo;

  @override
  State<LiveTrackingScreen> createState() => _LiveTrackingScreenState();
}

enum _Status { checking, working, problem, offDuty, otherOnDuty, otherOff }

class _LiveTrackingScreenState extends State<LiveTrackingScreen> with WidgetsBindingObserver {
  SupabaseClient get _db => Supabase.instance.client;
  String get _myId => widget.demo?.me['id'] as String? ?? _db.auth.currentUser!.id;

  final _map = MapController();
  bool _mapReady = false;
  DateTime _date = DateUtils.dateOnly(DateTime.now());
  bool _isAdmin = false;
  List<Map<String, dynamic>> _staff = [];
  late String _userId = _myId;
  String _userName = 'Me';
  DayRoute? _route;
  bool _loading = true;
  String? _error;
  List<HealthCheck>? _health;
  Position? _myFix;
  String? _fixNote;
  bool _fixBusy = false;
  Timer? _refresh;

  bool get _isMe => _userId == _myId;
  bool get _isToday => DateUtils.isSameDay(_date, DateTime.now());

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _init();
    _refresh = Timer.periodic(const Duration(minutes: 1), (_) {
      if (_isToday) _load(quiet: true);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _refresh?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _load(quiet: true);
      _checkHealth();
    }
  }

  Future<void> _init() async {
    final demo = widget.demo;
    if (demo != null) {
      _isAdmin = demo.me['role'] == 'admin';
      _userName = demo.me['full_name'] as String;
      _staff = demo.staff;
    } else {
      try {
        final me = await _db.from('profiles').select('id, full_name, role').eq('id', _myId).single();
        _isAdmin = me['role'] == 'admin';
        _userName = (me['full_name'] as String?) ?? 'Me';
        if (_isAdmin) {
          _staff = List<Map<String, dynamic>>.from(await _db.from('profiles').select('id, full_name, role').order('full_name'));
        }
      } catch (_) {
        // still show own day
      }
    }
    await _load();
    await _checkHealth();
  }

  Future<void> _load({bool quiet = false}) async {
    if (!quiet) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final res = widget.demo != null
          ? await widget.demo!.loader(_userId, _date)
          : await _db.rpc('geo_day_route', params: {'p_user': _userId, 'p_date': DateFormat('yyyy-MM-dd').format(_date)});
      final r = DayRoute.parse(res as List);
      if (!mounted) return;
      setState(() => _route = r);
      if (!quiet) _fit();
    } catch (e) {
      if (mounted && !quiet) setState(() => _error = 'Could not load: $e');
    } finally {
      if (mounted && !quiet) setState(() => _loading = false);
    }
  }

  Future<void> _checkHealth() async {
    if (widget.demo != null || !_isMe) return;
    final onDuty = _route?.onDuty == true && _isToday;
    final c = await runHealthChecks(onDuty: onDuty);
    if (mounted) setState(() => _health = c);
  }

  _Status get _status {
    final r = _route;
    final onDuty = r != null && r.onDuty && _isToday;
    if (!_isMe) return onDuty ? _Status.otherOnDuty : _Status.otherOff;
    if (!onDuty) return _Status.offDuty;
    final h = _health;
    if (h == null) return _Status.checking;
    return h.every((x) => x.ok) ? _Status.working : _Status.problem;
  }

  /// last trusted position of the shown day
  RoutePoint? get _last {
    final pts = _route?.points.where((p) => p.trusted).toList() ?? const <RoutePoint>[];
    return pts.isEmpty ? null : pts.last;
  }

  void _fit() {
    final r = _route;
    if (!_mapReady) return;
    final pts = [
      if (r != null) for (final p in r.points.where((p) => p.trusted)) LatLng(p.lat, p.lng),
      if (_myFix != null && _isMe) LatLng(_myFix!.latitude, _myFix!.longitude),
    ];
    if (pts.isEmpty) return;
    final b = LatLngBounds.fromPoints(pts);
    if (pts.length == 1 || (b.north - b.south).abs() < 1e-5 && (b.east - b.west).abs() < 1e-5) {
      _map.move(pts.last, 16);
      return;
    }
    _map.fitCamera(CameraFit.bounds(bounds: b, padding: const EdgeInsets.fromLTRB(40, 40, 40, 110), maxZoom: 17));
  }

  Future<void> _pickDate() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime.now().subtract(const Duration(days: 90)),
      lastDate: DateTime.now(),
    );
    if (d == null) return;
    setState(() => _date = DateUtils.dateOnly(d));
    await _load();
  }

  Future<void> _pickStaff() async {
    final picked = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => StaffPicker(staff: _staff, selectedId: _userId),
    );
    if (picked == null) return;
    setState(() {
      _userId = picked['id'] as String;
      _userName = (picked['full_name'] as String?) ?? '–';
      _myFix = null;
      _fixNote = null;
    });
    await _load();
  }

  Future<void> _checkMyLocation() async {
    if (_fixBusy) return;
    if (!_isMe) {
      // looking at someone else: jump to their last position
      final l = _last;
      if (l != null) _map.move(LatLng(l.lat, l.lng), 17);
      return;
    }
    setState(() {
      _fixBusy = true;
      _fixNote = 'Finding your location…';
    });
    try {
      final problem = await ensurePermissions();
      if (problem != null) {
        setState(() => _fixNote = problem);
        return;
      }
      final pos = await bestFix(
        maxWait: const Duration(seconds: 15),
        onProgress: (p) {
          if (mounted) setState(() => _fixNote = 'Accuracy ±${p.accuracy.round()} m – improving…');
        },
      );
      if (!mounted) return;
      setState(() {
        _myFix = pos;
        _fixNote = null;
      });
      _map.move(LatLng(pos.latitude, pos.longitude), 17);
    } on LocationProblem catch (e) {
      if (mounted) setState(() => _fixNote = e.message);
    } finally {
      if (mounted) setState(() => _fixBusy = false);
      _checkHealth();
    }
  }

  Future<void> _openChecks() async {
    if (!_isMe) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => HealthSheet(
        onDuty: _route?.onDuty == true && _isToday,
        restartTracking: widget.restartTracking,
      ),
    );
    await _checkHealth();
  }

  void _openList() => Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => RouteListScreen(
            userId: _userId,
            date: _date,
            name: _isMe ? null : _userName,
            loader: widget.demo == null ? null : (d) => widget.demo!.loader(_userId, d),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Live Tracking'),
      ),
      body: Column(children: [
        _Field(
          label: 'Date',
          value: _isToday ? 'Today · ${DateFormat('d MMM yyyy').format(_date)}' : DateFormat('EEE, d MMM yyyy').format(_date),
          icon: Icons.calendar_month_outlined,
          onTap: _pickDate,
        ),
        if (_isAdmin)
          _Field(
            label: 'Staff',
            value: _isMe ? '$_userName (me)' : _userName,
            icon: Icons.person_search_outlined,
            leading: CircleAvatar(radius: 14, child: Text(initials(_userName), style: const TextStyle(fontSize: 11))),
            onTap: _pickStaff,
          ),
        Expanded(
          child: Stack(children: [
            Positioned.fill(child: _buildMap(cs)),
            if (_loading) const Positioned(left: 0, right: 0, top: 0, child: LinearProgressIndicator(minHeight: 2)),
            Positioned(
              left: 8,
              top: 8,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(color: Colors.white.withValues(alpha: .85), borderRadius: BorderRadius.circular(4)),
                child: const Text('© OpenStreetMap contributors', style: TextStyle(fontSize: 10, color: Colors.black87)),
              ),
            ),
            Positioned(left: 12, right: 12, bottom: 12, child: _statusStrip(cs)),
          ]),
        ),
        _bottomBar(cs),
      ]),
    );
  }

  Widget _buildMap(ColorScheme cs) {
    final r = _route;
    final lines = r?.lines() ?? const [];
    final last = _last;
    final fix = _isMe ? _myFix : null;
    return FlutterMap(
      mapController: _map,
      options: MapOptions(
        initialCenter: const LatLng(22.3039, 70.8022),
        initialZoom: 12,
        onMapReady: () {
          _mapReady = true;
          _fit();
        },
      ),
      children: [
        TileLayer(urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', userAgentPackageName: 'com.myteams.geo_rnd'),
        PolylineLayer(polylines: [
          for (final l in lines)
            l.gap
                ? Polyline(
                    points: [for (final p in l.pts) LatLng(p.lat, p.lng)],
                    strokeWidth: 3,
                    color: const Color(0xFFE53935),
                    pattern: StrokePattern.dashed(segments: const [10, 8]))
                : Polyline(
                    points: [for (final p in l.pts) LatLng(p.lat, p.lng)],
                    strokeWidth: 5,
                    color: cs.primary,
                    borderStrokeWidth: 2,
                    borderColor: Colors.white),
        ]),
        if (fix != null)
          CircleLayer(circles: [
            CircleMarker(
              point: LatLng(fix.latitude, fix.longitude),
              radius: fix.accuracy,
              useRadiusInMeter: true,
              color: const Color(0xFF1E88E5).withValues(alpha: .15),
              borderColor: const Color(0xFF1E88E5).withValues(alpha: .5),
              borderStrokeWidth: 1,
            ),
          ]),
        MarkerLayer(markers: [
          if (r != null && r.points.isNotEmpty)
            Marker(
              point: LatLng(r.points.first.lat, r.points.first.lng),
              width: 30,
              height: 30,
              child: const _Dot(color: Color(0xFF2E7D32), icon: Icons.flag_rounded),
            ),
          if (last != null)
            Marker(
              point: LatLng(last.lat, last.lng),
              width: 40,
              height: 40,
              child: _Dot(
                color: r!.onDuty && _isToday ? cs.primary : const Color(0xFFC62828),
                icon: r.onDuty && _isToday ? Icons.person_rounded : Icons.sports_score,
                big: true,
              ),
            ),
          if (fix != null)
            Marker(
              point: LatLng(fix.latitude, fix.longitude),
              width: 22,
              height: 22,
              child: Container(
                decoration: BoxDecoration(
                  color: const Color(0xFF1E88E5),
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white, width: 3),
                  boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 4)],
                ),
              ),
            ),
        ]),
      ],
    );
  }

  Widget _statusStrip(ColorScheme cs) {
    final s = _status;
    final last = _last;
    final t = DateFormat('hh:mm a');
    final (Color color, IconData icon, String title, String? sub) = switch (s) {
      _Status.checking => (cs.outline, Icons.hourglass_top_rounded, 'Checking tracking…', null),
      _Status.working => (const Color(0xFF2E7D32), Icons.gps_fixed, 'Tracking is on', last == null ? null : 'Last location ${t.format(last.t)}'),
      _Status.problem => (
          const Color(0xFFC62828),
          Icons.gps_off,
          'Tracking needs attention',
          'Tap to see what to fix · ${_health!.firstWhere((h) => !h.ok).title}'
        ),
      _Status.offDuty => (cs.outline, Icons.location_disabled, _isToday ? 'Not on duty' : 'Day finished', _route?.isEmpty == true ? 'No duty on this day' : null),
      _Status.otherOnDuty => (const Color(0xFF2E7D32), Icons.gps_fixed, 'On duty', last == null ? 'No location yet' : 'Last location ${t.format(last.t)}'),
      _Status.otherOff => (cs.outline, Icons.location_disabled, _route?.isEmpty == true ? 'No duty on this day' : 'Not on duty',
          last == null ? null : 'Last location ${t.format(last.t)}'),
    };
    final note = _fixNote ?? _error;
    return Material(
      elevation: 3,
      color: cs.surface,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: _isMe ? _openChecks : null,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 6, 10),
          child: Row(children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(color: color.withValues(alpha: .12), shape: BoxShape.circle),
              child: Icon(icon, color: color, size: 20),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(title, style: TextStyle(fontWeight: FontWeight.w700, color: color, fontSize: 15)),
                if (note != null)
                  Text(note, style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant))
                else if (_myFix != null && _isMe)
                  AddressText(_myFix!.latitude, _myFix!.longitude, maxLines: 1, style: const TextStyle(fontSize: 12))
                else if (sub != null)
                  Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
              ]),
            ),
            if (_isMe) Icon(Icons.chevron_right, color: cs.onSurfaceVariant),
          ]),
        ),
      ),
    );
  }

  Widget _bottomBar(ColorScheme cs) {
    final bad = _health?.where((h) => !h.ok).length ?? 0;
    return Material(
      color: cs.surface,
      elevation: 6,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Row(children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _fixBusy ? null : _checkMyLocation,
                  icon: _fixBusy
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : Icon(_isMe ? Icons.my_location : Icons.person_pin_circle_outlined),
                  label: Text(_isMe ? 'My location' : 'Last location'),
                ),
              ),
              if (_isMe) ...[
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _openChecks,
                    icon: Badge(
                      isLabelVisible: bad > 0,
                      label: Text('$bad'),
                      child: const Icon(Icons.fact_check_outlined),
                    ),
                    label: const Text('Check settings'),
                  ),
                ),
              ],
            ]),
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: _openList,
                icon: const Icon(Icons.format_list_numbered),
                label: const Text('Route list'),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Field extends StatelessWidget {
  const _Field({required this.label, required this.value, required this.icon, required this.onTap, this.leading});
  final String label, value;
  final IconData icon;
  final VoidCallback onTap;
  final Widget? leading;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return InkWell(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.fromLTRB(16, 8, 12, 8),
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: cs.outlineVariant))),
        child: Row(children: [
          if (leading != null) ...[leading!, const SizedBox(width: 12)],
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
              Text(value, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            ]),
          ),
          Icon(icon, color: cs.primary),
        ]),
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot({required this.color, required this.icon, this.big = false});
  final Color color;
  final IconData icon;
  final bool big;

  @override
  Widget build(BuildContext context) => Container(
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: big ? 4 : 2.5),
          boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 4, offset: Offset(0, 1))],
        ),
        alignment: Alignment.center,
        child: Icon(icon, color: Colors.white, size: big ? 20 : 16),
      );
}
