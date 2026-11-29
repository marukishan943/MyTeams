import 'package:supabase_flutter/supabase_flutter.dart';
import '../../domain/entities/lead.dart';
import '../../domain/entities/lead_enums.dart';
import '../../domain/entities/lead_stats.dart';
import '../../domain/entities/lead_note.dart';
import '../../domain/entities/lead_visit.dart';
import '../../domain/entities/lead_task.dart';
import '../../domain/entities/lead_order.dart';
import '../../domain/repositories/lead_repository.dart';
import '../datasources/lead_remote_data_source.dart';
import '../models/lead_model.dart';
import '../models/lead_note_model.dart';
import '../models/lead_visit_model.dart';
import '../models/lead_task_model.dart';
import '../models/lead_order_model.dart';

/// Leads and everything attached to them, straight from the shared Supabase database (the rows the web
/// portal shows). No local / sample data: when the database refuses or the phone is offline, the user is told,
/// instead of a change that only looks saved.
class LeadRepositoryImpl implements LeadRepository {
  final LeadRemoteDataSource remoteDataSource;

  LeadRepositoryImpl(this.remoteDataSource);

  /// runs [call]; turns any failure into a short message for the user
  Future<T> _run<T>(String action, Future<T> Function() call) async {
    try {
      return await call();
    } on PostgrestException catch (e) {
      throw Exception('Could not $action: ${e.message}');
    } catch (e) {
      final text = e.toString();
      if (text.startsWith('Exception: Could not')) rethrow;
      throw Exception('Could not $action. Please check your internet connection and try again.');
    }
  }

  @override
  Future<List<Lead>> getLeads({LeadStage? stage, bool? isClosed}) =>
      _run('load leads', () => remoteDataSource.getLeads(stage: stage, isClosed: isClosed));

  @override
  Future<Lead> getLeadById(String id) => _run('open this lead', () => remoteDataSource.getLeadById(id));

  @override
  Future<Lead> createLead(Lead lead) => _run('save the lead', () => remoteDataSource.createLead(LeadModel.fromEntity(lead)));

  @override
  Future<Lead> updateLead(Lead lead) => _run('update the lead', () => remoteDataSource.updateLead(LeadModel.fromEntity(lead)));

  @override
  Future<void> deleteLead(String id) => _run('delete the lead', () => remoteDataSource.deleteLead(id));

  @override
  Future<LeadStats> getLeadStats() => _run('load lead counts', () => remoteDataSource.getLeadStats());

  // ── Notes ────────────────────────────────────────────────────────
  @override
  Future<List<LeadNote>> getLeadNotes(String leadId) => _run('load notes', () => remoteDataSource.getLeadNotes(leadId));

  @override
  Future<LeadNote> addLeadNote(LeadNote note) => _run('save the note', () => remoteDataSource.addLeadNote(LeadNoteModel.fromEntity(note)));

  // ── Visits ───────────────────────────────────────────────────────
  @override
  Future<List<LeadVisit>> getLeadVisits(String leadId) => _run('load visits', () => remoteDataSource.getLeadVisits(leadId));

  @override
  Future<LeadVisit> addLeadVisit(LeadVisit visit) =>
      _run('save the visit', () => remoteDataSource.addLeadVisit(LeadVisitModel.fromEntity(visit)));

  @override
  Future<LeadVisit> updateLeadVisit(LeadVisit visit) =>
      _run('update the visit', () => remoteDataSource.updateLeadVisit(LeadVisitModel.fromEntity(visit)));

  @override
  Future<void> deleteLeadVisit(String id) => _run('delete the visit', () => remoteDataSource.deleteLeadVisit(id));

  // ── Tasks ────────────────────────────────────────────────────────
  @override
  Future<List<LeadTask>> getLeadTasks(String leadId) => _run('load tasks', () => remoteDataSource.getLeadTasks(leadId));

  @override
  Future<LeadTask> addLeadTask(LeadTask task) => _run('save the task', () => remoteDataSource.addLeadTask(LeadTaskModel.fromEntity(task)));

  @override
  Future<LeadTask> updateLeadTask(LeadTask task) =>
      _run('update the task', () => remoteDataSource.updateLeadTask(LeadTaskModel.fromEntity(task)));

  @override
  Future<void> addTaskLog(String taskId, Map<String, dynamic> log) => _run('save the task history', () => remoteDataSource.addTaskLog(taskId, log));

  // ── Orders ───────────────────────────────────────────────────────
  @override
  Future<List<LeadOrder>> getLeadOrders(String leadId) => _run('load sales', () => remoteDataSource.getLeadOrders(leadId));

  @override
  Future<LeadOrder> addLeadOrder(LeadOrder order) => _run('save the order', () => remoteDataSource.addLeadOrder(LeadOrderModel.fromEntity(order)));

  @override
  Future<LeadOrder> updateLeadOrder(LeadOrder order) =>
      _run('update the order', () => remoteDataSource.updateLeadOrder(LeadOrderModel.fromEntity(order)));

  @override
  Future<void> deleteLeadOrder(String id) => _run('delete the order', () => remoteDataSource.deleteLeadOrder(id));

  @override
  Future<OrderPayment> addOrderPayment(OrderPayment payment) => _run('save the payment', () => remoteDataSource.addOrderPayment(payment));

  @override
  Future<OrderPayment> updateOrderPayment(OrderPayment payment) =>
      _run('update the payment', () => remoteDataSource.updateOrderPayment(payment));

  @override
  Future<void> deleteOrderPayment(String id) => _run('delete the payment', () => remoteDataSource.deleteOrderPayment(id));
}
