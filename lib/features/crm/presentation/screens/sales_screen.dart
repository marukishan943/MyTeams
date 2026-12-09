import '../../../../widgets/motion.dart';
import '../../../../widgets/filter_sheet.dart';
import '../../../../core/services/role_permission_service.dart';
import 'package:flutter/material.dart';
import '../../../../core/services/inventory_service.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:intl/intl.dart';
import '../../domain/entities/lead_order.dart';
import '../bloc/sales_bloc.dart';
import 'sales_doc_opener.dart';
import 'add_proforma_invoice_screen.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

class SalesScreen extends StatefulWidget {
  const SalesScreen({super.key});

  @override
  State<SalesScreen> createState() => _SalesScreenState();
}

class _SalesScreenState extends State<SalesScreen>
    with SingleTickerProviderStateMixin {
  /// loaded once when the Inventory tab is first shown
  Future<List<InventoryProduct>>? _inventoryFuture;

  late TabController _tabController;
  /// the + button hides while scrolling down a list
  final _fab = FabScrollController();
  String _selectedStaff = 'All';
  DateTime? _startDate;
  DateTime? _endDate;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 6, vsync: this);
    _tabController.addListener(() {
      if (mounted) setState(() {});
    });
    context.read<SalesBloc>().add(LoadSales());
  }

  @override
  void dispose() {
    _tabController.dispose();
    _fab.dispose();
    super.dispose();
  }

  /// what the screen shows before the data arrives: nothing yet, 0 everywhere
  static final _loadingData = SalesLoaded(
    orders: const [],
    invoices: const [],
    proformaInvoices: const [],
    leadNames: const {},
    sync: SalesSync.updating,
  );

  /// lead or customer name of a document, else the name saved on it
  static String _partyName(LeadOrder o, Map<String, String> names) =>
      names[o.leadId] ?? names[o.customerId] ?? (o.referenceName.isNotEmpty ? o.referenceName : 'Unknown');

  Future<void> _navigateToDetail(BuildContext context, LeadOrder order) => openSalesDocument(context, order);

  void _showFilterDialog(List<String> staffList) {
    var staff = _selectedStaff;
    DateTime? start = _startDate;
    DateTime? end = _endDate;
    // a panel from the bottom (like Leads and Tasks), not a dialog over the whole screen
    showFilterSheet<void>(
      context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => FilterSheetLayout(
          onClear: () => setSheet(() {
            staff = 'All';
            start = null;
            end = null;
          }),
          onApply: () {
            setState(() {
              _selectedStaff = staff;
              _startDate = start;
              _endDate = end;
            });
            Navigator.pop(ctx);
          },
          children: [
            FilterDropdown(
              label: 'Staff',
              value: staff,
              items: [for (final s in staffList) (s, s)],
              onChanged: (v) => setSheet(() => staff = v),
            ),
            FilterDateRange(
              from: start,
              to: end,
              onFrom: (d) => setSheet(() {
                start = d;
                if (d != null && end != null && end!.isBefore(d)) end = d;
              }),
              onTo: (d) => setSheet(() {
                end = d;
                if (d != null && start != null && start!.isAfter(d)) start = d;
              }),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return BlocBuilder<SalesBloc, SalesState>(
      builder: (context, state) {
        List<String> staffList = ['All'];
        if (state is SalesLoaded) {
          final allOrders = [...state.orders, ...state.invoices, ...state.proformaInvoices];
          final uniqueStaff = allOrders.map((o) => o.staffName).where((s) => s.isNotEmpty).toSet().toList();
          uniqueStaff.sort();
          staffList.addAll(uniqueStaff);
        }

        return Scaffold(
          backgroundColor: Colors.white,
          appBar: AppBar(
            backgroundColor: _kPrimaryBlue,
            elevation: 0,
            leading: IconButton(
              icon: const Icon(Icons.arrow_back, color: Colors.white),
              onPressed: () => Navigator.pop(context),
            ),
            title: const Text(
              'Sales',
              style: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w600,
                fontSize: 18,
              ),
            ),
            actions: [
              IconButton(
                icon: const Icon(Icons.refresh, color: Colors.white),
                onPressed: () {
                  setState(() {
                    _selectedStaff = 'All';
                    _startDate = null;
                    _endDate = null;
                  });
                  context.read<SalesBloc>().add(RefreshSales());
                },
              ),
              IconButton(
                icon: const Icon(Icons.filter_alt_outlined, color: Colors.white),
                onPressed: () => _showFilterDialog(staffList),
              ),
            ],
            bottom: TabBar(
              controller: _tabController,
              isScrollable: true,
              tabAlignment: TabAlignment.start,
              labelColor: Colors.white,
              unselectedLabelColor: Colors.white60,
              indicatorColor: Colors.white,
              indicatorWeight: 3,
              labelStyle:
                  const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
              tabs: const [
                Tab(text: 'Stats'),
                Tab(text: 'Proforma Invoices'),
                Tab(text: 'Invoices'),
                Tab(text: 'Orders'),
                Tab(text: 'Payments'),
                Tab(text: 'Inventory'),
              ],
            ),
          ),
          body: NotificationListener<UserScrollNotification>(
            onNotification: _fab.onScroll,
            child: () {
            if (state is SalesError) {
              return Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.error_outline, size: 48, color: Colors.red),
                    const SizedBox(height: 12),
                    Text(
                      state.message,
                      style: const TextStyle(color: Colors.grey),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 12),
                    ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: _kPrimaryBlue,
                        foregroundColor: Colors.white,
                      ),
                      onPressed: () =>
                          context.read<SalesBloc>().add(RefreshSales()),
                      child: const Text('Retry'),
                    ),
                  ],
                ),
              );
            }
            if (state is SalesLoaded || state is SalesLoading || state is SalesInitial) {
              // while loading: the same tabs, Stats at 0 (they count up when the data arrives), loader in the middle of the lists
              final loaded = state is SalesLoaded ? state : null;
              final shown = loaded ?? _loadingData;
              // Apply filters
              List<LeadOrder> filterOrders(List<LeadOrder> orders) {
                return orders.where((o) {
                  if (_selectedStaff != 'All' && o.staffName != _selectedStaff) return false;
                  if (_startDate != null && o.date.isBefore(_startDate!)) return false;
                  if (_endDate != null && o.date.isAfter(_endDate!)) return false;
                  return true;
                }).toList();
              }

              final filteredProforma = filterOrders(shown.proformaInvoices);
              final filteredInvoices = filterOrders(shown.invoices);
              final filteredOrders = filterOrders(shown.orders);

              return Column(children: [
                // the thin line only for a refresh; the first load shows the loader in the middle
                _SyncBar(state: loaded ?? shown.withSync(SalesSync.live), onRetry: () => context.read<SalesBloc>().add(RefreshSales())),
                Expanded(
                  child: TabBarView(
                    controller: _tabController,
                    children: [
                      _buildStatsTab(shown, filteredProforma, filteredInvoices, filteredOrders),
                      if (loaded == null) ...const [
                        PageLoader(label: 'Loading proforma invoices…'),
                        PageLoader(label: 'Loading invoices…'),
                        PageLoader(label: 'Loading orders…'),
                        PageLoader(label: 'Loading payments…'),
                      ]
                      else ...[
                        _buildListTab(filteredProforma, loaded.leadNames),
                        _buildListTab(filteredInvoices, loaded.leadNames),
                        _buildListTab(filteredOrders, loaded.leadNames),
                        _buildPaymentsTab(loaded, filteredProforma, filteredInvoices, filteredOrders),
                      ],
                      _buildInventoryTab(),
                    ],
                  ),
                ),
              ]);
            }
            return const SizedBox.shrink();
          }(),
          ),
          floatingActionButton: ((_tabController.index == 1 || _tabController.index == 2) && RolePermissionService.instance.canAddSales)
              ? ScrollHideFab(
                  controller: _fab,
                  child: FloatingActionButton(
                  backgroundColor: _kPrimaryBlue,
                  foregroundColor: Colors.white,
                  elevation: 4,
                  child: const Icon(Icons.add, size: 28),
                  onPressed: () async {
                    final isProforma = _tabController.index == 1;
                    final salesBloc = context.read<SalesBloc>();
                    final res = await Navigator.push<bool>(
                      context,
                      MaterialPageRoute(
                        builder: (_) => AddProformaInvoiceScreen(isProforma: isProforma),
                      ),
                    );
                    if (res == true) {
                      salesBloc.add(RefreshSales());
                    }
                  },
                ),
                )
              : null,
        );
      },
    );
  }

  // ─── Stats Tab ─────────────────────────────────────────────────────────────

  Widget _buildStatsTab(SalesLoaded state, List<LeadOrder> proformas, List<LeadOrder> invoices, List<LeadOrder> orders) {
    final now = DateTime.now();
    final startOfMonth = DateTime(now.year, now.month, 1);

    double pfiTotal = 0;
    double invTotal = 0;
    double ordTotal = 0;
    
    bool hasDateFilter = _startDate != null || _endDate != null;

    int pfiCount = 0;
    int invCount = 0;
    int ordCount = 0;
    for (final o in proformas) {
      if (hasDateFilter || !o.date.isBefore(startOfMonth)) {
        pfiTotal += o.totalAmount;
        pfiCount++;
      }
    }
    for (final o in invoices) {
      if (hasDateFilter || !o.date.isBefore(startOfMonth)) {
        invTotal += o.totalAmount;
        invCount++;
      }
    }
    for (final o in orders) {
      if (hasDateFilter || !o.date.isBefore(startOfMonth)) {
        ordTotal += o.totalAmount;
        ordCount++;
      }
    }

    String headerText = 'THIS MONTH';
    if (hasDateFilter) {
      if (_startDate != null && _endDate != null) {
        headerText = '${DateFormat('dd-MMM-yyyy').format(_startDate!)} to ${DateFormat('dd-MMM-yyyy').format(_endDate!)}';
      } else if (_startDate != null) {
        headerText = 'Since ${DateFormat('dd-MMM-yyyy').format(_startDate!)}';
      } else if (_endDate != null) {
        headerText = 'Until ${DateFormat('dd-MMM-yyyy').format(_endDate!)}';
      }
    }

    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 8),
          Center(
            child: Text(
              headerText.toUpperCase(),
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.bold,
                color: Color(0xFF212121),
              ),
            ),
          ),
          const SizedBox(height: 16),
          // one full-width row per document type: big amounts always fit on one line
          _buildStatCard('Proforma Invoices', pfiTotal, pfiCount, Icons.request_quote_outlined,
              onTap: () => _tabController.animateTo(1)),
          const SizedBox(height: 12),
          _buildStatCard('Invoices', invTotal, invCount, Icons.receipt_long_outlined,
              onTap: () => _tabController.animateTo(2)),
          const SizedBox(height: 12),
          _buildStatCard('Orders', ordTotal, ordCount, Icons.shopping_bag_outlined,
              onTap: () => _tabController.animateTo(3)),
        ],
      ),
    );
  }

  Widget _buildStatCard(String label, double amount, int count, IconData icon, {VoidCallback? onTap}) {
    final money = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
    return Material(
      color: const Color(0xFFEEF0FB),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
          child: Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)),
                child: Icon(icon, color: _kPrimaryBlue),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFF212121))),
                    const SizedBox(height: 2),
                    CountUp(count,
                        format: (v) => '${v.round()} document${v.round() == 1 ? '' : 's'}',
                        style: const TextStyle(fontSize: 12.5, color: Color(0xFF757575))),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              // amount + arrow always sit on the right edge; very large amounts shrink instead of wrapping
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 150),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerRight,
                  child: CountUp(amount,
                      format: (v) => money.format(v),
                      style: const TextStyle(fontSize: 19, fontWeight: FontWeight.bold, color: _kPrimaryBlue)),
                ),
              ),
              const SizedBox(width: 4),
              const Icon(Icons.chevron_right, color: Color(0xFF9E9E9E)),
            ],
          ),
        ),
      ),
    );
  }

  // ─── List Tabs (Proforma / Invoices / Orders) ───────────────────────────────

  Widget _buildListTab(
      List<LeadOrder> items, Map<String, String> leadNames) {
    final currencyFormat =
        NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);

    if (items.isEmpty) {
      return const Center(
        child: Text(
          'No records found',
          style: TextStyle(color: Colors.grey, fontSize: 15),
        ),
      );
    }

    return ListView.builder(
      padding: const EdgeInsets.only(top: 8, bottom: 80),
      itemCount: items.length,
      itemBuilder: (context, index) {
        final order = items[index];
        final showHeader = index == 0 ||
            !_isSameDay(items[index - 1].date, order.date);
        return FadeSlideIn(
          onceKey: 'sale-${order.id}',
          delay: FadeSlideIn.stagger(index, stepMs: 35),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (showHeader) _buildDateHeader(order.date),
              PressScale(
                child: GestureDetector(
                  onTap: () => _navigateToDetail(context, order),
                  child: _buildSalesCard(order, leadNames, currencyFormat),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  bool _isSameDay(DateTime a, DateTime b) {
    return a.year == b.year && a.month == b.month && a.day == b.day;
  }

  Widget _buildDateHeader(DateTime date) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final yesterday = today.subtract(const Duration(days: 1));
    final d = DateTime(date.year, date.month, date.day);

    String label;
    if (d == today) {
      label = 'TODAY';
    } else if (d == yesterday) {
      label = 'YESTERDAY';
    } else {
      label = DateFormat('dd MMM (EEE)').format(date).toUpperCase();
    }

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 16),
      child: Row(
        children: [
          Expanded(child: Divider(color: Colors.grey[300])),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w500,
                color: Colors.grey[500],
                letterSpacing: 0.5,
              ),
            ),
          ),
          Expanded(child: Divider(color: Colors.grey[300])),
        ],
      ),
    );
  }

  Widget _buildSalesCard(
    LeadOrder order,
    Map<String, String> leadNames,
    NumberFormat currencyFormat,
  ) {
    final leadName = _partyName(order, leadNames);
    final isInvoice = order.type == 'invoice';
    final isConverted = order.status == OrderStatus.converted;

    // ── Status badge logic ────────────────────────────────────────────────────
    String statusText;
    Color statusBg;
    Color statusTextColor;
    bool showConvertIcon = false;

    if (isConverted) {
      statusText = 'Converted';
      statusBg = const Color(0xFFC8E6C9);
      statusTextColor = const Color(0xFF2E7D32);
      showConvertIcon = true;
    } else if (isInvoice) {
      if (order.isPaid) {
        statusText = 'Fully Paid';
        statusBg = const Color(0xFFC8E6C9);
        statusTextColor = const Color(0xFF2E7D32);
      } else {
        statusText = 'Unpaid';
        statusBg = const Color(0xFFE8EAF6);
        statusTextColor = _kPrimaryBlue;
      }
    } else {
      switch (order.status) {
        case OrderStatus.open:
          statusText = 'Open';
          statusBg = const Color(0xFFE8F5E9);
          statusTextColor = const Color(0xFF2E7D32);
        case OrderStatus.pending:
          statusText = 'Pending';
          statusBg = const Color(0xFFFFF8E1);
          statusTextColor = const Color(0xFFF57F17);
        case OrderStatus.cancelled:
          statusText = 'Cancelled';
          statusBg = const Color(0xFFFFEBEE);
          statusTextColor = const Color(0xFFC62828);
        case OrderStatus.deliveryDone:
          statusText = 'Delivered';
          statusBg = const Color(0xFFE0F2F1);
          statusTextColor = const Color(0xFF00796B);
        case OrderStatus.converted:
          statusText = 'Converted';
          statusBg = const Color(0xFFC8E6C9);
          statusTextColor = const Color(0xFF2E7D32);
          showConvertIcon = true;
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(10),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.04),
            blurRadius: 6,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          // ── Order number badge ──────────────────────────────────────────────
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: const Color(0xFFE8EAF6),
              borderRadius: BorderRadius.circular(8),
            ),
            alignment: Alignment.center,
            child: Text(
              order.docNumber,
              style: const TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.bold,
                color: _kPrimaryBlue,
              ),
              textAlign: TextAlign.center,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          const SizedBox(width: 12),
          // ── Lead name + staff ───────────────────────────────────────────────
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.business, size: 14, color: Colors.black87),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        leadName,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: Color(0xFF212121),
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 5),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2.5),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF1F5F9),
                    borderRadius: BorderRadius.circular(4),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(
                        Icons.badge_outlined,
                        size: 12,
                        color: Color(0xFF64748B),
                      ),
                      const SizedBox(width: 4),
                      Flexible(
                        child: Text(
                          order.staffName.isNotEmpty ? order.staffName : 'No Reference',
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w500,
                            color: Color(0xFF475569),
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          // ── Amount + status badge ───────────────────────────────────────────
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                currencyFormat.format(order.totalAmount),
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.bold,
                  color: Color(0xFF212121),
                ),
              ),
              const SizedBox(height: 4),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (showConvertIcon)
                    const Padding(
                      padding: EdgeInsets.only(right: 4),
                      child: Icon(
                        Icons.sync_alt,
                        size: 14,
                        color: Color(0xFF2E7D32),
                      ),
                    ),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: statusBg,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Text(
                      statusText,
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: statusTextColor,
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    );
  }

  // ─── Payments Tab ─────────────────────────────────────────────────────────────

  Widget _buildPaymentsTab(SalesLoaded state, List<LeadOrder> proformas, List<LeadOrder> invoices, List<LeadOrder> orders) {
    final currencyFormat = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);
    final List<_PaymentItem> allPayments = [];

    // Combine all filtered orders that could have payments
    final allOrders = [...orders, ...invoices, ...proformas];

    for (final order in allOrders) {
      final leadName = _partyName(order, state.leadNames);
      for (final payment in order.payments) {
        allPayments.add(_PaymentItem(payment, order, leadName));
      }
    }

    // Sort by date descending
    allPayments.sort((a, b) => b.payment.date.compareTo(a.payment.date));

    if (allPayments.isEmpty) {
      return const Center(
        child: Text(
          'No payments found',
          style: TextStyle(color: Colors.grey, fontSize: 15),
        ),
      );
    }

    return ListView.builder(
      padding: const EdgeInsets.only(top: 8, bottom: 80),
      itemCount: allPayments.length,
      itemBuilder: (context, index) {
        final item = allPayments[index];
        final showHeader = index == 0 || !_isSameDay(allPayments[index - 1].payment.date, item.payment.date);

        return FadeSlideIn(
          onceKey: 'payment-${item.payment.id}',
          delay: FadeSlideIn.stagger(index, stepMs: 35),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (showHeader) _buildDateHeader(item.payment.date),
              PressScale(
                child: GestureDetector(
                  onTap: () => _navigateToDetail(context, item.order),
                  child: _buildPaymentCard(item, currencyFormat),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildPaymentCard(_PaymentItem item, NumberFormat currencyFormat) {
    String prefix = '';
    String suffix = item.order.orderNumber;

    // Try to extract a non-digit prefix and digit suffix (e.g., 'ORD-2283' -> 'ORD-', '2283')
    final match = RegExp(r'^([^\d]+)?(\d+)$').firstMatch(item.order.orderNumber);
    if (match != null) {
      prefix = match.group(1) ?? '';
      suffix = match.group(2) ?? '';
    }

    // If no prefix was found, use the type label (e.g., 'ORD-', 'INV-', 'PFI-')
    if (prefix.isEmpty) {
      prefix = '${item.order.typeLabel}-';
    }

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(10),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.04),
            blurRadius: 6,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          // ── Order number badge ──────────────────────────────────────────────
          Container(
            width: 60,
            height: 56,
            decoration: BoxDecoration(
              color: const Color(0xFFE8EAF6),
              borderRadius: BorderRadius.circular(8),
            ),
            alignment: Alignment.center,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  prefix,
                  style: const TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w600,
                    color: _kPrimaryBlue,
                  ),
                ),
                Text(
                  suffix,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.bold,
                    color: _kPrimaryBlue,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          // ── Lead name + staff ───────────────────────────────────────────────
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.business, size: 14, color: Colors.black87),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        item.leadName,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: Color(0xFF212121),
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 5),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2.5),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF1F5F9),
                    borderRadius: BorderRadius.circular(4),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(
                        Icons.badge_outlined,
                        size: 12,
                        color: Color(0xFF64748B),
                      ),
                      const SizedBox(width: 4),
                      Flexible(
                        child: Text(
                          item.order.staffName.isNotEmpty ? item.order.staffName : 'No Reference',
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w500,
                            color: Color(0xFF475569),
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          // ── Amount + Mode badge ───────────────────────────────────────────
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                currencyFormat.format(item.payment.amount),
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.bold,
                  color: Color(0xFF212121),
                ),
              ),
              const SizedBox(height: 4),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 4,
                ),
                decoration: BoxDecoration(
                  color: Colors.white,
                  border: Border.all(color: _kPrimaryBlue),
                  borderRadius: BorderRadius.circular(4),
                ),
                child: Text(
                  item.payment.mode,
                  style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: Color(0xFF212121),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
  /// the company's real stock (Inventory table, same numbers as the web portal)
  Widget _buildInventoryTab() {
    return FutureBuilder<List<InventoryProduct>>(
      future: _inventoryFuture ??= InventoryService.products(),
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snap.hasError) {
          return Center(
            child: TextButton.icon(
              onPressed: () => setState(() => _inventoryFuture = null),
              icon: const Icon(Icons.refresh),
              label: const Text('Could not load stock. Tap to retry.'),
            ),
          );
        }
        final products = snap.data ?? const <InventoryProduct>[];
        if (products.isEmpty) {
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Text('No products in Inventory yet.', style: TextStyle(color: Colors.grey.shade600)),
            ),
          );
        }
        return RefreshIndicator(
          onRefresh: () async {
            setState(() => _inventoryFuture = InventoryService.products());
            await _inventoryFuture;
          },
          child: ListView.separated(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
            itemCount: products.length,
            separatorBuilder: (context, index) => const Divider(height: 32),
            itemBuilder: (context, index) {
              final p = products[index];
              final qty = p.quantity == p.quantity.roundToDouble() ? p.quantity.toStringAsFixed(0) : p.quantity.toStringAsFixed(2);
              final label = !p.trackStock ? 'Service' : (p.isOutOfStock ? 'Out of Stock' : (p.isLow ? 'Low Stock' : 'In Stock'));
              final bad = p.trackStock && (p.isOutOfStock || p.isLow);
              final tone = !p.trackStock ? Colors.blueGrey : (bad ? Colors.red : Colors.green);
              return Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 56,
                    height: 56,
                    decoration: BoxDecoration(color: const Color(0xFFE8EAF6), borderRadius: BorderRadius.circular(8)),
                    alignment: Alignment.center,
                    child: Text(p.initials, style: const TextStyle(color: _kPrimaryBlue, fontWeight: FontWeight.bold, fontSize: 18)),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15, color: Colors.black87)),
                        const SizedBox(height: 4),
                        Text(
                          [if (p.category.isNotEmpty) p.category, if (p.rate > 0) '\u20b9${p.rate.toStringAsFixed(p.rate == p.rate.roundToDouble() ? 0 : 2)}'].join(' \u00b7 '),
                          style: const TextStyle(color: Colors.grey, fontSize: 13),
                        ),
                      ],
                    ),
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text(
                        p.trackStock ? '$qty ${p.unit}'.trim() : '-',
                        style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: tone),
                      ),
                      const SizedBox(height: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(color: tone.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(4)),
                        child: Text(label, style: TextStyle(color: tone, fontSize: 11, fontWeight: FontWeight.w600)),
                      ),
                    ],
                  ),
                ],
              );
            },
          ),
        );
      },
    );
  }
}

class _PaymentItem {
  final OrderPayment payment;
  final LeadOrder order;
  final String leadName;

  _PaymentItem(this.payment, this.order, this.leadName);
}

/// Says when the Sales data on screen may not be the latest: a thin moving line while it updates,
/// and an amber strip with the time of the data shown (and Retry) when it could not be updated.
class _SyncBar extends StatelessWidget {
  final SalesLoaded state;
  final VoidCallback onRetry;
  const _SyncBar({required this.state, required this.onRetry});

  @override
  Widget build(BuildContext context) {
    final Widget child = switch (state.sync) {
      SalesSync.live => const SizedBox(key: ValueKey('live'), width: double.infinity),
      SalesSync.updating => const LinearProgressIndicator(
          key: ValueKey('updating'),
          minHeight: 2,
          color: _kPrimaryBlue,
          backgroundColor: Color(0xFFE0E7FF),
        ),
      SalesSync.failed => Material(
          key: const ValueKey('failed'),
          color: const Color(0xFFFFF7ED),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 6, 4, 6),
            child: Row(children: [
              const Icon(Icons.cloud_off_rounded, size: 18, color: Color(0xFFB45309)),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  "Couldn't update — showing data from ${_when(state.loadedAt)}",
                  style: const TextStyle(fontSize: 12.5, color: Color(0xFF92400E), fontWeight: FontWeight.w500),
                ),
              ),
              TextButton(
                onPressed: onRetry,
                style: TextButton.styleFrom(
                  foregroundColor: const Color(0xFFB45309),
                  visualDensity: VisualDensity.compact,
                  textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                ),
                child: const Text('Retry'),
              ),
            ]),
          ),
        ),
    };
    return AnimatedSize(
      duration: Motion.fast,
      curve: Motion.curve,
      alignment: Alignment.topCenter,
      child: AnimatedSwitcher(duration: Motion.fast, child: child),
    );
  }

  static String _when(DateTime t) {
    final now = DateTime.now();
    final sameDay = t.year == now.year && t.month == now.month && t.day == now.day;
    return sameDay ? DateFormat('h:mm a').format(t) : DateFormat('d MMM, h:mm a').format(t);
  }
}
