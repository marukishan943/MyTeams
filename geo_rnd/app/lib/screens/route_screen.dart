import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:intl/intl.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../address_service.dart';
import '../route_data.dart';

/// One person's route for one day: map + a slide-up panel with the day's timeline and every saved
/// coordinate. Opened from Tracking history (any staff for admin) or "Today's route".
class RouteScreen extends StatefulWidget {
  const RouteScreen({super.key, required this.userId, required this.date, this.name, this.loader});

  final String userId;
  final DateTime date;

  /// shown in the title (null = your own route)
  final String? name;

  /// for screenshots/tests only: returns geo_day_route data instead of calling Supabase
  @visibleForTesting
  final Future<List<dynamic>> Function(DateTime date)? loader;

  @override
  State<RouteScreen> createState() => _RouteScreenState();
}

class _RouteScreenState extends State<RouteScreen> {
  SupabaseClient get _db => Supabase.instance.client;
  final _map = MapController();
  final _sheet = DraggableScrollableController();
  late DateTime _date = DateUtils.dateOnly(widget.date);
  DayRoute? _route;
  String? _vehicle;
  bool _loading = true;
  String? _error;
  bool _mapReady = false;
  int _tab = 0; // 0 timeline, 1 points
  bool _onlyCounted = false;
  LatLng? _selected;

  static const _sheetMin = 0.16, _sheetStart = 0.42, _sheetMax = 0.92;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _sheet.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
      _selected = null;
    });
    try {
      final res = widget.loader != null
          ? await widget.loader!(_date)
          : await _db.rpc('geo_day_route', params: {
              'p_user': widget.userId,
              'p_date': DateFormat('yyyy-MM-dd').format(_date),
            });
      final r = DayRoute.parse(res as List);
      if (!mounted) return;
      setState(() {
        _route = r;
        _vehicle = r.sessions.isEmpty ? null : r.sessions.first['vehicle'] as String?;
      });
      _fit();
    } catch (e) {
      if (mounted) setState(() => _error = 'Could not load the route.\n$e');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _fit() {
    final r = _route;
    if (!_mapReady || r == null || r.points.isEmpty) return;
    final pts = r.points.where((p) => !p.mock).map((p) => LatLng(p.lat, p.lng)).toList();
    if (pts.isEmpty) return;
    final h = MediaQuery.sizeOf(context).height;
    if (pts.length == 1 || LatLngBounds.fromPoints(pts).north == LatLngBounds.fromPoints(pts).south) {
      _map.move(pts.first, 16);
      return;
    }
    _map.fitCamera(CameraFit.bounds(
      bounds: LatLngBounds.fromPoints(pts),
      padding: EdgeInsets.fromLTRB(40, 60, 40, h * _sheetStart + 20),
      maxZoom: 17,
    ));
  }

  void _focus(double? lat, double? lng) {
    if (lat == null || lng == null) return;
    final ll = LatLng(lat, lng);
    setState(() => _selected = ll);
    _map.move(ll, math.max(_map.camera.zoom, 16));
    if (_sheet.isAttached && _sheet.size > 0.5) {
      _sheet.animateTo(0.35, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
    }
  }

  void _shiftDay(int days) {
    final d = _date.add(Duration(days: days));
    if (d.isAfter(DateUtils.dateOnly(DateTime.now()))) return;
    _date = d;
    _load();
  }

  Future<void> _pickDate() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime.now().subtract(const Duration(days: 90)),
      lastDate: DateTime.now(),
    );
    if (d != null) {
      _date = DateUtils.dateOnly(d);
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final isToday = DateUtils.isSameDay(_date, DateTime.now());
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.name ?? 'My route'),
        actions: [
          IconButton(tooltip: 'Show whole route', icon: const Icon(Icons.zoom_out_map), onPressed: _fit),
          IconButton(tooltip: 'Refresh', icon: const Icon(Icons.refresh), onPressed: _load),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(48),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(8, 0, 8, 6),
            child: Row(children: [
              IconButton(tooltip: 'Previous day', icon: const Icon(Icons.chevron_left), onPressed: () => _shiftDay(-1)),
              Expanded(
                child: Center(
                  child: TextButton.icon(
                    onPressed: _pickDate,
                    icon: const Icon(Icons.calendar_today, size: 18),
                    label: Text(isToday ? 'Today · ${DateFormat('d MMM').format(_date)}' : DateFormat('EEE, d MMM yyyy').format(_date),
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                  ),
                ),
              ),
              IconButton(tooltip: 'Next day', icon: const Icon(Icons.chevron_right), onPressed: isToday ? null : () => _shiftDay(1)),
            ]),
          ),
        ),
      ),
      body: Stack(children: [
        Positioned.fill(child: _buildMap(cs)),
        Positioned(
          left: 8,
          top: 8,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            decoration: BoxDecoration(color: Colors.white.withValues(alpha: .85), borderRadius: BorderRadius.circular(4)),
            child: const Text('© OpenStreetMap contributors', style: TextStyle(fontSize: 10, color: Colors.black87)),
          ),
        ),
        DraggableScrollableSheet(
          controller: _sheet,
          initialChildSize: _sheetStart,
          minChildSize: _sheetMin,
          maxChildSize: _sheetMax,
          snap: true,
          snapSizes: const [_sheetMin, _sheetStart, _sheetMax],
          builder: (context, scroll) => _buildSheet(context, scroll, cs),
        ),
      ]),
    );
  }

  // ---------------------------------------------------------------- map

  Widget _buildMap(ColorScheme cs) {
    final r = _route;
    final lines = r?.lines() ?? const [];
    final skipped = r?.points.where((p) => !p.used && p.why != null && p.why != 'not_moved').toList() ?? const [];
    final markers = <Marker>[];
    if (r != null && !r.isEmpty) {
      for (final t in r.timeline) {
        if (t.lat == null || t.lng == null) continue;
        final ll = LatLng(t.lat!, t.lng!);
        switch (t.kind) {
          case TimelineKind.punchIn:
            markers.add(Marker(point: ll, width: 34, height: 34, child: const _Pin(color: Color(0xFF2E7D32), icon: Icons.play_arrow_rounded)));
          case TimelineKind.punchOut:
            markers.add(Marker(point: ll, width: 34, height: 34, child: const _Pin(color: Color(0xFFC62828), icon: Icons.stop_rounded)));
          case TimelineKind.onDuty:
            markers.add(Marker(point: ll, width: 38, height: 38, child: _Pin(color: cs.primary, icon: Icons.person_rounded, ring: true)));
          case TimelineKind.stop:
            markers.add(Marker(point: ll, width: 30, height: 30, child: _Pin(color: const Color(0xFF6A1B9A), label: '${t.stop!.no}')));
          default:
            break;
        }
      }
    }
    return FlutterMap(
      mapController: _map,
      options: MapOptions(
        initialCenter: const LatLng(22.3039, 70.8022),
        initialZoom: 12,
        onMapReady: () {
          _mapReady = true;
          _fit();
        },
        onTap: (_, _) => setState(() => _selected = null),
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
        CircleLayer(circles: [
          for (final p in skipped)
            CircleMarker(
                point: LatLng(p.lat, p.lng),
                radius: 4,
                color: (p.mock ? const Color(0xFFC62828) : const Color(0xFFEF6C00)).withValues(alpha: .35),
                borderColor: p.mock ? const Color(0xFFC62828) : const Color(0xFFEF6C00),
                borderStrokeWidth: 1.5),
        ]),
        MarkerLayer(markers: [
          ...markers,
          if (_selected != null)
            Marker(
              point: _selected!,
              width: 44,
              height: 44,
              child: Container(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: cs.primary.withValues(alpha: .18),
                  border: Border.all(color: cs.primary, width: 3),
                ),
              ),
            ),
        ]),
      ],
    );
  }

  // ---------------------------------------------------------------- panel

  Widget _buildSheet(BuildContext context, ScrollController scroll, ColorScheme cs) {
    final r = _route;
    final tt = Theme.of(context).textTheme;
    final pts = r == null ? const <RoutePoint>[] : (_onlyCounted ? r.points.where((p) => p.used).toList() : r.points);
    return Material(
      elevation: 8,
      color: cs.surface,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
      clipBehavior: Clip.antiAlias,
      child: CustomScrollView(
        controller: scroll,
        slivers: [
          SliverToBoxAdapter(
            child: Column(children: [
              const SizedBox(height: 8),
              Container(width: 36, height: 4, decoration: BoxDecoration(color: cs.outlineVariant, borderRadius: BorderRadius.circular(2))),
              if (_loading) const Padding(padding: EdgeInsets.only(top: 8), child: LinearProgressIndicator(minHeight: 2)),
              const SizedBox(height: 12),
            ]),
          ),
          if (_error != null)
            SliverToBoxAdapter(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!, textAlign: TextAlign.center)))
          else if (r == null)
            const SliverToBoxAdapter(child: SizedBox(height: 120))
          else if (r.isEmpty)
            SliverToBoxAdapter(child: _empty(context, cs))
          else ...[
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    _Stat(label: 'Distance', value: '${fmtKm(r.km)} km', emphasis: true),
                    _Stat(label: 'On duty', value: fmtDuration(r.duration)),
                    _Stat(label: 'Stops', value: '${r.stops.length}'),
                    _Stat(label: 'Points', value: '${r.points.length}'),
                  ]),
                  const SizedBox(height: 10),
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    if (r.onDuty) _Chip(text: 'On duty now', color: const Color(0xFF2E7D32), icon: Icons.circle),
                    if (_vehicle != null) _Chip(text: _vehicle!, color: cs.primary, icon: _vehicleIcon(_vehicle)),
                    if (r.gaps.isNotEmpty)
                      _Chip(text: '${r.gaps.length} tracking gap${r.gaps.length > 1 ? 's' : ''}', color: const Color(0xFFE65100), icon: Icons.signal_wifi_bad),
                    if (r.points.any((p) => p.mock)) _Chip(text: 'Fake GPS', color: const Color(0xFFC62828), icon: Icons.gpp_bad),
                  ]),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: SegmentedButton<int>(
                      showSelectedIcon: false,
                      segments: [
                        const ButtonSegment(value: 0, icon: Icon(Icons.timeline), label: Text('Timeline')),
                        ButtonSegment(value: 1, icon: const Icon(Icons.pin_drop_outlined), label: Text('Points (${r.points.length})')),
                      ],
                      selected: {_tab},
                      onSelectionChanged: (s) => setState(() => _tab = s.first),
                    ),
                  ),
                  if (_tab == 1)
                    Row(children: [
                      Expanded(
                        child: Text('Every saved location · ${r.usedCount} counted in km',
                            style: tt.bodySmall?.copyWith(color: cs.onSurfaceVariant)),
                      ),
                      FilterChip(
                        label: const Text('Counted only'),
                        selected: _onlyCounted,
                        visualDensity: VisualDensity.compact,
                        onSelected: (v) => setState(() => _onlyCounted = v),
                      ),
                    ]),
                  const SizedBox(height: 4),
                ]),
              ),
            ),
            if (_tab == 0)
              SliverList.builder(
                itemCount: r.timeline.length,
                itemBuilder: (context, i) => _TimelineTile(
                  item: r.timeline[i],
                  first: i == 0,
                  last: i == r.timeline.length - 1,
                  vehicle: _vehicle,
                  onTap: () => _focus(r.timeline[i].lat, r.timeline[i].lng),
                ),
              )
            else
              SliverList.separated(
                itemCount: pts.length,
                separatorBuilder: (_, _) => const Divider(height: 1, indent: 64),
                itemBuilder: (context, i) => _PointTile(point: pts[i], onTap: () => _focus(pts[i].lat, pts[i].lng)),
              ),
            const SliverToBoxAdapter(child: SizedBox(height: 32)),
          ],
        ],
      ),
    );
  }

  Widget _empty(BuildContext context, ColorScheme cs) => Padding(
        padding: const EdgeInsets.fromLTRB(24, 8, 24, 32),
        child: Column(children: [
          Icon(Icons.wrong_location_outlined, size: 40, color: cs.onSurfaceVariant),
          const SizedBox(height: 8),
          Text('No duty on this day', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 4),
          Text('Pick another date with the arrows or the calendar.',
              textAlign: TextAlign.center, style: TextStyle(color: cs.onSurfaceVariant)),
        ]),
      );
}

IconData _vehicleIcon(String? v) => switch (v) {
      'Bike' => Icons.two_wheeler,
      'Car' => Icons.directions_car,
      _ => Icons.route,
    };

// ------------------------------------------------------------------ small widgets

class _Pin extends StatelessWidget {
  const _Pin({required this.color, this.icon, this.label, this.ring = false});
  final Color color;
  final IconData? icon;
  final String? label;
  final bool ring;

  @override
  Widget build(BuildContext context) => Container(
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: ring ? 4 : 2.5),
          boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 4, offset: Offset(0, 1))],
        ),
        alignment: Alignment.center,
        child: icon != null
            ? Icon(icon, color: Colors.white, size: 18)
            : Text(label ?? '', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 12)),
      );
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value, this.emphasis = false});
  final String label, value;
  final bool emphasis;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Expanded(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: emphasis ? 20 : 16, fontWeight: FontWeight.w700, color: emphasis ? cs.primary : null)),
        Text(label, style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
      ]),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.text, required this.color, required this.icon});
  final String text;
  final Color color;
  final IconData icon;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(color: color.withValues(alpha: .1), borderRadius: BorderRadius.circular(20)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 12, color: color),
          const SizedBox(width: 4),
          Text(text, style: TextStyle(fontSize: 12, color: color, fontWeight: FontWeight.w600)),
        ]),
      );
}

String _hm(DateTime t) => DateFormat('hh:mm a').format(t);

void _copyCoords(BuildContext context, double lat, double lng) {
  Clipboard.setData(ClipboardData(text: '${lat.toStringAsFixed(6)}, ${lng.toStringAsFixed(6)}'));
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(const SnackBar(content: Text('Coordinates copied'), duration: Duration(seconds: 1)));
}

class _TimelineTile extends StatelessWidget {
  const _TimelineTile({required this.item, required this.first, required this.last, required this.vehicle, required this.onTap});
  final TimelineItem item;
  final bool first, last;
  final String? vehicle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final tt = Theme.of(context).textTheme;
    final muted = TextStyle(color: cs.onSurfaceVariant, fontSize: 13);
    late final Color color;
    late final IconData icon;
    late final String title;
    late final String sub;
    var travel = false;
    switch (item.kind) {
      case TimelineKind.punchIn:
        color = const Color(0xFF2E7D32);
        icon = Icons.login_rounded;
        title = 'Punch in';
        sub = _hm(item.t);
      case TimelineKind.punchOut:
        color = const Color(0xFFC62828);
        icon = Icons.logout_rounded;
        title = item.auto ? 'Punch out (automatic)' : 'Punch out';
        sub = _hm(item.t);
      case TimelineKind.onDuty:
        color = cs.primary;
        icon = Icons.my_location;
        title = 'On duty now';
        sub = 'Last location ${_hm(item.t)}';
      case TimelineKind.stop:
        color = const Color(0xFF6A1B9A);
        icon = Icons.place_rounded;
        title = 'Stop ${item.stop!.no} · ${fmtDuration(item.stop!.duration)}';
        sub = '${_hm(item.t)} – ${_hm(item.tEnd!)}';
      case TimelineKind.travel:
        travel = true;
        color = cs.outline;
        icon = _vehicleIcon(vehicle);
        title = 'Travelled ${fmtKm(item.km ?? 0)} km';
        sub = '${_hm(item.t)} – ${_hm(item.tEnd!)} · ${fmtDuration(item.tEnd!.difference(item.t))}';
      case TimelineKind.event:
        color = const Color(0xFFE65100);
        icon = Icons.warning_amber_rounded;
        title = item.event!.label;
        sub = _hm(item.t);
    }
    final hasPlace = item.lat != null && item.lng != null;
    return InkWell(
      onTap: hasPlace ? onTap : null,
      child: IntrinsicHeight(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SizedBox(
            width: 56,
            child: Stack(alignment: Alignment.topCenter, children: [
              Positioned(
                top: first ? 22 : 0,
                bottom: last ? null : 0,
                height: last ? 22 : null,
                child: Container(width: 2, color: cs.outlineVariant),
              ),
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Container(
                  width: travel ? 28 : 30,
                  height: travel ? 28 : 30,
                  decoration: BoxDecoration(
                    color: travel ? cs.surface : color,
                    shape: BoxShape.circle,
                    border: travel ? Border.all(color: cs.outlineVariant, width: 2) : null,
                  ),
                  child: Icon(icon, size: 16, color: travel ? cs.onSurfaceVariant : Colors.white),
                ),
              ),
            ]),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(0, 10, 16, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text(title,
                        style: tt.titleSmall?.copyWith(fontWeight: travel ? FontWeight.w500 : FontWeight.w700, color: travel ? cs.onSurfaceVariant : null)),
                  ),
                  if (item.fake) const _Chip(text: 'Fake GPS', color: Color(0xFFC62828), icon: Icons.gpp_bad),
                ]),
                Padding(padding: const EdgeInsets.only(top: 2), child: Text(sub, style: muted)),
                if (hasPlace) ...[
                  const SizedBox(height: 4),
                  AddressText(item.lat!, item.lng!, style: tt.bodyMedium),
                  GestureDetector(
                    onLongPress: () => _copyCoords(context, item.lat!, item.lng!),
                    child: Text('${item.lat!.toStringAsFixed(6)}, ${item.lng!.toStringAsFixed(6)}', style: muted.copyWith(fontSize: 12)),
                  ),
                ],
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}

class _PointTile extends StatelessWidget {
  const _PointTile({required this.point, required this.onTap});
  final RoutePoint point;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final p = point;
    final color = switch (p.src) {
      'punch' => p.isPunchOut ? const Color(0xFFC62828) : const Color(0xFF2E7D32),
      'turn' => const Color(0xFF00838F),
      'still' => const Color(0xFF757575),
      _ => cs.primary,
    };
    final muted = TextStyle(color: cs.onSurfaceVariant, fontSize: 12);
    final details = [
      if (p.acc != null) '±${p.acc!.round()} m',
      if (p.spd != null && p.spd! > 0.5) '${(p.spd! * 3.6).round()} km/h',
      if (p.bat != null) 'battery ${p.bat}%',
    ].join(' · ');
    return InkWell(
      onTap: onTap,
      onLongPress: () => _copyCoords(context, p.lat, p.lng),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            width: 34,
            height: 34,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: p.used ? color : Colors.transparent,
              border: Border.all(color: p.used ? color : (p.mock ? const Color(0xFFC62828) : cs.outline), width: 2),
            ),
            child: Text('${p.no}',
                style: TextStyle(fontSize: p.no > 999 ? 10 : 12, fontWeight: FontWeight.bold, color: p.used ? Colors.white : cs.onSurfaceVariant)),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Text(DateFormat('hh:mm:ss a').format(p.t), style: const TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(width: 8),
                Text(p.kindLabel, style: TextStyle(color: color, fontWeight: FontWeight.w600, fontSize: 13)),
                const Spacer(),
                if (!p.used && p.whyLabel != null)
                  _Chip(
                    text: p.whyLabel!,
                    color: p.why == 'not_moved' ? cs.outline : (p.mock ? const Color(0xFFC62828) : const Color(0xFFE65100)),
                    icon: p.why == 'not_moved' ? Icons.pause : Icons.block,
                  ),
              ]),
              const SizedBox(height: 2),
              AddressText(p.lat, p.lng, style: const TextStyle(fontSize: 14)),
              const SizedBox(height: 2),
              Text('${p.lat.toStringAsFixed(6)}, ${p.lng.toStringAsFixed(6)}${details.isEmpty ? '' : '  ·  $details'}', style: muted),
            ]),
          ),
        ]),
      ),
    );
  }
}
