// The dashboard Punch card in its three states (design pack screen 1). Images are written only with
// --update-goldens (into test/geo/preview/, git-ignored); without it the card just has to lay out cleanly.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:myteams/features/geo/address_service.dart';
import 'package:myteams/features/geo/geo_punch.dart';
import 'package:myteams/features/geo/geo_status.dart';
import 'package:myteams/features/geo/screens/health_sheet.dart';
import 'package:myteams/features/geo/screens/punch_card.dart';

Future<void> loadFonts() async {
  final dir = '${Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter-sdk/flutter'}/bin/cache/artifacts/material_fonts';
  final roboto = FontLoader('Roboto');
  for (final f in ['Roboto-Regular', 'Roboto-Medium', 'Roboto-Bold', 'Roboto-Black']) {
    final file = File('$dir/$f.ttf');
    if (file.existsSync()) roboto.addFont(Future.value(ByteData.sublistView(file.readAsBytesSync())));
  }
  await roboto.load();
  final icons = FontLoader('MaterialIcons');
  final iconFile = File('$dir/MaterialIcons-Regular.otf');
  if (iconFile.existsSync()) icons.addFont(Future.value(ByteData.sublistView(iconFile.readAsBytesSync())));
  await icons.load();
}

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    await loadFonts();
  });

  setUp(() {
    final orig = FlutterError.onError;
    FlutterError.onError = (d) {
      if (d.toString().contains('MissingPluginException')) return;
      orig?.call(d);
    };
  });

  Future<void> shot(WidgetTester tester, String name) async {
    tester.view.physicalSize = const Size(1080, 1000);
    tester.view.devicePixelRatio = 2.625;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF3949AB)), useMaterial3: true, fontFamily: 'Roboto'),
      home: Scaffold(
        backgroundColor: const Color(0xFFF5F5F5),
        body: Padding(padding: const EdgeInsets.only(top: 16), child: Align(alignment: Alignment.topCenter, child: PunchCard(punch: GeoPunch.instance))),
      ),
    ));
    await tester.pump(const Duration(milliseconds: 400));
    expect(tester.takeException(), isNull);
    if (autoUpdateGoldenFiles) await expectLater(find.byType(PunchCard), matchesGoldenFile('preview/$name.png'));
  }

  final p = GeoPunch.instance;
  final inAt = DateTime.now().subtract(const Duration(hours: 3, minutes: 40));
  final open = {
    'id': 'a1',
    'in_at': inAt.toUtc().toIso8601String(),
    'in_lat': 22.3105,
    'in_lng': 70.7771,
    'km_total': 18.4,
  };

  testWidgets('punch card – before punch in', (tester) async {
    p.status = const GeoStatus({'enabled': true, 'can_track': true});
    p.open = null;
    p.health = [];
    p.message = null;
    await shot(tester, 'punch_before');
    expect(find.text('Ready to start your day?'), findsOneWidget);
    expect(find.text('Punch In'), findsOneWidget);
    expect(find.textContaining('Bike'), findsNothing);
  });

  testWidgets('punch card – on duty', (tester) async {
    AddressService.seed(22.3105, 70.7771, 'Kalavad Rd, Mavdi, Rajkot 360004');
    p.status = const GeoStatus({'enabled': true, 'can_track': true});
    p.open = open;
    p.svc = {'km': '18.4', 'last_saved_at': DateTime.now().subtract(const Duration(minutes: 1)).toUtc().toIso8601String()};
    p.health = [HealthCheck('ok', true, problem: '', hint: '')];
    await shot(tester, 'punch_on_duty');
    expect(find.text('ON DUTY'), findsOneWidget);
    expect(find.text('18.4 km'), findsOneWidget);
    expect(find.text('Punch Out'), findsOneWidget);
  });

  testWidgets('punch card – on duty, setting to fix', (tester) async {
    p.status = const GeoStatus({'enabled': true, 'can_track': true});
    p.open = open;
    p.svc = {'km': '18.4', 'last_saved_at': DateTime.now().subtract(const Duration(minutes: 24)).toUtc().toIso8601String()};
    p.health = [
      HealthCheck('Battery saving off for this app', false, problem: 'Battery saving can stop tracking', hint: 'Otherwise …'),
    ];
    await shot(tester, 'punch_fix');
    expect(find.text('Battery saver is on'), findsOneWidget);
    expect(find.text('24 min ago'), findsOneWidget);
  });

  test('short place: road and city, no pin code', () {
    expect(shortPlace('Kalavad Rd, Mavdi, Rajkot 360004'), 'Kalavad Rd, Rajkot');
    expect(shortPlace('Supad Complex, 150 Feet Ring Rd, Kidwai Nagar, Rajkot 360005'), '150 Feet Ring Rd, Rajkot');
  });
}
