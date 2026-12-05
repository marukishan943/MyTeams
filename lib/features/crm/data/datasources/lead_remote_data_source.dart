import 'package:supabase_flutter/supabase_flutter.dart';
import '../../../../core/services/role_permission_service.dart';
import '../../../../core/services/lead_stages_service.dart';
import '../../../tasks/crm_task_service.dart';
import 'package:intl/intl.dart';
import '../../domain/entities/lead_enums.dart';
import '../../domain/entities/lead_stats.dart';
import '../models/lead_model.dart';
import '../models/lead_note_model.dart';
import '../models/lead_visit_model.dart';
import '../models/lead_task_model.dart';
import '../models/lead_order_model.dart';
import '../../domain/entities/lead_order.dart';

abstract class LeadRemoteDataSource {
  Future<List<LeadModel>> getLeads({LeadStage? stage, bool? isClosed});
  Future<LeadModel> getLeadById(String id);
  Future<LeadModel> createLead(LeadModel lead);
  Future<LeadModel> updateLead(LeadModel lead);
  Future<void> deleteLead(String id);
  Future<LeadStats> getLeadStats();

  Future<List<LeadNoteModel>> getLeadNotes(String leadId);
  Future<LeadNoteModel> addLeadNote(LeadNoteModel note);

  Future<List<LeadVisitModel>> getLeadVisits(String leadId);
  Future<LeadVisitModel> addLeadVisit(LeadVisitModel visit);
  Future<LeadVisitModel> updateLeadVisit(LeadVisitModel visit);
  Future<void> deleteLeadVisit(String id);

  Future<List<LeadTaskModel>> getLeadTasks(String leadId);
  Future<LeadTaskModel> addLeadTask(LeadTaskModel task);
  Future<LeadTaskModel> updateLeadTask(LeadTaskModel task);
  Future<void> addTaskLog(String taskId, Map<String, dynamic> log);

  Future<List<LeadOrderModel>> getLeadOrders(String leadId);
  Future<LeadOrderModel> addLeadOrder(LeadOrderModel order);
  Future<LeadOrderModel> updateLeadOrder(LeadOrderModel order);
  Future<void> deleteLeadOrder(String id);
  Future<OrderPayment> addOrderPayment(OrderPayment payment);
  Future<OrderPayment> updateOrderPayment(OrderPayment payment);
  Future<void> deleteOrderPayment(String id);
}

class LeadRemoteDataSourceImpl implements LeadRemoteDataSource {
  final SupabaseClient supabaseClient;

  LeadRemoteDataSourceImpl(this.supabaseClient);

  String? get _userId => supabaseClient.auth.currentUser?.id;

  /// the signed-in person's full name (web portal writes the same into created_by_name / updated_by_name)
  String get _me {
    final n = RolePermissionService.instance.userName;
    return n.isNotEmpty ? n : (supabaseClient.auth.currentUser?.email ?? '');
  }

  // Supabase/PostgREST returns at most 1000 rows per request, so page through.
  static const int _pageSize = 1000;
  static const String _leadColumns =
      'id,lead_number,staff_name,name,company,phone,email,website,gst,territory,address,street,area,lat_long,'
      'city,state,pincode,country,date,source,stage,rating,title,value,note,campaign,custom_fields,visit_images,'
      'is_closed,created_at,updated_at';

  @override
  Future<List<LeadModel>> getLeads({LeadStage? stage, bool? isClosed}) async {
    final all = <LeadModel>[];
    for (var from = 0;; from += _pageSize) {
      var query = supabaseClient.from('leads').select(_leadColumns);

      if (stage != null) {
        query = query.eq('stage', stage.name);
      }
      if (isClosed != null) {
        query = query.eq('is_closed', isClosed);
      }

      final response = await query
          .order('date', ascending: false)
          .order('created_at', ascending: false)
          .order('id', ascending: false) // unique last key: pages must not overlap (bulk-imported leads share a date)
          .range(from, from + _pageSize - 1);
      final page = (response as List<dynamic>)
          .map((json) => LeadModel.fromJson(json as Map<String, dynamic>))
          .toList();
      all.addAll(page);
      if (page.length < _pageSize) break;
    }
    return all;
  }

  @override
  Future<LeadModel> getLeadById(String id) async {
    final response = await supabaseClient
        .from('leads')
        .select('*')
        .eq('id', id)
        .single();
    return LeadModel.fromJson(response);
  }

  @override
  Future<LeadModel> createLead(LeadModel lead) async {
    final json = lead.toJson(includeId: false);
    if (_userId != null) {
      json['user_id'] = _userId;
    }
    json['created_by_name'] = _me;
    // open / closed follows the company's stage settings (web portal rule)
    json['is_closed'] = LeadStagesService.instance.isClosed(lead.stageCode);
    
    // Empty lead number -> the database trigger (trg_set_lead_number) assigns
    // the next sequential number, continuing from the migrated UpTeams IDs.
    if (lead.leadNumber.isEmpty) {
      json['lead_number'] = '';
    }

    final response = await supabaseClient
        .from('leads')
        .insert(json)
        .select()
        .single();
    final created = LeadModel.fromJson(response);
    // automatic follow-ups (web runLeadFollowups): the new lead's stage may start a cycle
    await FollowupEngine.afterLeadSaved(
        leadId: created.id, stage: created.stageCode, staffName: created.staffName, isNew: true);
    return created;
  }

  @override
  Future<LeadModel> updateLead(LeadModel lead) async {
    final json = lead.toJson(includeId: false);
    json['updated_by_name'] = _me;
    json['is_closed'] = LeadStagesService.instance.isClosed(lead.stageCode);
    // never change the lead's number from an edit
    json.remove('lead_number');
    // stage / sales executive before the edit: a change moves the automatic follow-ups
    Map<String, dynamic>? before;
    try {
      before = await supabaseClient.from('leads').select('stage, staff_name').eq('id', lead.id).maybeSingle();
    } catch (_) {}
    final response = await supabaseClient
        .from('leads')
        .update(json)
        .eq('id', lead.id)
        .select()
        .single();
    final updated = LeadModel.fromJson(response);
    if (before != null) {
      await FollowupEngine.afterLeadSaved(
        leadId: updated.id,
        stage: updated.stageCode,
        staffName: updated.staffName,
        previousStage: (before['stage'] ?? '').toString(),
        previousStaff: (before['staff_name'] ?? '').toString(),
      );
    }
    return updated;
  }

  @override
  Future<void> deleteLead(String id) async {
    await supabaseClient.from('leads').delete().eq('id', id);
  }

  @override
  Future<LeadStats> getLeadStats() async {
    final list = <dynamic>[];
    for (var from = 0;; from += _pageSize) {
      final page = await supabaseClient
          .from('leads')
          .select('stage')
          .order('id')
          .range(from, from + _pageSize - 1) as List<dynamic>;
      list.addAll(page);
      if (page.length < _pageSize) break;
    }
    int newCount = 0;
    int contactedCount = 0;
    int proposalSentCount = 0;
    int sampleSentCount = 0;
    int disqualifiedCount = 0;
    int convertedCount = 0;

    final byStage = <String, int>{};
    for (final item in list) {
      final stage = item['stage']?.toString();
      if (stage != null) byStage[stage] = (byStage[stage] ?? 0) + 1;
      if (stage == LeadStage.newLead.name) newCount++;
      if (stage == LeadStage.contacted.name) contactedCount++;
      if (stage == LeadStage.proposalSent.name) proposalSentCount++;
      if (stage == LeadStage.sampleSent.name) sampleSentCount++;
      if (stage == LeadStage.disqualified.name) disqualifiedCount++;
      if (stage == LeadStage.converted.name) convertedCount++;
    }

    return LeadStats(
      newCount: newCount,
      contactedCount: contactedCount,
      proposalSentCount: proposalSentCount,
      sampleSentCount: sampleSentCount,
      disqualifiedCount: disqualifiedCount,
      convertedCount: convertedCount,
      byStage: byStage,
    );
  }

  // ── Notes ────────────────────────────────────────────────────────
  @override
  Future<List<LeadNoteModel>> getLeadNotes(String leadId) async {
    final response = await supabaseClient
        .from('lead_notes')
        .select('*')
        .eq('lead_id', leadId)
        .order('created_at', ascending: false);

    return (response as List<dynamic>)
        .map((json) => LeadNoteModel.fromJson(json as Map<String, dynamic>))
        .toList();
  }

  @override
  Future<LeadNoteModel> addLeadNote(LeadNoteModel note) async {
    final json = note.toJson(includeId: false);
    if (_userId != null) {
      json['user_id'] = _userId;
    }
    final response = await supabaseClient
        .from('lead_notes')
        .insert(json)
        .select()
        .single();
    return LeadNoteModel.fromJson(response);
  }

  // ── Visits ───────────────────────────────────────────────────────
  @override
  Future<List<LeadVisitModel>> getLeadVisits(String leadId) async {
    final response = await supabaseClient
        .from('lead_visits')
        .select('*')
        .eq('lead_id', leadId)
        .order('created_at', ascending: false);

    return (response as List<dynamic>)
        .map((json) => LeadVisitModel.fromJson(json as Map<String, dynamic>))
        .toList();
  }

  @override
  Future<LeadVisitModel> addLeadVisit(LeadVisitModel visit) async {
    final json = visit.toJson(includeId: false);
    if (_userId != null) {
      json['user_id'] = _userId;
    }
    final response = await supabaseClient
        .from('lead_visits')
        .insert(json)
        .select()
        .single();
    return LeadVisitModel.fromJson(response);
  }

  Future<LeadVisitModel> updateLeadVisit(LeadVisitModel visit) async {
    final json = visit.toJson(includeId: false);
    final response = await supabaseClient
        .from('lead_visits')
        .update(json)
        .eq('id', visit.id)
        .select()
        .single();
    return LeadVisitModel.fromJson(response);
  }

  @override
  Future<void> deleteLeadVisit(String id) async {
    await supabaseClient.from('lead_visits').delete().eq('id', id);
  }

  // ── Tasks ────────────────────────────────────────────────────────
  @override
  Future<List<LeadTaskModel>> getLeadTasks(String leadId) async {
    final response = await supabaseClient
        .from('lead_tasks')
        .select('*, task_logs(*)')
        .eq('lead_id', leadId)
        .order('created_at', ascending: false);

    return (response as List<dynamic>)
        .map((json) => LeadTaskModel.fromJson(json as Map<String, dynamic>))
        .toList();
  }

  @override
  Future<LeadTaskModel> addLeadTask(LeadTaskModel task) async {
    final json = task.toJson(includeId: false);
    if (_userId != null) {
      json['user_id'] = _userId;
    }
    final response = await supabaseClient
        .from('lead_tasks')
        .insert(json)
        .select('*, task_logs(*)')
        .single();
    return LeadTaskModel.fromJson(response);
  }

  @override
  Future<LeadTaskModel> updateLeadTask(LeadTaskModel task) async {
    final json = task.toJson(includeId: false);
    final response = await supabaseClient
        .from('lead_tasks')
        .update(json)
        .eq('id', task.id)
        .select('*, task_logs(*)')
        .single();
    return LeadTaskModel.fromJson(response);
  }

  @override
  Future<void> addTaskLog(String taskId, Map<String, dynamic> log) async {
    final logData = {
      'task_id': taskId,
      'date': DateFormat('yyyy-MM-dd').format(DateFormat('dd-MMM-yyyy').parse(log['date'])),
      'start_time': log['start_time'],
      'end_time': log['end_time'],
      'note': log['note'],
    };
    await supabaseClient.from('task_logs').insert(logData);
  }

  // ── Orders ───────────────────────────────────────────────────────
  @override
  Future<List<LeadOrderModel>> getLeadOrders(String leadId) async {
    final response = await supabaseClient
        .from('lead_orders')
        .select('*, order_payments(*)')
        .or('lead_id.eq.$leadId,customer_id.eq.$leadId')
        .order('created_at', ascending: false);

    return (response as List<dynamic>)
        .map((json) => LeadOrderModel.fromJson(json as Map<String, dynamic>))
        .toList();
  }

  @override
  Future<LeadOrderModel> addLeadOrder(LeadOrderModel order) async {
    final json = order.toJson(includeId: false);
    // the ID typed on the form (web: "ID"); empty -> the database gives the next number of this document type
    json['order_number'] = order.orderNumber.trim();
    json['payment_amount'] = 0;
    json['payment_status'] = 'unpaid';
    // web rule: a document for a converted lead is also linked to its customer
    if (order.customerId.isEmpty && order.leadId.isNotEmpty) {
      try {
        final l = await supabaseClient.from('leads').select('customer_id').eq('id', order.leadId).maybeSingle();
        final cid = l?['customer_id']?.toString() ?? '';
        if (cid.isNotEmpty) json['customer_id'] = cid;
      } catch (_) {}
    }
    final response = await supabaseClient
        .from('lead_orders')
        .insert(json)
        .select('*, order_payments(*)')
        .single();
    return LeadOrderModel.fromJson(response);
  }

  @override
  Future<LeadOrderModel> updateLeadOrder(LeadOrderModel order) async {
    final json = order.toJson(includeId: false);
    // the ID can be changed from the form, as on the web; never blank it
    if (order.orderNumber.trim().isEmpty) json.remove('order_number');
    // the dispatch department owns the dispatch info; the edit form never changes it (same as the web)
    json.remove('dispatch');
    json.remove('created_by_name');
    // a dispatched invoice keeps its warehouse
    if (order.dispatch?['status'] == 'done') json.remove('warehouse_id');
    final response = await supabaseClient
        .from('lead_orders')
        .update(json)
        .eq('id', order.id)
        .select('*, order_payments(*)')
        .single();
    return LeadOrderModel.fromJson(response);
  }

  @override
  Future<void> deleteLeadOrder(String id) async {
    await supabaseClient.from('lead_orders').delete().eq('id', id);
  }

  @override
  Future<OrderPayment> addOrderPayment(OrderPayment payment) async {
    final json = payment.toJson();
    json.remove('id');
    final response = await supabaseClient
        .from('order_payments')
        .insert(json)
        .select()
        .single();
    await _syncPaidTotal(payment.orderId);
    return OrderPayment.fromJson(response);
  }

  @override
  Future<OrderPayment> updateOrderPayment(OrderPayment payment) async {
    final json = payment.toJson();
    json.remove('id');
    final response = await supabaseClient
        .from('order_payments')
        .update(json)
        .eq('id', payment.id)
        .select()
        .single();
    await _syncPaidTotal(payment.orderId);
    return OrderPayment.fromJson(response);
  }

  @override
  Future<void> deleteOrderPayment(String id) async {
    final row = await supabaseClient.from('order_payments').select('order_id').eq('id', id).maybeSingle();
    await supabaseClient.from('order_payments').delete().eq('id', id);
    final orderId = row?['order_id']?.toString() ?? '';
    if (orderId.isNotEmpty) await _syncPaidTotal(orderId);
  }

  /// The invoice's paid amount = all its payments; status unpaid / partial / paid (as the web portal sets it).
  Future<void> _syncPaidTotal(String orderId) async {
    if (orderId.isEmpty) return;
    final order = await supabaseClient.from('lead_orders').select('total_amount').eq('id', orderId).maybeSingle();
    if (order == null) return;
    final rows = await supabaseClient.from('order_payments').select('amount').eq('order_id', orderId) as List<dynamic>;
    final paid = rows.fold<double>(0, (sum, r) => sum + (double.tryParse(r['amount']?.toString() ?? '') ?? 0));
    final total = double.tryParse(order['total_amount']?.toString() ?? '') ?? 0;
    await supabaseClient.from('lead_orders').update({
      'payment_amount': paid,
      'payment_status': paid <= 0 ? 'unpaid' : (paid >= total ? 'paid' : 'partial'),
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', orderId);
  }
}
