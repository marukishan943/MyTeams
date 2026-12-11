// Renders the history and route screens with a sample day, to look at the design.
// Images are written only when run with: flutter test test/screens_preview_test.dart --update-goldens
// (they land in test/preview/ which is git-ignored). Without the flag it just checks the screens
// build and lay out without errors.
import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/services.dart';

import 'package:flutter_test/flutter_test.dart';
import 'package:geo_rnd/address_service.dart';
import 'package:geo_rnd/route_data.dart';
import 'package:geo_rnd/screens/history_screen.dart';
import 'package:geo_rnd/screens/live_tracking_screen.dart';
import 'package:geo_rnd/screens/route_list_screen.dart';
import 'package:geo_rnd/screens/route_screen.dart';
import 'package:material_ui/material_ui.dart';

const lat0 = 22.3008, lng0 = 70.7681;
const mLat = 111194.93;
double dLat(double m) => m / mLat;
double dLng(double m) => m / (mLat * math.cos(lat0 * math.pi / 180));

/// A sample duty day in the shape geo_day_route returns.
List<dynamic> sampleDay(DateTime day) {
  final t0 = DateTime(day.year, day.month, day.day, 9, 5);
  final pts = <Map<String, dynamic>>[];
  var t = t0;
  var e = 0.0, n = 0.0;
  void add(String src, {bool used = true, String? why, double acc = 6, double spd = 8, bool mock = false, double de = 0, double dn = 0}) {
    pts.add({
      't': t.toUtc().toIso8601String(),
      'lat': lat0 + dLat(n + dn),
      'lng': lng0 + dLng(e + de),
      'acc': acc,
      'spd': spd,
      'bat': 92 - pts.length ~/ 4,
      'mock': mock,
      'src': src,
      'used': used,
      'why': why,
      'late_s': 40,
    });
  }

  void ride(double east, double north, {int every = 100}) {
    final len = math.sqrt(east * east + north * north);
    final steps = (len / every).ceil();
    for (var i = 1; i <= steps; i++) {
      e += east / steps;
      n += north / steps;
      t = t.add(Duration(seconds: (len / steps / 8).round()));
      add('track');
    }
  }

  void corner() => pts.last['src'] = 'turn';

  add('punch', spd: 0);
  ride(0, 600);
  corner();
  ride(900, 0);
  corner();
  ride(0, 450);
  // stop at a customer 45 min: still points, not counted
  for (var i = 0; i < 4; i++) {
    t = t.add(const Duration(minutes: 11));
    add('still', used: false, why: 'not_moved', acc: 18, spd: 0, de: 12.0 * (i % 2), dn: -8.0 * (i % 2));
  }
  ride(700, 0);
  corner();
  ride(0, -900);
  // weak reading
  t = t.add(const Duration(seconds: 20));
  add('track', used: false, why: 'low_accuracy', acc: 85, de: 60);
  ride(500, 0);
  // GPS off for 25 min (gap)
  final gpsOff = t;
  t = t.add(const Duration(minutes: 25));
  ride(0, -700, every: 700);
  corner();
  ride(-400, 0);
  // second stop 30 min
  for (var i = 0; i < 3; i++) {
    t = t.add(const Duration(minutes: 10));
    add('still', used: false, why: 'not_moved', acc: 15, spd: 0);
  }
  ride(-800, 0);
  corner();
  ride(0, 500);
  t = t.add(const Duration(minutes: 2));
  add('punch', spd: 0);

  var km = 0.0;
  final used = pts.where((p) => p['used'] == true).toList();
  for (var i = 1; i < used.length; i++) {
    km += meters(used[i - 1]['lat'] as double, used[i - 1]['lng'] as double, used[i]['lat'] as double, used[i]['lng'] as double);
  }
  final first = pts.first, last = pts.last;
  return [
    {
      'attendance': {
        'in_at': first['t'],
        'out_at': last['t'],
        'in_lat': first['lat'],
        'in_lng': first['lng'],
        'out_lat': last['lat'],
        'out_lng': last['lng'],
        'km_total': double.parse((km * 1.02 / 1000).toStringAsFixed(2)),
        'vehicle': 'Bike',
        'in_status': 'ok',
        'out_auto': false,
        'out_mocked': false,
      },
      'points': pts,
      'events': [
        {'t': gpsOff.toUtc().toIso8601String(), 'kind': 'gps_off', 'detail': {}},
        {'t': gpsOff.add(const Duration(minutes: 25)).toUtc().toIso8601String(), 'kind': 'gps_on', 'detail': {}},
      ],
    }
  ];
}

Future<void> loadFonts() async {
  final dir = '${Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter-sdk/flutter'}/bin/cache/artifacts/material_fonts';
  final roboto = FontLoader('Roboto');
  for (final f in ['Roboto-Regular', 'Roboto-Medium', 'Roboto-Bold', 'Roboto-Black', 'Roboto-Italic']) {
    final file = File('$dir/$f.ttf');
    if (file.existsSync()) roboto.addFont(Future.value(ByteData.sublistView(file.readAsBytesSync())));
  }
  await roboto.load();
  final icons = FontLoader('MaterialIcons');
  final iconFile = File('$dir/MaterialIcons-Regular.otf');
  if (iconFile.existsSync()) icons.addFont(Future.value(ByteData.sublistView(iconFile.readAsBytesSync())));
  await icons.load();
}

Widget app(Widget home) => MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF3949AB)), useMaterial3: true, fontFamily: 'Roboto'),
      home: home,
    );

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    // the map's tile cache asks for a cache folder (a phone thing): give it a temp folder
    final tmp = Directory.systemTemp.createTempSync('geo_preview').path;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('plugins.flutter.io/path_provider'), (_) async => tmp);
    await loadFonts();
  });

  setUp(() {
    // map tiles can't load in tests: ignore those image errors
    final orig = FlutterError.onError;
    FlutterError.onError = (d) {
      final txt = d.toString();
      if (d.library == 'image resource service' || txt.contains('tile') || txt.contains('MissingPluginException')) return;
      orig?.call(d);
    };
  });

  final addresses = [
    'Supad Complex, 150 Feet Ring Rd, Kidwai Nagar, Rajkot 360005',
    'Race Course Ring Rd, Sadar, Rajkot 360001',
    'Kalavad Rd, Mavdi, Rajkot 360004',
    'Yagnik Rd, Jagnath Plot, Rajkot 360001',
    'University Rd, Panchayat Nagar, Rajkot 360005',
  ];

  void seedAddresses(List<dynamic> day) {
    var i = 0;
    final s = Map<String, dynamic>.from(day.first as Map);
    final a = s['attendance'] as Map;
    AddressService.seed(a['in_lat'] as double, a['in_lng'] as double, addresses[0]);
    if (a['out_lat'] != null) AddressService.seed(a['out_lat'] as double, a['out_lng'] as double, addresses[4]);
    for (final p in s['points'] as List) {
      AddressService.seed(p['lat'] as double, p['lng'] as double, addresses[(i++ ~/ 6) % addresses.length]);
    }
    for (final st in DayRoute.parse(day).stops) {
      AddressService.seed(st.lat, st.lng, addresses[1 + st.no % 3]);
    }
  }

  Future<void> phone(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 2.625;
    addTearDown(tester.view.reset);
  }

  test('day logic: stops, gap, travel adds up to the km', () {
    final r = DayRoute.parse(sampleDay(DateTime(2026, 12, 9)));
    expect(r.stops.length, 2);
    expect(r.stops.first.duration.inMinutes, greaterThanOrEqualTo(40));
    expect(r.gaps.length, 1);
    final legs = r.timeline.where((t) => t.kind == TimelineKind.travel).fold<double>(0, (s, t) => s + t.km!);
    expect((legs - r.km).abs(), lessThan(0.02), reason: 'travel pieces must add up to the day km');
    expect(r.timeline.first.kind, TimelineKind.punchIn);
    expect(r.timeline.last.kind, TimelineKind.punchOut);
    expect(r.lines().where((l) => l.gap).length, 1, reason: 'the GPS-off piece is drawn dashed');
  });

  test('on duty time adds up sessions, breaks are not counted', () {
    String t(int h, int m) => DateTime(2026, 12, 10, h, m).toUtc().toIso8601String();
    Map<String, dynamic> session(String inAt, String outAt) => {
          'attendance': {'in_at': inAt, 'out_at': outAt, 'km_total': 1.0, 'in_status': 'ok', 'out_auto': false, 'out_mocked': false},
          'points': const [],
          'events': const [],
        };
    final r = DayRoute.parse([
      session(t(8, 2), t(8, 35)), // 33 min
      session(t(8, 36), t(8, 40)), // 4 min
      session(t(22, 33), t(22, 34)), // 1 min
    ]);
    expect(r.duration.inMinutes, 38, reason: 'not 08:02 → 22:34 (14 h 32 min)');
  });

  test('2nd session of the day: its punch in is a punch in, not a punch out', () {
    String t(int h, int m) => DateTime(2026, 12, 10, h, m).toUtc().toIso8601String();
    Map<String, dynamic> pt(String at, String src) => {'t': at, 'lat': lat0, 'lng': lng0, 'src': src, 'used': true};
    Map<String, dynamic> session(String inAt, String? outAt) => {
          'attendance': {'in_at': inAt, 'out_at': outAt, 'km_total': 1.0, 'in_status': 'ok', 'out_auto': false, 'out_mocked': false},
          'points': [pt(inAt, 'punch'), pt(t(10, 30), 'track'), if (outAt != null) pt(outAt, 'punch')],
          'events': const [],
        };
    final r = DayRoute.parse([session(t(9, 0), t(11, 0)), session(t(14, 0), t(14, 0)), session(t(16, 0), null)]);
    final punches = r.points.where((p) => p.src == 'punch').map((p) => p.kindLabel).toList();
    // 3rd session still open: only its punch in
    expect(punches, ['Punch in', 'Punch out', 'Punch in', 'Punch out', 'Punch in']);
  });

  testWidgets('route screen – timeline', (tester) async {
    await phone(tester);
    final day = DateTime.now().subtract(const Duration(days: 1));
    final data = sampleDay(day);
    seedAddresses(data);
    await tester.pumpWidget(app(RouteScreen(userId: 'u1', date: day, name: 'Kishan Maru', loader: (_) async => data)));
    await tester.pumpAndSettle();
    if (autoUpdateGoldenFiles) await expectLater(find.byType(RouteScreen), matchesGoldenFile('preview/route_timeline.png'));
  });

  testWidgets('route screen – points, panel open', (tester) async {
    await phone(tester);
    final day = DateTime.now().subtract(const Duration(days: 1));
    final data = sampleDay(day);
    seedAddresses(data);
    await tester.pumpWidget(app(RouteScreen(userId: 'u1', date: day, loader: (_) async => data)));
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('Points ('));
    await tester.pumpAndSettle();
    await tester.drag(find.text('Distance'), const Offset(0, -700));
    await tester.pumpAndSettle();
    if (autoUpdateGoldenFiles) await expectLater(find.byType(RouteScreen), matchesGoldenFile('preview/route_points.png'));
  });

  testWidgets('route screen – timeline, panel open', (tester) async {
    await phone(tester);
    final day = DateTime.now().subtract(const Duration(days: 1));
    final data = sampleDay(day);
    seedAddresses(data);
    await tester.pumpWidget(app(RouteScreen(userId: 'u1', date: day, name: 'Kishan Maru', loader: (_) async => data)));
    await tester.pumpAndSettle();
    await tester.drag(find.text('Distance'), const Offset(0, -700));
    await tester.pumpAndSettle();
    await tester.drag(find.text('Punch in'), const Offset(0, -300));
    await tester.pumpAndSettle();
    if (autoUpdateGoldenFiles) await expectLater(find.byType(RouteScreen), matchesGoldenFile('preview/route_timeline_open.png'));
  });

  testWidgets('route list screen – every location with address', (tester) async {
    await phone(tester);
    final day = DateTime.now().subtract(const Duration(days: 1));
    final data = sampleDay(day);
    seedAddresses(data);
    await tester.pumpWidget(app(RouteListScreen(userId: 'u1', date: day, name: 'Kishan Maru', loader: (_) async => data)));
    await tester.pumpAndSettle();
    expect(find.text('Route List'), findsOneWidget);
    expect(find.text('1)'), findsOneWidget);
    expect(find.text('Punch in'), findsOneWidget);
    expect(find.textContaining('Supad Complex'), findsWidgets);
    if (autoUpdateGoldenFiles) await expectLater(find.byType(RouteListScreen), matchesGoldenFile('preview/route_list.png'));
  });

  Widget liveScreen(List<dynamic> data,
          {Future<List<dynamic>> Function(DateTime date)? byDate, Future<Map<String, dynamic>?> Function(String userId)? open}) =>
      app(LiveTrackingScreen(
        demo: (
          me: {'id': 'u1', 'full_name': 'Kishan Maru', 'role': 'admin'},
          staff: [
            {'id': 'u1', 'full_name': 'Kishan Maru', 'role': 'admin'},
            {'id': 'u2', 'full_name': 'Ravi Patel', 'role': 'staff'},
          ],
          loader: (_, d) async => byDate != null ? await byDate(d) : data,
        ),
        openLoader: open,
      ));

  testWidgets('live tracking – still on duty from yesterday (not punched out)', (tester) async {
    await phone(tester);
    final now = DateTime.now();
    final yesterday = DateTime(now.year, now.month, now.day - 1);
    final data = sampleDay(yesterday);
    final s = Map<String, dynamic>.from(data.first as Map);
    final a = Map<String, dynamic>.from(s['attendance'] as Map)
      ..['out_at'] = null
      ..['out_lat'] = null
      ..['out_lng'] = null;
    final pts = List<Map<String, dynamic>>.from(s['points'] as List)..removeLast();
    final openDay = [
      {...s, 'attendance': a, 'points': pts, 'events': const []},
    ];
    seedAddresses(openDay);
    await tester.pumpWidget(liveScreen(
      const [],
      byDate: (d) async => DateUtils.isSameDay(d, yesterday) ? openDay : const [],
      open: (_) async => {'work_date': yesterday.toIso8601String().substring(0, 10), 'in_at': a['in_at']},
    ));
    await tester.pumpAndSettle();
    // opens on yesterday, the live duty – not "Not punched in" / "Day finished"
    expect(find.textContaining('not punched out yet'), findsOneWidget);
    expect(find.textContaining('Day finished', findRichText: true), findsNothing);
    expect(find.textContaining('No update for', findRichText: true), findsOneWidget, reason: 'on duty, last point hours old');
    // today: says where the open duty is
    await tester.tap(find.byTooltip('Next day'));
    await tester.pumpAndSettle();
    expect(find.textContaining('On duty since', findRichText: true), findsOneWidget);
    expect(find.textContaining('still on duty since'), findsOneWidget);
    expect(find.textContaining('Not punched in', findRichText: true), findsNothing);
  });

  testWidgets('live tracking – day finished', (tester) async {
    await phone(tester);
    final data = sampleDay(DateTime.now());
    seedAddresses(data);
    await tester.pumpWidget(liveScreen(data));
    await tester.pumpAndSettle();
    expect(find.text('Live Tracking'), findsOneWidget);
    expect(find.text('Kishan Maru (me)'), findsOneWidget);
    expect(find.textContaining('Punched out', findRichText: true), findsOneWidget);
    expect(find.text('Distance'), findsOneWidget);
    expect(find.text('Route list'), findsOneWidget);
    expect(find.text('Check settings'), findsOneWidget);
    if (autoUpdateGoldenFiles) await expectLater(find.byType(LiveTrackingScreen), matchesGoldenFile('preview/live_tracking.png'));
  });

  testWidgets('live tracking – on duty, no recent update', (tester) async {
    await phone(tester);
    // points end long before "now" (the sample day starts 2 days ago), session still open
    final data = sampleDay(DateTime.now().subtract(const Duration(days: 2)));
    final s = Map<String, dynamic>.from(data.first as Map);
    final a = Map<String, dynamic>.from(s['attendance'] as Map)
      ..['out_at'] = null
      ..['out_lat'] = null
      ..['out_lng'] = null;
    final pts = List<Map<String, dynamic>>.from(s['points'] as List)..removeLast();
    final today = DateTime.now();
    // move the whole day onto today, 6 h back, so the last point is hours old
    final shift = DateTime(today.year, today.month, today.day).difference(DateTime(today.year, today.month, today.day - 2));
    String move(String t) => DateTime.parse(t).add(shift).subtract(const Duration(hours: 6)).toUtc().toIso8601String();
    a['in_at'] = move(a['in_at'] as String);
    for (final p in pts) {
      p['t'] = move(p['t'] as String);
    }
    final open = [
      {...s, 'attendance': a, 'points': pts, 'events': const []},
    ];
    seedAddresses(open);
    await tester.pumpWidget(liveScreen(open));
    await tester.pumpAndSettle();
    expect(find.textContaining('No update for', findRichText: true), findsOneWidget);
    if (autoUpdateGoldenFiles) await expectLater(find.byType(LiveTrackingScreen), matchesGoldenFile('preview/live_tracking_stale.png'));
  });

  testWidgets('history screen (admin)', (tester) async {
    await phone(tester);
    final now = DateTime.now();
    String d(int ago) => now.subtract(Duration(days: ago)).toIso8601String().substring(0, 10);
    DateTime at(int ago, int h, int m) => DateTime(now.year, now.month, now.day - ago, h, m);
    final rows = [
      {'work_date': d(0), 'in_at': at(0, 9, 2).toUtc().toIso8601String(), 'out_at': null, 'km_total': 18.4, 'vehicle': 'Bike', 'in_status': 'ok', 'out_auto': false, 'out_mocked': false},
      {'work_date': d(1), 'in_at': at(1, 9, 5).toUtc().toIso8601String(), 'out_at': at(1, 18, 40).toUtc().toIso8601String(), 'km_total': 42.6, 'vehicle': 'Bike', 'in_status': 'ok', 'out_auto': false, 'out_mocked': false},
      {'work_date': d(2), 'in_at': at(2, 9, 30).toUtc().toIso8601String(), 'out_at': at(2, 21, 0).toUtc().toIso8601String(), 'km_total': 31.2, 'vehicle': 'Car', 'in_status': 'ok', 'out_auto': true, 'out_mocked': false},
      {'work_date': d(3), 'in_at': at(3, 10, 1).toUtc().toIso8601String(), 'out_at': at(3, 17, 15).toUtc().toIso8601String(), 'km_total': 8.75, 'vehicle': 'Bike', 'in_status': 'mock', 'out_auto': false, 'out_mocked': false},
      {'work_date': d(5), 'in_at': at(5, 8, 55).toUtc().toIso8601String(), 'out_at': at(5, 19, 2).toUtc().toIso8601String(), 'km_total': 56.1, 'vehicle': 'Bike', 'in_status': 'ok', 'out_auto': false, 'out_mocked': false},
    ];
    await tester.pumpWidget(app(HistoryScreen(
      demo: (
        me: {'id': 'u1', 'full_name': 'Kishan Maru', 'role': 'admin'},
        staff: [
          {'id': 'u1', 'full_name': 'Kishan Maru', 'role': 'admin'},
          {'id': 'u2', 'full_name': 'Ravi Patel', 'role': 'staff'},
        ],
        rows: rows,
      ),
    )));
    await tester.pumpAndSettle();
    if (autoUpdateGoldenFiles) await expectLater(find.byType(HistoryScreen), matchesGoldenFile('preview/history.png'));
  });
}
