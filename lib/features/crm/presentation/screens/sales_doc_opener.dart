import '../../../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../../core/di/injection_container.dart';
import '../../data/models/lead_model.dart';
import '../../domain/entities/lead_order.dart';
import '../bloc/lead_detail_bloc.dart';
import '../bloc/lead_detail_event.dart';
import 'order_detail_screen.dart';

/// Opens a Proforma Invoice / Invoice / Order from anywhere (Sales list, Dispatch board, customer page).
/// The detail screen needs the lead or customer it belongs to; [contact] can supply it when the user cannot
/// read it (a dispatch-only user sees the customer through the dispatch queue).
/// [restricted]: dispatch-only — no edit, delete, cancel, convert or payments.
/// Returns the document as it is when the screen closes (null when it could not be opened).
Future<void> openSalesDocument(
  BuildContext context,
  LeadOrder order, {
  bool restricted = false,
  Map<String, dynamic>? contact,
}) async {
  final messenger = ScaffoldMessenger.of(context);
  try {
    final client = Supabase.instance.client;
    Map<String, dynamic>? leadMap;

    if (order.leadId.isNotEmpty) {
      try {
        leadMap = await client.from('leads').select().eq('id', order.leadId).maybeSingle();
      } catch (_) {}
    }

    Map<String, dynamic>? c = contact;
    if (leadMap == null && c == null && order.customerId.isNotEmpty) {
      try {
        c = await client.from('customers').select().eq('id', order.customerId).maybeSingle();
      } catch (_) {}
    }
    if (leadMap == null && c != null) {
      leadMap = {
        'id': c['id'] ?? order.customerId,
        'name': c['name'] ?? 'Customer',
        'company': c['company'] ?? '',
        'phone': c['phone'] ?? '',
        'email': c['email'] ?? '',
        'staff_name': c['staff_name'] ?? order.staffName,
        'city': c['city'] ?? '',
        'territory': c['territory'] ?? '',
        'stage': 'customer',
        'status': 'active',
      };
    }

    leadMap ??= {
      'id': order.leadId.isNotEmpty ? order.leadId : order.customerId,
      'name': order.referenceName.isNotEmpty ? order.referenceName : 'Customer',
      'company': '',
      'phone': '',
      'email': '',
      'staff_name': order.staffName,
      'city': '',
      'territory': '',
      'stage': 'customer',
      'status': 'active',
    };

    if (!context.mounted) return;

    final lead = LeadModel.fromJson(leadMap);
    final bloc = sl<LeadDetailBloc>();
    bloc.add(LoadLeadDetail(lead.id));

    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider.value(
          value: bloc,
          child: OrderDetailScreen(lead: lead, order: order, fromSales: true, restricted: restricted),
        ),
      ),
    );
  } catch (e) {
    messenger.showSnackBar(
      AppSnack.bar(content: Text('Could not open detail: $e'), backgroundColor: Colors.red, behavior: SnackBarBehavior.floating),
    );
  }
}
