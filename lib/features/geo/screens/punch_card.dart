import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../address_service.dart';
import '../geo_punch.dart';
import 'health_sheet.dart';

const _green = Color(0xFF1E8E3E);
const _red = Color(0xFFC62828);
const _amber = Color(0xFFE67700);
const _grey = Color(0xFF6B7280);

/// Dashboard Punch card (design pack screen 1), under the welcome banner.
/// Before punch in: "Ready to start your day?" + green Punch In.
/// On duty: time on duty · km travelled · last location, an amber strip when a setting can stop tracking
/// (with Fix), red Punch Out, and where the day started.
class PunchCard extends StatefulWidget {
  const PunchCard({super.key, required this.punch, this.margin = const EdgeInsets.symmetric(horizontal: 16)});
  final GeoPunch punch;
  final EdgeInsets margin;

  @override
  State<PunchCard> createState() => _PunchCardState();
}

class _PunchCardState extends State<PunchCard> {
  String? _inPlace;
  String? _placeFor;
  DateTime? _lastPoint;
  String? _lastFor;

  @override
  void initState() {
    super.initState();
    widget.punch.addListener(_changed);
    _changed();
  }

  @override
  void dispose() {
    widget.punch.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    final o = widget.punch.open;
    if (o != null) {
      final id = o['id'] as String?;
      if (id != null && id != _placeFor) {
        _placeFor = id;
        _inPlace = null;
        final lat = (o['in_lat'] as num?)?.toDouble();
        final lng = (o['in_lng'] as num?)?.toDouble();
        if (lat != null && lng != null) {
          AddressService.lookup(lat, lng).then((a) {
            if (mounted && _placeFor == id) setState(() => _inPlace = shortPlace(a));
          });
        }
      }
      _loadLastPoint(id);
    }
    if (mounted) setState(() {});
  }

  /// newest saved point of the open duty (the service also reports it while the app is open)
  Future<void> _loadLastPoint(String? attendanceId) async {
    if (attendanceId == null) return;
    if (_lastFor == attendanceId && _lastPoint != null && DateTime.now().difference(_lastPoint!).inSeconds < 50) return;
    _lastFor = attendanceId;
    try {
      final r = await Supabase.instance.client
          .from('geo_points')
          .select('recorded_at')
          .eq('attendance_id', attendanceId)
          .order('recorded_at', ascending: false)
          .limit(1);
      if (r.isNotEmpty && mounted) setState(() => _lastPoint = DateTime.parse(r.first['recorded_at'] as String).toLocal());
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.punch;
    final o = p.open;
    final onDuty = o != null;
    final date = DateFormat('EEE, d MMM').format(DateTime.now());
    return AnimatedContainer(
      duration: const Duration(milliseconds: 250),
      margin: widget.margin,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: onDuty ? const Color(0xFFA5D6A7) : const Color(0xFFE5E7EB)),
        boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: 0.03), blurRadius: 10, offset: const Offset(0, 2))],
      ),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          _StatusChip(onDuty: onDuty),
          const Spacer(),
          const Icon(Icons.calendar_today_outlined, size: 14, color: _grey),
          const SizedBox(width: 5),
          Text(date, style: const TextStyle(fontSize: 12.5, color: _grey)),
        ]),
        const SizedBox(height: 12),
        if (!onDuty) ...[
          const Text('Ready to start your day?', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: Color(0xFF1F2937))),
          const SizedBox(height: 4),
          const Text('Your location is recorded only between Punch In and Punch Out.',
              style: TextStyle(fontSize: 13, color: _grey, height: 1.35)),
          const SizedBox(height: 14),
          _PunchButton(
            label: 'Punch In',
            icon: Icons.fingerprint,
            filled: true,
            color: _green,
            busy: p.busy,
            progress: p.progress,
            onTap: p.punchIn,
          ),
        ] else ...[
          _Stats(open: o, svc: p.svc, lastPoint: _lastPoint),
          if (p.problem != null) ...[
            const SizedBox(height: 12),
            _FixStrip(check: p.problem!, onFix: () => _fix(p.problem!)),
          ],
          const SizedBox(height: 12),
          _PunchButton(
            label: 'Punch Out',
            icon: Icons.logout,
            filled: false,
            color: _red,
            busy: p.busy,
            progress: p.progress,
            onTap: () => p.punchOut(context),
          ),
          const SizedBox(height: 10),
          Center(
            child: Text(
              'Punched in at ${DateFormat('hh:mm a').format(DateTime.parse(o['in_at'] as String).toLocal())}'
              '${_inPlace != null && _inPlace!.isNotEmpty ? ' · $_inPlace' : ''}',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 12, color: _grey),
            ),
          ),
        ],
        if (p.message != null) ...[
          const SizedBox(height: 10),
          Text(p.message!,
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.messageIsError ? _red : _green)),
        ],
      ]),
    );
  }

  Future<void> _fix(HealthCheck c) async {
    if (c.fix != null) {
      await c.fix!();
      await widget.punch.checkHealth();
    } else {
      if (mounted) await widget.punch.openHealth(context);
    }
  }
}

/// "Kalavad Rd, Mavdi, Rajkot 360004" -> "Kalavad Rd, Rajkot": a road and the city, no pin code
String? shortPlace(String? full) {
  if (full == null) return null;
  final parts = full.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
  if (parts.isEmpty) return null;
  final city = parts.last.replaceAll(RegExp(r'\s*\d{6}$'), '').trim();
  if (parts.length == 1) return city;
  final road = parts.length >= 4 ? parts[1] : parts[0];
  return road == city ? city : '$road, $city';
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.onDuty});
  final bool onDuty;

  @override
  Widget build(BuildContext context) {
    final color = onDuty ? _green : const Color(0xFF9CA3AF);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: onDuty ? const Color(0xFFE8F5E9) : const Color(0xFFF3F4F6),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(
          width: 10,
          height: 10,
          decoration: BoxDecoration(
            color: color,
            shape: BoxShape.circle,
            border: onDuty ? Border.all(color: const Color(0xFFA5D6A7), width: 2) : null,
          ),
        ),
        const SizedBox(width: 6),
        Text(onDuty ? 'ON DUTY' : 'NOT PUNCHED IN',
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, letterSpacing: 0.6, color: onDuty ? _green : _grey)),
      ]),
    );
  }
}

class _Stats extends StatelessWidget {
  const _Stats({required this.open, required this.svc, required this.lastPoint});
  final Map<String, dynamic> open;
  final Map<String, dynamic> svc;
  final DateTime? lastPoint;

  @override
  Widget build(BuildContext context) {
    final inAt = DateTime.parse(open['in_at'] as String).toLocal();
    final dur = DateTime.now().difference(inAt);
    final h = dur.inHours, m = dur.inMinutes % 60;
    final duty = h > 0 ? '$h h $m min' : '$m min';
    final kmRaw = svc['km'] ?? open['km_total'];
    final km = double.tryParse('${kmRaw ?? 0}') ?? 0;
    // newest of: what the service reports, what the server has, the punch in
    DateTime last = inAt;
    final svcLast = DateTime.tryParse('${svc['last_saved_at'] ?? ''}')?.toLocal();
    for (final t in [svcLast, lastPoint]) {
      if (t != null && t.isAfter(last)) last = t;
    }
    final ago = DateTime.now().difference(last);
    final stale = ago.inMinutes >= 15;
    final agoText = ago.inMinutes < 1
        ? 'just now'
        : ago.inMinutes < 60
            ? '${ago.inMinutes} min ago'
            : '${ago.inHours} h ${ago.inMinutes % 60} min ago';
    Widget cell(String value, String label, {Color? color}) => Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 16.5, fontWeight: FontWeight.w800, color: color ?? const Color(0xFF1F2937))),
            const SizedBox(height: 2),
            Text(label, style: const TextStyle(fontSize: 12, color: _grey)),
          ]),
        );
    Widget divider() => Container(width: 1, height: 34, margin: const EdgeInsets.symmetric(horizontal: 10), color: const Color(0xFFE5E7EB));
    return Row(children: [
      cell(duty, 'on duty'),
      divider(),
      cell('${km.toStringAsFixed(1)} km', 'travelled'),
      divider(),
      cell(agoText, 'last location', color: stale ? _amber : null),
    ]);
  }
}

class _FixStrip extends StatelessWidget {
  const _FixStrip({required this.check, required this.onFix});
  final HealthCheck check;
  final VoidCallback onFix;

  @override
  Widget build(BuildContext context) {
    final battery = check.title.startsWith('Battery');
    final title = battery ? 'Battery saver is on' : check.problem;
    final sub = (battery ? 'Tracking can stop. Turn it off' : check.hint.split('. ').first).replaceAll(RegExp(r'\.+$'), '');
    return Material(
      color: const Color(0xFFFFF4E5),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: onFix,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(children: [
            Icon(battery ? Icons.battery_alert : Icons.warning_amber_rounded, color: _amber, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: Color(0xFF1F2937))),
                Text('$sub.', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, color: _grey)),
              ]),
            ),
            const Text('Fix', style: TextStyle(color: _amber, fontWeight: FontWeight.w700)),
            const Icon(Icons.chevron_right, color: _amber, size: 18),
          ]),
        ),
      ),
    );
  }
}

class _PunchButton extends StatelessWidget {
  const _PunchButton({
    required this.label,
    required this.icon,
    required this.filled,
    required this.color,
    required this.busy,
    required this.progress,
    required this.onTap,
  });
  final String label;
  final IconData icon;
  final bool filled;
  final Color color;
  final bool busy;
  final String? progress;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final child = busy
        ? Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: filled ? Colors.white : color)),
            const SizedBox(width: 10),
            Flexible(child: Text(progress ?? 'Please wait…', overflow: TextOverflow.ellipsis)),
          ])
        : Row(mainAxisSize: MainAxisSize.min, children: [Icon(icon, size: 20), const SizedBox(width: 8), Text(label)]);
    final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(10));
    final text = (Theme.of(context).textTheme.labelLarge ?? const TextStyle()).copyWith(fontSize: 15.5, fontWeight: FontWeight.w700);
    return SizedBox(
      width: double.infinity,
      height: 48,
      child: filled
          ? FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: color,
                disabledBackgroundColor: color.withValues(alpha: 0.75),
                disabledForegroundColor: Colors.white,
                shape: shape,
                textStyle: text,
              ),
              onPressed: busy ? null : onTap,
              child: child,
            )
          : OutlinedButton(
              style: OutlinedButton.styleFrom(
                foregroundColor: color,
                disabledForegroundColor: color.withValues(alpha: 0.7),
                side: BorderSide(color: color, width: 1.4),
                shape: shape,
                textStyle: text,
              ),
              onPressed: busy ? null : onTap,
              child: child,
            ),
    );
  }
}
