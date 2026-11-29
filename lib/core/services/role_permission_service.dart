import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// Centralized role-based access control and permissions service for MyTeams.
/// Controls what Admins, Managers, and Staff can view, add, edit, and delete.
class RolePermissionService extends ChangeNotifier {
  RolePermissionService._();
  static final RolePermissionService instance = RolePermissionService._();

  String _currentRole = 'Staff';
  Map<String, dynamic> _permissions = {};
  bool _isInitialized = false;

  String get currentRole => _currentRole;
  Map<String, dynamic> get permissions => Map.unmodifiable(_permissions);
  bool get isInitialized => _isInitialized;

  bool get isAdmin => _currentRole.trim().toLowerCase() == 'admin';
  bool get isManager => _currentRole.trim().toLowerCase() == 'manager';
  bool get isStaff => !isAdmin && !isManager;

  // ─── Default Fallback Permissions ──────────────────────────────────
  static final Map<String, dynamic> defaultAdminPermissions = {
    'location_tracking': false,
    'visits': false,
    'tasks': true,
    'leads': {'enabled': true, 'add': true, 'edit': true, 'delete': true, 'reports': true},
    'customers': {'enabled': true, 'add': true, 'edit': true, 'delete': true},
    'quotations': true,
    'proforma_invoices': {'enabled': true, 'add': true, 'edit': true, 'delete': true},
    'invoices': {'enabled': true, 'add': true, 'edit': true, 'delete': true, 'reports': true},
    'orders': true,
    'inventory': {'enabled': true, 'add': true},
    'payments': true,
    'attendance': false,
    'leaves': true,
    'expenses': {'enabled': true, 'add': true, 'edit': true, 'decision': true, 'delete': true, 'reports': true},
    'forms': true,
    'pms': false,
    'payroll': false,
    'users': {'enabled': true, 'add': true, 'edit': true, 'delete': true},
  };

  static final Map<String, dynamic> defaultManagerPermissions = {
    'location_tracking': false,
    'visits': false,
    'tasks': true,
    'leads': {'enabled': true, 'add': true, 'edit': true, 'delete': false, 'reports': true},
    'customers': {'enabled': true, 'add': true, 'edit': true, 'delete': false},
    'quotations': true,
    'proforma_invoices': {'enabled': true, 'add': true, 'edit': true, 'delete': false},
    'invoices': {'enabled': true, 'add': true, 'edit': true, 'delete': false, 'reports': true},
    'orders': true,
    'inventory': {'enabled': true, 'add': false},
    'payments': false,
    'attendance': false,
    'leaves': false,
    'expenses': {'enabled': true, 'add': true, 'edit': true, 'decision': true, 'delete': false, 'reports': true},
    'forms': false,
    'pms': false,
    'payroll': false,
    'users': {'enabled': false, 'add': false, 'edit': false, 'delete': false},
  };

  static final Map<String, dynamic> defaultStaffPermissions = {
    'location_tracking': true,
    'visits': true,
    'tasks': true,
    'leads': {'enabled': true, 'add': true, 'edit': true, 'delete': false, 'reports': false},
    'customers': {'enabled': true, 'add': true, 'edit': false, 'delete': false},
    'quotations': true,
    'proforma_invoices': {'enabled': true, 'add': true, 'edit': false, 'delete': false},
    'invoices': {'enabled': false, 'add': false, 'edit': false, 'delete': false, 'reports': false},
    'orders': true,
    'inventory': {'enabled': true, 'add': false},
    'payments': false,
    'attendance': true,
    'leaves': true,
    'expenses': {'enabled': true, 'add': true, 'edit': false, 'decision': false, 'delete': false, 'reports': false},
    'forms': true,
    'pms': false,
    'payroll': false,
    'users': {'enabled': false, 'add': false, 'edit': false, 'delete': false},
  };

  // ─── Signed-in user & company (shown in the menu / dashboard) ─────
  String _userName = '';
  String _companyName = '';
  String get userName => _userName;
  String get companyName => _companyName;

  /// Forget everything about the previous user (call on sign-out).
  void clear() {
    _currentRole = 'Staff';
    _permissions = {};
    _userName = '';
    _companyName = '';
    _isInitialized = false;
    notifyListeners();
  }

  /// Company name from the database's my_account() (the same call the web portal makes at login).
  void setCompanyName(String name) {
    _companyName = name;
    notifyListeners();
  }

  // ─── Cloud Sync ───────────────────────────────────────────────────
  /// Loads the user's role and its rights exactly like the web portal: the role name from team_users,
  /// its permissions from the roles table (matched by name, then by access level), else the defaults.
  Future<void> syncPermissions() async {
    try {
      final client = Supabase.instance.client;
      final user = client.auth.currentUser;
      final email = (user?.email ?? '').trim();

      String roleName = 'Staff';

      // 1. The current user's row in team_users (row-level security only returns their own company)
      if (email.isNotEmpty) {
        try {
          final teamRes = await client
              .from('team_users')
              .select('first_name, last_name, role')
              .ilike('email', email)
              .maybeSingle();

          if (teamRes != null) {
            if (teamRes['role'] != null && teamRes['role'].toString().trim().isNotEmpty) {
              roleName = teamRes['role'].toString();
            }
            _userName = '${teamRes['first_name'] ?? ''} ${teamRes['last_name'] ?? ''}'.trim();
          }
        } catch (_) {}
      }

      _currentRole = roleName;
      // Admin / Manager / Staff level comes from the role name, as on the web portal and in the database
      final lower = roleName.trim().toLowerCase();

      // 2. Role permissions from the 'roles' table: by name, else by its access level
      try {
        final roles = await client.from('roles').select('name, access, permissions');
        Map<String, dynamic>? match;
        for (final r in (roles as List)) {
          if (r is Map && (r['name'] ?? '').toString().trim().toLowerCase() == lower) match = Map<String, dynamic>.from(r);
        }
        match ??= (roles).cast<dynamic>().whereType<Map>().map((r) => Map<String, dynamic>.from(r)).firstWhere(
              (r) => (r['access'] ?? '').toString().trim().toLowerCase() == lower,
              orElse: () => <String, dynamic>{},
            );
        if (match.isNotEmpty) {
          if (match['permissions'] is Map) {
            _permissions = Map<String, dynamic>.from(match['permissions'] as Map);
            _isInitialized = true;
            notifyListeners();
            return;
          }
        }
      } catch (_) {}

      // 3. Fallback to SYS_CONFIG customer record
      try {
        final sysRes = await client
            .from('customers')
            .select('company')
            .eq('customer_number', 'SYS_CONFIG')
            .maybeSingle();

        if (sysRes != null && sysRes['company'] != null) {
          final parsed = jsonDecode(sysRes['company'] as String);
          if (parsed is Map && parsed['roles'] is List) {
            final rolesList = parsed['roles'] as List;
            final matched = rolesList.firstWhere(
              (r) => r is Map && r['name'].toString().toLowerCase() == roleName.toLowerCase(),
              orElse: () => null,
            );
            if (matched != null && matched['permissions'] is Map) {
              _permissions = Map<String, dynamic>.from(matched['permissions'] as Map);
              _isInitialized = true;
              notifyListeners();
              return;
            }
          }
        }
      } catch (_) {}

      // 4. Fallback defaults by role
      if (roleName.toLowerCase() == 'admin') {
        _permissions = Map<String, dynamic>.from(defaultAdminPermissions);
      } else if (roleName.toLowerCase() == 'manager') {
        _permissions = Map<String, dynamic>.from(defaultManagerPermissions);
      } else {
        _permissions = Map<String, dynamic>.from(defaultStaffPermissions);
      }

      _isInitialized = true;
      notifyListeners();
    } catch (e) {
      debugPrint('Error syncing role permissions: $e');
    }
  }

  // ─── Granular Permission Checks ───────────────────────────────────

  /// The role's setting for [module]; a role saved without it gets its level's default (as on the web portal)
  dynamic _module(String module) {
    if (_permissions.containsKey(module)) return _permissions[module];
    final defaults = isAdmin ? defaultAdminPermissions : isManager ? defaultManagerPermissions : defaultStaffPermissions;
    return defaults[module];
  }

  /// Checks if a module is enabled for the current role (Admin: always)
  bool canViewModule(String module) {
    if (isAdmin) return true;
    final mod = _module(module);
    if (mod is bool) return mod;
    if (mod is Map) return mod['enabled'] == true;
    return false;
  }

  // ─── Modules the mobile app has screens for (shown on the dashboard / menu by role) ───
  bool get canOpenLeads => canViewModule('leads');
  bool get canOpenCustomers => canViewModule('customers');
  bool get canOpenSales =>
      canViewModule('invoices') || canViewModule('proforma_invoices') || canViewModule('quotations') || canViewModule('orders');

  /// Checks if the current role can add records in [module]
  bool canAdd(String module) {
    if (isAdmin) return true;
    final mod = _permissions[module];
    if (mod is Map) return mod['add'] == true;
    return false;
  }

  /// Checks if the current role can edit records in [module]
  bool canEdit(String module) {
    if (isAdmin) return true;
    final mod = _permissions[module];
    if (mod is Map) return mod['edit'] == true;
    return false;
  }

  /// Checks if the current role can delete records in [module]
  bool canDelete(String module) {
    if (isAdmin) return true;
    final mod = _permissions[module];
    if (mod is Map) return mod['delete'] == true;
    return false;
  }

  /// Checks if the current role can view reports / export in [module]
  bool canReport(String module) {
    if (isAdmin) return true;
    final mod = _permissions[module];
    if (mod is Map) return mod['reports'] == true;
    return false;
  }

  /// Checks if the current role has decision power (e.g. Approve/Reject expenses)
  bool canDecide(String module) {
    if (isAdmin) return true;
    final mod = _permissions[module];
    if (mod is Map) return mod['decision'] == true;
    return false;
  }

  // ─── High-Level Convenience Getters ──────────────────────────────
  bool get canAddLead => canAdd('leads');
  bool get canEditLead => canEdit('leads');
  bool get canDeleteLead => canDelete('leads');
  bool get canReportLead => canReport('leads');

  bool get canAddCustomer => canAdd('customers');
  bool get canEditCustomer => canEdit('customers');
  bool get canDeleteCustomer => canDelete('customers');

  bool get canAddSales =>
      isAdmin ||
      canAdd('proforma_invoices') ||
      canAdd('invoices') ||
      _permissions['orders'] == true;

  bool get canAddExpense => canAdd('expenses');
  bool get canDecideExpense => canDecide('expenses');
  bool get canDeleteExpense => canDelete('expenses');
}
