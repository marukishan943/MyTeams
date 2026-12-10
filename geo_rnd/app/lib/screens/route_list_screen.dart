import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../address_service.dart';
import '../route_data.dart';
import 'route_screen.dart';

/// One person's day as a plain list of every saved location with its address, coordinates and
/// time (punch in first, punch out last). Opened from Tracking history; the map button opens the
/// map view of the same day.
class RouteListScreen extends StatefulWidget {
  const RouteListScreen({super.key, required this.userId, required this.date, this.name, this.loader});

  final String userId;
  final DateTime date;

  /// shown under the title (null = your own route)
  final String? name;

  /// for screenshots/tests only: returns geo_day_route data instead of calling Supabase
  @visibleForTesting
  final Future<List<dynamic>> Function(DateTime date)? loader;

  @override
  State<RouteListScreen> createState() => _RouteListScreenState();
}

class _RouteListScreenState extends State<RouteListScreen> {
  SupabaseClient get _db => Supabase.instance.client;
  DayRoute? _route;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = widget.loader != null
          ? await widget.loader!(widget.date)
          : await _db.rpc('geo_day_route', params: {
              'p_user': widget.userId,
              'p_date': DateFormat('yyyy-MM-dd').format(widget.date),
            });
      final r = DayRoute.parse(res as List);
      if (mounted) setState(() => _route = r);
    } catch (e) {
      if (mounted) setState(() => _error = 'Could not load the route.\n$e');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _openMap() => Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => RouteScreen(userId: widget.userId, date: widget.date, name: widget.name, loader: widget.loader)),
      );

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final r = _route;
    final sub = [if (widget.name != null) widget.name!, DateFormat('EEE, d MMM yyyy').format(widget.date)].join(' · ');
    return Scaffold(
      backgroundColor: cs.surfaceContainerLow,
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Route List'),
          Text(sub, style: TextStyle(fontSize: 13, color: cs.onSurfaceVariant)),
        ]),
        actions: [
          IconButton(tooltip: 'Show on map', icon: const Icon(Icons.map_outlined), onPressed: _openMap),
          IconButton(tooltip: 'Refresh', icon: const Icon(Icons.refresh), onPressed: _load),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: Builder(builder: (context) {
          if (_loading && r == null) return const Center(child: CircularProgressIndicator());
          if (_error != null) {
            return ListView(children: [Padding(padding: const EdgeInsets.all(24), child: Text(_error!, textAlign: TextAlign.center))]);
          }
          if (r == null || r.isEmpty || r.points.isEmpty) {
            return ListView(children: [
              Padding(
                padding: const EdgeInsets.all(40),
                child: Column(children: [
                  Icon(Icons.wrong_location_outlined, size: 40, color: cs.onSurfaceVariant),
                  const SizedBox(height: 8),
                  Text('No locations saved on this day', style: TextStyle(color: cs.onSurfaceVariant)),
                ]),
              ),
            ]);
          }
          final pts = r.points;
          return ListView.builder(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 24),
            itemCount: pts.length + 1,
            itemBuilder: (context, i) {
              if (i == 0) return _Summary(route: r);
              final p = pts[i - 1];
              return _PointCard(
                point: p,
                index: i,
                isFirst: i == 1,
                isLast: i == pts.length && !r.onDuty,
              );
            },
          );
        }),
      ),
    );
  }
}

class _Summary extends StatelessWidget {
  const _Summary({required this.route});
  final DayRoute route;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    Widget stat(String value, String label) => Expanded(
          child: Column(children: [
            Text(value, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: cs.onPrimaryContainer)),
            Text(label, style: TextStyle(fontSize: 12, color: cs.onPrimaryContainer.withValues(alpha: .8))),
          ]),
        );
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.symmetric(vertical: 12),
      decoration: BoxDecoration(color: cs.primaryContainer, borderRadius: BorderRadius.circular(12)),
      child: Row(children: [
        stat('${fmtKm(route.km)} km', 'distance'),
        stat(fmtDuration(route.duration), route.onDuty ? 'on duty now' : 'on duty'),
        stat('${route.points.length}', 'locations'),
      ]),
    );
  }
}

class _PointCard extends StatelessWidget {
  const _PointCard({required this.point, required this.index, required this.isFirst, required this.isLast});
  final RoutePoint point;
  final int index;
  final bool isFirst, isLast;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final p = point;
    final muted = cs.onSurfaceVariant;
    final punchIn = p.src == 'punch' && isFirst;
    final punchOut = p.src == 'punch' && !isFirst;
    final (IconData icon, Color color, String? label) = switch (p.src) {
      _ when punchIn => (Icons.flag_outlined, const Color(0xFF2E7D32), 'Punch in'),
      _ when punchOut => (Icons.sports_score, const Color(0xFFC62828), 'Punch out'),
      'turn' => (Icons.turn_right, const Color(0xFF00838F), null),
      'still' => (Icons.pause_circle_outline, muted, 'Still here'),
      _ => (Icons.navigation_outlined, cs.primary, null),
    };
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      elevation: 1.5,
      color: cs.surface,
      shadowColor: Colors.black26,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SizedBox(
              width: 30,
              child: Text('$index)', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
            ),
            Icon(icon, size: 22, color: color),
            const SizedBox(width: 8),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (label != null || p.mock)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 2),
                    child: Text(
                      [?label, if (p.mock) 'Fake GPS'].join(' · '),
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: p.mock ? const Color(0xFFC62828) : color),
                    ),
                  ),
                AddressText(p.lat, p.lng, maxLines: 4, style: const TextStyle(fontSize: 15, height: 1.3)),
              ]),
            ),
          ]),
          const SizedBox(height: 6),
          Padding(
            padding: const EdgeInsets.only(left: 30),
            child: Row(children: [
              Icon(Icons.location_on_outlined, size: 20, color: muted),
              const SizedBox(width: 6),
              Text('${p.lat.toStringAsFixed(7)}, ${p.lng.toStringAsFixed(7)}', style: const TextStyle(fontSize: 14)),
            ]),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(DateFormat('hh:mm a').format(p.t), style: TextStyle(fontSize: 14, color: cs.onSurface)),
              const SizedBox(width: 6),
              Icon(Icons.schedule, size: 16, color: cs.onSurface),
            ]),
          ),
        ]),
      ),
    );
  }
}
