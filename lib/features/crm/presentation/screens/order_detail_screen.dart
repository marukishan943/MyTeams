import '../../../../widgets/motion.dart';
import '../../../../widgets/app_snack.dart';
import '../../data/services/bill_pdf_service.dart';
import '../../../../widgets/action_sheet.dart';
import 'package:flutter/material.dart';
import '../../../../widgets/app_dialogs.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../../data/models/lead_order_model.dart';
import '../../domain/entities/lead.dart';
import '../../domain/entities/lead_order.dart';
import '../bloc/lead_detail_bloc.dart';
import '../bloc/lead_detail_event.dart';
import '../bloc/lead_detail_state.dart';
import 'add_order_screen.dart';
import 'add_invoice_screen.dart';
import 'add_payment_screen.dart';
import '../widgets/sales_doc_extras.dart';
import '../widgets/bill_share.dart';
import '../widgets/dispatch_panel.dart';
import '../../data/services/dispatch_service.dart';
import '../../../../core/services/role_permission_service.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

class OrderDetailScreen extends StatefulWidget {
  final Lead lead;
  final LeadOrder order;
  final bool fromSales;

  /// dispatch-only user (web "restricted"): may add the dispatch details, nothing else
  final bool restricted;

  const OrderDetailScreen({
    super.key,
    required this.lead,
    required this.order,
    this.fromSales = false,
    this.restricted = false,
  });

  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends State<OrderDetailScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  late LeadOrder _currentOrder;
  int? _selectedPaymentIndex;

  @override
  void initState() {
    super.initState();
    _currentOrder = widget.order;
    // the list may have shown remembered data: read this document's latest status and payments
    _reloadOrder();
    _tabController = TabController(length: 2, vsync: this);
    _tabController.addListener(() {
      setState(() {
        _selectedPaymentIndex = null;
      });
    });
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  /// Fresh copy of this document with its payments (a customer's document has no lead to reload).
  Future<void> _reloadOrder() async {
    try {
      final row = await Supabase.instance.client
          .from('lead_orders')
          .select('*, order_payments(*)')
          .eq('id', _currentOrder.id)
          .maybeSingle();
      if (row != null && mounted) {
        setState(() => _currentOrder = LeadOrderModel.fromJson(row));
      }
    } catch (_) {}
  }

  bool get _isProforma => _currentOrder.type == 'proforma_invoice';
  bool get _isInvoice => _currentOrder.type == 'invoice';
  bool get _isCancelled => _currentOrder.status == OrderStatus.cancelled;

  /// web: Edit only while the document is not cancelled or converted
  bool get _canEditDoc => !widget.restricted && !_isCancelled && _currentOrder.status != OrderStatus.converted;

  /// web "More actions" menu (Send to Dispatch, Self Dispatch Done, Cancel, Re-Open, Delete)
  List<SheetAction<String>> _menuItems() {
    if (widget.restricted) return const [];
    return [
      if (_isInvoice && !_isCancelled && _currentOrder.dispatch == null) ...[
        const SheetAction(
          value: 'to_dispatch',
          icon: Icons.local_shipping_outlined,
          label: 'Send to Dispatch',
          subtitle: 'The dispatch department adds the courier / tracking details',
        ),
        const SheetAction(
          value: 'self_dispatch',
          icon: Icons.inventory_2_outlined,
          label: 'Self Dispatch Done',
          subtitle: 'You have already dispatched it yourself',
          color: Color(0xFF059669),
        ),
      ],
      if (_isProforma && _isCancelled)
        const SheetAction(value: 'reopen', icon: Icons.restart_alt, label: 'Re-Open', subtitle: 'Make this cancelled proforma active again'),
      // UpTeams: an invoice can be cancelled only while nothing is paid on it
      if (!_isCancelled && (!_isInvoice || _currentOrder.paidAmount == 0))
        const SheetAction(value: 'cancel', icon: Icons.block, label: 'Cancel', subtitle: 'Mark this document as cancelled', destructive: true),
      // UpTeams: a PI or Invoice can be deleted only after it is cancelled
      if (RolePermissionService.instance.isAdmin && _isCancelled)
        const SheetAction(value: 'delete', icon: Icons.delete_outline, label: 'Delete', subtitle: 'Remove it permanently', destructive: true),
    ];
  }

  Widget _moreMenu() => MoreActionsButton<String>(
        title: '${BillPdfService.docName(_currentOrder.type)} ${BillPdfService.docLabel(_currentOrder)}',
        actions: _menuItems,
        onSelected: _onMenu,
      );

  Future<void> _onMenu(String v) async {
    switch (v) {
      case 'to_dispatch':
      case 'self_dispatch':
        await _setDispatch(v == 'self_dispatch' ? 'self' : 'department');
      case 'cancel':
        await _cancelDoc();
      case 'reopen':
        await _reopenDoc();
      case 'delete':
        await _showDeleteDialog();
    }
  }

  void _toast(String m, {bool error = false}) {
    final s = ScaffoldMessenger.of(context);
    s.hideCurrentSnackBar();
    s.showSnackBar(AppSnack.bar(
      content: Text(m),
      backgroundColor: error ? Colors.red : const Color(0xFF2E7D32),
      behavior: SnackBarBehavior.floating,
    ));
  }

  String get _docTitle => _isProforma ? 'Proforma Invoice' : (_isInvoice ? 'Invoice' : 'Order');

  /// old invoice (made before dispatch tracking): send to dispatch / mark self dispatched (web handleSetDispatch)
  Future<void> _setDispatch(String choice) async {
    try {
      final u = await DispatchService.setDispatch(_currentOrder, choice);
      if (!mounted) return;
      setState(() => _currentOrder = u);
      _toast(choice == 'self' ? '${_currentOrder.docNumber} marked as self dispatched.' : '${_currentOrder.docNumber} sent to Dispatch.');
    } catch (e) {
      _toast('Could not update the dispatch status: $e', error: true);
    }
  }

  /// web Cancel: the status becomes Cancelled (stock is recalculated by the database)
  Future<void> _cancelDoc() async {
    final ok = await AppDialogs.confirm(
      context,
      title: 'Cancel $_docTitle',
      message:
          'Are you sure you want to cancel this ${_docTitle.toLowerCase()} ${_currentOrder.docNumber}? Its status will be updated to Cancelled.',
      confirmText: 'Yes, Cancel',
      cancelText: 'No, Keep Open',
      icon: Icons.block,
      destructive: true,
    );
    if (!ok || !mounted) return;
    await _setStatus(OrderStatus.cancelled, 'Status updated to cancelled.');
  }

  Future<void> _reopenDoc() async {
    final ok = await AppDialogs.confirm(
      context,
      title: 'Re-Open',
      message: 'Re-open Proforma Invoice ${_currentOrder.docNumber}?',
      confirmText: 'Re-Open',
      icon: Icons.check,
    );
    if (!ok || !mounted) return;
    await _setStatus(OrderStatus.open, 'Proforma Invoice ${_currentOrder.docNumber} re-opened.');
  }

  Future<void> _setStatus(OrderStatus status, String done) async {
    final bloc = context.read<LeadDetailBloc>();
    try {
      await Supabase.instance.client.from('lead_orders').update({'status': status.name}).eq('id', _currentOrder.id);
      if (!mounted) return;
      setState(() => _currentOrder = _currentOrder.copyWith(status: status));
      bloc.add(LoadLeadDetail(widget.lead.id));
      _toast(done);
    } catch (e) {
      _toast('Failed to update the status: $e', error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final currencyFormat = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);

    return BlocListener<LeadDetailBloc, LeadDetailState>(
      listener: (context, state) {
        if (state is LeadDetailLoaded) {
          final found = state.orders.where((o) => o.id == _currentOrder.id);
          if (found.isNotEmpty) {
            setState(() => _currentOrder = found.first);
          }
        } else if (state is LeadDetailOperationSuccess) {
          _reloadOrder();
        }
      },
      child: _isProforma
          ? Scaffold(
              backgroundColor: Colors.white,
              appBar: AppBar(
                backgroundColor: _kPrimaryBlue,
                elevation: 0,
                leading: IconButton(
                  icon: const Icon(Icons.arrow_back, color: Colors.white),
                  onPressed: () => Navigator.pop(context),
                ),
                title: Text(
                  _currentOrder.docNumber,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 18,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                actions: [
                  IconButton(
                    icon: const Icon(Icons.share, color: Colors.white),
                    tooltip: 'Share',
                    onPressed: () => BillShare.openMenu(context, _currentOrder),
                  ),
                  if (_canEditDoc)
                    IconButton(
                      icon: const Icon(Icons.edit_outlined, color: Colors.white),
                      tooltip: 'Edit',
                      onPressed: _navigateToEditOrder,
                    ),
                  if (_menuItems().isNotEmpty) _moreMenu(),
                ],
              ),
              body: _buildOrderTab(currencyFormat),
              floatingActionButton: _buildConvertFab(),
            )
          : Scaffold(
              backgroundColor: Colors.white,
              appBar: AppBar(
                backgroundColor: _kPrimaryBlue,
                elevation: 0,
                leading: IconButton(
                  icon: const Icon(Icons.arrow_back, color: Colors.white),
                  onPressed: () => Navigator.pop(context),
                ),
                title: Text(
                  _currentOrder.docNumber,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 18,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                actions: _tabController.index == 0
                    ? [
                        // Invoice / Order tab (web): Share · Edit · More actions
                        IconButton(
                          icon: const Icon(Icons.share_outlined, color: Colors.white),
                          tooltip: 'Share',
                          onPressed: () => BillShare.openMenu(context, _currentOrder),
                        ),
                        if (_canEditDoc)
                          IconButton(
                            icon: const Icon(Icons.edit_outlined, color: Colors.white),
                            tooltip: 'Edit',
                            onPressed: _navigateToEditOrder,
                          ),
                        if (_menuItems().isNotEmpty) _moreMenu(),
                      ]
                    : [
                        // Payments Tab Actions
                        if (!widget.restricted &&
                            _selectedPaymentIndex != null &&
                            _selectedPaymentIndex! < _currentOrder.payments.length) ...[
                          // Edit Selected Payment
                          IconButton(
                            icon: const Icon(Icons.edit_outlined, color: Colors.white),
                            onPressed: () => _navigateToEditPayment(
                                _currentOrder.payments[_selectedPaymentIndex!]),
                          ),
                          // Delete Selected Payment
                          IconButton(
                            icon: const Icon(Icons.delete_outline, color: Colors.white),
                            onPressed: () => _showDeletePaymentDialog(
                                _currentOrder.payments[_selectedPaymentIndex!]),
                          ),
                        ],
                        IconButton(
                          icon: const Icon(Icons.refresh, color: Colors.white),
                          onPressed: () {
                            context
                                .read<LeadDetailBloc>()
                                .add(LoadLeadDetail(widget.lead.id));
                          },
                        ),
                      ],
                bottom: TabBar(
                  controller: _tabController,
                  indicatorColor: Colors.white,
                  indicatorWeight: 3,
                  labelColor: Colors.white,
                  unselectedLabelColor: Colors.white70,
                  labelStyle: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                  ),
                  unselectedLabelStyle: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w400,
                  ),
                  tabs: [
                    Tab(text: _isInvoice ? 'Invoice' : 'Order'),
                    const Tab(text: 'Payments'),
                  ],
                ),
              ),
              body: TabBarView(
                controller: _tabController,
                children: [
                  _buildOrderTab(currencyFormat),
                  _buildPaymentsTab(currencyFormat),
                ],
              ),
              floatingActionButton: AnimatedBuilder(
                animation: _tabController,
                builder: (context, _) {
                  if (_tabController.index == 1) {
                    if (widget.restricted || _isCancelled || _currentOrder.payments.isNotEmpty || _currentOrder.isPaid) {
                      return const SizedBox.shrink();
                    }
                    return FloatingActionButton(
                      backgroundColor: _kPrimaryBlue,
                      onPressed: _navigateToAddPayment,
                      child: const Icon(Icons.add, color: Colors.white, size: 28),
                    );
                  }
                  return _buildConvertFab() ?? const SizedBox.shrink();
                },
              ),
            ),
    );
  }

  // ── Order Tab ───────────────────────────────────────────────────────
  Widget _buildOrderTab(NumberFormat currencyFormat) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final orderDate = DateTime(
      _currentOrder.date.year,
      _currentOrder.date.month,
      _currentOrder.date.day,
    );

    String dateLabel;
    if (orderDate == today) {
      dateLabel = 'TODAY';
    } else if (orderDate == today.subtract(const Duration(days: 1))) {
      dateLabel = 'YESTERDAY';
    } else {
      dateLabel =
          DateFormat('dd MMM yyyy').format(_currentOrder.date).toUpperCase();
    }

    final isPaid = _currentOrder.isPaid;

    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Top Card (Grey Header)
          Container(
            color: const Color(0xFFF4F5FA),
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // party (lead or customer) name
                    Expanded(
                      child: Text(
                        widget.lead.name,
                        style: const TextStyle(
                          fontSize: 20,
                          fontWeight: FontWeight.bold,
                          color: Color(0xFF1A237E),
                        ),
                      ),
                    ),
                    // Payment Status Pill (Unpaid / Paid)
                    // Paid / Unpaid cross-fades when a payment changes it
                    StatusSwap(
                      valueKey: isPaid,
                      child: Column(
                      children: [
                        Container(
                          width: 32,
                          height: 32,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: isPaid
                                ? const Color(0xFFE8F5E9)
                                : const Color(0xFFE8EAF6),
                          ),
                          child: Icon(
                            isPaid ? Icons.check : Icons.priority_high,
                            color: isPaid
                                ? const Color(0xFF2E7D32)
                                : _kPrimaryBlue,
                            size: 20,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          isPaid ? 'Paid' : 'Unpaid',
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: isPaid
                                ? const Color(0xFF2E7D32)
                                : _kPrimaryBlue,
                          ),
                        ),
                      ],
                    ),
                    ),
                  ],
                ),
                if (_isProforma) ...[
                  Container(
                    margin: const EdgeInsets.only(bottom: 12),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(
                      color: const Color(0xFFE8EAF6),
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(color: const Color(0xFFC5CAE9)),
                    ),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.description, size: 16, color: _kPrimaryBlue),
                        SizedBox(width: 8),
                        Text(
                          'Originated from Proforma Invoice',
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: _kPrimaryBlue,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],

                // Date Label
                Text(
                  dateLabel,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w500,
                    color: Colors.grey[600],
                  ),
                ),
                const SizedBox(height: 10),

                // Status Badge & Staff Name
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    // status badge cross-fades on Cancel / Re-Open / Convert
                    StatusSwap(
                      valueKey: _currentOrder.status,
                      child: Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 14, vertical: 5),
                      decoration: BoxDecoration(
                        color: _getStatusBgColor(_currentOrder.status),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Text(
                        _currentOrder.status.displayName,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: _getStatusTextColor(_currentOrder.status),
                        ),
                      ),
                    ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF1F5F9),
                        borderRadius: BorderRadius.circular(4),
                        border: Border.all(color: const Color(0xFFE2E8F0)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.badge_outlined, size: 14, color: Color(0xFF64748B)),
                          const SizedBox(width: 5),
                          Text(
                            _currentOrder.staffName.isNotEmpty ? _currentOrder.staffName : 'No Reference',
                            style: const TextStyle(
                              fontSize: 13,
                              color: Color(0xFF334155),
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),

          // Dispatch (invoices): waiting / done / courier details to the customer
          if (_isInvoice)
            DispatchPanel(
              order: _currentOrder,
              onChanged: (u) => setState(() => _currentOrder = u),
            ),

          // Items Header
          const Padding(
            padding: EdgeInsets.fromLTRB(20, 20, 20, 10),
            child: Text(
              'Items',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.bold,
                color: Color(0xFF212121),
              ),
            ),
          ),

          // Items List
          if (_currentOrder.items.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
              child: Text(
                'No items found.',
                style: TextStyle(color: Colors.grey[500]),
              ),
            )
          else
            ..._currentOrder.items.map((item) {
              final initials = item.product.trim().isNotEmpty
                  ? item.product
                      .trim()
                      .split(' ')
                      .map((e) => e.isNotEmpty ? e[0] : '')
                      .take(2)
                      .join()
                      .toUpperCase()
                  : 'IT';

              final qtyText = item.quantity.truncateToDouble() == item.quantity
                  ? item.quantity.toStringAsFixed(0)
                  : item.quantity.toStringAsFixed(2);

              return Container(
                margin:
                    const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
                child: Row(
                  children: [
                    // Product initials avatar block
                    Container(
                      width: 52,
                      height: 52,
                      decoration: BoxDecoration(
                        color: const Color(0xFFE8EAF6),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Center(
                        child: Text(
                          initials,
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.bold,
                            color: _kPrimaryBlue,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 14),

                    // Product name & Qty x Rate
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            item.product.toUpperCase(),
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.bold,
                              color: Color(0xFF212121),
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'QTY: $qtyText | ₹${item.rate.toStringAsFixed(0)}',
                            style: TextStyle(
                              fontSize: 13,
                              color: Colors.grey[600],
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ),
                    ),

                    // Total Item Amount
                    Text(
                      currencyFormat.format(item.total),
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.bold,
                        color: Color(0xFF212121),
                      ),
                    ),
                  ],
                ),
              );
            }).toList(),

          const SizedBox(height: 24),

          // Taxable Amount Bar
          Container(
            color: const Color(0xFFF9FAFC),
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'Taxable Amount',
                  style: TextStyle(
                    fontSize: 15,
                    color: Colors.grey[700],
                    fontWeight: FontWeight.w500,
                  ),
                ),
                Text(
                  currencyFormat.format(_currentOrder.taxableAmount),
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                    color: Color(0xFF212121),
                  ),
                ),
              ],
            ),
          ),

          // GST
          Container(
            color: const Color(0xFFF9FAFC),
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 14),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'Tax (GST)',
                  style: TextStyle(fontSize: 15, color: Colors.grey[700], fontWeight: FontWeight.w500),
                ),
                Text(
                  currencyFormat.format(_currentOrder.items.fold<double>(0, (t, e) => t + e.taxAmount)),
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF212121)),
                ),
              ],
            ),
          ),

          // Total Bar
          Container(
            color: const Color(0xFFE8EAF6),
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Total',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                    color: Color(0xFF212121),
                  ),
                ),
                Text(
                  currencyFormat.format(_currentOrder.totalAmount),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                    color: Color(0xFF212121),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 60),
        ],
      ),
    );
  }

  // ── Payments Tab ────────────────────────────────────────────────────
  Widget _buildPaymentsTab(NumberFormat currencyFormat) {
    if (_currentOrder.payments.isEmpty) {
      return const Center(
        child: Text(
          'No Record Found!',
          style: TextStyle(color: Colors.grey, fontSize: 16),
        ),
      );
    }

    return ListView.builder(
      padding: const EdgeInsets.symmetric(vertical: 12),
      itemCount: _currentOrder.payments.length,
      itemBuilder: (context, index) {
        final payment = _currentOrder.payments[index];
        final isSelected = _selectedPaymentIndex == index;

        return GestureDetector(
          onTap: () {
            setState(() {
              _selectedPaymentIndex = isSelected ? null : index;
            });
          },
          child: Container(
            margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(10),
              border: isSelected
                  ? Border.all(color: _kPrimaryBlue, width: 2)
                  : Border.all(color: Colors.transparent, width: 2),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withOpacity(0.04),
                  blurRadius: 6,
                  offset: const Offset(0, 2),
                ),
              ],
            ),
            child: Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: const Color(0xFFE8F5E9),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: const Icon(
                    Icons.payment,
                    color: Color(0xFF2E7D32),
                    size: 24,
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        payment.mode,
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                          color: Color(0xFF212121),
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        DateFormat('dd MMM yyyy').format(payment.date),
                        style: TextStyle(
                          fontSize: 13,
                          color: Colors.grey[600],
                        ),
                      ),
                    ],
                  ),
                ),
                Text(
                  currencyFormat.format(payment.amount),
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                    color: Color(0xFF2E7D32),
                  ),
                ),
                const SizedBox(width: 4),
                MoreActionsButton<String>(
                  title: 'Payment',
                  color: Colors.grey,
                  size: 20,
                  actions: () => const [
                    SheetAction(value: 'edit', icon: Icons.edit_outlined, label: 'Edit payment', subtitle: 'Change the amount, date or mode'),
                    SheetAction(value: 'delete', icon: Icons.delete_outline, label: 'Delete payment', destructive: true),
                  ],
                  onSelected: (val) {
                    if (val == 'edit') {
                      _navigateToEditPayment(payment);
                    } else if (val == 'delete') {
                      _showDeletePaymentDialog(payment);
                    }
                  },
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Color _getStatusBgColor(OrderStatus status) {
    switch (status) {
      case OrderStatus.open:
        return const Color(0xFFE8F5E9);
      case OrderStatus.pending:
        return const Color(0xFFFFF8E1);
      case OrderStatus.cancelled:
        return const Color(0xFFFFEBEE);
      case OrderStatus.deliveryDone:
        return const Color(0xFFE0F2F1);
      case OrderStatus.converted:
        return const Color(0xFFC8E6C9);
    }
  }

  Color _getStatusTextColor(OrderStatus status) {
    switch (status) {
      case OrderStatus.open:
        return const Color(0xFF2E7D32);
      case OrderStatus.pending:
        return const Color(0xFFF57F17);
      case OrderStatus.cancelled:
        return const Color(0xFFC62828);
      case OrderStatus.deliveryDone:
        return const Color(0xFF00796B);
      case OrderStatus.converted:
        return const Color(0xFF2E7D32);
    }
  }

  void _navigateToEditOrder() async {
    final bloc = context.read<LeadDetailBloc>();
    final result = await Navigator.push<LeadOrder>(
      context,
      MaterialPageRoute(
        builder: (_) => (_isProforma || _isInvoice)
            ? AddInvoiceScreen(
                lead: widget.lead,
                isProforma: _isProforma,
                existingInvoice: _currentOrder,
              )
            : AddOrderScreen(
                lead: widget.lead,
                existingOrder: _currentOrder,
              ),
      ),
    );
    if (result != null && mounted) {
      bloc.add(UpdateOrderEvent(result));
      setState(() => _currentOrder = result);
    }
  }

  Future<void> _showDeleteDialog() async {
    final itemTypeTitle = _isProforma
        ? 'Proforma Invoice'
        : (_isInvoice ? 'Invoice' : 'Order');

    final bloc = context.read<LeadDetailBloc>();
    final ok = await AppDialogs.confirm(
      context,
      title: 'Delete $itemTypeTitle',
      message: 'Delete $itemTypeTitle ${_currentOrder.docNumber} permanently? This cannot be undone.',
      confirmText: 'Delete',
      icon: Icons.delete_outline_rounded,
      destructive: true,
    );
    if (!ok || !mounted) return;
    // wait for the delete, so the list the user returns to no longer shows it
    final nav = Navigator.of(context);
    try {
      await Supabase.instance.client.from('lead_orders').delete().eq('id', _currentOrder.id);
    } catch (e) {
      _toast('Could not delete sales document: $e', error: true);
      return;
    }
    bloc.add(LoadLeadDetail(widget.lead.id));
    _toast('Sales document deleted.');
    nav.pop(); // return to the list
  }

  void _navigateToAddPayment() async {
    final bloc = context.read<LeadDetailBloc>();
    final result = await Navigator.push<OrderPayment>(
      context,
      MaterialPageRoute(
        builder: (_) => AddPaymentScreen(order: _currentOrder),
      ),
    );
    if (result != null && mounted) {
      bloc.add(AddPaymentEvent(result, widget.lead.id));
      setState(() {
        final updatedPayments = List<OrderPayment>.from(_currentOrder.payments)
          ..add(result);
        _currentOrder = _currentOrder.copyWith(payments: updatedPayments);
      });
    }
  }

  void _navigateToEditPayment(OrderPayment payment) async {
    final bloc = context.read<LeadDetailBloc>();
    final result = await Navigator.push<OrderPayment>(
      context,
      MaterialPageRoute(
        builder: (_) => AddPaymentScreen(
          order: _currentOrder,
          existingPayment: payment,
        ),
      ),
    );
    if (result != null && mounted) {
      bloc.add(UpdatePaymentEvent(result, widget.lead.id));
      setState(() {
        final updatedPayments = _currentOrder.payments
            .map((p) => p.id == result.id ? result : p)
            .toList();
        _currentOrder = _currentOrder.copyWith(payments: updatedPayments);
        _selectedPaymentIndex = null;
      });
    }
  }

  Future<void> _showDeletePaymentDialog(OrderPayment payment) async {
    final bloc = context.read<LeadDetailBloc>();
    final ok = await AppDialogs.confirm(
      context,
      title: 'Delete Payment',
      message: 'Delete the payment of \u20b9${payment.amount.toStringAsFixed(0)}? The invoice will show it as unpaid again.',
      confirmText: 'Delete',
      icon: Icons.delete_outline_rounded,
      destructive: true,
    );
    if (!ok || !mounted) return;
    bloc.add(DeletePaymentEvent(payment.id, widget.lead.id));
    setState(() {
      _currentOrder = _currentOrder.copyWith(payments: _currentOrder.payments.where((p) => p.id != payment.id).toList());
      _selectedPaymentIndex = null;
    });
  }

  void _handleConvert({required bool toInvoice}) async {
    final title = toInvoice ? 'Convert to Invoice' : 'Convert to Order';
    final String content;
    if (_isProforma && toInvoice) {
      content = 'Are you sure you want to convert this Proforma Invoice to an Invoice?';
    } else if (_isInvoice && !toInvoice) {
      content = 'Are you sure you want to convert this Invoice to an Order?';
    } else if (!_isInvoice && !_isProforma && toInvoice) {
      content = 'Are you sure you want to convert this Order to an Invoice?';
    } else {
      content = 'Are you sure you want to convert this document?';
    }

    // web: converting a Proforma Invoice asks how the new invoice is dispatched (and from which warehouse)
    String? dispatchChoice;
    String warehouseId = '';
    final bool confirm;
    if (toInvoice) {
      final settings0 = await SalesDocSettings.load();
      final warehouses = settings0.multiWarehouse ? await SalesDocs.warehouses() : const <SalesWarehouse>[];
      if (!mounted) return;
      final r = await SalesDocs.askConvertToInvoice(context, warehouses: warehouses);
      dispatchChoice = r?.dispatch;
      warehouseId = r?.warehouseId ?? '';
      confirm = r != null;
    } else {
      confirm = await AppDialogs.confirm(
        context,
        title: title,
        message: content,
        confirmText: 'Convert',
        icon: Icons.swap_horiz_rounded,
      );
    }

    if (confirm && mounted) {
      final bloc = context.read<LeadDetailBloc>();
      final nav = Navigator.of(context);
      final now = DateTime.now();
      final newType = toInvoice ? 'invoice' : 'order';
      final settings = await SalesDocSettings.load();
      final by = RolePermissionService.instance.userName;

      // same as the web: the next number of the new type (empty -> the database assigns it), today's date
      final newOrder = _currentOrder.copyWith(
        id: '',
        orderNumber: '',
        type: newType,
        idPrefix: settings.prefixFor(newType),
        status: OrderStatus.open,
        date: DateTime(now.year, now.month, now.day),
        payments: const [],
        createdAt: now,
        dispatch: toInvoice ? SalesDocs.newDispatch(dispatchChoice ?? 'department', by) : null,
        warehouseId: toInvoice && warehouseId.isNotEmpty ? warehouseId : null,
        clearDispatch: !toInvoice,
        createdByName: by,
      );

      if (_isProforma) {
        final updatedCurrent = _currentOrder.copyWith(status: OrderStatus.converted);
        bloc.add(UpdateOrderEvent(updatedCurrent));
      }

      bloc.add(AddOrderEvent(newOrder));

      nav.pop();
    }
  }

  Widget? _buildConvertFab() {
    if (widget.restricted || _isCancelled || _currentOrder.status == OrderStatus.converted) return null;

    if (_isProforma) {
      return _ConvertFab(
        label: 'Convert to Invoice',
        onPressed: () => _handleConvert(toInvoice: true),
      );
    } else if (_isInvoice) {
      if (widget.fromSales) return null;
      return _ConvertFab(
        label: 'Convert to Order',
        onPressed: () => _handleConvert(toInvoice: false),
      );
    }
    return null;
  }
}

class _ConvertFab extends StatelessWidget {
  final String label;
  final VoidCallback onPressed;

  const _ConvertFab({required this.label, required this.onPressed});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onPressed,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            decoration: BoxDecoration(
              color: const Color(0xFFE8EAF6),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              label,
              style: const TextStyle(
                color: Colors.black87,
                fontSize: 16,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Container(
            width: 56,
            height: 56,
            decoration: const BoxDecoration(
              color: Color(0xFF3949AB),
              shape: BoxShape.circle,
            ),
            child: const Icon(
              Icons.shortcut,
              color: Colors.white,
              size: 28,
            ),
          ),
        ],
      ),
    );
  }
}
