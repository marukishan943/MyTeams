import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../data/models/lead_order_model.dart';
import '../../domain/entities/lead_order.dart';
import '../screens/sales_doc_opener.dart';

const Color _kBlue = Color(0xFF3949AB);

/// Customer → Sales tab (web): every Proforma Invoice / Invoice / Order of the customer, newest first.
/// Change [refreshKey] to reload (after a document was added from the + button).
class CustomerSalesView extends StatefulWidget {
  final String customerId;
  final int refreshKey;
  const CustomerSalesView({super.key, required this.customerId, this.refreshKey = 0});

  @override
  State<CustomerSalesView> createState() => _CustomerSalesViewState();
}

class _CustomerSalesViewState extends State<CustomerSalesView> {
  List<LeadOrder> _orders = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant CustomerSalesView old) {
    super.didUpdateWidget(old);
    if (old.refreshKey != widget.refreshKey) _load();
  }

  Future<void> _load() async {
    try {
      final rows = await Supabase.instance.client
          .from('lead_orders')
          .select('*, order_payments(*)')
          .eq('customer_id', widget.customerId)
          .order('date', ascending: false)
          .order('created_at', ascending: false);
      if (!mounted) return;
      setState(() {
        _orders = rows.map((r) => LeadOrderModel.fromJson(Map<String, dynamic>.from(r)) as LeadOrder).toList();
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = 'Could not load the sales documents.';
      });
    }
  }

  static String _typeName(String t) =>
      t == 'proforma_invoice' ? 'Proforma Invoice' : (t == 'invoice' ? 'Invoice' : 'Order');

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator(color: _kBlue));
    final money = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
    return RefreshIndicator(
      color: _kBlue,
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
        children: [
          if (_error != null) Text(_error!, style: const TextStyle(color: Colors.red)),
          if (_orders.isEmpty && _error == null)
            const Padding(
              padding: EdgeInsets.only(top: 80),
              child: Center(
                child: Text('No sales documents yet.\nTap + to add a Proforma Invoice or Invoice.',
                    textAlign: TextAlign.center, style: TextStyle(color: Colors.grey, fontSize: 15)),
              ),
            ),
          for (final o in _orders)
            Card(
              margin: const EdgeInsets.only(bottom: 10),
              elevation: 0,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: BorderSide(color: Colors.grey.shade200),
              ),
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: () async {
                  await openSalesDocument(context, o);
                  _load();
                  // a Convert to Invoice is saved in the background: show the new invoice when it lands
                  Future.delayed(const Duration(milliseconds: 1500), () {
                    if (mounted) _load();
                  });
                },
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(o.docNumber,
                            style: const TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF1A237E), fontSize: 15)),
                        const SizedBox(height: 2),
                        Text('${_typeName(o.type)} · ${DateFormat('dd MMM yyyy').format(o.date)}',
                            style: const TextStyle(fontSize: 12.5, color: Colors.black54)),
                        if (o.staffName.isNotEmpty)
                          Text(o.staffName, style: const TextStyle(fontSize: 12.5, color: Colors.black54)),
                      ]),
                    ),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      Text(money.format(o.totalAmount), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                      const SizedBox(height: 4),
                      _status(o),
                    ]),
                  ]),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _status(LeadOrder o) {
    late final String text;
    late final Color c;
    if (o.status == OrderStatus.cancelled) {
      text = 'Cancelled';
      c = const Color(0xFFC62828);
    } else if (o.status == OrderStatus.converted) {
      text = 'Converted';
      c = const Color(0xFF2E7D32);
    } else if (o.type == 'invoice') {
      final paid = o.paidAmount;
      text = paid >= o.totalAmount && o.totalAmount > 0 ? 'Paid' : (paid > 0 ? 'Partially Paid' : 'Unpaid');
      c = paid >= o.totalAmount && o.totalAmount > 0 ? const Color(0xFF2E7D32) : (paid > 0 ? const Color(0xFFB45309) : _kBlue);
    } else {
      text = 'Open';
      c = const Color(0xFF2E7D32);
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(color: c.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(10)),
      child: Text(text, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: c)),
    );
  }
}
