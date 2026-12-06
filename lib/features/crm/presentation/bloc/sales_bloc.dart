import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../../data/models/lead_order_model.dart';
import '../../domain/entities/lead_order.dart';

// ─── Events ──────────────────────────────────────────────────────────────────
abstract class SalesEvent {}

class LoadSales extends SalesEvent {}

class RefreshSales extends SalesEvent {}

// ─── States ──────────────────────────────────────────────────────────────────
abstract class SalesState {}

class SalesInitial extends SalesState {}

class SalesLoading extends SalesState {}

/// Whether the Sales data on screen is the latest.
enum SalesSync {
  /// just read from the database
  live,
  /// the latest is being read (first load, Refresh, or a change was made)
  updating,
  /// the latest could not be read (e.g. no network): data on screen is from [SalesLoaded.loadedAt]
  failed,
}

class SalesLoaded extends SalesState {
  final List<LeadOrder> orders;
  final List<LeadOrder> invoices;
  final List<LeadOrder> proformaInvoices;

  /// Maps leadId → 'Name, Company' (or just Name when company is empty)
  final Map<String, String> leadNames;

  /// when this data was read from the database
  final DateTime loadedAt;
  final SalesSync sync;

  SalesLoaded({
    required this.orders,
    required this.invoices,
    required this.proformaInvoices,
    required this.leadNames,
    DateTime? loadedAt,
    this.sync = SalesSync.live,
  }) : loadedAt = loadedAt ?? DateTime.now();

  SalesLoaded withSync(SalesSync s) => SalesLoaded(
        orders: orders,
        invoices: invoices,
        proformaInvoices: proformaInvoices,
        leadNames: leadNames,
        loadedAt: loadedAt,
        sync: s,
      );
}

class SalesError extends SalesState {
  final String message;
  SalesError(this.message);
}

// ─── BLoC ────────────────────────────────────────────────────────────────────
class SalesBloc extends Bloc<SalesEvent, SalesState> {
  RealtimeChannel? _realtimeChannel;

  /// Names of the leads / customers documents belong to — kept while the app runs.
  static final Map<String, String> _names = {};

  /// a load already running; a second request at the same moment shares it instead of reading twice
  static Future<SalesLoaded>? _running;

  /// the signed-in user the remembered names belong to
  static String? _owner;

  /// columns the app uses — like the web, never the large raw import data (upteams_raw)
  static const _columns =
      'id,order_number,id_prefix,lead_id,customer_id,reference_name,notes,type,status,date,due_date,staff_name,'
      'taxable_amount,total_tax,discount_type,discount_value,total_discount,round_off,round_off_amount,total_amount,'
      'payment_amount,payment_status,custom_fields,created_by_name,dispatch,items,warehouse_id,created_at,'
      'order_payments(*)';

  /// drops remembered names that belong to another (or no) signed-in user
  static void _checkOwner() {
    final uid = Supabase.instance.client.auth.currentUser?.id;
    if (uid != _owner) {
      clearCache();
      _owner = uid;
    }
  }

  SalesBloc() : super(SalesInitial()) {
    on<LoadSales>(_onLoad);
    on<RefreshSales>(_onLoad);
    _subscribeToRealtime();
  }

  /// Forget everything (sign out): the next user must never see this user's names.
  static void clearCache() {
    _running = null;
    _names.clear();
    _owner = null;
  }

  /// Subscribe to Supabase Realtime so any INSERT / UPDATE / DELETE on
  /// lead_orders (from Lead module or Sales module) triggers a silent refresh.
  void _subscribeToRealtime() {
    _realtimeChannel = Supabase.instance.client
        .channel('sales_lead_orders')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'lead_orders',
          callback: (payload) {
            // Only re-fetch if we have already loaded once (avoid double fetch on init)
            if (state is SalesLoaded) {
              add(RefreshSales());
            }
          },
        )
        .subscribe();
  }

  @override
  Future<void> close() {
    _realtimeChannel?.unsubscribe();
    return super.close();
  }

  Future<void> _onLoad(SalesEvent event, Emitter<SalesState> emit) async {
    _checkOwner();
    final current = state;
    // only data read just now is ever shown: the screen opens with 0 counts and fills in when it arrives
    emit(current is SalesLoaded ? current.withSync(SalesSync.updating) : SalesLoading());
    try {
      // a refresh (a change was made / Refresh tapped) must read again, never reuse an older load
      emit(await _load(allNames: event is LoadSales, fresh: event is RefreshSales));
    } catch (e) {
      // keep the last data, but say it could not be updated (e.g. no network)
      final shown = state;
      emit(shown is SalesLoaded ? shown.withSync(SalesSync.failed) : SalesError('Failed to load sales: $e'));
    }
  }

  /// Reads every document with its payments, and the names of their leads / customers.
  /// [allNames] re-reads every name; otherwise only names not read yet.
  /// [fresh]: a load already running may have started before the latest change, so wait for it and read again.
  static Future<SalesLoaded> _load({required bool allNames, bool fresh = false}) {
    final running = _running;
    if (running != null) {
      if (!fresh) return running;
      // several changes in a row share the one new read
      return running.then<void>((_) {}, onError: (_) {}).then((_) => _load(allNames: allNames));
    }
    final f = _fetch(allNames: allNames);
    _running = f;
    f.whenComplete(() {
      if (identical(_running, f)) _running = null;
    }).catchError((_) => SalesLoaded(orders: const [], invoices: const [], proformaInvoices: const [], leadNames: const {}));
    return f;
  }

  static Future<SalesLoaded> _fetch({required bool allNames}) async {
    final client = Supabase.instance.client;

    // All documents with their payments, read in pages (one request returns at most 1000 rows)
    final rows = <dynamic>[];
    for (var from = 0;; from += 1000) {
      final page = await client
          .from('lead_orders')
          .select(_columns)
          .order('created_at', ascending: false)
          .order('id') // unique last key: 1000-row pages must not overlap
          .range(from, from + 999) as List<dynamic>;
      rows.addAll(page);
      if (page.length < 1000) break;
    }
    final allOrders = rows.map((e) => LeadOrderModel.fromJson(e as Map<String, dynamic>)).toList();

    // Names of only the leads / customers these documents belong to (a company can have thousands of leads)
    final ids = <String>{
      for (final o in allOrders) ...[
        if (o.leadId.isNotEmpty && (allNames || !_names.containsKey(o.leadId))) o.leadId,
        if (o.customerId.isNotEmpty && (allNames || !_names.containsKey(o.customerId))) o.customerId,
      ]
    }.toList();
    if (ids.isNotEmpty) {
      // all name lookups at the same time
      await Future.wait([
        for (final table in ['leads', 'customers'])
          for (var i = 0; i < ids.length; i += 150)
            () async {
              try {
                final chunk = ids.sublist(i, i + 150 > ids.length ? ids.length : i + 150);
                final res = await client.from(table).select('id, name, company').inFilter('id', chunk) as List<dynamic>;
                for (final r in res) {
                  final name = r['name']?.toString() ?? '';
                  final company = r['company']?.toString() ?? '';
                  _names[r['id'].toString()] = company.isNotEmpty && company != name ? '$name, $company' : name;
                }
              } catch (_) {}
            }(),
      ]);
    }
    // documents whose party could not be read still show the name saved on them
    for (final o in allOrders) {
      final key = o.leadId.isNotEmpty ? o.leadId : o.customerId;
      if (key.isNotEmpty && !_names.containsKey(key) && o.referenceName.isNotEmpty) {
        _names[key] = o.referenceName;
      }
    }

    return SalesLoaded(
      orders: allOrders.where((o) => o.type == 'order').toList(),
      invoices: allOrders.where((o) => o.type == 'invoice').toList(),
      proformaInvoices: allOrders.where((o) => o.type == 'proforma_invoice').toList(),
      leadNames: Map<String, String>.from(_names),
    );
  }
}
