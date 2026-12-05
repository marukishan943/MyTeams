import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../../core/services/role_permission_service.dart';
import '../../domain/entities/lead_order.dart';
import '../models/lead_order_model.dart';
import 'message_templates.dart';

/// Invoice dispatch, same flow and database functions as the web portal:
/// invoice → "Send to Dispatch" (pending) → dispatch department adds courier + tracking (done) →
/// with flag `dispatch_notify` the courier details are sent to the customer on WhatsApp (complete).
class DispatchService {
  DispatchService._();

  static SupabaseClient get _db => Supabase.instance.client;
  static RolePermissionService get _perm => RolePermissionService.instance;

  /// built-in "Dispatch Details" message (a template with this name in Settings → Templates replaces it)
  static const templateName = 'Dispatch Details';
  static const fallbackMessage =
      'Dear {{contactName}},\n\nYour order against Invoice {{id}} has been dispatched. 🚚\n\nCourier / Transport: {{courier}}\nTracking / LR No.: {{trackingNo}}\nDispatch Date: {{dispatchDate}}\n\nYou can track your parcel with the details above. For any query, please contact us.\n\nThank you,\n{{brand_name}}';

  /// Dispatch department = a role with the Dispatch right (Settings → Roles)
  static bool get roleCanDispatch => _perm.permissions['dispatch'] == true;

  /// may enter courier / tracking details (web canMarkDispatch)
  static bool get canAct => roleCanDispatch || _perm.isAdmin;

  /// a dispatch-only user: sees an invoice through the dispatch queue, not to edit it
  static bool get dispatchOnly => roleCanDispatch && !_perm.isAdmin;

  /* ───────────── company flags ───────────── */

  static Map<String, dynamic>? _flags;
  static DateTime? _flagsAt;
  static Future<Map<String, dynamic>> flags() async {
    if (_flags != null && _flagsAt != null && DateTime.now().difference(_flagsAt!) < const Duration(minutes: 5)) return _flags!;
    try {
      final r = await _db.from('company_settings').select('feature_flags').limit(1).maybeSingle();
      _flags = r?['feature_flags'] is Map ? Map<String, dynamic>.from(r!['feature_flags'] as Map) : {};
      _flagsAt = DateTime.now();
    } catch (_) {
      _flags ??= {};
    }
    return _flags!;
  }

  /// flag `dispatch_notify`: Pending → Dispatched → Complete (courier details sent to the customer)
  static Future<bool> notifyEnabled() async => (await flags())['dispatch_notify'] == true;
  static Future<bool> multiWarehouse() async => (await flags())['multi_warehouse'] == true;

  /// name of the warehouse an invoice is dispatched from (none saved = the default one)
  static Future<String> loadWarehouseName(String warehouseId) async {
    try {
      final rows = await _db.from('warehouses').select('id, name, is_default');
      String def = '';
      for (final r in rows) {
        if ((r['id'] ?? '').toString() == warehouseId && warehouseId.isNotEmpty) return (r['name'] ?? '').toString();
        if (r['is_default'] == true) def = (r['name'] ?? '').toString();
      }
      return def;
    } catch (_) {
      return '';
    }
  }

  /* ───────────── actions ───────────── */

  /// web newDispatch: the record an invoice starts with
  static Map<String, dynamic> newDispatch(String choice, String by) {
    final at = DateTime.now().toUtc().toIso8601String();
    return choice == 'self'
        ? {'status': 'done', 'mode': 'self', 'sent_by': by, 'done_by': by, 'done_at': at, 'date': at.substring(0, 10)}
        : {'status': 'pending', 'mode': 'department', 'sent_by': by, 'sent_at': at};
  }

  /// old invoice (made before dispatch tracking): send to dispatch, or mark as self dispatched
  static Future<LeadOrder> setDispatch(LeadOrder o, String choice) async {
    final d = newDispatch(choice, _perm.userName);
    await _db.from('lead_orders').update({'dispatch': d}).eq('id', o.id);
    return o.copyWith(dispatch: d);
  }

  /// dispatch department / Admin: courier + tracking → "Dispatch Done"
  static Future<LeadOrder> complete(
    LeadOrder o, {
    required String tracking,
    required String courier,
    String note = '',
    DateTime? date,
    String? invoiceNo,
  }) async {
    final withInvoiceNo = invoiceNo != null;
    final data = await _db.rpc(withInvoiceNo ? 'dispatch_complete_notify' : 'dispatch_complete', params: {
      'p_order': o.id,
      'p_tracking': tracking.trim(),
      'p_courier': courier.trim(),
      if (withInvoiceNo) 'p_invoice_no': invoiceNo.trim(),
      'p_note': note.trim().isEmpty ? null : note.trim(),
      if (date != null) 'p_date': DateFormat('yyyy-MM-dd').format(date),
    });
    return _merge(o, data);
  }

  /// flag `dispatch_notify`: the courier details were sent to the customer
  static Future<LeadOrder> markNotified(LeadOrder o) async {
    final data = await _db.rpc('dispatch_mark_notified', params: {'p_order': o.id, 'p_by': _perm.userName, 'p_notified': true});
    return _merge(o, data);
  }

  /// the database returns the invoice row; keep the payments we already have
  static LeadOrder _merge(LeadOrder o, dynamic data) {
    if (data is Map && data['dispatch'] is Map) {
      return o.copyWith(dispatch: Map<String, dynamic>.from(data['dispatch'] as Map));
    }
    return o;
  }

  /* ───────────── board ───────────── */

  /// every invoice in the dispatch flow this user may see (Admin: all · Sales: own · Dispatch role: the queue)
  static Future<DispatchBoard> loadBoard() async {
    final byId = <String, LeadOrder>{};
    final contacts = <String, DispatchContact>{};

    // dispatch department: invoices sent to dispatch (+ their customers), checked by the database
    if (roleCanDispatch) {
      try {
        final q = await _db.rpc('dispatch_queue');
        if (q is Map) {
          for (final r in (q['orders'] as List? ?? const [])) {
            final o = LeadOrderModel.fromJson(Map<String, dynamic>.from(r as Map));
            byId[o.id] = o;
          }
          for (final c in (q['customers'] as List? ?? const [])) {
            final m = Map<String, dynamic>.from(c as Map);
            contacts[(m['id'] ?? '').toString()] = DispatchContact.fromJson(m);
          }
        }
      } catch (_) {}
    }

    // invoices this user can read (row-level security decides)
    const page = 1000;
    for (var from = 0;; from += page) {
      final rows = await _db
          .from('lead_orders')
          .select('*, order_payments(*)')
          .eq('type', 'invoice')
          .not('dispatch', 'is', null)
          .neq('status', 'cancelled')
          .order('date', ascending: false)
          .order('id')
          .range(from, from + page - 1);
      for (final r in rows) {
        final o = LeadOrderModel.fromJson(Map<String, dynamic>.from(r));
        byId[o.id] = o;
      }
      if (rows.length < page) break;
    }
    final orders = byId.values.where((o) => o.dispatch != null && o.status != OrderStatus.cancelled).toList();

    // names / phones of the customers and leads
    final custIds = orders.map((o) => o.customerId).where((id) => id.isNotEmpty && !contacts.containsKey(id)).toSet().toList();
    final leadIds = orders.map((o) => o.leadId).where((id) => id.isNotEmpty && !contacts.containsKey(id)).toSet().toList();
    Future<void> fetch(String table, List<String> ids) async {
      for (var i = 0; i < ids.length; i += 200) {
        try {
          final rows = await _db
              .from(table)
              .select('id, name, company, phone, email')
              .inFilter('id', ids.sublist(i, (i + 200).clamp(0, ids.length)));
          for (final r in rows) {
            contacts[(r['id'] ?? '').toString()] = DispatchContact.fromJson(Map<String, dynamic>.from(r));
          }
        } catch (_) {}
      }
    }

    await Future.wait([fetch('customers', custIds), fetch('leads', leadIds)]);

    Map<String, String> warehouses = {};
    if (await multiWarehouse()) {
      try {
        final rows = await _db.from('warehouses').select('id, name, is_default');
        for (final r in rows) {
          warehouses[(r['id'] ?? '').toString()] = (r['name'] ?? '').toString();
          if (r['is_default'] == true) warehouses[''] = (r['name'] ?? '').toString();
        }
      } catch (_) {}
    }

    return DispatchBoard(orders: orders, contacts: contacts, warehouses: warehouses, notify: await notifyEnabled());
  }

  /// the courier message target (web targetOf)
  static MessageTarget messageTarget(LeadOrder o, DispatchContact? c) {
    final d = DispatchInfo(o.dispatch);
    return MessageTarget(
      name: (c?.name.isNotEmpty ?? false) ? c!.name : (c?.company ?? o.referenceName),
      company: c?.company ?? '',
      phone: c?.phone ?? '',
      email: c?.email ?? '',
      id: d.invoiceNo.isNotEmpty ? d.invoiceNo : invoiceLabel(o),
      amount: plainAmount(o.totalAmount),
      extra: {
        'courier': d.isSelf ? 'Delivered by us (self dispatch)' : d.courier,
        'trackingNo': d.isSelf ? '-' : (d.trackingNo.isEmpty ? '-' : d.trackingNo),
        'dispatchDate': d.dateText(long: true),
      },
    );
  }

  /// amounts in messages the way the web writes them: 16874, 874.8
  static String plainAmount(double v) {
    final r = (v * 100).roundToDouble() / 100;
    return r == r.roundToDouble() ? r.toStringAsFixed(0) : r.toString();
  }

  /// "INV-165"
  static String invoiceLabel(LeadOrder o) =>
      '${o.idPrefix.isNotEmpty ? o.idPrefix : 'INV-'}${o.orderNumber}'.replaceFirst(RegExp(r'^(INV-)+'), 'INV-');
}

/// the invoice's dispatch record (web DispatchInfo)
class DispatchInfo {
  final Map<String, dynamic> raw;
  DispatchInfo(Map<String, dynamic>? d) : raw = d ?? const {};

  String _s(String k) => (raw[k] ?? '').toString();
  bool get exists => raw.isNotEmpty;
  bool get isPending => _s('status') == 'pending';
  bool get isDone => _s('status') == 'done';
  bool get isSelf => _s('mode') == 'self';
  String get sentBy => _s('sent_by');
  String get doneBy => _s('done_by');
  String get courier => _s('courier');
  String get trackingNo => _s('tracking_no');
  String get invoiceNo => _s('invoice_no');
  String get note => _s('note');
  bool get customerNotified => _s('customer_notified_at').isNotEmpty;
  String get notifiedBy => _s('customer_notified_by');
  DateTime? get sentAt => DateTime.tryParse(_s('sent_at'))?.toLocal();
  DateTime? get doneAt => DateTime.tryParse(_s('done_at'))?.toLocal();
  DateTime? get notifiedAt => DateTime.tryParse(_s('customer_notified_at'))?.toLocal();

  /// the dispatch date (date typed by the department, else when it was marked done)
  DateTime? get date {
    final d = _s('date');
    if (d.length == 10) return DateTime.tryParse(d);
    return DateTime.tryParse(d)?.toLocal() ?? doneAt;
  }

  String dateText({bool long = false}) {
    final d = date;
    if (d == null) return '';
    return DateFormat(long ? 'dd MMM yyyy' : 'dd MMM').format(d);
  }
}

class DispatchContact {
  final String id, name, company, phone, email;
  const DispatchContact({this.id = '', this.name = '', this.company = '', this.phone = '', this.email = ''});
  factory DispatchContact.fromJson(Map<String, dynamic> m) => DispatchContact(
        id: (m['id'] ?? '').toString(),
        name: (m['name'] ?? '').toString(),
        company: (m['company'] ?? '').toString(),
        phone: (m['phone'] ?? '').toString(),
        email: (m['email'] ?? '').toString(),
      );
  String get display => company.isNotEmpty ? company : (name.isNotEmpty ? name : 'Customer');
}

class DispatchBoard {
  final List<LeadOrder> orders;
  final Map<String, DispatchContact> contacts;

  /// warehouse id → name ('' = the default one); empty when the company has one warehouse
  final Map<String, String> warehouses;
  final bool notify;
  const DispatchBoard({required this.orders, required this.contacts, required this.warehouses, required this.notify});

  DispatchContact? contactOf(LeadOrder o) => contacts[o.customerId] ?? contacts[o.leadId];
  String nameOf(LeadOrder o) => contactOf(o)?.display ?? (o.referenceName.isNotEmpty ? o.referenceName : 'Customer');
  String warehouseOf(LeadOrder o) => warehouses.isEmpty ? '' : (warehouses[o.warehouseId] ?? warehouses[''] ?? '');

  List<LeadOrder> get pending {
    final l = orders.where((o) => DispatchInfo(o.dispatch).isPending).toList();
    l.sort((a, b) => b.date.compareTo(a.date));
    return l;
  }

  List<LeadOrder> get _dispatched {
    final l = orders.where((o) => DispatchInfo(o.dispatch).isDone).toList();
    l.sort((a, b) => (DispatchInfo(b.dispatch).doneAt ?? b.date).compareTo(DispatchInfo(a.dispatch).doneAt ?? a.date));
    return l;
  }

  /// with the flag: dispatched, courier details not yet sent to the customer
  List<LeadOrder> get done => notify ? _dispatched.where((o) => !DispatchInfo(o.dispatch).customerNotified).toList() : _dispatched;

  /// with the flag: courier details sent (order complete)
  List<LeadOrder> get complete {
    if (!notify) return const [];
    final l = _dispatched.where((o) => DispatchInfo(o.dispatch).customerNotified).toList();
    l.sort((a, b) => (DispatchInfo(b.dispatch).notifiedAt ?? b.date).compareTo(DispatchInfo(a.dispatch).notifiedAt ?? a.date));
    return l;
  }
}
