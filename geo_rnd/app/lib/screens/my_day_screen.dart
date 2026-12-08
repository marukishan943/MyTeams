import 'package:flutter_map/flutter_map.dart';
import 'package:intl/intl.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// Staff's own route for a day, with simple quality numbers for the R&D.
class MyDayScreen extends StatefulWidget {
  const MyDayScreen({super.key});

  @override
  State<MyDayScreen> createState() => _MyDayScreenState();
}

class _MyDayScreenState extends State<MyDayScreen> {
  final _db = Supabase.instance.client;
  DateTime _date = DateTime.now();
  List<Map<String, dynamic>> _sessions = [];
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
      final res = await _db.rpc('geo_day_route', params: {
        'p_user': _db.auth.currentUser!.id,
        'p_date': DateFormat('yyyy-MM-dd').format(_date),
      });
      setState(() => _sessions = List<Map<String, dynamic>>.from((res as List).map((e) => Map<String, dynamic>.from(e as Map))));
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final points = <LatLng>[]; // every point (for the map frame)
    final lines = <List<LatLng>>[]; // one line per duty session, ONLY through points counted in the km
    final skipped = <LatLng>[]; // weak signal / jump / spike / fake GPS – not counted
    final punches = <LatLng>[];
    var km = 0.0, kmRaw = 0.0, count = 0, used = 0, gaps = 0, mocks = 0, events = 0;
    for (final s in _sessions) {
      final a = Map<String, dynamic>.from(s['attendance'] as Map);
      km += (a['km_total'] as num?)?.toDouble() ?? 0;
      kmRaw += (a['km_raw'] as num?)?.toDouble() ?? 0;
      events += (s['events'] as List).length;
      final line = <LatLng>[];
      DateTime? prev;
      for (final raw in (s['points'] as List)) {
        final pt = Map<String, dynamic>.from(raw as Map);
        final ll = LatLng((pt['lat'] as num).toDouble(), (pt['lng'] as num).toDouble());
        points.add(ll);
        count++;
        if (pt['src'] == 'punch') punches.add(ll);
        if (pt['used'] == true) {
          line.add(ll);
          used++;
        } else if (pt['why'] != null && pt['why'] != 'not_moved') {
          skipped.add(ll);
        }
        if (pt['mock'] == true) {
          mocks++;
          continue; // fake points don't count for gaps either
        }
        final t = DateTime.parse(pt['t'] as String);
        // a "still here" point comes every 10 min, so > 15 min without any point = tracking gap
        if (prev != null && t.difference(prev).inMinutes > 15) gaps++;
        prev = t;
      }
      if (line.length > 1) lines.add(line);
    }

    return Scaffold(
      appBar: AppBar(
        title: Text('My day · ${DateFormat('d MMM').format(_date)}'),
        actions: [
          IconButton(
            icon: const Icon(Icons.calendar_month),
            onPressed: () async {
              final d = await showDatePicker(
                context: context,
                initialDate: _date,
                firstDate: DateTime.now().subtract(const Duration(days: 60)),
                lastDate: DateTime.now(),
              );
              if (d != null) {
                _date = d;
                _load();
              }
            },
          ),
          IconButton(icon: const Icon(Icons.refresh), onPressed: _load),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : Column(children: [
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Wrap(spacing: 16, runSpacing: 4, children: [
                      Text('Km: ${km.toStringAsFixed(2)}', style: const TextStyle(fontWeight: FontWeight.bold)),
                      Text('Raw km: ${kmRaw.toStringAsFixed(2)}'),
                      Text('Points: $count ($used counted)'),
                      Text('Gaps: $gaps'),
                      Text('Fake GPS: $mocks'),
                      Text('Events: $events'),
                    ]),
                  ),
                  Expanded(
                    child: points.isEmpty
                        ? const Center(child: Text('No route for this day.'))
                        : FlutterMap(
                            options: MapOptions(
                              initialCameraFit: points.length > 1
                                  ? CameraFit.bounds(bounds: LatLngBounds.fromPoints(points), padding: const EdgeInsets.all(40))
                                  : null,
                              initialCenter: points.first,
                              initialZoom: 15,
                            ),
                            children: [
                              TileLayer(
                                urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                                userAgentPackageName: 'com.myteams.geo_rnd',
                              ),
                              PolylineLayer(polylines: [
                                for (final l in lines) Polyline(points: l, strokeWidth: 4, color: const Color(0xFF3949AB)),
                              ]),
                              CircleLayer(circles: [
                                for (final p in skipped)
                                  CircleMarker(point: p, radius: 4, color: const Color(0x55EF6C00), borderColor: const Color(0xFFEF6C00), borderStrokeWidth: 1),
                              ]),
                              MarkerLayer(markers: [
                                for (final p in punches)
                                  Marker(point: p, width: 28, height: 28, child: const Icon(Icons.flag, color: Colors.green)),
                                Marker(point: points.last, width: 28, height: 28, child: const Icon(Icons.person_pin_circle, color: Colors.red)),
                              ]),
                              SimpleAttributionLayer.singleLink(text: '© OpenStreetMap contributors'),
                            ],
                          ),
                  ),
                ]),
    );
  }
}
