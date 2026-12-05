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

class SalesLoaded extends SalesState {
  final List<LeadOrder> orders;
  final List<LeadOrder> invoices;
  final List<LeadOrder> proformaInvoices;

  /// Maps leadId → 'Name, Company' (or just Name when company is empty)
  final Map<String, String> leadNames;

  SalesLoaded({
    required this.orders,
    required this.invoices,
    required this.proformaInvoices,
    required this.leadNames,
  });
}

class SalesError extends SalesState {
  final String message;
  SalesError(this.message);
}

// ─── BLoC ────────────────────────────────────────────────────────────────────
class SalesBloc extends Bloc<SalesEvent, SalesState> {
  RealtimeChannel? _realtimeChannel;
  Map<String, String> _cachedLeadNames = {};

  SalesBloc() : super(SalesInitial()) {
    on<LoadSales>(_onLoad);
    on<RefreshSales>(_onLoad);
    _subscribeToRealtime();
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
    // Show loading only on first load, not on silent realtime refresh
    if (state is! SalesLoaded) emit(SalesLoading());

    try {
      final client = Supabase.instance.client;

      // All documents with their payments, read in pages (one request returns at most 1000 rows)
      final rows = <dynamic>[];
      for (var from = 0;; from += 1000) {
        final page = await client
            .from('lead_orders')
            .select('*, order_payments(*)')
            .order('created_at', ascending: false)
            .order('id') // unique last key: 1000-row pages must not overlap
            .range(from, from + 999) as List<dynamic>;
        rows.addAll(page);
        if (page.length < 1000) break;
      }
      final allOrders = rows
          .map((e) => LeadOrderModel.fromJson(e as Map<String, dynamic>))
          .toList();

      // Names of only the leads / customers these documents belong to (a company can have thousands of leads)
      final missing = <String>{
        for (final o in allOrders) ...[
          if (o.leadId.isNotEmpty && !_cachedLeadNames.containsKey(o.leadId)) o.leadId,
          if (o.customerId.isNotEmpty && !_cachedLeadNames.containsKey(o.customerId)) o.customerId,
        ]
      }.toList();
      if (event is LoadSales || missing.isNotEmpty) {
        final ids = event is LoadSales
            ? <String>{for (final o in allOrders) ...[if (o.leadId.isNotEmpty) o.leadId, if (o.customerId.isNotEmpty) o.customerId]}.toList()
            : missing;
        // all name lookups at the same time (they were one after another, which made Sales open slowly)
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
                    _cachedLeadNames[r['id'].toString()] = company.isNotEmpty && company != name ? '$name, $company' : name;
                  }
                } catch (_) {}
              }(),
        ]);
      }
      // documents whose party could not be read still show the name saved on them
      for (final o in allOrders) {
        final key = o.leadId.isNotEmpty ? o.leadId : o.customerId;
        if (key.isNotEmpty && !_cachedLeadNames.containsKey(key) && o.referenceName.isNotEmpty) {
          _cachedLeadNames[key] = o.referenceName;
        }
      }

      final orders =
          allOrders.where((o) => o.type == 'order').toList();
      final invoices =
          allOrders.where((o) => o.type == 'invoice').toList();
      final proformaInvoices =
          allOrders.where((o) => o.type == 'proforma_invoice').toList();

      emit(SalesLoaded(
        orders: orders,
        invoices: invoices,
        proformaInvoices: proformaInvoices,
        leadNames: _cachedLeadNames,
      ));
    } catch (e) {
      emit(SalesError('Failed to load sales: $e'));
    }
  }
}
