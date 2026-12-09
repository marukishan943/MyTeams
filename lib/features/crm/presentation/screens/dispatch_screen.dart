import '../../../../widgets/app_snack.dart';
import '../../../../widgets/motion.dart';
import '../../../../widgets/action_sheet.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../data/services/dispatch_service.dart';
import '../../domain/entities/lead_order.dart';
import '../widgets/dispatch_panel.dart';
import '../widgets/send_message_sheet.dart';
import 'sales_doc_opener.dart';

const Color _kBlue = Color(0xFF3949AB);

/// Web Dispatch window: Pending → Dispatched (→ Complete with flag `dispatch_notify`), search and date filter.
/// Tap an invoice to open it; the dispatch department / Admin add courier + tracking from here too.
class DispatchScreen extends StatefulWidget {
  const DispatchScreen({super.key});

  @override
  State<DispatchScreen> createState() => _DispatchScreenState();
}

class _DispatchScreenState extends State<DispatchScreen> {
  DispatchBoard? _board;
  String? _error;
  String _tab = 'pending';
  String _search = '';
  String _preset = 'all';

  static const _presets = {
    'all': 'All dates',
    'today': 'Today',
    'yesterday': 'Yesterday',
    'this_week': 'This Week',
    'this_month': 'This Month',
    'last_month': 'Last Month',
  };

  @override
  void initState() {
    super.initState();
    _load();
  }

  /// a load is running: thin line at the top
  bool _busy = true;

  /// whether the company sends courier details (third "Complete" tab) — a setting, kept so the tabs don't jump while loading
  static bool _lastNotify = false;

  Future<void> _load() async {
    if (mounted) setState(() => _busy = true);
    try {
      final b = await DispatchService.loadBoard();
      if (!mounted) return;
      _lastNotify = b.notify;
      setState(() {
        _board = b;
        _error = null;
        _busy = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'Could not load the dispatch list.';
        _busy = false;
      });
    }
  }

  (DateTime, DateTime)? _range() {
    final n = DateTime.now();
    final today = DateTime(n.year, n.month, n.day);
    switch (_preset) {
      case 'today':
        return (today, today);
      case 'yesterday':
        final y = today.subtract(const Duration(days: 1));
        return (y, y);
      case 'this_week':
        return (today.subtract(Duration(days: today.weekday - 1)), today);
      case 'this_month':
        return (DateTime(n.year, n.month, 1), DateTime(n.year, n.month + 1, 0));
      case 'last_month':
        return (DateTime(n.year, n.month - 1, 1), DateTime(n.year, n.month, 0));
    }
    return null;
  }

  /// the day an invoice belongs to on this tab (sent day / dispatch day / informed day)
  DateTime _dayOf(LeadOrder o) {
    final d = DispatchInfo(o.dispatch);
    final t = _tab == 'pending' ? (d.sentAt ?? o.date) : (_tab == 'complete' ? (d.notifiedAt ?? d.date ?? o.date) : (d.date ?? o.date));
    return DateTime(t.year, t.month, t.day);
  }

  List<LeadOrder> _list(DispatchBoard b) {
    var l = _tab == 'pending' ? b.pending : (_tab == 'complete' ? b.complete : b.done);
    final r = _range();
    if (r != null) l = l.where((o) => !_dayOf(o).isBefore(r.$1) && !_dayOf(o).isAfter(r.$2)).toList();
    final q = _search.trim().toLowerCase();
    if (q.isNotEmpty) {
      l = l.where((o) {
        final d = DispatchInfo(o.dispatch);
        return [DispatchService.invoiceLabel(o), b.nameOf(o), d.courier, d.trackingNo, d.invoiceNo, b.warehouseOf(o)]
            .any((s) => s.toLowerCase().contains(q));
      }).toList();
    }
    return l;
  }

  Future<void> _open(LeadOrder o) async {
    final c = _board?.contactOf(o);
    await openSalesDocument(
      context,
      o,
      restricted: DispatchService.dispatchOnly,
      contact: c == null ? null : {'id': c.id, 'name': c.name, 'company': c.company, 'phone': c.phone, 'email': c.email},
    );
    _load();
  }

  Future<void> _dispatch(LeadOrder o) async {
    final u = await showModalBottomSheet<LeadOrder>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => DispatchDoneSheet(order: o, askInvoiceNo: _board?.notify ?? false),
    );
    if (u != null && mounted) {
      _toast('${DispatchService.invoiceLabel(u)} dispatched. Tracking ${DispatchInfo(u.dispatch).trackingNo}'.trim());
      _load();
    }
  }

  Future<void> _sendCourier(LeadOrder o) async {
    final sent = await SendMessageSheet.show(
      context,
      channel: 'whatsapp',
      module: 'Invoices',
      target: DispatchService.messageTarget(o, _board?.contactOf(o)),
      preferTemplate: DispatchService.templateName,
      fallbackContent: DispatchService.fallbackMessage,
    );
    if (!sent || !mounted) return;
    try {
      await DispatchService.markNotified(o);
      _toast('Courier details sent. Order complete.');
    } catch (e) {
      _toast('The message was opened, but it could not be marked as sent: $e', error: true);
    }
    _load();
  }

  void _toast(String m, {bool error = false}) {
    final s = ScaffoldMessenger.of(context);
    s.hideCurrentSnackBar();
    s.showSnackBar(AppSnack.bar(
      content: Text(m),
      backgroundColor: error ? Colors.red : const Color(0xFF2E7D32),
      behavior: SnackBarBehavior.floating,
    ));
  }

  @override
  Widget build(BuildContext context) {
    final loaded = _board;
    // while loading: the page as it will look, counts at 0 (they count up when the data arrives)
    final b = loaded ?? DispatchBoard(orders: const [], contacts: const {}, warehouses: const {}, notify: _lastNotify);
    return Scaffold(
      backgroundColor: const Color(0xFFF4F5FA),
      appBar: AppBar(
        backgroundColor: _kBlue,
        foregroundColor: Colors.white,
        title: const Text('Dispatch', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600)),
        actions: [IconButton(icon: const Icon(Icons.refresh), onPressed: _load)],
      ),
      body: loaded == null && _error != null
          ? Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                const Icon(Icons.error_outline, size: 48, color: Colors.red),
                const SizedBox(height: 12),
                Text(_error!, style: const TextStyle(color: Colors.grey)),
                const SizedBox(height: 12),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(backgroundColor: _kBlue, foregroundColor: Colors.white),
                  onPressed: () {
                    setState(() => _error = null);
                    _load();
                  },
                  child: const Text('Retry'),
                ),
              ]),
            )
          : Column(children: [
              // thin line while a refresh runs (the first load shows the loader in the middle)
              LoadingLine(loading: _busy && loaded != null),
              Container(
                color: Colors.white,
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
                child: Column(children: [
                  Row(children: [
                    _tabChip('pending', 'Pending', b.pending.length, const Color(0xFFF59E0B)),
                    const SizedBox(width: 8),
                    _tabChip('done', b.notify ? 'Dispatched' : 'Done', b.done.length, const Color(0xFF059669)),
                    if (b.notify) ...[
                      const SizedBox(width: 8),
                      _tabChip('complete', 'Complete', b.complete.length, const Color(0xFF0284C7)),
                    ],
                  ]),
                  const SizedBox(height: 10),
                  Row(children: [
                    Expanded(
                      child: TextField(
                        onChanged: (v) => setState(() => _search = v),
                        decoration: InputDecoration(
                          hintText: 'Search invoice, customer, tracking…',
                          prefixIcon: const Icon(Icons.search),
                          isDense: true,
                          border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    CompactMenuButton<String>(
                      tooltip: 'Date',
                      selected: _preset,
                      actions: [
                        for (final e in _presets.entries)
                          SheetAction(value: e.key, icon: Icons.calendar_today_outlined, label: e.value),
                      ],
                      onSelected: (v) => setState(() => _preset = v),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 11),
                        decoration: BoxDecoration(
                          border: Border.all(color: Colors.grey.shade400),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(children: [
                          const Icon(Icons.calendar_today_outlined, size: 16),
                          const SizedBox(width: 4),
                          Text(_presets[_preset]!, style: const TextStyle(fontSize: 13)),
                        ]),
                      ),
                    ),
                  ]),
                ]),
              ),
              Expanded(child: loaded == null ? const PageLoader(label: 'Loading dispatch…') : _listView(loaded)),
            ]),
    );
  }

  Widget _tabChip(String id, String text, int n, Color tone) {
    final active = _tab == id;
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: () => setState(() => _tab = id),
        child: AnimatedContainer(
          duration: Motion.fast,
          curve: Motion.curve,
          padding: const EdgeInsets.symmetric(vertical: 9),
          decoration: BoxDecoration(
            color: active ? tone : Colors.white,
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: active ? tone : Colors.grey.shade300),
          ),
          alignment: Alignment.center,
          child: CountUp(n,
              format: (v) => '$text  ${v.round()}',
              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: active ? Colors.white : Colors.black54)),
        ),
      ),
    );
  }

  Widget _listView(DispatchBoard b) {
    final list = _list(b);
    final filtered = _search.trim().isNotEmpty || _preset != 'all';
    return RefreshIndicator(
      onRefresh: _load,
      child: list.isEmpty
          ? ListView(children: [
              Padding(
                padding: const EdgeInsets.only(top: 120),
                child: Center(
                  child: Text(
                    filtered
                        ? 'No invoices match these filters'
                        : _tab == 'pending'
                            ? 'No invoices waiting for dispatch'
                            : _tab == 'complete'
                                ? 'No completed orders yet'
                                : b.notify
                                    ? 'No customer is waiting for courier details'
                                    : 'Nothing dispatched yet',
                    style: const TextStyle(color: Colors.grey, fontSize: 15),
                  ),
                ),
              ),
            ])
          : ListView.builder(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 24),
              itemCount: list.length,
              itemBuilder: (_, i) => FadeSlideIn(
                onceKey: 'dispatch-${list[i].id}-$_tab',
                delay: FadeSlideIn.stagger(i, stepMs: 35),
                child: PressScale(child: _row(b, list[i])),
              ),
            ),
    );
  }

  Widget _row(DispatchBoard b, LeadOrder o) {
    final d = DispatchInfo(o.dispatch);
    final money = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0).format(o.totalAmount);
    final wh = b.warehouseOf(o);
    final phone = b.contactOf(o)?.phone ?? '';
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: BorderSide(color: Colors.grey.shade200)),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: () => _open(o),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Text(DispatchService.invoiceLabel(o),
                  style: const TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF1A237E), fontSize: 15)),
              const Spacer(),
              Text(money, style: const TextStyle(fontWeight: FontWeight.w700)),
            ]),
            const SizedBox(height: 4),
            Text(b.nameOf(o), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            if (wh.isNotEmpty)
              Text('From $wh', style: const TextStyle(fontSize: 12.5, color: Colors.black54)),
            const SizedBox(height: 6),
            if (_tab == 'pending')
              Row(children: [
                const Icon(Icons.schedule, size: 15, color: Color(0xFFB45309)),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    'Sent ${d.sentAt != null ? DateFormat('dd MMM').format(d.sentAt!) : DateFormat('dd MMM').format(o.date)}'
                    '${d.sentBy.isNotEmpty ? ' · ${d.sentBy}' : ''}',
                    style: const TextStyle(fontSize: 12.5, color: Color(0xFFB45309), fontWeight: FontWeight.w600),
                  ),
                ),
                if (DispatchService.canAct)
                  TextButton.icon(
                    onPressed: () => _dispatch(o),
                    icon: const Icon(Icons.local_shipping_outlined, size: 18),
                    label: const Text('Dispatch'),
                    style: TextButton.styleFrom(foregroundColor: const Color(0xFF047857)),
                  ),
              ])
            else ...[
              Row(children: [
                const Icon(Icons.check_circle_outline, size: 15, color: Color(0xFF047857)),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    d.isSelf
                        ? 'Self dispatch${d.doneBy.isNotEmpty ? ' · ${d.doneBy}' : ''}'
                        : '${d.dateText()} · ${d.courier}${d.trackingNo.isNotEmpty ? ' · ${d.trackingNo}' : ''}',
                    style: const TextStyle(fontSize: 12.5, color: Color(0xFF047857), fontWeight: FontWeight.w600),
                  ),
                ),
              ]),
              if (_tab == 'done' && b.notify)
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton.icon(
                    onPressed: phone.isEmpty ? null : () => _sendCourier(o),
                    icon: const Icon(Icons.chat_outlined, size: 18),
                    label: Text(phone.isEmpty ? 'No phone number' : 'Send courier details'),
                    style: TextButton.styleFrom(foregroundColor: const Color(0xFF047857)),
                  ),
                ),
              if (_tab == 'complete' && d.notifiedAt != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'Courier details sent ${DateFormat('dd MMM, hh:mm a').format(d.notifiedAt!)}${d.notifiedBy.isNotEmpty ? ' · ${d.notifiedBy}' : ''}',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF0369A1)),
                  ),
                ),
            ],
          ]),
        ),
      ),
    );
  }
}
