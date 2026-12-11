import 'dart:async';

import 'package:flutter/services.dart';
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

/// The whole tracking picture on one screen: full-screen map of the day, and one card with the
/// person, how fresh their location is, the day's numbers, what to fix, and the route list.
class LiveTrackingScreen extends StatefulWidget {
  const LiveTrackingScreen({super.key, this.restartTracking, this.demo, this.openLoader});

  /// restarts the tracking service when the checks find it stopped while on duty
  final Future<void> Function()? restartTracking;

  /// for screenshots/tests only: (me, staff, day loader) instead of Supabase and the phone
  @visibleForTesting
  final ({
    Map<String, dynamic> me,
    List<Map<String, dynamic>> staff,
    Future<List<dynamic>> Function(String userId, DateTime date) loader,
  })? demo;

  /// for tests only: returns the person's open duty (work_date, in_at) instead of asking Supabase
  @visibleForTesting
  final Future<Map<String, dynamic>?> Function(String userId)? openLoader;

  @override
  State<LiveTrackingScreen> createState() => _LiveTrackingScreenState();
}

/// what the card says about the shown person and day
enum _State { loading, live, stale, problem, notStarted, openEarlier, finished, none }

const _green = Color(0xFF1B873F);
const _amber = Color(0xFFE07A00);
const _red = Color(0xFFD32F2F);
const _blue = Color(0xFF1E88E5);
const _purple = Color(0xFF6A1B9A);

/// a location older than this while on duty means tracking is not reaching the server
const _staleAfter = Duration(minutes: gapMinutes);

class _LiveTrackingScreenState extends State<LiveTrackingScreen> with WidgetsBindingObserver, SingleTickerProviderStateMixin {
  SupabaseClient get _db => Supabase.instance.client;
  String get _myId => widget.demo?.me['id'] as String? ?? _db.auth.currentUser!.id;

  final _map = MapController();
  final _panelKey = GlobalKey();
  late final _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 1800));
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

  /// a duty that is still open (not punched out) but started on an earlier day than today –
  /// e.g. forgot to punch out yesterday and auto punch-out did not run. Null when none.
  ({DateTime date, DateTime inAt})? _openEarlier;

  Position? _myFix;
  String? _fixNote;
  bool _fixBusy = false;
  Timer? _tick;

  bool get _isMe => _userId == _myId;
  bool get _isToday => DateUtils.isSameDay(_date, DateTime.now());

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _init();
    // keeps "updated 2 min ago" true and picks up new points
    _tick = Timer.periodic(const Duration(minutes: 1), (_) {
      if (_isToday || _onDutyNow) _load(quiet: true);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tick?.cancel();
    _pulse.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _load(quiet: true);
      _checkHealth();
    }
  }

  // ---------------------------------------------------------------- data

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
    // still on duty from an earlier day: open that day, it is the live one
    final open = _openEarlier;
    if (open != null && mounted) {
      setState(() => _date = open.date);
      await _load();
    }
    await _checkHealth();
    if ((_route?.points.isEmpty ?? true) && _isMe) _centreOnLastKnown();
  }

  /// The person's open duty, if it started before today. Only one duty can be open per person.
  Future<({DateTime date, DateTime inAt})?> _findOpenEarlier() async {
    try {
      final row = widget.openLoader != null
          ? await widget.openLoader!(_userId)
          : widget.demo != null
              ? null
              : await _db.from('geo_attendance').select('work_date, in_at').eq('user_id', _userId).isFilter('out_at', null).maybeSingle();
      if (row == null) return null;
      final d = DateTime.parse(row['work_date'] as String);
      final date = DateTime(d.year, d.month, d.day);
      if (!date.isBefore(DateUtils.dateOnly(DateTime.now()))) return null;
      return (date: date, inAt: DateTime.parse(row['in_at'] as String).toLocal());
    } catch (_) {
      return null; // not shown is better than a wrong warning
    }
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
      // today without an open duty: is one still open from an earlier day?
      // (checked again on refresh only while one was found, so the minute timer stays light)
      final open = _isToday && !r.onDuty && (!quiet || _openEarlier != null) ? await _findOpenEarlier() : (r.onDuty ? null : _openEarlier);
      if (!mounted) return;
      setState(() {
        _route = r;
        _error = null;
        _openEarlier = open;
      });
      _syncPulse();
      if (!quiet) WidgetsBinding.instance.addPostFrameCallback((_) => _fit());
    } catch (e) {
      if (mounted && !quiet) setState(() => _error = 'Could not load this day. Check the internet and try again.');
    } finally {
      if (mounted && !quiet) setState(() => _loading = false);
    }
  }

  Future<void> _checkHealth() async {
    if (!_isMe) return;
    if (widget.demo != null) {
      setState(() => _health = const []);
      return;
    }
    final c = await runHealthChecks(onDuty: _dutyOpen);
    if (mounted) {
      setState(() => _health = c);
      _syncPulse();
    }
  }

  /// opening the screen before punch in: show where I am, without asking for anything
  Future<void> _centreOnLastKnown() async {
    if (widget.demo != null) return;
    try {
      final perm = await Geolocator.checkPermission();
      if (perm != LocationPermission.always && perm != LocationPermission.whileInUse) return;
      final p = await Geolocator.getLastKnownPosition();
      if (p != null && mounted && _mapReady && (_route?.points.isEmpty ?? true)) _map.move(LatLng(p.latitude, p.longitude), 15);
    } catch (_) {}
  }

  // ---------------------------------------------------------------- derived state

  /// An open duty is happening now whatever day it started on (only one can be open per person),
  /// so yesterday's open duty is live, not "Day finished".
  bool get _onDutyNow => _route?.onDuty == true;

  /// on duty now, whichever day is shown (for the settings checks: tracking must be running)
  bool get _dutyOpen => _onDutyNow || _openEarlier != null;

  /// shown day is not today, but its duty is still open
  bool get _openFromEarlierDay => _onDutyNow && !_isToday;

  /// newest reading of any kind: shows tracking is reaching the server
  RoutePoint? get _newest => (_route?.points.isEmpty ?? true) ? null : _route!.points.last;

  /// newest position we trust (where the person really is)
  RoutePoint? get _lastTrusted {
    final pts = _route?.points.where((p) => p.trusted).toList() ?? const <RoutePoint>[];
    return pts.isEmpty ? null : pts.last;
  }

  List<HealthCheck> get _bad => _health?.where((h) => !h.ok).toList() ?? const [];

  Duration? get _age {
    final r = _route;
    if (r == null) return null;
    final t = _newest?.t ?? r.start;
    return t == null ? null : DateTime.now().difference(t);
  }

  _State get _state {
    final r = _route;
    if (r == null) return _State.loading;
    if (_onDutyNow) {
      if (_isMe && _bad.isNotEmpty) return _State.problem;
      final age = _age;
      if (age != null && age > _staleAfter) return _State.stale;
      return _State.live;
    }
    if (r.isEmpty) return _isToday ? (_openEarlier != null ? _State.openEarlier : _State.notStarted) : _State.none;
    return _State.finished;
  }

  void _syncPulse() {
    final live = _state == _State.live && widget.demo == null;
    if (live && !_pulse.isAnimating) _pulse.repeat();
    if (!live && _pulse.isAnimating) _pulse.stop();
  }

  // ---------------------------------------------------------------- actions

  double get _panelHeight {
    final box = _panelKey.currentContext?.findRenderObject() as RenderBox?;
    return box?.hasSize == true ? box!.size.height : 300;
  }

  void _fit() {
    if (!_mapReady || !mounted) return;
    final pts = <LatLng>[
      for (final p in _route?.points.where((p) => p.trusted) ?? const <RoutePoint>[]) LatLng(p.lat, p.lng),
      if (_myFix != null && _isMe) LatLng(_myFix!.latitude, _myFix!.longitude),
    ];
    if (pts.isEmpty) return;
    final top = MediaQuery.paddingOf(context).top + 100;
    final bottom = _panelHeight + 40;
    final b = LatLngBounds.fromPoints(pts);
    if (pts.length == 1 || ((b.north - b.south).abs() < 1e-5 && (b.east - b.west).abs() < 1e-5)) {
      _map.fitCamera(CameraFit.coordinates(coordinates: pts, padding: EdgeInsets.fromLTRB(40, top, 84, bottom), maxZoom: 16));
      return;
    }
    _map.fitCamera(CameraFit.bounds(bounds: b, padding: EdgeInsets.fromLTRB(40, top, 84, bottom), maxZoom: 17));
  }

  Future<void> _locate() async {
    if (_fixBusy) return;
    if (!_isMe) {
      final l = _lastTrusted;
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
          if (mounted) setState(() => _fixNote = 'Improving accuracy · ±${p.accuracy.round()} m');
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

  void _shiftDay(int days) {
    final d = _date.add(Duration(days: days));
    if (d.isAfter(DateUtils.dateOnly(DateTime.now()))) return;
    setState(() => _date = d);
    _load();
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
      _route = null;
      _openEarlier = null;
    });
    await _load();
    await _checkHealth();
  }

  Future<void> _openChecks() async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => HealthSheet(onDuty: _dutyOpen, restartTracking: widget.restartTracking),
    );
    await _checkHealth();
    await _load(quiet: true);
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

  // ---------------------------------------------------------------- UI

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final top = MediaQuery.paddingOf(context).top;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark.copyWith(statusBarColor: Colors.transparent),
      child: Scaffold(
        body: Stack(children: [
          Positioned.fill(child: _buildMap(cs)),
          // keeps the phone's clock readable over the map
          Positioned(
            left: 0,
            right: 0,
            top: 0,
            height: top + 56,
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [Colors.white.withValues(alpha: .85), Colors.white.withValues(alpha: 0)],
                  ),
                ),
              ),
            ),
          ),
          Positioned(left: 12, right: 12, top: top + 8, child: _topBar(cs)),
          Positioned(left: 0, right: 0, bottom: 0, child: _bottom(cs)),
        ]),
      ),
    );
  }

  Widget _topBar(ColorScheme cs) {
    final note = _fixNote;
    final fix = _myFix;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        _RoundButton(icon: Icons.arrow_back, tooltip: 'Back', onTap: () => Navigator.maybePop(context)),
        const SizedBox(width: 10),
        _Floating(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          child: Text('Live Tracking', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16, color: cs.onSurface)),
        ),
      ]),
      if (_isMe && (note != null || fix != null)) ...[
        const SizedBox(height: 8),
        _Floating(
          padding: const EdgeInsets.fromLTRB(12, 6, 4, 6),
          child: Row(children: [
            if (_fixBusy)
              const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
            else
              Icon(note != null ? Icons.info_outline : Icons.my_location, size: 18, color: note != null ? _amber : _blue),
            const SizedBox(width: 10),
            Expanded(
              child: note != null
                  ? Text(note, style: const TextStyle(fontSize: 13))
                  : Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                      Text('You are here · ±${fix!.accuracy.round()} m${fix.isMocked ? ' · FAKE GPS' : ''}',
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: fix.isMocked ? _red : null)),
                      AddressText(fix.latitude, fix.longitude, maxLines: 1, style: const TextStyle(fontSize: 12)),
                    ]),
            ),
            IconButton(
              visualDensity: VisualDensity.compact,
              tooltip: 'Close',
              icon: const Icon(Icons.close, size: 18),
              onPressed: _fixBusy
                  ? null
                  : () => setState(() {
                        _fixNote = null;
                        _myFix = null;
                      }),
            ),
          ]),
        ),
      ],
    ]);
  }

  Widget _bottom(ColorScheme cs) {
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
        child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            decoration: BoxDecoration(color: Colors.white.withValues(alpha: .8), borderRadius: BorderRadius.circular(4)),
            child: const Text('© OpenStreetMap contributors', style: TextStyle(fontSize: 10, color: Colors.black87)),
          ),
          const Spacer(),
          Column(children: [
            _RoundButton(icon: Icons.route_outlined, tooltip: 'Show whole route', onTap: _fit),
            const SizedBox(height: 10),
            _RoundButton(
              icon: _isMe ? Icons.my_location : Icons.person_pin_circle_outlined,
              tooltip: _isMe ? 'My location' : 'Last location',
              onTap: _locate,
              busy: _fixBusy,
              accent: true,
            ),
          ]),
        ]),
      ),
      _panel(cs),
    ]);
  }

  Widget _panel(ColorScheme cs) {
    final r = _route;
    final (Color color, String title, String? detail) = _describe(_state);
    final bad = _bad;
    return Container(
      key: _panelKey,
      decoration: BoxDecoration(
        color: cs.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        boxShadow: const [BoxShadow(color: Color(0x29000000), blurRadius: 24, offset: Offset(0, -4))],
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            // person + exact status
            InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: _isAdmin ? _pickStaff : null,
              child: Row(children: [
                _StatusAvatar(name: _userName, color: color),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Flexible(
                        child: Text(_isMe ? '$_userName (me)' : _userName,
                            maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                      ),
                      if (_isAdmin) Icon(Icons.expand_more, size: 20, color: cs.onSurfaceVariant),
                    ]),
                    const SizedBox(height: 2),
                    Row(children: [
                      Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
                      const SizedBox(width: 6),
                      Flexible(
                        child: Text.rich(
                          TextSpan(children: [
                            TextSpan(text: title, style: TextStyle(fontWeight: FontWeight.w700, color: color)),
                            if (detail != null) TextSpan(text: '  ·  $detail', style: TextStyle(color: cs.onSurfaceVariant)),
                          ]),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 13),
                        ),
                      ),
                    ]),
                  ]),
                ),
                if (_loading) const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
              ]),
            ),
            const SizedBox(height: 14),
            _DaySwitcher(
              date: _date,
              isToday: _isToday,
              onPrev: () => _shiftDay(-1),
              onNext: _isToday ? null : () => _shiftDay(1),
              onPick: _pickDate,
            ),
            const SizedBox(height: 14),
            if (_error == null && _openEarlier != null && _isToday) ...[
              _Notice(
                icon: Icons.history_toggle_off,
                color: _amber,
                text: '${_isMe ? 'You are' : '$_userName is'} still on duty since '
                    '${DateFormat('EEE d MMM, hh:mm a').format(_openEarlier!.inAt)} – not punched out.',
                action: 'Show',
                onTap: () {
                  setState(() => _date = _openEarlier!.date);
                  _load();
                },
              ),
              const SizedBox(height: 10),
            ],
            if (_error == null && r != null && _openFromEarlierDay) ...[
              _Notice(
                icon: Icons.history_toggle_off,
                color: _amber,
                text: 'Punched in on ${DateFormat('EEE d MMM').format(_date)} and not punched out yet. '
                    '${_isMe ? 'Punch out on the home screen when duty ends.' : 'Still counted as on duty.'}',
              ),
              const SizedBox(height: 10),
            ],
            if (_error != null)
              _Notice(icon: Icons.cloud_off, color: _red, text: _error!, action: 'Retry', onTap: _load)
            else if (r == null)
              const SizedBox(height: 44)
            else if (r.isEmpty && _openEarlier != null && _isToday)
              const SizedBox.shrink()
            else if (r.isEmpty)
              _Notice(
                icon: Icons.event_busy_outlined,
                color: cs.outline,
                text: _isMe && _isToday ? 'No route yet today. Punch in on the home screen to start tracking.' : 'No duty on this day.',
              )
            else
              _Stats(route: r, battery: _lastTrusted?.bat ?? _newest?.bat),
            if (_isMe && bad.isNotEmpty) ...[
              const SizedBox(height: 10),
              _Notice(
                icon: Icons.error_outline,
                color: _red,
                text: bad.length == 1 ? bad.first.problem : '${bad.length} settings to fix · ${bad.first.problem}',
                action: 'Fix',
                onTap: _openChecks,
              ),
            ],
            const SizedBox(height: 14),
            Row(children: [
              Expanded(
                child: FilledButton.icon(
                  style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  onPressed: (r == null || r.points.isEmpty) ? null : _openList,
                  icon: const Icon(Icons.format_list_numbered),
                  label: const FittedBox(fit: BoxFit.scaleDown, child: Text('Route list')),
                ),
              ),
              if (_isMe) ...[
                const SizedBox(width: 10),
                Expanded(
                  child: FilledButton.tonalIcon(
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                    onPressed: _openChecks,
                    icon: Badge(isLabelVisible: bad.isNotEmpty, label: Text('${bad.length}'), child: const Icon(Icons.fact_check_outlined)),
                    label: const FittedBox(fit: BoxFit.scaleDown, child: Text('Check settings')),
                  ),
                ),
              ],
            ]),
          ]),
        ),
      ),
    );
  }

  (Color, String, String?) _describe(_State s) {
    final t = DateFormat('hh:mm a');
    final newest = _newest;
    final acc = _lastTrusted?.acc;
    switch (s) {
      case _State.loading:
        return (Colors.grey, 'Loading…', null);
      case _State.live:
        final age = _age;
        final parts = [
          if (age != null) age.inMinutes < 1 ? 'updated just now' : 'updated ${fmtDuration(age)} ago',
          if (acc != null) '±${acc.round()} m',
        ];
        return (_green, 'Live', newest == null ? 'waiting for first location' : parts.join(' · '));
      case _State.stale:
        return (_amber, 'No update for ${fmtDuration(_age!)}', newest == null ? null : 'last ${t.format(newest.t)}');
      case _State.problem:
        return (_red, 'Tracking needs attention', newest == null ? null : 'last ${t.format(newest.t)}');
      case _State.notStarted:
        return (Colors.grey, 'Not punched in', null);
      case _State.openEarlier:
        return (_amber, 'On duty since ${DateFormat('d MMM').format(_openEarlier!.date)}', 'not punched out');
      case _State.finished:
        final end = _route?.end;
        final auto = _route?.sessions.any((a) => a['out_auto'] == true) == true;
        return (Colors.blueGrey, end == null ? 'Day finished' : '${auto ? 'Auto punched out' : 'Punched out'} ${t.format(end)}', null);
      case _State.none:
        return (Colors.grey, 'No duty on this day', null);
    }
  }

  // ---------------------------------------------------------------- map

  Widget _buildMap(ColorScheme cs) {
    final r = _route;
    final lines = r?.lines() ?? const [];
    final trusted = r?.points.where((p) => p.trusted).toList() ?? const <RoutePoint>[];
    final first = trusted.isEmpty ? null : trusted.first;
    final last = _lastTrusted;
    final s = _state;
    final onDuty = _onDutyNow;
    final fix = _isMe ? _myFix : null;
    final personColor = switch (s) { _State.live => _green, _State.stale => _amber, _State.problem => _red, _ => cs.primary };
    return FlutterMap(
      mapController: _map,
      options: MapOptions(
        initialCenter: const LatLng(22.3039, 70.8022),
        initialZoom: 12,
        interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
        onMapReady: () {
          _mapReady = true;
          _fit();
        },
      ),
      children: [
        TileLayer(
          urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          userAgentPackageName: 'com.myteams.geo_rnd',
          tileBuilder: (context, tile, _) => ColorFiltered(colorFilter: _mutedMap, child: tile),
        ),
        PolylineLayer(polylines: [
          for (final l in lines)
            l.gap
                ? Polyline(
                    points: [for (final p in l.pts) LatLng(p.lat, p.lng)],
                    strokeWidth: 3,
                    color: _red,
                    pattern: StrokePattern.dashed(segments: const [10, 8]))
                : Polyline(
                    points: [for (final p in l.pts) LatLng(p.lat, p.lng)],
                    strokeWidth: 5,
                    color: cs.primary,
                    borderStrokeWidth: 2.5,
                    borderColor: Colors.white,
                    strokeCap: StrokeCap.round,
                    strokeJoin: StrokeJoin.round),
        ]),
        CircleLayer(circles: [
          if (onDuty && last?.acc != null)
            CircleMarker(
              point: LatLng(last!.lat, last.lng),
              radius: last.acc!,
              useRadiusInMeter: true,
              color: personColor.withValues(alpha: .10),
              borderColor: personColor.withValues(alpha: .35),
              borderStrokeWidth: 1,
            ),
          if (fix != null)
            CircleMarker(
              point: LatLng(fix.latitude, fix.longitude),
              radius: fix.accuracy,
              useRadiusInMeter: true,
              color: _blue.withValues(alpha: .12),
              borderColor: _blue.withValues(alpha: .4),
              borderStrokeWidth: 1,
            ),
        ]),
        MarkerLayer(markers: [
          for (final st in r?.stops ?? const <Stop>[])
            Marker(point: LatLng(st.lat, st.lng), width: 26, height: 26, child: _Pin(color: _purple, label: '${st.no}', size: 26)),
          if (first != null)
            Marker(point: LatLng(first.lat, first.lng), width: 30, height: 30, child: const _Pin(color: _green, icon: Icons.flag_rounded, size: 30)),
          if (last != null && !onDuty && r?.end != null)
            Marker(point: LatLng(last.lat, last.lng), width: 30, height: 30, child: const _Pin(color: _red, icon: Icons.stop_rounded, size: 30)),
          if (last != null && onDuty)
            Marker(
              point: LatLng(last.lat, last.lng),
              width: 76,
              height: 76,
              child: _PersonMarker(name: _userName, color: personColor, pulse: _pulse, animate: s == _State.live && widget.demo == null),
            ),
          if (fix != null)
            Marker(
              point: LatLng(fix.latitude, fix.longitude),
              width: 22,
              height: 22,
              child: Container(
                decoration: BoxDecoration(
                  color: _blue,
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
}

// OSM tiles with most colour taken out and a little lighter, so the route and markers stand out.
const _sat = 0.30, _lr = 0.2126, _lg = 0.7152, _lb = 0.0722, _k = 0.90, _o = 22.0;
const _mutedMap = ColorFilter.matrix([
  _k * (_lr * (1 - _sat) + _sat), _k * _lg * (1 - _sat), _k * _lb * (1 - _sat), 0, _o, //
  _k * _lr * (1 - _sat), _k * (_lg * (1 - _sat) + _sat), _k * _lb * (1 - _sat), 0, _o, //
  _k * _lr * (1 - _sat), _k * _lg * (1 - _sat), _k * (_lb * (1 - _sat) + _sat), 0, _o, //
  0, 0, 0, 1, 0,
]);

// ------------------------------------------------------------------ pieces

class _Floating extends StatelessWidget {
  const _Floating({required this.child, required this.padding});
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) => Material(
        color: Theme.of(context).colorScheme.surface,
        elevation: 3,
        shadowColor: Colors.black38,
        borderRadius: BorderRadius.circular(24),
        child: Padding(padding: padding, child: child),
      );
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({required this.icon, required this.tooltip, required this.onTap, this.busy = false, this.accent = false});
  final IconData icon;
  final String tooltip;
  final VoidCallback onTap;
  final bool busy, accent;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Tooltip(
      message: tooltip,
      child: Material(
        color: cs.surface,
        elevation: 3,
        shadowColor: Colors.black38,
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: busy ? null : onTap,
          child: SizedBox(
            width: 46,
            height: 46,
            child: Center(
              child: busy
                  ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                  : Icon(icon, size: 22, color: accent ? _blue : cs.onSurface),
            ),
          ),
        ),
      ),
    );
  }
}

class _StatusAvatar extends StatelessWidget {
  const _StatusAvatar({required this.name, required this.color});
  final String name;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(2.5),
      decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: color, width: 2.5)),
      child: CircleAvatar(
        radius: 21,
        backgroundColor: cs.primaryContainer,
        child: Text(initials(name), style: TextStyle(fontWeight: FontWeight.w700, color: cs.onPrimaryContainer)),
      ),
    );
  }
}

class _DaySwitcher extends StatelessWidget {
  const _DaySwitcher({required this.date, required this.isToday, required this.onPrev, required this.onNext, required this.onPick});
  final DateTime date;
  final bool isToday;
  final VoidCallback onPrev;
  final VoidCallback? onNext;
  final VoidCallback onPick;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      height: 44,
      decoration: BoxDecoration(color: cs.surfaceContainerHigh, borderRadius: BorderRadius.circular(14)),
      child: Row(children: [
        IconButton(tooltip: 'Previous day', icon: const Icon(Icons.chevron_left), onPressed: onPrev),
        Expanded(
          child: InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: onPick,
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(Icons.calendar_today_outlined, size: 16, color: cs.primary),
              const SizedBox(width: 8),
              Text(
                isToday ? 'Today, ${DateFormat('d MMM').format(date)}' : DateFormat('EEE, d MMM yyyy').format(date),
                style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
              ),
            ]),
          ),
        ),
        IconButton(tooltip: 'Next day', icon: const Icon(Icons.chevron_right), onPressed: onNext),
      ]),
    );
  }
}

class _Stats extends StatelessWidget {
  const _Stats({required this.route, required this.battery});
  final DayRoute route;
  final int? battery;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final big = TextStyle(fontSize: 19, fontWeight: FontWeight.w800, color: cs.onSurface);
    final small = TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: cs.onSurfaceVariant);
    // parts: (text, isNumber) – numbers big, units small
    Widget cell(List<(String, bool)> parts, String label, {Color? color}) => Expanded(
          child: Column(children: [
            FittedBox(
              fit: BoxFit.scaleDown,
              child: Text.rich(
                TextSpan(children: [
                  for (final (t, n) in parts) TextSpan(text: t, style: n ? big.copyWith(color: color) : small),
                ]),
                maxLines: 1,
              ),
            ),
            const SizedBox(height: 2),
            Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
          ]),
        );
    Widget divider() => Container(width: 1, height: 30, color: cs.outlineVariant);
    final d = route.duration;
    final h = d.inHours, m = d.inMinutes % 60;
    final bat = battery;
    return Row(children: [
      cell([(fmtKm(route.km), true), (' km', false)], 'Distance', color: cs.primary),
      divider(),
      cell(h == 0 ? [('$m', true), (' min', false)] : [('$h', true), ('h ', false), (m.toString().padLeft(2, '0'), true), ('m', false)], 'On duty'),
      divider(),
      cell([('${route.stops.length}', true)], route.stops.length == 1 ? 'Stop' : 'Stops'),
      divider(),
      if (bat != null)
        cell([('$bat', true), ('%', false)], 'Battery', color: bat <= 15 ? _red : null)
      else
        cell([('${route.points.length}', true)], 'Locations'),
    ]);
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.icon, required this.color, required this.text, this.action, this.onTap});
  final IconData icon;
  final Color color;
  final String text;
  final String? action;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Material(
        color: color.withValues(alpha: .08),
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            child: Row(children: [
              Icon(icon, size: 20, color: color),
              const SizedBox(width: 10),
              Expanded(child: Text(text, style: TextStyle(fontSize: 13, color: Theme.of(context).colorScheme.onSurface))),
              if (action != null) ...[
                const SizedBox(width: 8),
                Text(action!, style: TextStyle(fontWeight: FontWeight.w700, color: color)),
                Icon(Icons.chevron_right, size: 18, color: color),
              ],
            ]),
          ),
        ),
      );
}

class _Pin extends StatelessWidget {
  const _Pin({required this.color, required this.size, this.icon, this.label});
  final Color color;
  final double size;
  final IconData? icon;
  final String? label;

  @override
  Widget build(BuildContext context) => Container(
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 2.5),
          boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 4, offset: Offset(0, 1))],
        ),
        alignment: Alignment.center,
        child: icon != null
            ? Icon(icon, color: Colors.white, size: size * .55)
            : Text(label ?? '', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: size * .42)),
      );
}

class _PersonMarker extends StatelessWidget {
  const _PersonMarker({required this.name, required this.color, required this.pulse, required this.animate});
  final String name;
  final Color color;
  final Animation<double> pulse;
  final bool animate;

  @override
  Widget build(BuildContext context) {
    final head = Container(
      width: 38,
      height: 38,
      decoration: BoxDecoration(
        color: color,
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white, width: 3),
        boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 6, offset: Offset(0, 2))],
      ),
      alignment: Alignment.center,
      child: Text(initials(name), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13)),
    );
    if (!animate) return Center(child: head);
    return AnimatedBuilder(
      animation: pulse,
      builder: (_, child) => Stack(alignment: Alignment.center, children: [
        Container(
          width: 38 + 38 * pulse.value,
          height: 38 + 38 * pulse.value,
          decoration: BoxDecoration(shape: BoxShape.circle, color: color.withValues(alpha: .35 * (1 - pulse.value))),
        ),
        child!,
      ]),
      child: head,
    );
  }
}
