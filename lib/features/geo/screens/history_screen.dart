import 'package:intl/intl.dart';
import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../geo_status.dart';
import '../route_data.dart';
import 'route_list_screen.dart';

/// Last 30 days of duty for one person. Staff see their own; the admin can pick anyone.
/// Tap a day to open its route list (every location with address and time; map button for the map).
class HistoryScreen extends StatefulWidget {
  const HistoryScreen({super.key, this.demo});

  /// for screenshots/tests only: (me, staff, attendance rows) instead of calling Supabase
  @visibleForTesting
  final ({Map<String, dynamic> me, List<Map<String, dynamic>> staff, List<Map<String, dynamic>> rows})? demo;

  @override
  State<HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends State<HistoryScreen> {
  SupabaseClient get _db => Supabase.instance.client;
  String get _myId => widget.demo?.me['id'] as String? ?? GeoStatus.last?.myId ?? '';
  static const _days = 30;

  bool _isAdmin = false;
  List<Map<String, dynamic>> _staff = [];
  late String _userId = _myId;
  String _userName = 'Me';
  List<Map<String, dynamic>> _rows = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _init();
  }

  Future<void> _init() async {
    final demo = widget.demo;
    if (demo != null) {
      _isAdmin = '${demo.me['role']}'.toLowerCase() == 'admin';
      _userName = demo.me['full_name'] as String;
      _staff = demo.staff;
      setState(() {
        _rows = demo.rows;
        _loading = false;
      });
      return;
    }
    try {
      // Admin / Location Tracking right: may pick anyone they are allowed to see (database decides who)
      final st = GeoStatus.last ?? await GeoStatus.load();
      _userId = st.myId;
      _isAdmin = st.canViewTeam;
      _userName = st.myName.isEmpty ? 'Me' : st.myName;
      if (_isAdmin) {
        _staff = List<Map<String, dynamic>>.from((await _db.rpc('geo_staff_list')) as List);
      }
    } catch (_) {
      // still show own history
    }
    await _load();
  }

  Future<void> _load() async {
    if (widget.demo != null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final since = DateFormat('yyyy-MM-dd').format(DateTime.now().subtract(const Duration(days: _days)));
      final rows = await _db
          .from('geo_attendance')
          .select('id, work_date, in_at, out_at, out_auto, km_total, in_status, out_mocked')
          .eq('staff_id', _userId)
          .gte('work_date', since)
          .order('in_at', ascending: false);
      final list = List<Map<String, dynamic>>.from(rows);
      // fake GPS during duty is only an alert (the fake locations are not recorded)
      final ids = list.map((r) => r['id'] as String).toList();
      if (ids.isNotEmpty) {
        try {
          final ev = await _db.from('geo_events').select('attendance_id').eq('kind', 'mock').inFilter('attendance_id', ids);
          final fake = {for (final e in ev) e['attendance_id'] as String};
          for (final r in list) {
            r['fake_gps'] = fake.contains(r['id']);
          }
        } catch (_) {}
      }
      if (mounted) setState(() => _rows = list);
    } catch (e) {
      if (mounted) setState(() => _error = 'Could not load history.\n$e');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickStaff() async {
    final picked = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => StaffPicker(staff: _staff, selectedId: _userId),
    );
    if (picked != null) {
      _userId = picked['id'] as String;
      _userName = (picked['full_name'] as String?) ?? '–';
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final totalKm = _rows.fold<double>(0, (s, r) => s + ((r['km_total'] as num?)?.toDouble() ?? 0));
    final days = _rows.map((r) => r['work_date']).toSet().length;
    final isMe = _userId == _myId;
    return Scaffold(
      appBar: AppBar(title: const Text('Tracking history')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
          children: [
            if (_isAdmin) ...[
              Card(
                margin: EdgeInsets.zero,
                elevation: 0,
                color: cs.surfaceContainerHigh,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                clipBehavior: Clip.antiAlias,
                child: ListTile(
                  leading: CircleAvatar(child: Text(initials(_userName))),
                  title: Text(isMe ? '$_userName (me)' : _userName, style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: const Text('Tap to see another person'),
                  trailing: const Icon(Icons.unfold_more),
                  onTap: _pickStaff,
                ),
              ),
              const SizedBox(height: 12),
            ],
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(color: cs.primaryContainer, borderRadius: BorderRadius.circular(16)),
              child: Row(children: [
                _Summary(value: '$days', label: 'days on duty', color: cs.onPrimaryContainer),
                _Summary(value: fmtKm(totalKm), label: 'km travelled', color: cs.onPrimaryContainer),
                _Summary(value: days == 0 ? '0' : fmtKm(totalKm / days), label: 'km per day', color: cs.onPrimaryContainer),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 16, 4, 8),
              child: Text('Last $_days days', style: Theme.of(context).textTheme.titleSmall?.copyWith(color: cs.onSurfaceVariant)),
            ),
            if (_loading && _rows.isEmpty)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
            else if (_error != null)
              Padding(padding: const EdgeInsets.all(24), child: Text(_error!, textAlign: TextAlign.center))
            else if (_rows.isEmpty)
              Padding(
                padding: const EdgeInsets.all(32),
                child: Column(children: [
                  Icon(Icons.event_busy_outlined, size: 40, color: cs.onSurfaceVariant),
                  const SizedBox(height: 8),
                  Text('No duty in the last $_days days', style: TextStyle(color: cs.onSurfaceVariant)),
                ]),
              )
            else
              for (final r in _rows)
                _DayCard(
                  row: r,
                  onTap: () => Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => RouteListScreen(
                        userId: _userId,
                        date: DateTime.parse(r['work_date'] as String),
                        name: isMe ? null : _userName,
                      ),
                    ),
                  ),
                ),
          ],
        ),
      ),
    );
  }
}

String initials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  return (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
}

class _Summary extends StatelessWidget {
  const _Summary({required this.value, required this.label, required this.color});
  final String value, label;
  final Color color;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(children: [
          Text(value, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: color)),
          Text(label, style: TextStyle(fontSize: 12, color: color.withValues(alpha: .8))),
        ]),
      );
}

class _DayCard extends StatelessWidget {
  const _DayCard({required this.row, required this.onTap});
  final Map<String, dynamic> row;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final date = DateTime.parse(row['work_date'] as String);
    final inAt = DateTime.parse(row['in_at'] as String).toLocal();
    final outAt = row['out_at'] == null ? null : DateTime.parse(row['out_at'] as String).toLocal();
    final km = (row['km_total'] as num?)?.toDouble() ?? 0;
    final t = DateFormat('hh:mm a');
    final onDuty = outAt == null;
    final flags = <(String, Color)>[
      if (onDuty) ('On duty', const Color(0xFF2E7D32)),
      if (row['out_auto'] == true) ('Auto punch-out', const Color(0xFFE65100)),
      if (row['in_status'] == 'mock' || row['out_mocked'] == true || row['fake_gps'] == true) ('Fake GPS', const Color(0xFFC62828)),
    ];
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      elevation: 0,
      color: cs.surfaceContainerLow,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: cs.outlineVariant.withValues(alpha: .6)),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(children: [
            Container(
              width: 56,
              padding: const EdgeInsets.symmetric(vertical: 8),
              decoration: BoxDecoration(color: cs.secondaryContainer, borderRadius: BorderRadius.circular(12)),
              child: Column(children: [
                Text(DateFormat('EEE').format(date).toUpperCase(),
                    style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: cs.onSecondaryContainer)),
                Text('${date.day}', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: cs.onSecondaryContainer)),
                Text(DateFormat('MMM').format(date), style: TextStyle(fontSize: 11, color: cs.onSecondaryContainer)),
              ]),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Text(t.format(inAt), style: const TextStyle(fontWeight: FontWeight.w700)),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    child: Icon(Icons.arrow_forward, size: 14, color: cs.onSurfaceVariant),
                  ),
                  Text(outAt == null ? 'now' : t.format(outAt),
                      style: TextStyle(fontWeight: FontWeight.w700, color: outAt == null ? const Color(0xFF2E7D32) : null)),
                ]),
                const SizedBox(height: 2),
                Text(
                  fmtDuration((outAt ?? DateTime.now()).difference(inAt)),
                  style: TextStyle(color: cs.onSurfaceVariant, fontSize: 13),
                ),
                if (flags.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Wrap(spacing: 6, runSpacing: 4, children: [
                    for (final (text, color) in flags)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                        decoration: BoxDecoration(color: color.withValues(alpha: .1), borderRadius: BorderRadius.circular(20)),
                        child: Text(text, style: TextStyle(fontSize: 11, color: color, fontWeight: FontWeight.w600)),
                      ),
                  ]),
                ],
              ]),
            ),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text(fmtKm(km), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: cs.primary)),
              Text('km', style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
            ]),
            const SizedBox(width: 4),
            Icon(Icons.chevron_right, color: cs.onSurfaceVariant),
          ]),
        ),
      ),
    );
  }
}

class StaffPicker extends StatefulWidget {
  const StaffPicker({super.key, required this.staff, required this.selectedId});
  final List<Map<String, dynamic>> staff;
  final String selectedId;

  @override
  State<StaffPicker> createState() => StaffPickerState();
}

class StaffPickerState extends State<StaffPicker> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final list = widget.staff
        .where((s) => ((s['full_name'] as String?) ?? '').toLowerCase().contains(_q.toLowerCase()))
        .toList();
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.7,
      child: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: TextField(
            autofocus: false,
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.search),
              hintText: 'Search staff',
              border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(28))),
              isDense: true,
            ),
            onChanged: (v) => setState(() => _q = v),
          ),
        ),
        Expanded(
          child: ListView.builder(
            itemCount: list.length,
            itemBuilder: (_, i) {
              final s = list[i];
              final name = (s['full_name'] as String?) ?? '–';
              return ListTile(
                leading: CircleAvatar(child: Text(initials(name))),
                title: Text(name),
                subtitle: Text((s['role'] as String?) ?? 'Staff'),
                trailing: s['id'] == widget.selectedId ? const Icon(Icons.check_circle, color: Color(0xFF2E7D32)) : null,
                onTap: () => Navigator.pop(context, s),
              );
            },
          ),
        ),
      ]),
    );
  }
}
