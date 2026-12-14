// Simulated rides through the phone's point filter (lib/track_filter.dart).
// Run: flutter test
import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:myteams/features/geo/track_filter.dart';

const lat0 = 22.30, lng0 = 70.80;
const mPerDegLat = 111194.93;
const stepS = int.fromEnvironment('STEP', defaultValue: 2); // the app reads every 2 s

/// a route as corner points in metres (east, north) from the start
typedef Pt = ({double e, double n});

/// Walks [route] at [speed] m/s, one reading every [everyS] s (like the phone stream), with GPS
/// noise up to [noiseM] metres. Returns the readings and the true length of the route.
(List<Fix>, double) ride(List<Pt> route,
    {double speed = 8, int? everyS, double noiseM = 4, double acc = 6, int seed = 1}) {
  everyS ??= stepS;
  final rnd = math.Random(seed);
  var length = 0.0;
  for (var i = 1; i < route.length; i++) {
    length += math.sqrt(math.pow(route[i].e - route[i - 1].e, 2) + math.pow(route[i].n - route[i - 1].n, 2));
  }
  Pt at(double u) {
    for (var i = 1; i < route.length; i++) {
      final a = route[i - 1], b = route[i];
      final l = math.sqrt(math.pow(b.e - a.e, 2) + math.pow(b.n - a.n, 2));
      if (u <= l || i == route.length - 1) {
        final t = l == 0 ? 0.0 : (u / l).clamp(0.0, 1.0);
        return (e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t);
      }
      u -= l;
    }
    return route.last;
  }

  final t0 = DateTime.utc(2026, 12, 9, 10);
  final out = <Fix>[];
  for (var s = 0.0;; s += everyS) {
    final u = math.min(s * speed, length);
    final p = at(u);
    final e = p.e + (rnd.nextDouble() * 2 - 1) * noiseM, n = p.n + (rnd.nextDouble() * 2 - 1) * noiseM;
    out.add(Fix(
      lat: lat0 + n / mPerDegLat,
      lng: lng0 + e / (mPerDegLat * math.cos(lat0 * math.pi / 180)),
      acc: acc,
      speed: speed,
      at: t0.add(Duration(seconds: s.round())),
    ));
    if (u >= length) break;
  }
  return (out, length);
}

/// Runs readings through the filter; returns saved points.
/// The last reading is the Punch Out location (the server always gets that one).
List<(Fix, String)> track(List<Fix> fixes, {int minMove = 100, int maxAcc = 50}) {
  final f = TrackFilter(minMoveM: minMove, maxAccM: maxAcc);
  final pts = [for (final x in fixes) ...f.add(x)];
  if (pts.isEmpty || !identical(pts.last.$1, fixes.last)) pts.add((fixes.last, 'punch'));
  return pts;
}

/// km the way the server adds it up: straight lines between the saved good points.
double km(List<(Fix, String)> pts, {bool withTurns = true, int maxAcc = 50}) {
  final good = pts.where((p) => p.$1.acc <= maxAcc && (withTurns || p.$2 != 'turn')).map((p) => p.$1).toList();
  var m = 0.0;
  for (var i = 1; i < good.length; i++) {
    m += distM(good[i - 1], good[i]);
  }
  return m / 1000;
}

/// zig-zag through a city grid: [blocks] blocks of [block] m, turning left/right each block
List<Pt> cityGrid(int blocks, double block) {
  final r = <Pt>[(e: 0, n: 0)];
  for (var i = 0; i < blocks; i++) {
    final last = r.last;
    r.add(i.isEven ? (e: last.e, n: last.n + block) : (e: last.e + block, n: last.n));
  }
  return r;
}

void main() {
  test('straight 5 km: exact, a point every ~100 m, no turn points', () {
    final (fixes, len) = ride([(e: 0, n: 0), (e: 0, n: 5000)]);
    final pts = track(fixes);
    final k = km(pts);
    final turns = pts.where((p) => p.$2 == 'turn').length;
    // ignore: avoid_print
    print('straight: true ${(len / 1000).toStringAsFixed(2)} km, tracked ${k.toStringAsFixed(3)} km, '
        '${pts.length} points, $turns turns');
    expect((k - len / 1000).abs() / (len / 1000), lessThan(0.01));
    expect(turns, lessThanOrEqualTo(2)); // GPS noise may rarely look like a bend
    expect(pts.length, inInclusiveRange(42, 56)); // a point each 100–110 m
  });

  test('city grid, a turn every 150 m: turn points recover the corners', () {
    final (fixes, len) = ride(cityGrid(20, 150));
    final pts = track(fixes);
    final withT = km(pts), withoutT = km(pts, withTurns: false);
    final errWith = (withT - len / 1000) / (len / 1000), errWithout = (withoutT - len / 1000) / (len / 1000);
    // ignore: avoid_print
    print('city 150 m blocks: true ${(len / 1000).toStringAsFixed(2)} km, with turns ${withT.toStringAsFixed(3)} '
        '(${(errWith * 100).toStringAsFixed(1)} %), without ${withoutT.toStringAsFixed(3)} '
        '(${(errWithout * 100).toStringAsFixed(1)} %), ${pts.length} points');
    expect(errWith.abs(), lessThan(0.03));
    expect(errWithout, lessThan(-0.05)); // what the old 100 m-only tracking lost
  });

  test('city grid with 60 m blocks (narrow lanes)', () {
    final (fixes, len) = ride(cityGrid(30, 60), speed: 5);
    final pts = track(fixes);
    final err = (km(pts) - len / 1000) / (len / 1000);
    // ignore: avoid_print
    print('lanes 60 m: true ${(len / 1000).toStringAsFixed(2)} km, tracked ${km(pts).toStringAsFixed(3)} '
        '(${(err * 100).toStringAsFixed(1)} %), ${pts.length} points');
    expect(err.abs(), lessThan(0.05));
  });

  test('curved road (half circle, radius 300 m)', () {
    final route = [for (var a = 0; a <= 180; a += 2) (e: 300 - 300 * math.cos(a * math.pi / 180), n: 300 * math.sin(a * math.pi / 180))];
    final (fixes, len) = ride(route, speed: 12);
    final err = (km(track(fixes)) - len / 1000) / (len / 1000);
    // ignore: avoid_print
    print('curve: true ${(len / 1000).toStringAsFixed(3)} km, error ${(err * 100).toStringAsFixed(1)} %');
    expect(err.abs(), lessThan(0.03));
  });

  test('U-turn: 80 m up a wrong street and back is counted', () {
    final (fixes, len) = ride([(e: 0, n: 0), (e: 0, n: 80), (e: 0, n: 0), (e: 300, n: 0)], speed: 6);
    final k = km(track(fixes));
    // ignore: avoid_print
    print('u-turn: true ${(len / 1000).toStringAsFixed(3)} km, tracked ${k.toStringAsFixed(3)} km');
    expect((k - len / 1000).abs(), lessThan(0.03));
  });

  test('sitting 1 h indoors with GPS wobble: no turn points, nothing counted', () {
    final rnd = math.Random(7);
    final t0 = DateTime.utc(2026, 12, 9, 10);
    final fixes = [
      for (var s = 0; s < 3600; s += 3)
        Fix(
          lat: lat0 + (rnd.nextDouble() * 2 - 1) * 35 / mPerDegLat,
          lng: lng0 + (rnd.nextDouble() * 2 - 1) * 35 / (mPerDegLat * math.cos(lat0 * math.pi / 180)),
          acc: 12 + rnd.nextDouble() * 25,
          speed: rnd.nextDouble() * 0.4, // standing still: GPS speed ~0
          at: t0.add(Duration(seconds: s)),
        )
    ];
    final pts = track(fixes);
    expect(pts.where((p) => p.$2 == 'turn'), isEmpty);
    // only the first point (+ the punch out, which the server ignores while sitting: < 150 m)
    expect(pts.where((p) => p.$2 == 'move').length, 1);
  });

  test('weak readings never become corners or the 100 m start', () {
    final (fixes, len) = ride(cityGrid(10, 150));
    // every 3rd reading is weak and thrown 60 m sideways
    final mixed = [
      for (var i = 0; i < fixes.length; i++)
        i % 3 == 1 && i < fixes.length - 1 // the punch out itself is a good fix
            ? Fix(lat: fixes[i].lat + 60 / mPerDegLat, lng: fixes[i].lng, acc: 80, speed: 8, at: fixes[i].at)
            : fixes[i]
    ];
    final pts = track(mixed);
    expect(pts.where((p) => p.$2 == 'turn').every((p) => p.$1.acc <= 20), isTrue);
    final err = (km(pts) - len / 1000) / (len / 1000);
    expect(err.abs(), lessThan(0.06)); // a third of the readings lost AND a corner every 150 m
  });
}
