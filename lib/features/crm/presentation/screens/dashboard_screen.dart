import '../../../../core/services/role_permission_service.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import '../../../../widgets/app_dialogs.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../../../../core/di/injection_container.dart';
import '../../../auth/domain/repositories/auth_repository.dart';
import '../../../auth/presentation/bloc/auth_bloc.dart';
import '../../../auth/presentation/bloc/auth_event.dart';
import '../../../tasks/crm_task_service.dart';
import '../../../geo/geo_punch.dart';
import '../../../geo/screens/punch_card.dart';
import '../../data/services/dispatch_service.dart';
import 'add_proforma_invoice_screen.dart';
import '../bloc/sales_bloc.dart';
import '../../../../core/services/notification_service.dart';
import '../../../../widgets/motion.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key});

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  Map<String, bool> _moduleVisibility = {
    'leads': true,
    'customers': true,
    'sales': true,
    'expenses': true,
    'reports': true,
    'settings': true,
  };

  @override
  void initState() {
    super.initState();
    _fetchModuleVisibility();
    _loadGeo();
  }

  /// GPS tracking (web flag geo_tracking): Punch card for tracked people, Geo Tracking tile for them and
  /// for those who see their team. Nothing shows for a company with the switch off.
  final GeoPunch _geo = GeoPunch.instance;
  bool get _showTracking => _geo.showTile;

  void _loadGeo() {
    _geo.addListener(_geoChanged);
    _geo.start();
  }

  void _geoChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _geo.removeListener(_geoChanged);
    super.dispose();
  }

  /// company has Tasks & Follow-ups on (web flag task_manager)
  bool _taskManager = false;
  /// pending tasks due by the end of today (overdue + today), shown on the Tasks tile
  int _tasksDue = 0;

  Future<void> _loadTasks() async {
    try {
      final s = await CrmTaskService.settings(force: true);
      var due = 0;
      if (s.taskManager) {
        final now = DateTime.now();
        final endOfToday = DateTime(now.year, now.month, now.day + 1).toUtc().toIso8601String();
        var q = Supabase.instance.client.from('crm_tasks').select('id').eq('status', 'pending').lt('due_at', endOfToday);
        // Admin / Manager: everyone they can see (web sidebar badge); Staff: their own
        if (!CrmTaskService.canAssign) q = q.eq('assigned_to', RolePermissionService.instance.userName);
        final rows = await q as List<dynamic>;
        due = rows.length;
      }
      if (mounted) {
        setState(() {
          _taskManager = s.taskManager;
          _tasksDue = due;
        });
      }
    } catch (_) {}
  }

  Future<void> _openTasks() async {
    await context.push('/tasks');
    _loadTasks();
  }

  /// Dispatch tile (web Dispatch box): the dispatch department, Admin, and anyone with invoices in the dispatch flow
  bool _showDispatch = false;
  /// invoices waiting for dispatch, shown on the tile
  int _dispatchPending = 0;

  Future<void> _loadDispatch() async {
    try {
      final db = Supabase.instance.client;
      var pending = 0;
      var any = DispatchService.canAct;
      if (DispatchService.roleCanDispatch) {
        final q = await db.rpc('dispatch_queue');
        if (q is Map) {
          pending = (q['orders'] as List? ?? const [])
              .where((o) => o is Map && o['dispatch'] is Map && (o['dispatch'] as Map)['status'] == 'pending')
              .length;
        }
      } else {
        final rows = await db
            .from('lead_orders')
            .select('id')
            .eq('type', 'invoice')
            .neq('status', 'cancelled')
            .eq('dispatch->>status', 'pending') as List<dynamic>;
        pending = rows.length;
        if (!any) {
          final one = await db.from('lead_orders').select('id').eq('type', 'invoice').not('dispatch', 'is', null).limit(1) as List<dynamic>;
          any = one.isNotEmpty;
        }
      }
      if (mounted) {
        setState(() {
          _showDispatch = any || pending > 0;
          _dispatchPending = pending;
        });
      }
    } catch (_) {}
  }

  Future<void> _openDispatch() async {
    await context.push('/dispatch');
    _loadDispatch();
  }

  /// false until role rights, module visibility, Tasks and Dispatch are known: the tiles then appear
  /// together instead of Tasks / Dispatch popping in a moment later
  bool _ready = false;

  Future<void> _fetchModuleVisibility() async {
    try {
      // Sync current role permissions
      await RolePermissionService.instance.syncPermissions();
      await Future.wait([_loadTasks(), _loadDispatch(), _loadModuleVisibility()])
          .timeout(const Duration(seconds: 12));
    } catch (_) {
      // slow / no network: show what is known
    }
    if (mounted && !_ready) setState(() => _ready = true);
    // reminders: ask once for permission, plan them from my tasks, open the screen of a tapped notification
    final n = NotificationService.instance;
    if (n.enabled.value) await n.askPermission();
    n.sync();
    n.openPendingIfAny();
  }

  Future<void> _loadModuleVisibility() async {

    // 1. Try company_settings table
    try {
      final res = await Supabase.instance.client
          .from('company_settings')
          .select('enabled_modules')
          .limit(1)
          .maybeSingle();

      if (res != null && res['enabled_modules'] != null && mounted) {
        final Map<String, dynamic> raw =
            res['enabled_modules'] as Map<String, dynamic>;
        setState(() {
          _moduleVisibility = {
            'leads': raw['leads'] != false,
            'customers': raw['customers'] != false,
            'sales': raw['sales'] != false,
            'expenses': raw['expenses'] != false,
            'reports': raw['reports'] != false,
            'settings': raw['settings'] != false,
          };
        });
        return;
      }
    } catch (_) {}

    // 2. Fallback to SYS_CONFIG customer record (guaranteed cloud sync)
    try {
      final res = await Supabase.instance.client
          .from('customers')
          .select('company')
          .eq('customer_number', 'SYS_CONFIG')
          .maybeSingle();

      if (res != null && res['company'] != null && mounted) {
        final parsed = jsonDecode(res['company'] as String);
        Map<String, dynamic>? raw;
        if (parsed is Map) {
          if (parsed['modules'] is Map) {
            raw = Map<String, dynamic>.from(parsed['modules'] as Map);
          } else {
            raw = Map<String, dynamic>.from(parsed);
          }
        }
        final config = raw;
        if (config != null && mounted) {
          setState(() {
            // Module visibility = what admin has toggled in web portal (Module & Cards settings).
            // Role permissions (Add/Edit/Delete) are checked separately per screen action.
            // We do NOT hide Reports or Settings based on role — those are admin-controlled.
            _moduleVisibility = {
              'leads': config['leads'] != false,
              'customers': config['customers'] != false,
              'sales': config['sales'] != false,
              'expenses': config['expenses'] != false,
              'reports': config['reports'] != false,
              'settings': config['settings'] != false,
            };
          });
        }
      }
    } catch (_) {
      // Keep defaults on connection issues
    }
  }

  Future<void> _updateModuleVisibility(String moduleKey, bool isVisible) async {
    final updated = Map<String, bool>.from(_moduleVisibility);
    updated[moduleKey] = isVisible;

    setState(() {
      _moduleVisibility = updated;
    });

    // Write to company_settings (primary – used by web admin)
    await _saveToCompanySettings(updated);

    // Also write to SYS_CONFIG fallback record for backward compat
    await _saveToSysConfig(updated);
  }

  Future<void> _setAllModules(bool visible) async {
    final updated = {
      'leads': visible,
      'customers': visible,
      'sales': visible,
      'expenses': visible,
      'reports': visible,
      'settings': visible,
    };

    setState(() {
      _moduleVisibility = updated;
    });

    // Write to company_settings (primary – used by web admin)
    await _saveToCompanySettings(updated);

    // Also write to SYS_CONFIG fallback record for backward compat
    await _saveToSysConfig(updated);
  }

  /// Saves module visibility to [company_settings] table.
  /// This is the primary store used by the web admin panel.
  Future<void> _saveToCompanySettings(Map<String, bool> modules) async {
    try {
      final existing = await Supabase.instance.client
          .from('company_settings')
          .select('id')
          .limit(1)
          .maybeSingle();

      if (existing != null && existing['id'] != null) {
        await Supabase.instance.client
            .from('company_settings')
            .update({
              'enabled_modules': modules,
              'updated_at': DateTime.now().toUtc().toIso8601String(),
            })
            .eq('id', existing['id']);
      } else {
        await Supabase.instance.client.from('company_settings').insert({
          'enabled_modules': modules,
          'created_at': DateTime.now().toUtc().toIso8601String(),
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        });
      }
    } catch (_) {}
  }

  /// Saves module visibility to the [customers] SYS_CONFIG record.
  /// This is the legacy fallback store for backward compatibility.
  Future<void> _saveToSysConfig(Map<String, bool> modules) async {
    try {
      final res = await Supabase.instance.client
          .from('customers')
          .select('id, company')
          .eq('customer_number', 'SYS_CONFIG')
          .maybeSingle();

      Map<String, dynamic> currentPayload = {};
      if (res != null && res['company'] != null) {
        try {
          final parsed = jsonDecode(res['company'] as String);
          if (parsed is Map) {
            currentPayload = Map<String, dynamic>.from(parsed);
          }
        } catch (_) {}
      }

      currentPayload['modules'] = modules;
      final jsonStr = jsonEncode(currentPayload);

      if (res != null && res['id'] != null) {
        await Supabase.instance.client
            .from('customers')
            .update({
              'company': jsonStr,
              'updated_at': DateTime.now().toUtc().toIso8601String(),
            })
            .eq('id', res['id']);
      } else {
        await Supabase.instance.client.from('customers').insert({
          'customer_number': 'SYS_CONFIG',
          'name': '__SYSTEM_SETTINGS__',
          'company': jsonStr,
          'phone': '0000000000',
          'category': 'Other',
          'status': 'Active',
          'country': 'India',
          'created_by': 'ISUN BEVERAGES',
          'created_at': DateTime.now().toUtc().toIso8601String(),
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        });
      }
    } catch (_) {}
  }

  void _showCustomizeModulesBottomSheet() {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (bottomSheetContext) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            final modulesList = [
              {
                'key': 'leads',
                'name': 'Leads',
                'desc': 'Pipelines, stages & inquiries',
                'icon': Icons.monetization_on_outlined,
                'color': const Color(0xFF3949AB),
              },
              {
                'key': 'customers',
                'name': 'Customers',
                'desc': 'Client accounts, retailers & distributors',
                'icon': Icons.person_pin_outlined,
                'color': const Color(0xFF00897B),
              },
              {
                'key': 'sales',
                'name': 'Sales & Invoices',
                'desc': 'Proforma, invoices, orders & payments',
                'icon': Icons.attach_money_outlined,
                'color': const Color(0xFF7B1FA2),
              },
              {
                'key': 'expenses',
                'name': 'Expenses',
                'desc': 'Field expense claims & reimbursements',
                'icon': Icons.receipt_long_outlined,
                'color': const Color(0xFFF57C00),
              },
            ];

            return Container(
              decoration: const BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
              ),
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
              child: SafeArea(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Center(
                      child: Container(
                        width: 40,
                        height: 4,
                        decoration: BoxDecoration(
                          color: Colors.grey.shade300,
                          borderRadius: BorderRadius.circular(2),
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Customize Modules',
                              style: TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.bold,
                                color: Color(0xFF212121),
                              ),
                            ),
                            SizedBox(height: 2),
                            Text(
                              'Show or hide modules on your dashboard',
                              style: TextStyle(
                                fontSize: 12,
                                color: Color(0xFF757575),
                              ),
                            ),
                          ],
                        ),
                        IconButton(
                          icon: const Icon(Icons.close, color: Colors.grey),
                          onPressed: () => Navigator.pop(bottomSheetContext),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    const Divider(height: 1),
                    const SizedBox(height: 8),
                    ...modulesList.map((m) {
                      final key = m['key'] as String;
                      final isVisible = _moduleVisibility[key] != false;

                      return Container(
                        margin: const EdgeInsets.symmetric(vertical: 4),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        decoration: BoxDecoration(
                          color: isVisible ? const Color(0xFFF8F9FA) : Colors.transparent,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: isVisible ? Colors.grey.shade200 : Colors.grey.shade100,
                          ),
                        ),
                        child: Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(8),
                              decoration: BoxDecoration(
                                color: (m['color'] as Color).withValues(alpha: 0.1),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Icon(
                                m['icon'] as IconData,
                                color: m['color'] as Color,
                                size: 20,
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    m['name'] as String,
                                    style: TextStyle(
                                      fontWeight: FontWeight.w600,
                                      fontSize: 14,
                                      color: isVisible ? const Color(0xFF212121) : Colors.grey,
                                    ),
                                  ),
                                  Text(
                                    m['desc'] as String,
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: Colors.grey.shade600,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Switch.adaptive(
                              value: isVisible,
                              activeColor: _kPrimaryBlue,
                              onChanged: (val) {
                                setModalState(() {});
                                _updateModuleVisibility(key, val);
                              },
                            ),
                          ],
                        ),
                      );
                    }),
                    const SizedBox(height: 16),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        TextButton.icon(
                          onPressed: () {
                            setModalState(() {});
                            _setAllModules(true);
                          },
                          icon: const Icon(Icons.visibility_outlined, size: 16),
                          label: const Text('Show All'),
                          style: TextButton.styleFrom(
                            foregroundColor: _kPrimaryBlue,
                            textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                          ),
                        ),
                        TextButton.icon(
                          onPressed: () {
                            setModalState(() {});
                            _setAllModules(false);
                          },
                          icon: const Icon(Icons.visibility_off_outlined, size: 16),
                          label: const Text('Hide All'),
                          style: TextButton.styleFrom(
                            foregroundColor: Colors.grey.shade700,
                            textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFF5F5F5),
      drawer: _buildDrawer(context),
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: Builder(
          builder: (context) => IconButton(
            icon: const Icon(Icons.menu, color: Colors.white),
            onPressed: () => Scaffold.of(context).openDrawer(),
          ),
        ),
        title: const Text(
          'MY TEAMS',
          style: TextStyle(
            color: Colors.white,
            fontSize: 20,
            fontWeight: FontWeight.w700,
            letterSpacing: 1,
          ),
        ),
      ),
      body: ListenableBuilder(
        listenable: RolePermissionService.instance,
        // content starts at the top (centred only horizontally on wide screens); full height so pull-to-refresh works anywhere
        builder: (context, _) => Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 600, minHeight: double.infinity),
          child: RefreshIndicator(
            onRefresh: () => Future.wait([_fetchModuleVisibility(), _geo.load()]),
            child: SingleChildScrollView(
              physics: const AlwaysScrollableScrollPhysics(),
              child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Welcome banner
                _buildWelcomeBanner(context),
                const SizedBox(height: 12),
                // Punch card (GPS tracking): only for tracked people of a company with the switch on
                if (_geo.showCard) ...[
                  PunchCard(
                    punch: _geo,
                    margin: EdgeInsets.symmetric(horizontal: MediaQuery.of(context).size.width < 360 ? 12.0 : 16.0),
                  ),
                  const SizedBox(height: 12),
                ] else
                  const SizedBox(height: 4),

                // Modules: only the ones the mobile app has screens for, shown when the company has the module on
                // (web portal modules) AND the user's role has the right (Settings > Roles)
                if (_ready && _crmItems(context).isNotEmpty) ...[
                  _buildSection(context, title: 'CRM', items: _crmItems(context)),
                  const SizedBox(height: 12),
                ],
                if (_ready && _hrmItems(context).isNotEmpty) ...[
                  _buildSection(context, title: 'HRM', items: _hrmItems(context), staggerStart: _crmItems(context).length),
                  const SizedBox(height: 12),
                ],
                if (!_ready)
                  const Padding(
                    padding: EdgeInsets.only(top: 60),
                    child: Center(child: CircularProgressIndicator(color: _kPrimaryBlue)),
                  )
                else if (_crmItems(context).isEmpty && _hrmItems(context).isEmpty)
                  _noModules(),
                const SizedBox(height: 32),
              ],
            ),
          ),
        ),
      ),
      ),
      ),
    );
  }

  /// CRM tiles this user may open
  List<_DashboardItem> _crmItems(BuildContext context) {
    final perms = RolePermissionService.instance;
    return [
      if (_moduleVisibility['leads'] != false && perms.canOpenLeads)
        _DashboardItem(icon: Icons.monetization_on_outlined, label: 'Leads', onTap: () => context.push('/leads')),
      if (_moduleVisibility['customers'] != false && perms.canOpenCustomers)
        _DashboardItem(icon: Icons.person_pin_outlined, label: 'Customers', onTap: () => context.push('/customers')),
      if (_moduleVisibility['sales'] != false && perms.canOpenSales)
        _DashboardItem(icon: Icons.attach_money_outlined, label: 'Sales', onTap: () => context.push('/sales')),
      if (_taskManager)
        _DashboardItem(icon: Icons.assignment_turned_in_outlined, label: 'Tasks', onTap: _openTasks, badge: _tasksDue),
      if (_showDispatch)
        _DashboardItem(icon: Icons.local_shipping_outlined, label: 'Dispatch', onTap: _openDispatch, badge: _dispatchPending),
    ];
  }

  /// HRM tiles this user may open
  List<_DashboardItem> _hrmItems(BuildContext context) {
    final perms = RolePermissionService.instance;
    return [
      if (_moduleVisibility['expenses'] != false && perms.canViewModule('expenses'))
        _DashboardItem(icon: Icons.receipt_long_outlined, label: 'Expenses', onTap: () => context.push('/expenses')),
      if (_showTracking)
        _DashboardItem(icon: Icons.share_location, label: 'Geo Tracking', onTap: () => context.push('/tracking'), dot: _geo.onDuty),
    ];
  }

  Widget _noModules() {
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16),
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16)),
      child: Row(
        children: [
          Icon(Icons.lock_outline, color: Colors.grey.shade500),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              RolePermissionService.instance.isInitialized
                  ? 'No modules are enabled for your role yet. Please contact your admin.'
                  : 'Loading your modules...',
              style: TextStyle(color: Colors.grey.shade700, fontSize: 14),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildWelcomeBanner(BuildContext context) {
    final screenWidth = MediaQuery.of(context).size.width;
    final horizontalMargin = screenWidth < 360 ? 12.0 : 16.0;
    final padding = screenWidth < 360 ? 16.0 : 20.0;
    final avatarSize = screenWidth < 360 ? 48.0 : 56.0;
    final iconSize = screenWidth < 360 ? 24.0 : 30.0;
    final titleSize = screenWidth < 360 ? 16.0 : 18.0;

    return Container(
      width: double.infinity,
      margin: EdgeInsets.fromLTRB(horizontalMargin, 16, horizontalMargin, 0),
      padding: EdgeInsets.all(padding),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [_kPrimaryBlue, Color(0xFF5C6BC0)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Welcome${RolePermissionService.instance.userName.isNotEmpty ? ', ${RolePermissionService.instance.userName}' : ''}',
                  style: TextStyle(color: Colors.white, fontSize: titleSize, fontWeight: FontWeight.w600),
                ),
                if (RolePermissionService.instance.companyName.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    '${RolePermissionService.instance.companyName} \u00b7 ${RolePermissionService.instance.currentRole}',
                    style: TextStyle(color: Colors.white.withValues(alpha: 0.85), fontSize: titleSize - 4),
                  ),
                ],
              ],
            ),
          ),
          Container(
            width: avatarSize,
            height: avatarSize,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.2),
              shape: BoxShape.circle,
            ),
            child: Icon(
              Icons.business,
              color: Colors.white,
              size: iconSize,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSection(
    BuildContext context, {
    required String title,
    required List<_DashboardItem> items,
    int staggerStart = 0,
  }) {
    final screenWidth = MediaQuery.of(context).size.width;
    final horizontalMargin = screenWidth < 360 ? 12.0 : 16.0;
    final cardPadding = screenWidth < 360 ? 14.0 : 18.0;

    // Group items into rows of 3 to guarantee a consistent 3-column grid
    // across all devices regardless of screen width, density, or font scaling.
    final List<List<_DashboardItem>> rows = [];
    for (int i = 0; i < items.length; i += 3) {
      final end = (i + 3 > items.length) ? items.length : i + 3;
      rows.add(items.sublist(i, end));
    }

    return Container(
      margin: EdgeInsets.symmetric(horizontal: horizontalMargin),
      padding: EdgeInsets.all(cardPadding),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.03),
            blurRadius: 10,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: Color(0xFF9E9E9E),
              letterSpacing: 0.5,
            ),
          ),
          const SizedBox(height: 16),
          Column(
            children: [
              for (int r = 0; r < rows.length; r++) ...[
                if (r > 0) const SizedBox(height: 18),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (int c = 0; c < 3; c++)
                      Expanded(
                        child: c < rows[r].length
                            // tiles fade and rise in one after another
                            ? FadeSlideIn(
                                delay: FadeSlideIn.stagger(staggerStart + r * 3 + c, stepMs: 45),
                                child: PressScale(scale: 0.94, child: _buildDashboardIcon(context, rows[r][c])),
                              )
                            : const SizedBox.shrink(),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildDashboardIcon(BuildContext context, _DashboardItem item) {
    final screenWidth = MediaQuery.of(context).size.width;
    final isSmall = screenWidth < 360;
    final iconBoxSize = isSmall ? 46.0 : 52.0;
    final iconSize = isSmall ? 22.0 : 26.0;
    final fontSize = isSmall ? 11.5 : 13.0;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: item.onTap,
        borderRadius: BorderRadius.circular(14),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4, horizontal: 2),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // the count sits on the box's corner; the icon stays centred in the box
              Badge(
                isLabelVisible: item.badge > 0 || item.dot,
                backgroundColor: item.dot && item.badge == 0 ? const Color(0xFF1E8E3E) : null,
                smallSize: 9,
                label: item.badge > 0 ? PopNumber(item.badge > 99 ? '99+' : '${item.badge}') : null,
                offset: item.badge > 0 ? const Offset(-4, 4) : const Offset(-2, 2),
                child: Container(
                  width: iconBoxSize,
                  height: iconBoxSize,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: const Color(0xFFE8EAF6),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Icon(
                    item.icon,
                    color: _kPrimaryBlue,
                    size: iconSize,
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Text(
                item.label,
                style: TextStyle(
                  fontSize: fontSize,
                  fontWeight: FontWeight.w500,
                  color: const Color(0xFF333333),
                ),
                textAlign: TextAlign.center,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildDrawer(BuildContext context) {
    final user = sl<AuthRepository>().currentUser;
    final userEmail = user?.email ?? 'user@example.com';
    // initials of the user's name like the web (IV SQUARE ADMIN -> IA), else the email's first letter
    final nameParts = RolePermissionService.instance.userName.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    final userInitial = nameParts.isNotEmpty
        ? (nameParts.length == 1 ? nameParts.first.substring(0, nameParts.first.length.clamp(0, 2)) : '${nameParts.first[0]}${nameParts.last[0]}').toUpperCase()
        : (userEmail.isNotEmpty ? userEmail[0].toUpperCase() : 'U');

    return Drawer(
      backgroundColor: Colors.white,
      child: Column(
        children: [
          // Drawer Header
          Container(
            width: double.infinity,
            padding: EdgeInsets.fromLTRB(
              20,
              MediaQuery.of(context).padding.top + 20,
              20,
              20,
            ),
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                colors: [_kPrimaryBlue, Color(0xFF5C6BC0)],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  radius: 32,
                  backgroundColor: Colors.white.withAlpha(50),
                  child: Text(
                    userInitial,
                    style: const TextStyle(
                      fontSize: 26,
                      fontWeight: FontWeight.bold,
                      color: Colors.white,
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  RolePermissionService.instance.companyName.isNotEmpty ? RolePermissionService.instance.companyName : 'MY TEAMS',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  [
                    if (RolePermissionService.instance.userName.isNotEmpty) RolePermissionService.instance.userName,
                    RolePermissionService.instance.currentRole,
                  ].join(' \u00b7 '),
                  style: TextStyle(color: Colors.white.withAlpha(230), fontSize: 14, fontWeight: FontWeight.w500),
                ),
                const SizedBox(height: 2),
                Text(
                  userEmail,
                  style: TextStyle(
                    color: Colors.white.withAlpha(200),
                    fontSize: 13,
                  ),
                ),
              ],
            ),
          ),

          // Drawer Navigation List
          Expanded(
            child: ListView(
              padding: const EdgeInsets.symmetric(vertical: 8),
              children: [
                _buildDrawerTile(
                  icon: Icons.dashboard_outlined,
                  title: 'Dashboard',
                  isSelected: true,
                  onTap: () => Navigator.pop(context),
                ),
                // same order and names as the web menu
                if (_taskManager)
                  _buildDrawerTile(
                    icon: Icons.assignment_turned_in_outlined,
                    title: 'Tasks & Follow-up',
                    badge: _tasksDue,
                    onTap: () {
                      Navigator.pop(context);
                      _openTasks();
                    },
                  ),
                if (_moduleVisibility['leads'] != false && RolePermissionService.instance.canOpenLeads)
                  _buildDrawerTile(
                    icon: Icons.monetization_on_outlined,
                    title: 'Leads',
                    onTap: () {
                      Navigator.pop(context);
                      context.push('/leads');
                    },
                  ),
                if (_moduleVisibility['customers'] != false && RolePermissionService.instance.canOpenCustomers)
                  _buildDrawerTile(
                    icon: Icons.person_pin_outlined,
                    title: 'Customers',
                    onTap: () {
                      Navigator.pop(context);
                      context.push('/customers');
                    },
                  ),
                if (_moduleVisibility['sales'] != false && RolePermissionService.instance.canOpenSales)
                  _buildDrawerTile(
                    icon: Icons.attach_money_outlined,
                    title: 'Sales & Invoices',
                    onTap: () {
                      Navigator.pop(context);
                      context.push('/sales');
                    },
                  ),
                if (_showDispatch)
                  _buildDrawerTile(
                    icon: Icons.local_shipping_outlined,
                    title: 'Dispatch',
                    badge: _dispatchPending,
                    onTap: () {
                      Navigator.pop(context);
                      _openDispatch();
                    },
                  ),
                if (_moduleVisibility['expenses'] != false && RolePermissionService.instance.canViewModule('expenses'))
                  _buildDrawerTile(
                    icon: Icons.receipt_long_outlined,
                    title: 'Expenses',
                    onTap: () {
                      Navigator.pop(context);
                      context.push('/expenses');
                    },
                  ),
                if (_showTracking)
                  _buildDrawerTile(
                    icon: Icons.share_location,
                    title: 'Geo Tracking',
                    onTap: () {
                      Navigator.pop(context);
                      context.push('/tracking');
                    },
                  ),
                // web dashboard quick actions: Add Lead · Add PI · Add Invoice
                if ((_moduleVisibility['leads'] != false && RolePermissionService.instance.canOpenLeads && RolePermissionService.instance.canAddLead) ||
                    (_moduleVisibility['sales'] != false && RolePermissionService.instance.canOpenSales && RolePermissionService.instance.canAddSales)) ...[
                  const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                    child: Divider(color: Color(0xFFEEEEEE), height: 1),
                  ),
                  const Padding(
                    padding: EdgeInsets.fromLTRB(28, 4, 16, 4),
                    child: Text('QUICK ADD', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF9E9E9E), letterSpacing: 0.6)),
                  ),
                ],
                if (_moduleVisibility['leads'] != false && RolePermissionService.instance.canOpenLeads && RolePermissionService.instance.canAddLead)
                  _buildDrawerTile(
                    icon: Icons.person_add_outlined,
                    title: 'Add Lead',
                    onTap: () {
                      Navigator.pop(context);
                      context.push('/leads/add');
                    },
                  ),
                if (_moduleVisibility['sales'] != false && RolePermissionService.instance.canOpenSales && RolePermissionService.instance.canAddSales) ...[
                  _buildDrawerTile(
                    icon: Icons.request_quote_outlined,
                    title: 'Add PI',
                    onTap: () {
                      Navigator.pop(context);
                      Navigator.push(context, MaterialPageRoute(builder: (_) => const AddProformaInvoiceScreen(isProforma: true)));
                    },
                  ),
                  _buildDrawerTile(
                    icon: Icons.receipt_outlined,
                    title: 'Add Invoice',
                    onTap: () {
                      Navigator.pop(context);
                      Navigator.push(context, MaterialPageRoute(builder: (_) => const AddProformaInvoiceScreen(isProforma: false)));
                    },
                  ),
                ],
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                  child: Divider(color: Color(0xFFEEEEEE), height: 1),
                ),
                if (RolePermissionService.instance.isAdmin)
                _buildDrawerTile(
                  icon: Icons.tune_outlined,
                  title: 'Customize Modules',
                  onTap: () {
                    Navigator.pop(context);
                    _showCustomizeModulesBottomSheet();
                  },
                ),
                // notifications on this phone: on = reminders before tasks / follow-ups are due, off = none
                ValueListenableBuilder<bool>(
                  valueListenable: NotificationService.instance.enabled,
                  builder: (context, on, _) => Container(
                    margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
                    child: ListTile(
                      dense: true,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      leading: Icon(on ? Icons.notifications_active_outlined : Icons.notifications_off_outlined,
                          color: const Color(0xFF616161), size: 22),
                      title: const Text('Notifications',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500, color: Color(0xFF212121))),
                      trailing: Transform.scale(
                        scale: 0.85,
                        child: Switch(
                          value: on,
                          activeColor: _kPrimaryBlue,
                          onChanged: NotificationService.instance.setEnabled,
                        ),
                      ),
                      onTap: () => NotificationService.instance.setEnabled(!on),
                    ),
                  ),
                ),
                _buildDrawerTile(
                    icon: Icons.lock_reset_outlined,
                    title: 'Change Password',
                    onTap: () {
                      Navigator.pop(context);
                      context.push('/change-password');
                    },
                  ),
              ],
            ),
          ),

          // Logout Action at bottom
          const Divider(color: Color(0xFFEEEEEE), height: 1),
          Padding(
            padding: const EdgeInsets.all(12),
            child: ListTile(
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
              ),
              tileColor: const Color(0xFFFFEBEE),
              leading: const Icon(
                Icons.logout_rounded,
                color: Color(0xFFD32F2F),
              ),
              title: const Text(
                'Sign Out',
                style: TextStyle(
                  color: Color(0xFFD32F2F),
                  fontWeight: FontWeight.w600,
                  fontSize: 15,
                ),
              ),
              onTap: () {
                Navigator.pop(context);
                _showLogoutDialog(context);
              },
            ),
          ),
          SizedBox(height: MediaQuery.of(context).padding.bottom + 8),
        ],
      ),
    );
  }

  Widget _buildDrawerTile({
    required IconData icon,
    required String title,
    required VoidCallback onTap,
    bool isSelected = false,
    int badge = 0,
  }) {
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      decoration: BoxDecoration(
        color: isSelected ? _kPrimaryBlue.withAlpha(25) : Colors.transparent,
        borderRadius: BorderRadius.circular(10),
      ),
      child: ListTile(
        dense: true,
        leading: Icon(
          icon,
          color: isSelected ? _kPrimaryBlue : const Color(0xFF616161),
          size: 22,
        ),
        title: Text(
          title,
          style: TextStyle(
            fontSize: 14,
            fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
            color: isSelected ? _kPrimaryBlue : const Color(0xFF212121),
          ),
        ),
        // same count as the dashboard tile (tasks due / waiting for dispatch)
        trailing: badge > 0
            ? Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(color: const Color(0xFFE53935), borderRadius: BorderRadius.circular(10)),
                child: PopNumber(badge > 99 ? '99+' : '$badge',
                    style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700)),
              )
            : null,
        onTap: onTap,
      ),
    );
  }

  Future<void> _showLogoutDialog(BuildContext context) async {
    final ok = await AppDialogs.confirm(
      context,
      title: 'Sign Out',
      message: 'Sign out of MY TEAMS on this phone?',
      confirmText: 'Sign Out',
      icon: Icons.logout_rounded,
      destructive: true,
    );
    if (!ok || !context.mounted) return;
    // the next person to sign in on this phone must not see this user's customer names
    SalesBloc.clearCache();
    NotificationService.instance.clear();
    context.read<AuthBloc>().add(AuthSignOutRequested());
    context.go('/login');
  }
}

class _DashboardItem {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  /// small red count on the icon (0 = none)
  final int badge;

  /// small green dot on the icon (Geo Tracking while on duty)
  final bool dot;

  _DashboardItem({
    required this.icon,
    required this.label,
    required this.onTap,
    this.badge = 0,
    this.dot = false,
  });
}
