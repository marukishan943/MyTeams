import 'package:supabase_flutter/supabase_flutter.dart';
import '../../../../core/services/role_permission_service.dart';
import '../models/customer_model.dart';
import '../models/customer_note_model.dart';

abstract class CustomerRemoteDataSource {
  Future<List<CustomerModel>> getCustomers({String? searchQuery, String? category, String? staffName});
  Future<CustomerModel> getCustomerById(String id);
  Future<CustomerModel> createCustomer(CustomerModel customer);
  Future<CustomerModel> updateCustomer(CustomerModel customer);
  Future<void> deleteCustomer(String id);
  Future<List<CustomerNoteModel>> getCustomerNotes(String customerId);
  Future<CustomerNoteModel> addCustomerNote(CustomerNoteModel note);
  Future<void> deleteCustomerNote(String noteId);
}

/// Customers straight from the shared Supabase database (same rows the web portal shows).
/// No local / sample data: a failed save is reported to the user instead of looking saved.
class CustomerRemoteDataSourceImpl implements CustomerRemoteDataSource {
  final SupabaseClient supabaseClient;

  CustomerRemoteDataSourceImpl(this.supabaseClient);

  String? get _userId => supabaseClient.auth.currentUser?.id;

  // Supabase/PostgREST returns at most 1000 rows per request, so page through.
  static const int _pageSize = 1000;

  /// readable message for the user from a database error
  Exception _friendly(Object e, String action) {
    if (e is PostgrestException) return Exception('Could not $action: ${e.message}');
    return Exception('Could not $action. Please check your internet connection and try again.');
  }

  @override
  Future<List<CustomerModel>> getCustomers({String? searchQuery, String? category, String? staffName}) async {
    try {
      final all = <CustomerModel>[];
      for (var from = 0;; from += _pageSize) {
        var query = supabaseClient.from('customers').select('*').neq('customer_number', 'SYS_CONFIG');
        if (category != null && category.isNotEmpty && category != 'All') {
          query = query.eq('category', category);
        }
        if (staffName != null && staffName.isNotEmpty && staffName != 'All') {
          query = query.ilike('staff_name', '%$staffName%');
        }
        final page = await query.order('created_at', ascending: false).order('id').range(from, from + _pageSize - 1) as List<dynamic>;
        all.addAll(page.map((json) => CustomerModel.fromJson(json as Map<String, dynamic>)));
        if (page.length < _pageSize) break;
      }
      return all;
    } catch (e) {
      throw _friendly(e, 'load customers');
    }
  }

  @override
  Future<CustomerModel> getCustomerById(String id) async {
    try {
      final response = await supabaseClient.from('customers').select('*').eq('id', id).single();
      return CustomerModel.fromJson(response);
    } catch (e) {
      throw _friendly(e, 'open this customer');
    }
  }

  @override
  Future<CustomerModel> createCustomer(CustomerModel customer) async {
    try {
      final json = customer.toJson(includeId: false);
      // the ID typed on the form (web: "ID"); empty -> the database assigns the next number of this company
      json['customer_number'] = customer.customerNumber.trim();
      // "Created by" = the signed-in person, as on the web portal
      final me = RolePermissionService.instance.userName;
      json['created_by'] = me.isNotEmpty ? me : (supabaseClient.auth.currentUser?.email ?? '');
      if (_userId != null) json['user_id'] = _userId;
      final response = await supabaseClient.from('customers').insert(json).select().single();
      return CustomerModel.fromJson(response);
    } catch (e) {
      throw _friendly(e, 'save the customer');
    }
  }

  @override
  Future<CustomerModel> updateCustomer(CustomerModel customer) async {
    try {
      final json = customer.toJson(includeId: false);
      // never change who created it from an edit; the ID can be changed, as on the web
      json.remove('created_by');
      if (customer.customerNumber.trim().isEmpty) json.remove('customer_number');
      final response = await supabaseClient.from('customers').update(json).eq('id', customer.id).select().single();
      return CustomerModel.fromJson(response);
    } catch (e) {
      throw _friendly(e, 'update the customer');
    }
  }

  @override
  Future<void> deleteCustomer(String id) async {
    try {
      await supabaseClient.from('customers').delete().eq('id', id);
    } catch (e) {
      throw _friendly(e, 'delete the customer');
    }
  }

  // ─── Customer Notes ──────────────────────────────────────────────
  @override
  Future<List<CustomerNoteModel>> getCustomerNotes(String customerId) async {
    try {
      final response = await supabaseClient
          .from('customer_notes')
          .select('*')
          .eq('customer_id', customerId)
          .order('created_at', ascending: false);
      return (response as List<dynamic>).map((json) => CustomerNoteModel.fromJson(json as Map<String, dynamic>)).toList();
    } catch (e) {
      throw _friendly(e, 'load notes');
    }
  }

  @override
  Future<CustomerNoteModel> addCustomerNote(CustomerNoteModel note) async {
    try {
      final json = note.toJson(includeId: false);
      if (_userId != null) json['user_id'] = _userId;
      final response = await supabaseClient.from('customer_notes').insert(json).select().single();
      return CustomerNoteModel.fromJson(response);
    } catch (e) {
      throw _friendly(e, 'save the note');
    }
  }

  @override
  Future<void> deleteCustomerNote(String noteId) async {
    try {
      await supabaseClient.from('customer_notes').delete().eq('id', noteId);
    } catch (e) {
      throw _friendly(e, 'delete the note');
    }
  }
}
