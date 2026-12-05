import '../../../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import '../../../../core/services/crm_lists_service.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:intl/intl.dart';
import '../../domain/entities/lead.dart';
import '../../domain/entities/lead_order.dart';
import '../../../../core/services/role_permission_service.dart';
import '../widgets/sales_doc_extras.dart';
import 'add_item_screen.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

class AddOrderScreen extends StatefulWidget {
  final Lead lead;
  final LeadOrder? existingOrder; // for edit mode
  final bool isConverting;

  const AddOrderScreen({
    super.key,
    required this.lead,
    this.existingOrder,
    this.isConverting = false,
  });

  @override
  State<AddOrderScreen> createState() => _AddOrderScreenState();
}

class _AddOrderScreenState extends State<AddOrderScreen> with SalesDocFormMixin {
  final _formKey = GlobalKey<FormState>();

  late DateTime _selectedDate;
  DateTime? _selectedDueDate;
  late String _selectedStaff;

  final List<OrderItem> _items = [];

  String _discountType = 'fixed'; // 'fixed' (₹) or 'percentage', as on the web
  late final TextEditingController _discountController;
  // web: Round Off is on for every new document
  bool _roundOff = true;
  bool _isSaving = false;

  List<String> _staffList = [];

  Future<void> _fetchAdminUsers() async {
    try {
      final response = await Supabase.instance.client
          .from('team_users')
          .select('first_name, last_name, is_active')
          .order('first_name', ascending: true);

      final List<String> loaded = [];
      for (final item in response) {
        if (item['is_active'] == false) continue;
        final first = (item['first_name'] ?? '').toString().trim();
        final last = (item['last_name'] ?? '').toString().trim();
        final fullName = [first, last].where((s) => s.isNotEmpty).join(' ');
        if (fullName.isNotEmpty && !loaded.contains(fullName)) {
          loaded.add(fullName);
        }
      }

      if (loaded.isNotEmpty && mounted) {
        setState(() {
          _staffList = loaded;
          if (_selectedStaff.isEmpty) {
            _selectedStaff = CrmListsService.defaultStaff(_staffList);
          } else if (!_staffList.contains(_selectedStaff)) {
            // keep the lead's / document's own staff instead of silently changing it
            _staffList.insert(0, _selectedStaff);
          }
        });
      }
    } catch (_) {}
  }

  @override
  void initState() {
    super.initState();
    _fetchAdminUsers();
    initSalesExtras(
      (!widget.isConverting && widget.existingOrder != null) ? widget.existingOrder!.type : 'order',
      existing: widget.existingOrder,
      isNew: widget.existingOrder == null || widget.isConverting,
    );
    if (widget.existingOrder != null) {
      final o = widget.existingOrder!;
      _selectedDate = o.date;
      _selectedDueDate = o.dueDate;
      _selectedStaff = o.staffName;
      _items.addAll(o.items);
      _discountType = o.discountType;
      _discountController =
          TextEditingController(text: o.discountValue == o.discountValue.roundToDouble() ? o.discountValue.toStringAsFixed(0) : '${o.discountValue}');
      _roundOff = o.roundOff;
    } else {
      _selectedDate = DateTime.now();
      _selectedStaff = _staffList.contains(widget.lead.staffName)
          ? widget.lead.staffName
          : (widget.lead.staffName.isNotEmpty ? widget.lead.staffName : '');
      _discountController = TextEditingController(text: '0');
    }
  }

  @override
  void dispose() {
    _discountController.dispose();
    disposeSalesExtras();
    super.dispose();
  }

  // ── Calculation helpers ─────────────────────────────────────────────
  SalesTotals get _totals => SalesTotals.of(
      _items, _discountType, double.tryParse(_discountController.text.trim()) ?? 0.0, _roundOff);
  double get _taxableAmount => _totals.taxable;
  double get _totalTax => _totals.tax;
  double get _totalDiscount => _totals.totalDiscount;
  double get _calculatedTotal => _totals.total;

  @override
  Widget build(BuildContext context) {
    final currencyFormat = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
        title: Text(
          widget.existingOrder != null ? 'Edit Order' : 'Add Order',
          style: const TextStyle(
            color: Colors.white,
            fontSize: 20,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      body: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 20),
              child: Form(
                key: _formKey,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Lead (Read-only title & name)
                    buildSalesExtrasTop(),
                    const SizedBox(height: 20),
                    _buildLabel((widget.existingOrder?.customerId.isNotEmpty ?? false) && (widget.existingOrder?.leadId.isEmpty ?? false) ? 'Customer' : 'Lead'),
                    const SizedBox(height: 4),
                    Text(
                      widget.lead.name,
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                        color: Color(0xFF212121),
                      ),
                    ),
                    const SizedBox(height: 20),

                    // Date & Due Date row
                    Row(
                      children: [
                        // Date
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              _buildLabel('Date'),
                              const SizedBox(height: 6),
                              GestureDetector(
                                onTap: _pickDate,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(vertical: 8),
                                  decoration: const BoxDecoration(
                                    border: Border(
                                      bottom: BorderSide(
                                          color: Color(0xFFBDBDBD), width: 1),
                                    ),
                                  ),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          DateFormat('dd-MMM-yyyy').format(_selectedDate),
                                          style: const TextStyle(fontSize: 15),
                                        ),
                                      ),
                                      const Icon(Icons.calendar_month_outlined,
                                          color: Colors.grey, size: 20),
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 20),
                        // Due Date
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              _buildLabel('Due Date'),
                              const SizedBox(height: 6),
                              GestureDetector(
                                onTap: _pickDueDate,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(vertical: 8),
                                  decoration: const BoxDecoration(
                                    border: Border(
                                      bottom: BorderSide(
                                          color: Color(0xFFBDBDBD), width: 1),
                                    ),
                                  ),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          _selectedDueDate != null
                                              ? DateFormat('dd-MMM-yyyy')
                                                  .format(_selectedDueDate!)
                                              : 'Please Select',
                                          style: TextStyle(
                                            fontSize: 15,
                                            color: _selectedDueDate != null
                                                ? const Color(0xFF212121)
                                                : Colors.grey[500],
                                          ),
                                        ),
                                      ),
                                      const Icon(Icons.calendar_month_outlined,
                                          color: Colors.grey, size: 20),
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 24),

                    // Staff
                    const SalesFieldLabel('Staff', required: true),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 2),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF8FAFC),
                        border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<String>(
                          borderRadius: BorderRadius.circular(12),
                          dropdownColor: Colors.white,
                          menuMaxHeight: 380,
                          value: _staffList.contains(_selectedStaff)
                              ? _selectedStaff
                              : (_staffList.isNotEmpty ? _staffList.first : null),
                          isExpanded: true,
                          icon: const Icon(Icons.keyboard_arrow_down,
                              color: Color(0xFF475569)),
                          items: _staffList.map((staff) {
                            return DropdownMenuItem(
                              value: staff,
                              child: Row(
                                children: [
                                  const Icon(
                                    Icons.badge_outlined,
                                    size: 18,
                                    color: _kPrimaryBlue,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      staff,
                                      style: const TextStyle(
                                        fontSize: 15,
                                        color: Color(0xFF1E293B),
                                        fontWeight: FontWeight.w500,
                                      ),
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ],
                              ),
                            );
                          }).toList(),
                          onChanged: (val) {
                            if (val != null) {
                              setState(() => _selectedStaff = val);
                            }
                          },
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // ── Items Section Header ──────────────────────────────────────
            Container(
              color: const Color(0xFFF8F9FA),
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  RichText(
                    text: const TextSpan(
                      text: 'Items',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                        color: Color(0xFF212121),
                      ),
                      children: [
                        TextSpan(
                          text: ' *',
                          style: TextStyle(
                            color: Colors.red,
                            fontSize: 18,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ],
                    ),
                  ),
                  GestureDetector(
                    onTap: _navigateToAddItem,
                    child: Container(
                      width: 34,
                      height: 34,
                      decoration: const BoxDecoration(
                        color: _kPrimaryBlue,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(Icons.add, color: Colors.white, size: 24),
                    ),
                  ),
                ],
              ),
            ),

            // ── Items List ────────────────────────────────────────────────
            if (_items.isEmpty)
              Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
                child: Text(
                  'No items added yet. Tap + to add item.',
                  style: TextStyle(color: Colors.grey[500], fontSize: 14),
                ),
              )
            else
              ListView.separated(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
                itemCount: _items.length,
                separatorBuilder: (context, index) =>
                    const Divider(height: 1, color: Color(0xFFEEEEEE)),
                itemBuilder: (context, index) {
                  final item = _items[index];
                  final qtyText = item.quantity.truncateToDouble() == item.quantity
                      ? item.quantity.toStringAsFixed(0)
                      : item.quantity.toStringAsFixed(2);
                  final discText = item.isPercentageDiscount
                      ? '${item.discount}%'
                      : '₹${item.discount.toStringAsFixed(0)}';

                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                item.product,
                                style: const TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.bold,
                                  color: Color(0xFF212121),
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                'Qty: $qtyText  ×  ₹${item.rate.toStringAsFixed(0)}',
                                style: TextStyle(
                                  fontSize: 13,
                                  color: Colors.grey[700],
                                ),
                              ),
                              if (item.discount > 0)
                                Text(
                                  'Discount: $discText',
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: Colors.orange[800],
                                  ),
                                ),
                            ],
                          ),
                        ),
                        Text(
                          currencyFormat.format(item.total),
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.bold,
                            color: Color(0xFF212121),
                          ),
                        ),
                        const SizedBox(width: 8),
                        GestureDetector(
                          onTap: () {
                            setState(() => _items.removeAt(index));
                          },
                          child: const Icon(Icons.close,
                              color: Colors.grey, size: 20),
                        ),
                      ],
                    ),
                  );
                },
              ),

            // ── Totals Section ────────────────────────────────────────────
            Container(
              color: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
              child: Column(
                children: [
                  const Divider(color: Color(0xFFEEEEEE), height: 1),
                  const SizedBox(height: 16),

                  // Taxable Amount
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Taxable Amount',
                        style: TextStyle(
                          fontSize: 15,
                          color: Colors.grey[600],
                          fontWeight: FontWeight.w400,
                        ),
                      ),
                      Text(
                        currencyFormat.format(_taxableAmount),
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w500,
                          color: Color(0xFF212121),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  SalesTotalRow(label: 'Tax', value: currencyFormat.format(_totalTax)),
                  const SizedBox(height: 16),

                  // Discount Field with ₹ dropdown
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Discount',
                          style: TextStyle(
                            fontSize: 15,
                            color: Colors.grey[600],
                            fontWeight: FontWeight.w400,
                          ),
                        ),
                      ),
                      Container(
                        height: 42,
                        decoration: BoxDecoration(
                          color: const Color(0xFFF8FAFC),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: 70,
                              padding: const EdgeInsets.symmetric(horizontal: 8),
                              child: DropdownButtonHideUnderline(
                                child: DropdownButton<String>(
                                  borderRadius: BorderRadius.circular(12),
                                  dropdownColor: Colors.white,
                                  menuMaxHeight: 380,
                                  value: _discountType,
                                  icon: const Icon(Icons.keyboard_arrow_down, size: 18, color: Color(0xFF475569)),
                                  items: const [
                                    DropdownMenuItem(
                                      value: 'fixed',
                                      child: Text('₹', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFF1E293B))),
                                    ),
                                    DropdownMenuItem(
                                      value: 'percentage',
                                      child: Text('%', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFF1E293B))),
                                    ),
                                  ],
                                  onChanged: (val) {
                                    if (val != null) {
                                      setState(() => _discountType = val);
                                    }
                                  },
                                ),
                              ),
                            ),
                            Container(
                              width: 1.2,
                              height: 42,
                              color: const Color(0xFFCBD5E1),
                            ),
                            SizedBox(
                              width: 110,
                              child: TextField(
                                controller: _discountController,
                                keyboardType: const TextInputType.numberWithOptions(
                                    decimal: true),
                                textAlign: TextAlign.end,
                                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: Color(0xFF1E293B)),
                                decoration: const InputDecoration(
                                  border: InputBorder.none,
                                  contentPadding: EdgeInsets.symmetric(
                                      horizontal: 10, vertical: 10),
                                ),
                                onChanged: (_) => setState(() {}),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),

                  // Total Discount
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Total Discount',
                        style: TextStyle(
                          fontSize: 15,
                          color: Colors.grey[600],
                          fontWeight: FontWeight.w400,
                        ),
                      ),
                      Text(
                        currencyFormat.format(_totalDiscount),
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w500,
                          color: Color(0xFF212121),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),

                  // Round Off Switch
                  Row(
                    children: [
                      Text(
                        'Round Off',
                        style: TextStyle(
                          fontSize: 15,
                          color: Colors.grey[600],
                          fontWeight: FontWeight.w400,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Switch(
                        value: _roundOff,
                        activeColor: _kPrimaryBlue,
                        onChanged: (val) => setState(() => _roundOff = val),
                      ),
                      const Spacer(),
                      Text(
                        currencyFormat.format(_totals.roundOffAmount.abs()),
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w500,
                          color: Color(0xFF212121),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),

            // ── Total Bar ─────────────────────────────────────────────────
            Container(
              color: const Color(0xFFF0F2FA),
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Total',
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF212121),
                    ),
                  ),
                  Text(
                    currencyFormat.format(_calculatedTotal),
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                      color: Color(0xFF212121),
                    ),
                  ),
                ],
              ),
            ),
            // ── The company's sales fields, Notes, Terms and Conditions (same as the web form) ──
            buildSalesExtrasBottom(),

            const SizedBox(height: 100),
          ],
        ),
      ),
      bottomNavigationBar: Container(
        padding: EdgeInsets.only(
          left: 20,
          right: 20,
          bottom: MediaQuery.of(context).viewInsets.bottom + 16,
          top: 12,
        ),
        color: Colors.white,
        child: SizedBox(
          width: double.infinity,
          height: 52,
          child: ElevatedButton(
            onPressed: _isSaving ? null : _saveOrder,
            style: ElevatedButton.styleFrom(
              backgroundColor: _kPrimaryBlue,
              foregroundColor: Colors.white,
              elevation: 0,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
              ),
            ),
            child: _isSaving
                ? const SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(
                      color: Colors.white,
                      strokeWidth: 2,
                    ),
                  )
                : const Text(
                    'Save',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
                  ),
          ),
        ),
      ),
    );
  }

  Widget _buildLabel(String text) {
    return Text(
      text,
      style: const TextStyle(
        fontSize: 14,
        color: Color(0xFF757575),
        fontWeight: FontWeight.w400,
      ),
    );
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _selectedDate,
      firstDate: DateTime(2020),
      lastDate: DateTime(2030),
      builder: (context, child) => Theme(
        data: Theme.of(context).copyWith(
          colorScheme: const ColorScheme.light(primary: _kPrimaryBlue),
        ),
        child: child!,
      ),
    );
    if (picked != null) setState(() => _selectedDate = picked);
  }

  Future<void> _pickDueDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _selectedDueDate ?? _selectedDate,
      firstDate: DateTime(2020),
      lastDate: DateTime(2030),
      builder: (context, child) => Theme(
        data: Theme.of(context).copyWith(
          colorScheme: const ColorScheme.light(primary: _kPrimaryBlue),
        ),
        child: child!,
      ),
    );
    if (picked != null) setState(() => _selectedDueDate = picked);
  }

  void _navigateToAddItem() async {
    final result = await Navigator.push<OrderItem>(
      context,
      MaterialPageRoute(builder: (_) => const AddItemScreen()),
    );
    if (result != null && mounted) {
      setState(() => _items.add(result));
    }
  }

  void _saveOrder() {
    if (_items.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        AppSnack.bar(
          content: Text('Please add at least one item'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    if (_selectedStaff.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
          AppSnack.bar(content: Text('Please select the Staff.'), backgroundColor: Colors.red));
      return;
    }
    final extrasError = validateSalesExtras();
    if (extrasError != null) {
      ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(content: Text(extrasError), backgroundColor: Colors.red));
      return;
    }

    setState(() => _isSaving = true);
    final now = DateTime.now();
    final totals = _totals;

    final existing = (!widget.isConverting) ? widget.existingOrder : null;
    final orderType = (!widget.isConverting && widget.existingOrder != null) 
        ? widget.existingOrder!.type 
        : 'order';

    final order = applySalesExtras(LeadOrder(
      id: existing?.id ?? '',
      leadId: widget.existingOrder?.leadId ?? widget.lead.id,
      customerId: widget.existingOrder?.customerId ?? '',
      referenceName: widget.existingOrder?.referenceName ?? '',
      idPrefix: widget.existingOrder?.idPrefix ?? '',
      orderNumber: existing?.orderNumber ?? '',
      staffName: _selectedStaff,
      date: _selectedDate,
      dueDate: _selectedDueDate,
      // an edit keeps the document's status (web)
      status: existing?.status ?? OrderStatus.open,
      taxableAmount: totals.taxable,
      totalTax: totals.tax,
      discountType: _discountType,
      discountValue: double.tryParse(_discountController.text.trim()) ?? 0.0,
      totalDiscount: totals.totalDiscount,
      roundOff: _roundOff,
      roundOffAmount: totals.roundOffAmount,
      totalAmount: totals.total,
      items: List.from(_items),
      payments: existing?.payments ?? const [],
      createdAt: existing?.createdAt ?? now,
      type: orderType,
      customFields: widget.existingOrder?.customFields ?? const {},
      dispatch: existing?.dispatch,
      warehouseId: existing?.warehouseId ?? '',
      createdByName: existing?.createdByName ?? '',
    ), byName: RolePermissionService.instance.userName);

    Navigator.pop(context, order);
  }
}
