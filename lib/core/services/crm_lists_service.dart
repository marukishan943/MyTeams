import 'dart:typed_data';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'role_permission_service.dart';

/// Pick-lists shared with the web portal, read from the same tables (never hard-coded in the app):
/// territories from Settings → Lists (settings_lists, list_type 'territory') and the active team members.
class CrmListsService {
  CrmListsService._();

  static SupabaseClient get _db => Supabase.instance.client;

  /// Territory names in the web's order; [defaultName] is the one marked as default (empty if none).
  static Future<({List<String> names, String defaultName})> territories() async {
    try {
      final rows = await _db
          .from('settings_lists')
          .select('name, is_default, order_no')
          .eq('list_type', 'territory')
          .order('order_no', ascending: true)
          .order('name', ascending: true) as List<dynamic>;
      final names = <String>[];
      var def = '';
      for (final r in rows) {
        final name = (r['name'] ?? '').toString().trim();
        if (name.isEmpty || names.contains(name)) continue;
        names.add(name);
        if (r['is_default'] == true && def.isEmpty) def = name;
      }
      return (names: names, defaultName: def);
    } catch (_) {
      return (names: <String>[], defaultName: '');
    }
  }

  /// Active team members' full names (row-level security returns only this company's people).
  static Future<List<String>> staff() async {
    try {
      final rows = await _db
          .from('team_users')
          .select('first_name, last_name, is_active')
          .order('first_name', ascending: true) as List<dynamic>;
      final names = <String>[];
      for (final r in rows) {
        if (r['is_active'] == false) continue;
        final full = [(r['first_name'] ?? '').toString().trim(), (r['last_name'] ?? '').toString().trim()]
            .where((s) => s.isNotEmpty)
            .join(' ');
        if (full.isNotEmpty && !names.contains(full)) names.add(full);
      }
      return names;
    } catch (_) {
      return <String>[];
    }
  }

  /// The signed-in person if they are in [names] (case-insensitive), else the first name, else ''.
  static String defaultStaff(List<String> names) {
    final me = RolePermissionService.instance.userName.trim().toLowerCase();
    for (final n in names) {
      if (n.trim().toLowerCase() == me) return n;
    }
    return names.isNotEmpty ? names.first : '';
  }

  // ─── Customer categories (web: Settings > Customer Categories, table customer_categories) ───
  static const List<String> _defaultCategories = ['New', 'Bronze', 'Silver', 'Gold', 'Platinum'];

  /// Category names in the web's order; [defaultName] = the one marked default (web portal rule), else the first.
  static Future<({List<String> names, String defaultName})> customerCategories() async {
    try {
      final rows = await _db.from('customer_categories').select('name, is_default, order_no').order('order_no', ascending: true) as List<dynamic>;
      final names = <String>[];
      var def = '';
      for (final r in rows) {
        final n = (r['name'] ?? '').toString().trim();
        if (n.isEmpty || names.contains(n)) continue;
        names.add(n);
        if (r['is_default'] == true && def.isEmpty) def = n;
      }
      if (names.isNotEmpty) return (names: names, defaultName: def.isNotEmpty ? def : names.first);
    } catch (_) {}
    return (names: _defaultCategories, defaultName: 'New');
  }

  // ─── Company's own fields (web: Settings > Custom Fields), e.g. Sales "NOTE" ───
  /// Active custom fields of a module ('order' = sales documents), in the web's order.
  /// The old REFERANCE field is skipped, exactly as the web portal does.
  static Future<List<CustomFieldDef>> customFields(String module, {List<String> skip = const ['reference']}) async {
    try {
      final rows = await _db
          .from('custom_fields')
          .select('field_key, label, field_type, options, is_required, is_multiple, order_no')
          .eq('module', module)
          .eq('is_active', true)
          .order('order_no', ascending: true) as List<dynamic>;
      return rows
          .map((r) => CustomFieldDef(
                key: (r['field_key'] ?? '').toString(),
                label: (r['label'] ?? r['field_key'] ?? '').toString(),
                type: (r['field_type'] ?? 'text').toString(),
                options: (r['options'] is List) ? (r['options'] as List).map((e) => e.toString()).toList() : const [],
                required: r['is_required'] == true,
                multiple: r['is_multiple'] == true,
              ))
          .where((f) => f.key.isNotEmpty && !skip.contains(f.key))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  // ─── Lead sources / campaigns (web: Settings > Sources, Settings > Campaigns) ───
  static const List<({String key, String name})> _defaultSources = [
    (key: 'call', name: 'Call'),
    (key: 'email', name: 'Email'),
    (key: 'website', name: 'Website'),
    (key: 'reference', name: 'Reference'),
    (key: 'other', name: 'Other'),
  ];

  /// The company's lead sources in the web's order; [defaultKey] = the one marked default, else the first.
  static Future<({List<({String key, String name})> items, String defaultKey})> leadSources() async {
    try {
      final rows = await _db.from('lead_sources').select('key, name, is_default, order_no').order('order_no', ascending: true) as List<dynamic>;
      final items = <({String key, String name})>[];
      var def = '';
      for (final r in rows) {
        final k = (r['key'] ?? '').toString().trim();
        if (k.isEmpty || items.any((e) => e.key == k)) continue;
        items.add((key: k, name: (r['name'] ?? k).toString()));
        if (r['is_default'] == true && def.isEmpty) def = k;
      }
      if (items.isNotEmpty) return (items: items, defaultKey: def.isNotEmpty ? def : items.first.key);
    } catch (_) {}
    return (items: _defaultSources, defaultKey: 'call');
  }

  /// Campaign names; the web shows the Campaign field only when the company has at least one.
  static Future<List<String>> campaigns() async {
    try {
      final rows = await _db.from('lead_campaigns').select('name, order_no').order('order_no', ascending: true) as List<dynamic>;
      return rows.map((r) => (r['name'] ?? '').toString().trim()).where((n) => n.isNotEmpty).toSet().toList();
    } catch (_) {
      return const [];
    }
  }

  /// web: Settings > Customer Settings > "Optional Phone" (phone not required on leads / customers)
  static Future<bool> phoneOptional() async {
    try {
      final row = await _db.from('company_settings').select('customer_settings').limit(1).maybeSingle();
      final cs = row?['customer_settings'];
      return cs is Map && cs['optional_phone'] == true;
    } catch (_) {
      return false;
    }
  }

  /// Uploads a lead photo to the shared file store (the bucket the web uses) and returns its web link,
  /// so the photo can be seen on every phone and on the website.
  static Future<String> uploadLeadImage(Uint8List bytes, String fileName) async {
    String company = 'company';
    try {
      final id = await _db.rpc('current_company_id');
      if (id != null && id.toString().isNotEmpty) company = id.toString();
    } catch (_) {}
    final ext = fileName.contains('.') ? fileName.split('.').last.toLowerCase() : 'jpg';
    final path = 'lead-images/$company/${DateTime.now().microsecondsSinceEpoch}.$ext';
    await _db.storage.from('crm-files').uploadBinary(
          path,
          bytes,
          fileOptions: FileOptions(contentType: ext == 'png' ? 'image/png' : 'image/jpeg'),
        );
    return _db.storage.from('crm-files').getPublicUrl(path);
  }

  // ─── Duplicate mobile numbers (web: Settings > Customer Settings > "Contacts Duplicate") ───
  /// true when the company allows the same mobile number on more than one lead / customer
  static Future<bool> duplicatesAllowed() async {
    try {
      final row = await _db.from('company_settings').select('customer_settings').limit(1).maybeSingle();
      final cs = row?['customer_settings'];
      return cs is Map && cs['contacts_duplicate'] == true;
    } catch (_) {
      return false;
    }
  }

  /// Same check as the web portal: who else in the company already has this number?
  /// Returns e.g. "Lead #4130 SOLARIZ GREEN POWER (staff: Sachin Chauhan)", or null when the number is free
  /// (or the company allows duplicates, or the check could not be made).
  static Future<String?> phoneOwner(String phone, {String? excludeLeadId, String? excludeCustomerId}) async {
    final digits = phone.replaceAll(RegExp(r'\D'), '');
    if (digits.length < 6) return null;
    if (await duplicatesAllowed()) return null;
    try {
      final rows = await _db.rpc('find_phone_owner', params: {
        'p_phone': phone,
        'p_exclude_lead': (excludeLeadId == null || excludeLeadId.isEmpty) ? null : excludeLeadId,
        'p_exclude_customer': (excludeCustomerId == null || excludeCustomerId.isEmpty) ? null : excludeCustomerId,
      }) as List<dynamic>;
      if (rows.isEmpty) return null;
      final o = Map<String, dynamic>.from(rows.first as Map);
      final name = (o['name'] ?? '').toString();
      final company = (o['company'] ?? '').toString();
      final who = company.isNotEmpty && company != name ? '$name ($company)' : name;
      final staff = (o['staff_name'] ?? '').toString();
      return '${o['kind'] == 'lead' ? 'Lead' : 'Customer'} #${o['number']} $who${staff.isNotEmpty ? ' (staff: $staff)' : ''}';
    } catch (_) {
      return null;
    }
  }
}

/// One custom field the company set up on the web portal.
class CustomFieldDef {
  final String key;
  final String label;
  /// 'text', 'dropdown', 'number', 'date', 'time', 'textarea', 'checkboxes', 'radiobuttons', ...
  final String type;
  final List<String> options;
  final bool required;
  /// a dropdown that allows more than one choice (values are saved joined with ", " like the web)
  final bool multiple;

  const CustomFieldDef({required this.key, required this.label, this.type = 'text', this.options = const [], this.required = false, this.multiple = false});
}
