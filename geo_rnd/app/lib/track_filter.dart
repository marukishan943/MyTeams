import 'dart:math' as math;

/// One location reading, as the tracking service received it.
class Fix {
  const Fix({
    required this.lat,
    required this.lng,
    required this.acc,
    required this.speed,
    required this.at,
    this.mock = false,
  });

  final double lat, lng;

  /// accuracy radius in metres (smaller = better)
  final double acc;

  /// GPS speed in m/s (0 when unknown)
  final double speed;

  /// when the phone received the reading (phone clock)
  final DateTime at;
  final bool mock;
}

/// Decides which readings become saved route points. Pure logic (no GPS, no storage), so it is
/// tested with simulated rides in test/track_filter_test.dart.
///
/// * every [minMoveM] metres (straight line from the last saved good point) → a 'move' point
/// * at a real corner in between → a 'turn' point, so the km line follows the road round the
///   corner instead of cutting across it (a 90° turn half-way between two 100 m points would
///   lose ~30 m)
/// * weak readings (worse than [maxAccM]) are saved at most once per [minMoveM] for the map, but
///   never become the start of the next 100 m and are never used as corners
class TrackFilter {
  TrackFilter({required this.minMoveM, required this.maxAccM});

  final int minMoveM;
  final int maxAccM;

  /// a corner must add at least this much to the distance (going via the corner instead of
  /// straight) – GPS noise on a straight road adds far less, so it never makes corners
  static const turnMinGainM = 5.0;

  /// ... lie further off the straight line than its own GPS error, and at least this far
  /// from the last saved point (and further than both readings' errors together)
  static const turnMinFromAnchorM = 15.0;

  /// only sharp readings can be corners
  static const turnMaxAccM = 20.0;

  /// only while really moving (3.6 km/h) – sitting indoors never makes corners
  static const turnMinSpeed = 1.0;

  static const _maxBuffer = 80;

  Fix? _anchor; // last saved GOOD point: distances and corners are measured from here
  Fix? _lastSaved; // last saved point of any kind
  final _since = <Fix>[]; // good readings since the anchor (corner candidates)

  Fix? get anchor => _anchor;

  /// Feed one reading; returns the points to save now, in time order, with their kind.
  List<(Fix, String)> add(Fix f) {
    final out = <(Fix, String)>[];
    if (f.acc > maxAccM) {
      final l = _lastSaved;
      if (l == null || distM(l, f) >= minMoveM) {
        out.add((f, 'move'));
        _lastSaved = f;
      }
      return out;
    }
    if (_anchor == null) {
      out.add((f, 'move'));
      _setAnchor(f);
      return out;
    }
    // corners between the anchor and this reading (up to 3: e.g. a chicane inside 100 m)
    for (var k = 0; k < 3; k++) {
      final c = _corner(f);
      if (c == null) break;
      out.add((c, 'turn'));
      final rest = _since.sublist(_since.indexOf(c) + 1);
      _setAnchor(c);
      _since.addAll(rest);
    }
    if (distM(_anchor!, f) >= minMoveM) {
      out.add((f, 'move'));
      _setAnchor(f);
    } else {
      _since.add(f);
      if (_since.length > _maxBuffer) _since.removeAt(0);
    }
    return out;
  }

  /// A point saved outside the filter (the 10-min "still here" point).
  void saved(Fix f) {
    _lastSaved = f;
    if (f.acc <= maxAccM) {
      _anchor = f;
      _since.clear();
    }
  }

  void _setAnchor(Fix f) {
    _anchor = f;
    _lastSaved = f;
    _since.clear();
  }

  /// The buffered reading farthest from the straight line anchor → [f], if it is a real corner.
  Fix? _corner(Fix f) {
    final a = _anchor!;
    if (f.acc > 25 || _since.isEmpty) return null;
    final direct = distM(a, f);
    Fix? best;
    var bestGain = turnMinGainM;
    for (final c in _since) {
      if (c.acc > turnMaxAccM) continue;
      if (math.max(c.speed, f.speed) < turnMinSpeed) continue;
      final ac = distM(a, c);
      if (ac < math.max(turnMinFromAnchorM, a.acc + c.acc)) continue;
      final gain = ac + distM(c, f) - direct;
      if (gain >= bestGain && segDistM(c, a, f) > c.acc) {
        bestGain = gain;
        best = c;
      }
    }
    return best;
  }
}

const _earthR = 6371000.0;
double _rad(double d) => d * math.pi / 180;

/// Straight-line distance in metres (haversine, same as the server's geo_dist_m).
double distM(Fix a, Fix b) {
  final dLat = _rad(b.lat - a.lat), dLng = _rad(b.lng - a.lng);
  final h = math.pow(math.sin(dLat / 2), 2) +
      math.cos(_rad(a.lat)) * math.cos(_rad(b.lat)) * math.pow(math.sin(dLng / 2), 2);
  return 2 * _earthR * math.asin(math.min(1.0, math.sqrt(h)));
}

/// Distance in metres from [p] to the line piece [a]–[b] (flat-earth, fine below a few km).
double segDistM(Fix p, Fix a, Fix b) {
  final k = math.cos(_rad(a.lat));
  double x(Fix f) => _rad(f.lng - a.lng) * k * _earthR;
  double y(Fix f) => _rad(f.lat - a.lat) * _earthR;
  final px = x(p), py = y(p), bx = x(b), by = y(b);
  final len2 = bx * bx + by * by;
  final t = len2 == 0 ? 0.0 : ((px * bx + py * by) / len2).clamp(0.0, 1.0);
  final dx = px - t * bx, dy = py - t * by;
  return math.sqrt(dx * dx + dy * dy);
}
