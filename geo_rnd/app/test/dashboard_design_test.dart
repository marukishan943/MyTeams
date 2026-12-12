// Design only: the MyTeams Dashboard with the Punch card and the Geo Tracking tile, in 3 states.
// flutter test test/dashboard_design_test.dart --update-goldens  →  test/preview/dashboard_design.png
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'screens_preview_test.dart' show loadFonts;

const _blue = Color(0xFF3949AB);
const _green = Color(0xFF1B873F);
const _red = Color(0xFFD32F2F);
const _amber = Color(0xFFE07A00);
const _ink = Color(0xFF1F2333);
const _muted = Color(0xFF6B7080);

enum Duty { off, on, problem }

class Dash extends StatelessWidget {
  const Dash(this.duty, {super.key});
  final Duty duty;

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: const Color(0xFFF5F5F5),
        appBar: AppBar(
          backgroundColor: _blue,
          elevation: 0,
          leading: const Icon(Icons.menu, color: Colors.white),
          title: const Text('MY TEAMS', style: TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w700, letterSpacing: 1)),
        ),
        body: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _welcome(),
          const SizedBox(height: 12),
          PunchCard(duty),
          const SizedBox(height: 12),
          _section('CRM', const [
            (Icons.monetization_on_outlined, 'Leads', 0, false),
            (Icons.person_pin_outlined, 'Customers', 0, false),
            (Icons.attach_money_outlined, 'Sales', 0, false),
            (Icons.assignment_turned_in_outlined, 'Tasks', 3, false),
            (Icons.local_shipping_outlined, 'Dispatch', 0, false),
          ]),
          const SizedBox(height: 12),
          _section('HRM', [
            (Icons.receipt_long_outlined, 'Expenses', 0, false),
            (Icons.share_location_outlined, 'Geo Tracking', 0, duty != Duty.off),
          ]),
        ]),
      );

  Widget _welcome() => Container(
        width: double.infinity,
        margin: const EdgeInsets.fromLTRB(16, 16, 16, 0),
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          gradient: const LinearGradient(colors: [_blue, Color(0xFF5C6BC0)], begin: Alignment.topLeft, end: Alignment.bottomRight),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Welcome, Ravi Patel', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              Text('isunsoil · Sales Executive', style: TextStyle(color: Colors.white.withValues(alpha: .85), fontSize: 14)),
            ]),
          ),
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(color: Colors.white.withValues(alpha: .2), shape: BoxShape.circle),
            child: const Icon(Icons.business, color: Colors.white, size: 30),
          ),
        ]),
      );

  Widget _section(String title, List<(IconData, String, int, bool)> items) {
    final rows = [for (var i = 0; i < items.length; i += 3) items.sublist(i, i + 3 > items.length ? items.length : i + 3)];
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16),
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: .03), blurRadius: 10, offset: const Offset(0, 2))],
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFF9E9E9E), letterSpacing: .5)),
        const SizedBox(height: 16),
        for (var r = 0; r < rows.length; r++) ...[
          if (r > 0) const SizedBox(height: 18),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            for (var c = 0; c < 3; c++) Expanded(child: c < rows[r].length ? _tile(rows[r][c]) : const SizedBox.shrink()),
          ]),
        ],
      ]),
    );
  }

  Widget _tile((IconData, String, int, bool) t) {
    final (icon, label, badge, live) = t;
    return Column(children: [
      Badge(
        isLabelVisible: badge > 0,
        label: Text('$badge'),
        offset: const Offset(-4, 4),
        child: Stack(clipBehavior: Clip.none, children: [
          Container(
            width: 52,
            height: 52,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: const Color(0xFFE8EAF6), borderRadius: BorderRadius.circular(16)),
            child: Icon(icon, color: _blue, size: 26),
          ),
          // on duty: a small green "live" dot on the Geo Tracking tile
          if (live)
            Positioned(
              right: -2,
              top: -2,
              child: Container(
                width: 14,
                height: 14,
                decoration: BoxDecoration(color: _green, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2.5)),
              ),
            ),
        ]),
      ),
      const SizedBox(height: 8),
      Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500, color: Color(0xFF333333))),
    ]);
  }
}

/// The new card: one glance = am I on duty, how long, how far, is tracking OK; one button.
class PunchCard extends StatelessWidget {
  const PunchCard(this.duty, {super.key});
  final Duty duty;

  @override
  Widget build(BuildContext context) {
    final on = duty != Duty.off;
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16),
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: on ? _green.withValues(alpha: .35) : const Color(0xFFE5E7EB)),
        boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: .04), blurRadius: 12, offset: const Offset(0, 3))],
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        // status line
        Row(children: [
          _StatusPill(on: on),
          const Spacer(),
          const Icon(Icons.calendar_today_outlined, size: 14, color: _muted),
          const SizedBox(width: 5),
          const Text('Fri, 12 Dec', style: TextStyle(fontSize: 13, color: _muted, fontWeight: FontWeight.w500)),
        ]),
        const SizedBox(height: 14),
        if (!on) ...[
          const Text('Ready to start your day?', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: _ink)),
          const SizedBox(height: 4),
          const Text('Your location is recorded only between Punch In and Punch Out.',
              style: TextStyle(fontSize: 13, color: _muted, height: 1.35)),
        ] else
          IntrinsicHeight(
            child: Row(children: [
              _stat('3 h 40 min', 'on duty'),
              const VerticalDivider(width: 20, thickness: 1, color: Color(0xFFEDEEF2)),
              _stat('18.4 km', 'travelled'),
              const VerticalDivider(width: 20, thickness: 1, color: Color(0xFFEDEEF2)),
              _stat(duty == Duty.problem ? '24 min ago' : '1 min ago', 'last location', warn: duty == Duty.problem),
            ]),
          ),
        if (duty == Duty.problem) ...[
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.fromLTRB(12, 10, 10, 10),
            decoration: BoxDecoration(color: _amber.withValues(alpha: .09), borderRadius: BorderRadius.circular(10)),
            child: const Row(children: [
              Icon(Icons.battery_alert_outlined, size: 20, color: _amber),
              SizedBox(width: 10),
              Expanded(
                child: Text.rich(
                  TextSpan(children: [
                    TextSpan(text: 'Battery saver is on', style: TextStyle(fontWeight: FontWeight.w700)),
                    TextSpan(text: '\nTracking can stop. Turn it off.', style: TextStyle(color: _muted)),
                  ]),
                  style: TextStyle(fontSize: 13, color: _ink, height: 1.35),
                ),
              ),
              Text('Fix', style: TextStyle(fontWeight: FontWeight.w700, color: _amber)),
              Icon(Icons.chevron_right, size: 18, color: _amber),
            ]),
          ),
        ],
        const SizedBox(height: 16),
        SizedBox(
          width: double.infinity,
          height: 50,
          child: on
              ? OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: _red,
                    side: const BorderSide(color: _red, width: 1.4),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    textStyle: const TextStyle(fontFamily: 'Roboto', fontSize: 16, fontWeight: FontWeight.w700),
                  ),
                  onPressed: () {},
                  icon: const Icon(Icons.logout_rounded),
                  label: const Text('Punch Out'),
                )
              : FilledButton.icon(
                  style: FilledButton.styleFrom(
                    backgroundColor: _green,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    textStyle: const TextStyle(fontFamily: 'Roboto', fontSize: 16, fontWeight: FontWeight.w700),
                  ),
                  onPressed: () {},
                  icon: const Icon(Icons.fingerprint),
                  label: const Text('Punch In'),
                ),
        ),
        if (on) ...[
          const SizedBox(height: 10),
          const Center(
            child: Text('Punched in at 09:12 AM · Kalavad Rd, Rajkot', style: TextStyle(fontSize: 12, color: _muted)),
          ),
        ],
      ]),
    );
  }

  Widget _stat(String value, String label, {bool warn = false}) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(value, maxLines: 1, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: warn ? _amber : _ink)),
          const SizedBox(height: 2),
          Text(label, style: const TextStyle(fontSize: 12, color: _muted)),
        ]),
      );
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.on});
  final bool on;

  @override
  Widget build(BuildContext context) {
    final c = on ? _green : const Color(0xFF8A8F9C);
    return Container(
      padding: const EdgeInsets.fromLTRB(8, 4, 10, 4),
      decoration: BoxDecoration(color: c.withValues(alpha: .1), borderRadius: BorderRadius.circular(20)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(
            color: c,
            shape: BoxShape.circle,
            boxShadow: on ? [BoxShadow(color: c.withValues(alpha: .45), blurRadius: 0, spreadRadius: 3)] : null,
          ),
        ),
        const SizedBox(width: 8),
        Text(on ? 'ON DUTY' : 'NOT PUNCHED IN',
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, letterSpacing: .6, color: c)),
      ]),
    );
  }
}

void main() {
  setUpAll(loadFonts);

  testWidgets('dashboard design – 3 states', (tester) async {
    const w = 412.0, h = 915.0, gap = 28.0, top = 64.0;
    tester.view.physicalSize = const Size((w * 3 + gap * 4) * 2, (h + top + gap) * 2);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    Widget phone(Duty d, String caption) => Column(children: [
          SizedBox(
            width: w,
            height: top,
            child: Center(
                child: Text(caption, style: const TextStyle(fontFamily: 'Roboto', fontSize: 20, fontWeight: FontWeight.w700, color: _ink, decoration: TextDecoration.none))),
          ),
          Container(
            width: w,
            height: h,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(28),
              boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: .12), blurRadius: 24, offset: const Offset(0, 8))],
            ),
            clipBehavior: Clip.antiAlias,
            child: Dash(d),
          ),
        ]);
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: _blue), useMaterial3: true, fontFamily: 'Roboto'),
      home: ColoredBox(
        color: const Color(0xFFE9EBF2),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(gap, 0, gap, gap),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            phone(Duty.off, '1 · Before Punch In'),
            const SizedBox(width: gap),
            phone(Duty.on, '2 · On duty'),
            const SizedBox(width: gap),
            phone(Duty.problem, '3 · On duty, setting to fix'),
          ]),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    if (autoUpdateGoldenFiles) await expectLater(find.byType(MaterialApp), matchesGoldenFile('preview/dashboard_design.png'));
  });
}
