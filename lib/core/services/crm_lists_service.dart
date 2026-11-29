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
          .order('order_no')
          .order('name') as List<dynamic>;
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
}
