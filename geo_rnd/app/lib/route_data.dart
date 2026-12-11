import 'dart:math' as math;

/// One saved location of a duty day, as returned by the server (geo_day_route).
class RoutePoint {
  RoutePoint({
    required this.no,
    required this.t,
    required this.lat,
    required this.lng,
    required this.src,
    required this.used,
    this.acc,
    this.spd,
    this.bat,
    this.mock = false,
    this.why,
    this.punch,
  });

  /// 1-based number in the day's list
  final int no;
  final DateTime t;
  final double lat, lng;
  final double? acc, spd;
  final int? bat;
  final bool mock;

  /// track (every 100 m) | turn (corner) | still (10-min "still here") | punch
  final String src;

  /// counted in the km (the map line goes only through these)
  final bool used;

  /// why not counted: fake_gps | low_accuracy | not_moved | jump | spike
  final String? why;

  /// for src 'punch': 'in' or 'out' – matched to its own session's punch-in / punch-out time,
  /// so the 2nd session's punch in is not shown as a punch out
  final String? punch;

  bool get isPunchIn => src == 'punch' && punch != 'out';
  bool get isPunchOut => src == 'punch' && punch == 'out';

  String get kindLabel => switch (src) {
        'punch' => punch == 'out' ? 'Punch out' : 'Punch in',
        'turn' => 'Turn',
        'still' => 'Still here',
        _ => 'Moving',
      };

  String? get whyLabel => switch (why) {
        null => null,
        'not_moved' => 'not moved',
        'low_accuracy' => 'weak signal',
        'jump' => 'impossible jump',
        'spike' => 'GPS spike',
        'fake_gps' => 'fake GPS',
        _ => why,
      };

  /// a position we can trust (used for the line, or a real reading while not moving)
  bool get trusted => !mock && (used || why == 'not_moved');
}

class DayEvent {
  DayEvent(this.t, this.kind, this.detail);
  final DateTime t;
  final String kind;
  final Map<String, dynamic> detail;

  String get label => switch (kind) {
        'gps_off' => 'GPS turned off',
        'gps_on' => 'GPS turned on',
        'mock' => 'Fake GPS detected',
        'permission_lost' => 'Location permission removed',
        'reboot' => 'Phone restarted',
        'service_start' => 'Tracking started',
        'service_stop' => 'Tracking stopped',
        'fix_failed' => 'No GPS signal',
        'auto_punch_out' => 'Auto punch-out',
        'clock_wrong' => 'Phone clock was wrong (corrected)',
        'battery_saver_on' => 'Battery saver turned on',
        'battery_saver_off' => 'Battery saver turned off',
        _ => kind,
      };

  /// shown in amber: something that can make the route incomplete
  bool get isProblem => const {'gps_off', 'mock', 'permission_lost', 'reboot', 'service_stop', 'fix_failed', 'clock_wrong', 'battery_saver_on'}.contains(kind);
}

/// Stayed within [stopRadiusM] for at least [stopMinutes].
class Stop {
  Stop(this.no, this.from, this.to, this.lat, this.lng);
  final int no;
  final DateTime from, to;
  final double lat, lng;
  Duration get duration => to.difference(from);
}

enum TimelineKind { punchIn, travel, stop, event, punchOut, onDuty }

class TimelineItem {
  TimelineItem(this.kind, this.t, {this.tEnd, this.lat, this.lng, this.km, this.stop, this.event, this.auto = false, this.fake = false});
  final TimelineKind kind;
  final DateTime t;
  final DateTime? tEnd;
  final double? lat, lng;
  final double? km;
  final Stop? stop;
  final DayEvent? event;
  final bool auto, fake;
}

const stopRadiusM = 150.0;
const stopMinutes = 10;
const gapMinutes = 15;

double meters(double lat1, double lng1, double lat2, double lng2) {
  double r(double d) => d * math.pi / 180;
  final h = math.pow(math.sin(r(lat2 - lat1) / 2), 2) +
      math.cos(r(lat1)) * math.cos(r(lat2)) * math.pow(math.sin(r(lng2 - lng1) / 2), 2);
  return 2 * 6371000 * math.asin(math.min(1.0, math.sqrt(h)));
}

/// Everything the route screen shows for one person and one date.
class DayRoute {
  DayRoute._(this.sessions, this.points, this.events, this.stops, this.timeline, this.km, this.start, this.end,
      this.onDuty, this.gaps);

  /// raw attendance rows of the day
  final List<Map<String, dynamic>> sessions;
  final List<RoutePoint> points;
  final List<DayEvent> events;
  final List<Stop> stops;
  final List<TimelineItem> timeline;
  final double km;
  final DateTime? start, end;
  final bool onDuty;

  /// time ranges with no point at all for more than [gapMinutes] (tracking was not working)
  final List<(DateTime, DateTime)> gaps;

  bool get isEmpty => sessions.isEmpty;
  /// time actually on duty: each punch in → punch out added up (an open session counts until now).
  /// Not first punch in → last punch out: a day with several sessions would count the breaks too.
  Duration get duration {
    var total = Duration.zero;
    for (final a in sessions) {
      final i = DateTime.parse(a['in_at'] as String).toLocal();
      final o = a['out_at'] == null ? DateTime.now() : DateTime.parse(a['out_at'] as String).toLocal();
      if (o.isAfter(i)) total += o.difference(i);
    }
    return total;
  }
  int get usedCount => points.where((p) => p.used).length;

  /// Lines to draw, per duty session: only through counted points; split where a tracking gap
  /// falls inside a piece (those pieces are drawn dashed: the real road there is unknown).
  List<({List<RoutePoint> pts, bool gap})> lines() {
    final out = <({List<RoutePoint> pts, bool gap})>[];
    for (final s in _sessionPoints) {
      final u = s.where((p) => p.used).toList();
      var run = <RoutePoint>[];
      for (var i = 0; i < u.length; i++) {
        if (i > 0 && _gapBetween(u[i - 1].t, u[i].t)) {
          if (run.length > 1) out.add((pts: run, gap: false));
          out.add((pts: [u[i - 1], u[i]], gap: true));
          run = [u[i]];
        } else {
          run.add(u[i]);
        }
      }
      if (run.length > 1) out.add((pts: run, gap: false));
    }
    return out;
  }

  late final List<List<RoutePoint>> _sessionPoints;

  bool _gapBetween(DateTime a, DateTime b) => gaps.any((g) => !g.$1.isBefore(a) && !g.$2.isAfter(b));

  static DayRoute parse(List<dynamic> raw) {
    final sessions = <Map<String, dynamic>>[];
    final sessionPts = <List<RoutePoint>>[];
    final events = <DayEvent>[];
    var no = 0;
    for (final s in raw) {
      final m = Map<String, dynamic>.from(s as Map);
      final att = Map<String, dynamic>.from(m['attendance'] as Map);
      sessions.add(att);
      final inAt = DateTime.parse(att['in_at'] as String).toLocal();
      final outAt = att['out_at'] == null ? null : DateTime.parse(att['out_at'] as String).toLocal();
      var hadIn = false;
      final pts = <RoutePoint>[];
      for (final r in (m['points'] as List)) {
        final p = Map<String, dynamic>.from(r as Map);
        final t = DateTime.parse(p['t'] as String).toLocal();
        final src = (p['src'] as String?) ?? 'track';
        String? punch;
        if (src == 'punch') {
          // the server saves the punch points at exactly in_at / out_at; nearest one wins
          final dIn = t.difference(inAt).abs(), dOut = outAt?.difference(t).abs();
          punch = dOut != null && (dOut < dIn || (dOut == dIn && hadIn)) ? 'out' : 'in';
          if (punch == 'in') hadIn = true;
        }
        pts.add(RoutePoint(
          no: ++no,
          t: t,
          lat: (p['lat'] as num).toDouble(),
          lng: (p['lng'] as num).toDouble(),
          acc: (p['acc'] as num?)?.toDouble(),
          spd: (p['spd'] as num?)?.toDouble(),
          bat: (p['bat'] as num?)?.toInt(),
          mock: p['mock'] == true,
          src: src,
          used: p['used'] == true,
          why: p['why'] as String?,
          punch: punch,
        ));
      }
      sessionPts.add(pts);
      for (final r in (m['events'] as List)) {
        final e = Map<String, dynamic>.from(r as Map);
        events.add(DayEvent(DateTime.parse(e['t'] as String).toLocal(), e['kind'] as String,
            Map<String, dynamic>.from((e['detail'] as Map?) ?? const {})));
      }
    }
    events.sort((a, b) => a.t.compareTo(b.t));

    // gaps: > 15 min without any real point
    final gaps = <(DateTime, DateTime)>[];
    for (final pts in sessionPts) {
      final real = pts.where((p) => !p.mock).toList();
      for (var i = 1; i < real.length; i++) {
        if (real[i].t.difference(real[i - 1].t).inMinutes > gapMinutes) gaps.add((real[i - 1].t, real[i].t));
      }
    }

    // stops: stayed within 150 m for 10+ minutes (only trusted positions, so a spike can't split one)
    final stops = <Stop>[];
    for (final pts in sessionPts) {
      final p = pts.where((x) => x.trusted).toList();
      var i = 0;
      while (i < p.length) {
        var j = i;
        while (j + 1 < p.length && meters(p[i].lat, p[i].lng, p[j + 1].lat, p[j + 1].lng) < stopRadiusM) {
          j++;
        }
        if (p[j].t.difference(p[i].t).inMinutes >= stopMinutes) {
          final cl = p.sublist(i, j + 1);
          stops.add(Stop(
            stops.length + 1,
            p[i].t,
            p[j].t,
            cl.map((x) => x.lat).reduce((a, b) => a + b) / cl.length,
            cl.map((x) => x.lng).reduce((a, b) => a + b) / cl.length,
          ));
        }
        i = j + 1;
      }
    }

    var km = 0.0;
    DateTime? start, end;
    var onDuty = false;
    for (final a in sessions) {
      km += (a['km_total'] as num?)?.toDouble() ?? 0;
      final i = DateTime.parse(a['in_at'] as String).toLocal();
      if (start == null || i.isBefore(start)) start = i;
      if (a['out_at'] == null) {
        onDuty = true;
      } else {
        final o = DateTime.parse(a['out_at'] as String).toLocal();
        if (end == null || o.isAfter(end)) end = o;
      }
    }
    if (onDuty) end = null;

    final all = [for (final s in sessionPts) ...s];
    final r = DayRoute._(sessions, all, events, stops, _timeline(sessions, sessionPts, stops, events), km, start, end,
        onDuty, gaps);
    r._sessionPoints = sessionPts;
    return r;
  }

  /// The day as a story: punch in → travel → stop → travel → ... → punch out, with problem events.
  static List<TimelineItem> _timeline(List<Map<String, dynamic>> sessions, List<List<RoutePoint>> sessionPts,
      List<Stop> stops, List<DayEvent> events) {
    final items = <TimelineItem>[];
    for (var s = 0; s < sessions.length; s++) {
      final a = sessions[s];
      final pts = sessionPts[s];
      final inAt = DateTime.parse(a['in_at'] as String).toLocal();
      final outAt = a['out_at'] == null ? null : DateTime.parse(a['out_at'] as String).toLocal();
      final kmSession = (a['km_total'] as num?)?.toDouble() ?? 0;

      // straight-line metres of the counted pieces, scaled so the legs add up to the session km
      final used = pts.where((p) => p.used).toList();
      var rawM = 0.0;
      for (var i = 1; i < used.length; i++) {
        rawM += meters(used[i - 1].lat, used[i - 1].lng, used[i].lat, used[i].lng);
      }
      final scale = rawM > 0 ? kmSession / rawM : 0.0;
      double legKm(DateTime from, DateTime to) {
        var m = 0.0;
        for (var i = 1; i < used.length; i++) {
          if (!used[i].t.isAfter(from) || used[i].t.isAfter(to)) continue;
          m += meters(used[i - 1].lat, used[i - 1].lng, used[i].lat, used[i].lng);
        }
        return m * scale;
      }

      items.add(TimelineItem(TimelineKind.punchIn, inAt,
          lat: (a['in_lat'] as num?)?.toDouble(), lng: (a['in_lng'] as num?)?.toDouble(), fake: a['in_status'] == 'mock'));
      final sessionEnd = outAt ?? DateTime.now();
      final myStops = stops.where((x) => !x.from.isBefore(inAt) && !x.from.isAfter(sessionEnd)).toList();
      // cursor = where the shown travel piece starts (end of the last stop); kmFrom = where its km
      // starts (start of the last stop): small moves inside a stop (riding in/out of the 150 m
      // circle) go to the next piece, so the pieces always add up to the day's km
      // a piece too small to show carries its km into the next piece
      var cursor = inAt, kmFrom = inAt.subtract(const Duration(seconds: 1));
      var carry = 0.0;
      for (final st in myStops) {
        final k = carry + legKm(kmFrom, st.from);
        if (k >= 0.05 || st.from.difference(cursor).inMinutes >= 2) {
          items.add(TimelineItem(TimelineKind.travel, cursor, tEnd: st.from, km: k));
          carry = 0;
        } else {
          carry = k;
        }
        items.add(TimelineItem(TimelineKind.stop, st.from, tEnd: st.to, lat: st.lat, lng: st.lng, stop: st));
        cursor = st.to;
        kmFrom = st.from;
      }
      final k = carry + legKm(kmFrom, sessionEnd.add(const Duration(seconds: 1)));
      if (k > 0 || sessionEnd.difference(cursor).inMinutes >= 2) {
        items.add(TimelineItem(TimelineKind.travel, cursor, tEnd: sessionEnd, km: k));
      }
      if (outAt != null) {
        items.add(TimelineItem(TimelineKind.punchOut, outAt,
            lat: (a['out_lat'] as num?)?.toDouble(),
            lng: (a['out_lng'] as num?)?.toDouble(),
            auto: a['out_auto'] == true,
            fake: a['out_mocked'] == true));
      } else {
        final last = pts.lastWhere((p) => p.trusted, orElse: () => pts.isEmpty ? _none : pts.last);
        items.add(TimelineItem(TimelineKind.onDuty, last == _none ? DateTime.now() : last.t,
            lat: last == _none ? null : last.lat, lng: last == _none ? null : last.lng));
      }
      for (final e in events.where((e) => e.isProblem && !e.t.isBefore(inAt) && !e.t.isAfter(sessionEnd))) {
        items.add(TimelineItem(TimelineKind.event, e.t, event: e));
      }
    }
    // punch in first, punch out / on duty last within the same minute
    int rank(TimelineItem i) => switch (i.kind) {
          TimelineKind.punchIn => 0,
          TimelineKind.punchOut || TimelineKind.onDuty => 3,
          _ => 1,
        };
    items.sort((a, b) {
      final c = a.t.compareTo(b.t);
      return c != 0 ? c : rank(a).compareTo(rank(b));
    });
    return items;
  }

  static final _none = RoutePoint(no: 0, t: DateTime(2000), lat: 0, lng: 0, src: 'track', used: false);
}

String fmtDuration(Duration d) {
  if (d.inMinutes < 1) return '< 1 min';
  final h = d.inHours, m = d.inMinutes % 60;
  return h == 0 ? '$m min' : (m == 0 ? '$h h' : '$h h $m min');
}

String fmtKm(double km) => km < 10 ? km.toStringAsFixed(2) : km.toStringAsFixed(1);
