import '../../widgets/motion.dart';
import '../../widgets/action_sheet.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/services/role_permission_service.dart';
import '../../theme/app_colors.dart';
import 'add_expense_payment_screen.dart';
import 'add_expense_screen.dart';
import 'expense_detail_screen.dart';
import 'expense_ledger.dart';
import 'expense_report.dart';
import 'expense_service.dart';

const Color _kPrimaryBlue = AppColors.primary;

/// Expenses module (same data and rules as the web portal's Expenses):
/// Claims — search, status and category filters, Total Claimed / Approved, add a claim, open one to review;
/// Balance — what the company paid each person (advances / settlements) against their claims.
class ExpensesScreen extends StatefulWidget {
  const ExpensesScreen({super.key});

  @override
  State<ExpensesScreen> createState() => _ExpensesScreenState();
}

class _ExpensesScreenState extends State<ExpensesScreen> with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 2, vsync: this)..addListener(() => setState(() {}));
  final _searchController = TextEditingController();
  /// the + button hides while scrolling down a list
  final _fab = FabScrollController();

  List<Expense> _expenses = [];
  List<ExpensePayment> _payments = [];
  bool _loading = true;
  /// any load running (first one or a refresh): shows the thin line at the top
  bool _busy = true;
  String? _error;
  String _status = 'All';
  String _category = 'All';
  String _search = '';

  static final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
  static final _inr2 = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);

  RolePermissionService get _perms => RolePermissionService.instance;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _tabs.dispose();
    _searchController.dispose();
    _fab.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = _expenses.isEmpty;
      _busy = true;
      _error = null;
    });
    try {
      final results = await Future.wait([ExpenseService.fetchExpenses(), ExpenseService.fetchPayments()]);
      if (!mounted) return;
      setState(() {
        _expenses = results[0] as List<Expense>;
        _payments = results[1] as List<ExpensePayment>;
        _loading = false;
        _busy = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _busy = false;
        _error = 'Could not load expenses. $e';
      });
    }
  }

  List<Expense> get _filtered {
    final q = _search.trim().toLowerCase();
    return _expenses.where((e) {
      if (_status != 'All' && e.status.toLowerCase() != _status.toLowerCase()) return false;
      if (_category != 'All' && e.categoryLabel != _category) return false;
      if (q.isEmpty) return true;
      return e.staffName.toLowerCase().contains(q) ||
          e.expenseNumber.contains(q) ||
          e.note.toLowerCase().contains(q) ||
          e.head.toLowerCase().contains(q);
    }).toList();
  }

  Future<void> _openAdd() async {
    final saved = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const AddExpenseScreen()));
    if (saved == true) _load();
  }

  Future<void> _openDetail(Expense e) async {
    final changed = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => ExpenseDetailScreen(expense: e)));
    if (changed == true) _load();
  }

  Future<void> _openPayment({ExpensePayment? existing, String staff = '', double amount = 0}) async {
    final changed = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => AddExpensePaymentScreen(
          existing: existing,
          staffName: staff,
          amount: amount,
          expenses: _expenses,
          payments: _payments,
        ),
      ),
    );
    if (changed == true) _load();
  }

  // ─────────────────────────── Claims tab ───────────────────────────

  Widget _claimsTab() {
    final list = _filtered;
    int count(String s) => s == 'All' ? _expenses.length : _expenses.where((e) => e.status.toLowerCase() == s.toLowerCase()).length;
    final claimed = list.fold(0.0, (s, e) => s + e.amount);
    final approved = list.where((e) => e.isApproved).fold(0.0, (s, e) => s + (e.approvedAmount > 0 ? e.approvedAmount : e.amount));

    return RefreshIndicator(
      color: _kPrimaryBlue,
      onRefresh: _load,
      child: CustomScrollView(
        slivers: [
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 4),
              child: Column(
                children: [
                  // search + category
                  Row(
                    children: [
                      Expanded(
                        child: SizedBox(
                          height: 44,
                          child: TextField(
                            controller: _searchController,
                            onChanged: (v) => setState(() => _search = v),
                            decoration: InputDecoration(
                              hintText: 'Search staff, expense no., notes',
                              hintStyle: const TextStyle(fontSize: 14, color: AppColors.textLight),
                              prefixIcon: const Icon(Icons.search, color: AppColors.textSecondary, size: 20),
                              suffixIcon: _search.isEmpty
                                  ? null
                                  : IconButton(
                                      icon: const Icon(Icons.close, size: 18),
                                      onPressed: () => setState(() {
                                        _search = '';
                                        _searchController.clear();
                                      }),
                                    ),
                              filled: true,
                              fillColor: const Color(0xFFF8FAFC),
                              contentPadding: EdgeInsets.zero,
                              enabledBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: const BorderSide(color: AppColors.border),
                              ),
                              focusedBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: const BorderSide(color: _kPrimaryBlue, width: 1.4),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      _categoryMenu(),
                    ],
                  ),
                  const SizedBox(height: 12),
                  // status pills
                  SizedBox(
                    height: 36,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (final s in const ['All', 'Pending', 'Approved', 'Rejected'])
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: _pill(s, count(s)),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  // totals
                  Row(
                    children: [
                      Expanded(child: _statCard('Total Claimed', claimed.toDouble(), AppColors.textPrimary, Icons.receipt_long_outlined)),
                      const SizedBox(width: 10),
                      Expanded(child: _statCard('Total Approved', approved.toDouble(), AppColors.success, Icons.verified_outlined)),
                    ],
                  ),
                ],
              ),
            ),
          ),
          if (_loading)
            const SliverFillRemaining(
              hasScrollBody: false,
              child: PageLoader(label: 'Loading expenses…'),
            )
          else if (list.isEmpty)
            const SliverFillRemaining(
              hasScrollBody: false,
              child: Center(
                child: Text('No expense claims found for this selection.', style: TextStyle(color: Colors.grey, fontSize: 15)),
              ),
            )
          else
            SliverPadding(
              padding: const EdgeInsets.only(bottom: 90),
              sliver: SliverList.builder(
                itemCount: list.length,
                itemBuilder: (_, i) {
                  final e = list[i];
                  final header = i == 0 || !_sameDay(list[i - 1].date, e.date);
                  return FadeSlideIn(
                    onceKey: 'expense-${e.id}',
                    delay: FadeSlideIn.stagger(i, stepMs: 35),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (header) _dateHeader(e.date),
                        PressScale(child: _claimCard(e)),
                      ],
                    ),
                  );
                },
              ),
            ),
        ],
      ),
    );
  }

  Widget _categoryMenu() {
    final on = _category != 'All';
    const icons = {
      'All': Icons.apps_outlined,
      'Travel': Icons.directions_car_outlined,
      'Food': Icons.restaurant_outlined,
      'Hotel': Icons.hotel_outlined,
      'Advance': Icons.account_balance_wallet_outlined,
      'Other': Icons.more_horiz,
    };
    return CompactMenuButton<String>(
      tooltip: 'Category',
      selected: _category,
      actions: [
        for (final c in ['All', ...ExpenseService.categories])
          SheetAction(value: c, icon: icons[c] ?? Icons.label_outline, label: c == 'All' ? 'All Categories' : c),
      ],
      onSelected: (v) => setState(() => _category = v),
      child: Container(
        height: 44,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
          color: on ? AppColors.primaryContainer : const Color(0xFFF8FAFC),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: on ? _kPrimaryBlue : AppColors.border),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.category_outlined, size: 18, color: on ? _kPrimaryBlue : AppColors.textSecondary),
            const SizedBox(width: 6),
            Text(on ? _category : 'Category',
                style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: on ? _kPrimaryBlue : AppColors.textSecondary)),
            const Icon(Icons.arrow_drop_down, color: AppColors.textSecondary),
          ],
        ),
      ),
    );
  }

  Widget _pill(String s, int n) {
    final on = _status == s;
    return GestureDetector(
      onTap: () => setState(() => _status = s),
      child: AnimatedContainer(
        duration: Motion.fast,
        curve: Motion.curve,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: on ? _kPrimaryBlue : Colors.white,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: on ? _kPrimaryBlue : AppColors.border),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(s, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: on ? Colors.white : AppColors.textPrimary)),
            const SizedBox(width: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
              decoration: BoxDecoration(
                color: on ? Colors.white24 : const Color(0xFFF1F5F9),
                borderRadius: BorderRadius.circular(10),
              ),
              child: CountUp(n,
                  style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: on ? Colors.white : AppColors.textSecondary)),
            ),
          ],
        ),
      ),
    );
  }

  Widget _statCard(String label, double value, Color color, IconData icon) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      child: Row(
        children: [
          Icon(icon, size: 20, color: color),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary)),
                const SizedBox(height: 2),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: CountUp(value, format: (v) => _inr.format(v), style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: color)),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  bool _sameDay(DateTime? a, DateTime? b) =>
      a != null && b != null && a.year == b.year && a.month == b.month && a.day == b.day || (a == null && b == null);

  Widget _dateHeader(DateTime? date) {
    String label;
    if (date == null) {
      label = 'NO DATE';
    } else {
      final now = DateTime.now();
      final today = DateTime(now.year, now.month, now.day);
      final d = DateTime(date.year, date.month, date.day);
      label = d == today
          ? 'TODAY'
          : (d == today.subtract(const Duration(days: 1)) ? 'YESTERDAY' : DateFormat('dd MMM yyyy (EEE)').format(date).toUpperCase());
    }
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 16),
      child: Row(
        children: [
          Expanded(child: Divider(color: Colors.grey[300])),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: Colors.grey[500], letterSpacing: 0.5)),
          ),
          Expanded(child: Divider(color: Colors.grey[300])),
        ],
      ),
    );
  }

  Widget _claimCard(Expense e) {
    final hasBill = e.receiptUrl.isNotEmpty || e.attachments.isNotEmpty;
    return InkWell(
      onTap: () => _openDetail(e),
      child: Container(
        margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppColors.border),
        ),
        child: Row(
          children: [
            Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(color: const Color(0xFFE8EAF6), borderRadius: BorderRadius.circular(8)),
              alignment: Alignment.center,
              child: Text('#${e.expenseNumber}',
                  maxLines: 2,
                  textAlign: TextAlign.center,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold, color: _kPrimaryBlue)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.badge_outlined, size: 14, color: Colors.black87),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(e.staffName,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFF212121))),
                      ),
                    ],
                  ),
                  const SizedBox(height: 5),
                  Row(
                    children: [
                      Flexible(
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2.5),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF1F5F9),
                            borderRadius: BorderRadius.circular(4),
                            border: Border.all(color: const Color(0xFFE2E8F0)),
                          ),
                          child: Text(
                            '${e.categoryLabel}${e.units > 0 ? ' (${e.units % 1 == 0 ? e.units.toStringAsFixed(0) : e.units} km)' : ''}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w500, color: Color(0xFF475569)),
                          ),
                        ),
                      ),
                      if (hasBill) ...[
                        const SizedBox(width: 6),
                        const Icon(Icons.image_outlined, size: 15, color: _kPrimaryBlue),
                      ],
                    ],
                  ),
                  if (e.note.isNotEmpty || e.head.isNotEmpty) ...[
                    const SizedBox(height: 5),
                    Text(e.note.isNotEmpty ? e.note : e.head,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12, color: AppColors.textSecondary)),
                  ],
                ],
              ),
            ),
            const SizedBox(width: 8),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(_inr2.format(e.amount),
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: Color(0xFF212121))),
                if (e.isApproved && e.approvedAmount != e.amount) ...[
                  const SizedBox(height: 2),
                  Text('Approved ${_inr2.format(e.approvedAmount)}',
                      style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: AppColors.success)),
                ],
                const SizedBox(height: 6),
                ExpenseStatusBadge(status: e.status),
              ],
            ),
          ],
        ),
      ),
    );
  }

  // ─────────────────────────── Balance tab ───────────────────────────

  Widget _balanceTab() {
    final names = <String, String>{};
    for (final n in [..._expenses.map((e) => e.staffName), ..._payments.map((p) => p.staffName)]) {
      final k = n.trim().toLowerCase();
      if (k.isNotEmpty) names.putIfAbsent(k, () => n.trim());
    }
    final balances = names.values
        .map((n) => StaffBalance.of(n, _expenses, _payments))
        .where((b) => b.received != 0 || b.expenses != 0)
        .toList()
      ..sort((a, b) => b.balance.abs().compareTo(a.balance.abs()));
    var received = 0.0, claims = 0.0, withStaff = 0.0, toPay = 0.0;
    for (final b in balances) {
      received += b.received;
      claims += b.expenses;
      if (b.balance > 0) withStaff += b.balance;
      if (b.balance < 0) toPay += -b.balance;
    }
    final canManage = _perms.isAdmin;

    return RefreshIndicator(
      color: _kPrimaryBlue,
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 90),
        children: [
          Row(
            children: [
              Expanded(child: _statCard('Received', received.toDouble(), AppColors.textPrimary, Icons.south_west)),
              const SizedBox(width: 10),
              Expanded(child: _statCard('Claims', claims.toDouble(), AppColors.textPrimary, Icons.receipt_long_outlined)),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(child: _statCard('Advance with staff', withStaff.toDouble(), AppColors.success, Icons.account_balance_wallet_outlined)),
              const SizedBox(width: 10),
              Expanded(child: _statCard('Company to pay', toPay.toDouble(), AppColors.error, Icons.payments_outlined)),
            ],
          ),
          const SizedBox(height: 16),
          if (balances.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 30),
              child: Center(child: Text('No expenses or payments yet.', style: TextStyle(color: Colors.grey, fontSize: 15))),
            ),
          for (final b in balances) _balanceCard(b, canManage),
          const SizedBox(height: 10),
          Text('PAYMENTS FROM COMPANY (${_payments.length})',
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.textSecondary, letterSpacing: 0.4)),
          const SizedBox(height: 8),
          if (_payments.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 12),
              child: Text('No payments recorded yet', style: TextStyle(color: Colors.grey)),
            ),
          for (final p in _payments) _paymentTile(p, canManage),
        ],
      ),
    );
  }

  Widget _balanceCard(StaffBalance b, bool canManage) {
    final owes = b.balance < -0.5;
    final holds = b.balance > 0.5;
    final color = owes ? AppColors.error : (holds ? AppColors.success : AppColors.textSecondary);
    Widget row(String l, String v, {Color? c, bool bold = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 2),
          child: Row(
            children: [
              Expanded(child: Text(l, style: const TextStyle(fontSize: 13, color: AppColors.textSecondary))),
              Text(v, style: TextStyle(fontSize: 13.5, fontWeight: bold ? FontWeight.w800 : FontWeight.w600, color: c ?? AppColors.textPrimary)),
            ],
          ),
        );
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              CircleAvatar(
                radius: 15,
                backgroundColor: AppColors.primaryContainer,
                child: Text(
                  b.name.length >= 2 ? b.name.substring(0, 2).toUpperCase() : b.name.toUpperCase(),
                  style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: _kPrimaryBlue),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(b.name,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700, color: AppColors.textPrimary)),
              ),
              if (canManage)
                TextButton(
                  onPressed: () => _openPayment(staff: b.name, amount: owes ? -b.balance : 0),
                  style: TextButton.styleFrom(foregroundColor: _kPrimaryBlue, visualDensity: VisualDensity.compact),
                  child: Text(owes ? 'Pay ${_inr.format(-b.balance)}' : '+ Payment',
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                ),
            ],
          ),
          const SizedBox(height: 6),
          row('Received from company', _inr.format(b.received)),
          row('Claims (approved + pending)', _inr.format(b.expenses)),
          if (b.pending > 0) row('of which pending', _inr.format(b.pending), c: const Color(0xFFF57F17)),
          const Divider(height: 14, color: AppColors.border),
          row(owes ? 'Company to pay' : (holds ? 'Advance with staff' : 'Settled'), _inr.format(b.balance.abs()), c: color, bold: true),
        ],
      ),
    );
  }

  Widget _paymentTile(ExpensePayment p, bool canManage) {
    final typeColor = p.type == 'Advance'
        ? const Color(0xFF1565C0)
        : (p.type == 'Settlement' ? AppColors.success : AppColors.textSecondary);
    final sub = [p.mode, if (p.reference.isNotEmpty) p.reference, if (p.note.isNotEmpty) p.note].join(' · ');
    return InkWell(
      onTap: canManage ? () => _openPayment(existing: p) : null,
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppColors.border),
        ),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(p.staffName,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: AppColors.textPrimary)),
                      ),
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                        decoration: BoxDecoration(color: typeColor.withValues(alpha: 0.10), borderRadius: BorderRadius.circular(4)),
                        child: Text(p.type, style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: typeColor)),
                      ),
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text('${DateFormat('dd-MMM-yyyy').format(p.date)} · $sub',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12, color: AppColors.textSecondary)),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Text(_inr2.format(p.amount), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: AppColors.textPrimary)),
          ],
        ),
      ),
    );
  }

  // ─────────────────────────── page ───────────────────────────

  @override
  Widget build(BuildContext context) {
    Widget body;
    if (_error != null && !_loading) {
      body = Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.error_outline, size: 48, color: Colors.red),
              const SizedBox(height: 12),
              Text(_error!, style: const TextStyle(color: Colors.grey), textAlign: TextAlign.center),
              const SizedBox(height: 12),
              ElevatedButton(
                style: ElevatedButton.styleFrom(backgroundColor: _kPrimaryBlue, foregroundColor: Colors.white),
                onPressed: _load,
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    } else {
      // while loading: the page as it will look, counts at 0 (they count up when the data arrives), loader in the middle
      body = TabBarView(controller: _tabs, children: [_claimsTab(), _loading ? const PageLoader(label: 'Loading balances…') : _balanceTab()]);
    }
    body = Column(children: [LoadingLine(loading: _busy && !_loading), Expanded(child: body)]);

    Widget? fab;
    if (!_loading && _error == null) {
      if (_tabs.index == 0 && _perms.canAdd('expenses')) {
        fab = FloatingActionButton.extended(
          heroTag: 'add_expense',
          backgroundColor: _kPrimaryBlue,
          foregroundColor: Colors.white,
          onPressed: _openAdd,
          icon: const Icon(Icons.add),
          label: const Text('Add Expense', style: TextStyle(fontWeight: FontWeight.w600)),
        );
      } else if (_tabs.index == 1 && _perms.isAdmin) {
        fab = FloatingActionButton.extended(
          heroTag: 'add_payment',
          backgroundColor: _kPrimaryBlue,
          foregroundColor: Colors.white,
          onPressed: () => _openPayment(),
          icon: const Icon(Icons.add),
          label: const Text('Payment', style: TextStyle(fontWeight: FontWeight.w600)),
        );
      }
    }

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(icon: const Icon(Icons.arrow_back, color: Colors.white), onPressed: () => Navigator.pop(context)),
        title: const Text('Expenses', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18)),
        actions: [
          // web: Ledger · Download Report
          IconButton(
            tooltip: 'Ledger',
            icon: const Icon(Icons.menu_book_outlined, color: Colors.white),
            onPressed: _loading
                ? null
                : () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => ExpenseLedgerScreen(
                          expenses: _expenses,
                          payments: _payments,
                          currentUserName: _perms.userName,
                        ),
                      ),
                    ),
          ),
          IconButton(
            tooltip: 'Download Report',
            icon: const Icon(Icons.picture_as_pdf_outlined, color: Colors.white),
            onPressed: _loading ? null : () => ExpenseReportSheet.show(context, _expenses, _payments),
          ),
          IconButton(icon: const Icon(Icons.refresh, color: Colors.white), onPressed: _load),
        ],
        bottom: TabBar(
          controller: _tabs,
          labelColor: Colors.white,
          unselectedLabelColor: Colors.white60,
          indicatorColor: Colors.white,
          indicatorWeight: 3,
          labelStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
          tabs: const [Tab(text: 'Claims'), Tab(text: 'Balance')],
        ),
      ),
      body: NotificationListener<UserScrollNotification>(onNotification: _fab.onScroll, child: body),
      floatingActionButton: fab == null ? null : ScrollHideFab(controller: _fab, child: fab),
    );
  }
}
