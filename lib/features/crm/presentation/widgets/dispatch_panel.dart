import '../../../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';

import '../../data/services/bill_pdf_service.dart';
import '../../data/services/dispatch_service.dart';
import '../../domain/entities/lead_order.dart';
import 'send_message_sheet.dart';

const _amber = Color(0xFFB45309);
const _green = Color(0xFF047857);
const _sky = Color(0xFF0369A1);

/// Web DispatchPanel on an invoice: Waiting for Dispatch (the dispatch department / Admin adds courier + tracking)
/// → Dispatch Done (courier, tracking no., date) → with flag `dispatch_notify` the courier details go to the customer.
class DispatchPanel extends StatefulWidget {
  final LeadOrder order;
  final ValueChanged<LeadOrder> onChanged;
  const DispatchPanel({super.key, required this.order, required this.onChanged});

  @override
  State<DispatchPanel> createState() => _DispatchPanelState();
}

class _DispatchPanelState extends State<DispatchPanel> {
  bool _notify = false;
  bool _multiWarehouse = false;
  String _warehouse = '';

  @override
  void initState() {
    super.initState();
    _loadFlags();
  }

  Future<void> _loadFlags() async {
    final f = await DispatchService.flags();
    var wh = '';
    if (f['multi_warehouse'] == true) {
      final b = await DispatchService.loadWarehouseName(widget.order.warehouseId);
      wh = b;
    }
    if (!mounted) return;
    setState(() {
      _notify = f['dispatch_notify'] == true;
      _multiWarehouse = f['multi_warehouse'] == true;
      _warehouse = wh;
    });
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

  Future<void> _openForm() async {
    final updated = await showModalBottomSheet<LeadOrder>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => DispatchDoneSheet(order: widget.order, askInvoiceNo: _notify),
    );
    if (updated != null && mounted) {
      widget.onChanged(updated);
      _toast('${DispatchService.invoiceLabel(updated)} dispatched. Tracking ${DispatchInfo(updated.dispatch).trackingNo}'.trim());
    }
  }

  Future<void> _sendCourierDetails() async {
    final c = await BillPdfService.loadContact(widget.order);
    if (!mounted) return;
    final target = DispatchService.messageTarget(
      widget.order,
      DispatchContact(name: c.name, company: c.company, phone: c.phone, email: c.email),
    );
    final sent = await SendMessageSheet.show(
      context,
      channel: 'whatsapp',
      module: 'Invoices',
      target: target,
      preferTemplate: DispatchService.templateName,
      fallbackContent: DispatchService.fallbackMessage,
    );
    if (!sent || !mounted) return;
    try {
      final u = await DispatchService.markNotified(widget.order);
      widget.onChanged(u);
      _toast('Courier details sent. Order complete.');
    } catch (e) {
      _toast('The message was opened, but it could not be marked as sent: $e', error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final o = widget.order;
    final d = DispatchInfo(o.dispatch);
    if (o.type != 'invoice' || o.status == OrderStatus.cancelled) return const SizedBox.shrink();
    final children = <Widget>[];
    if (_multiWarehouse && _warehouse.isNotEmpty) {
      children.add(Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(children: [
          const Icon(Icons.local_shipping_outlined, size: 16, color: Color(0xFF1A237E)),
          const SizedBox(width: 6),
          Text('Dispatch from warehouse: ', style: TextStyle(color: Colors.grey[700], fontSize: 13)),
          Flexible(child: Text(_warehouse, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13))),
        ]),
      ));
    }
    if (!d.exists) {
      // made before dispatch tracking: the menu has Send to Dispatch / Self Dispatch Done
      if (children.isEmpty) return const SizedBox.shrink();
    } else if (d.isPending) {
      children.add(_box(
        color: _amber,
        bg: const Color(0xFFFFFBEB),
        border: const Color(0xFFFDE68A),
        icon: Icons.schedule,
        title: 'Waiting for Dispatch',
        sub: 'sent${d.sentBy.isNotEmpty ? ' by ${d.sentBy}' : ''}${d.sentAt != null ? ' on ${DateFormat('dd/MM/yyyy').format(d.sentAt!)}' : ''}',
        body: [
          if (!DispatchService.canAct)
            const Text('The dispatch department will add the courier / transport and tracking details here.',
                style: TextStyle(color: Colors.black54, fontSize: 13))
          else
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                onPressed: _openForm,
                icon: const Icon(Icons.local_shipping_outlined),
                label: const Text('Dispatch Done', style: TextStyle(fontWeight: FontWeight.w700)),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF059669),
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
              ),
            ),
        ],
      ));
    } else if (d.isDone) {
      final complete = _notify && d.customerNotified;
      children.add(_box(
        color: complete ? _sky : _green,
        bg: complete ? const Color(0xFFF0F9FF) : const Color(0xFFECFDF5),
        border: complete ? const Color(0xFFBAE6FD) : const Color(0xFFA7F3D0),
        icon: Icons.check_circle_outline,
        title: complete ? 'Order Complete' : 'Dispatch Done',
        sub: d.isSelf
            ? 'Self dispatch by ${d.doneBy.isNotEmpty ? d.doneBy : (d.sentBy.isNotEmpty ? d.sentBy : 'sales person')}'
            : '${d.dateText(long: true)} · by ${d.doneBy.isNotEmpty ? d.doneBy : 'Dispatch'}',
        body: [
          if (!d.isSelf) ...[
            if (d.invoiceNo.isNotEmpty) _kv('Invoice No.', d.invoiceNo),
            _kv('Courier / Transport', d.courier.isEmpty ? '—' : d.courier),
            _kv('Tracking No.', d.trackingNo.isEmpty ? '—' : d.trackingNo, copy: d.trackingNo.isNotEmpty),
            if (d.note.isNotEmpty) _kv('Note', d.note),
          ],
          if (complete && d.notifiedAt != null)
            _kv('Courier details sent',
                '${DateFormat('dd MMM yyyy, hh:mm a').format(d.notifiedAt!)}${d.notifiedBy.isNotEmpty ? ' · ${d.notifiedBy}' : ''}'),
          if (_notify && !d.customerNotified)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: _sendCourierDetails,
                  icon: const Icon(Icons.chat_outlined, color: Color(0xFF059669)),
                  label: const Text('Send courier details on WhatsApp'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: const Color(0xFF047857),
                    side: const BorderSide(color: Color(0xFFA7F3D0)),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                  ),
                ),
              ),
            ),
        ],
      ));
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children),
    );
  }

  Widget _box({
    required Color color,
    required Color bg,
    required Color border,
    required IconData icon,
    required String title,
    required String sub,
    required List<Widget> body,
  }) =>
      Container(
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12), border: Border.all(color: border)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(icon, size: 20, color: color),
            const SizedBox(width: 6),
            Text(title, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: color)),
          ]),
          if (sub.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2, left: 26),
              child: Text(sub, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: color.withValues(alpha: 0.85))),
            ),
          if (body.isNotEmpty) const SizedBox(height: 10),
          ...body,
        ]),
      );

  Widget _kv(String k, String v, {bool copy = false}) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 140, child: Text(k, style: const TextStyle(fontSize: 13, color: Colors.black54))),
          Expanded(child: Text(v, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700))),
          if (copy)
            InkWell(
              onTap: () {
                Clipboard.setData(ClipboardData(text: v));
                _toast('Tracking number copied.');
              },
              child: const Padding(padding: EdgeInsets.all(2), child: Icon(Icons.copy, size: 16, color: Colors.black45)),
            ),
        ]),
      );
}

/// Dispatch department form: (Invoice No.) · Tracking No. · Courier / Transport · Dispatch Date · Note → "Dispatch Done".
/// Pops the updated invoice.
class DispatchDoneSheet extends StatefulWidget {
  final LeadOrder order;

  /// flag `dispatch_notify`: the invoice number told to the customer in the courier message
  final bool askInvoiceNo;
  const DispatchDoneSheet({super.key, required this.order, required this.askInvoiceNo});

  @override
  State<DispatchDoneSheet> createState() => _DispatchDoneSheetState();
}

class _DispatchDoneSheetState extends State<DispatchDoneSheet> {
  final _invoiceNo = TextEditingController();
  final _tracking = TextEditingController();
  final _courier = TextEditingController();
  final _note = TextEditingController();
  DateTime _date = DateTime.now();
  bool _busy = false;
  String _err = '';

  @override
  void dispose() {
    _invoiceNo.dispose();
    _tracking.dispose();
    _courier.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (widget.askInvoiceNo && _invoiceNo.text.trim().isEmpty) return setState(() => _err = 'Enter the invoice number.');
    if (_tracking.text.trim().isEmpty) return setState(() => _err = 'Enter the tracking number.');
    if (_courier.text.trim().isEmpty) return setState(() => _err = 'Enter the courier / transport name.');
    setState(() {
      _busy = true;
      _err = '';
    });
    try {
      final u = await DispatchService.complete(
        widget.order,
        tracking: _tracking.text,
        courier: _courier.text,
        note: _note.text,
        date: _date,
        invoiceNo: widget.askInvoiceNo ? _invoiceNo.text : null,
      );
      if (mounted) Navigator.pop(context, u);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _err = e is Exception ? e.toString().replaceFirst('Exception: ', '') : 'Could not save the dispatch details.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    InputDecoration deco(String label, {String? hint, bool required = false}) => InputDecoration(
          labelText: required ? '$label *' : label,
          hintText: hint,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
          isDense: true,
        );
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(context).viewInsets.bottom + 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Dispatch ${DispatchService.invoiceLabel(widget.order)}',
                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 14),
            if (widget.askInvoiceNo) ...[
              TextField(controller: _invoiceNo, decoration: deco('Invoice No.', hint: 'Invoice no. for the customer', required: true)),
              const SizedBox(height: 12),
            ],
            TextField(controller: _tracking, decoration: deco('Tracking No.', hint: 'AWB / LR / docket no.', required: true)),
            const SizedBox(height: 12),
            TextField(controller: _courier, decoration: deco('Courier / Transport', hint: 'e.g. DTDC, Vishvas Transport', required: true)),
            const SizedBox(height: 12),
            InkWell(
              onTap: () async {
                final p = await showDatePicker(
                  context: context,
                  initialDate: _date,
                  firstDate: DateTime(2020),
                  lastDate: DateTime.now().add(const Duration(days: 365)),
                );
                if (p != null) setState(() => _date = p);
              },
              child: InputDecorator(
                decoration: deco('Dispatch Date'),
                child: Text(DateFormat('dd-MMM-yyyy').format(_date)),
              ),
            ),
            const SizedBox(height: 12),
            TextField(controller: _note, decoration: deco('Note', hint: 'Vehicle no., boxes… (optional)')),
            if (_err.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Text(_err, style: const TextStyle(color: Color(0xFFE11D48), fontWeight: FontWeight.w600)),
              ),
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton.icon(
                onPressed: _busy ? null : _save,
                icon: const Icon(Icons.local_shipping_outlined),
                label: Text(_busy ? 'Saving…' : 'Dispatch Done', style: const TextStyle(fontWeight: FontWeight.w700)),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF059669),
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
