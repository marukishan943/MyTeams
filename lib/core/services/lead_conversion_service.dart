import 'package:supabase_flutter/supabase_flutter.dart';
import 'crm_lists_service.dart';
import 'lead_stages_service.dart';
import 'role_permission_service.dart';
import '../../features/tasks/crm_task_service.dart';

/// "Convert to Customer" exactly like the web portal:
/// reuse the customer the lead is already linked to, otherwise create the customer from the lead's details
/// (after the same duplicate-number check), then mark the lead with the company's converted stage and link it.
class LeadConversionService {
  LeadConversionService._();

  static SupabaseClient get _db => Supabase.instance.client;

  /// Returns the customer's number. Throws an Exception with a readable message.
  static Future<String> convert(String leadId) async {
    final me = RolePermissionService.instance.userName.isNotEmpty
        ? RolePermissionService.instance.userName
        : (_db.auth.currentUser?.email ?? '');

    final lead = await _db.from('leads').select('*').eq('id', leadId).maybeSingle();
    if (lead == null) throw Exception('This lead no longer exists.');

    String? customerId = lead['customer_id']?.toString();
    String customerNumber = '';

    if (customerId != null && customerId.isNotEmpty) {
      final existing = await _db.from('customers').select('id, customer_number').eq('id', customerId).maybeSingle();
      if (existing != null) {
        customerNumber = existing['customer_number']?.toString() ?? '';
      } else {
        customerId = null; // the linked customer was deleted: make a new one
      }
    }

    if (customerId == null || customerId.isEmpty) {
      final phone = (lead['phone'] ?? '').toString();
      final owner = await CrmListsService.phoneOwner(phone, excludeLeadId: leadId);
      if (owner != null) {
        throw Exception('Cannot convert: this mobile number is already used by $owner.');
      }
      final cats = await CrmListsService.customerCategories();
      String v(String k) => (lead[k] ?? '').toString();
      final created = await _db.from('customers').insert({
        'customer_number': '', // the database gives the next number
        'name': v('name'),
        'company': v('company'),
        'phone': phone,
        'email': v('email'),
        'website': v('website'),
        'gst': v('gst'),
        'territory': v('territory'),
        'street': v('street'),
        'area': v('area'),
        'lat_long': v('lat_long'),
        'city': v('city'),
        'state': v('state'),
        'pincode': v('pincode'),
        'country': v('country'),
        'address': v('address'),
        'reference': v('contact_reference'),
        'staff_name': v('staff_name'),
        'category': cats.defaultName,
        'status': 'Active',
        'created_by': me,
        if (_db.auth.currentUser?.id != null) 'user_id': _db.auth.currentUser!.id,
      }).select('id, customer_number').single();
      customerId = created['id'].toString();
      customerNumber = created['customer_number']?.toString() ?? '';
    }

    final stages = LeadStagesService.instance;
    final converted = stages.convertedKey;
    final oldStage = (lead['stage'] ?? '').toString();
    await _db.from('leads').update({
      'stage': converted,
      'is_closed': stages.isClosed(converted),
      'customer_id': customerId,
      'updated_by_name': me,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', leadId);

    // automatic follow-ups: the converted stage may start its own cycle (web runLeadFollowups)
    if (oldStage != converted) {
      final staff = (lead['staff_name'] ?? '').toString();
      await FollowupEngine.afterLeadSaved(
          leadId: leadId, stage: converted, staffName: staff, previousStage: oldStage, previousStaff: staff);
    }

    // history note like the other stage changes
    if (oldStage != converted) {
      try {
        await _db.from('lead_notes').insert({
          'lead_id': leadId,
          'content': '[author: ${me.toUpperCase()}]\nStage changed: ${stages.of(oldStage).name} > ${stages.of(converted).name}'
              '\nConverted to customer #$customerNumber',
          if (_db.auth.currentUser?.id != null) 'user_id': _db.auth.currentUser!.id,
        });
      } catch (_) {}
    }
    return customerNumber;
  }
}
