import '../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';

import '../../core/services/crm_lists_service.dart';
import '../../core/services/role_permission_service.dart';
import '../../theme/app_colors.dart';
import '../../widgets/app_dialogs.dart';
import 'expense_service.dart';

const Color _kPrimaryBlue = AppColors.primary;

/// Admin only (web: Add / Edit Company Payment): money the company gave a staff member for expenses.
/// Returns true when something was saved or deleted.
class AddExpensePaymentScreen extends StatefulWidget {
  final ExpensePayment? existing;
  final String staffName;
  final double amount;
  final List<Expense> expenses;
  final List<ExpensePayment> payments;

  const AddExpensePaymentScreen({
    super.key,
    this.existing,
    this.staffName = '',
    this.amount = 0,
    required this.expenses,
    required this.payments,
  });

  @override
  State<AddExpensePaymentScreen> createState() => _AddExpensePaymentScreenState();
}

class _AddExpensePaymentScreenState extends State<AddExpensePaymentScreen> {
  final _amountController = TextEditingController();
  final _referenceController = TextEditingController();
  final _noteController = TextEditingController();
  List<String> _staffList = [];
  String _staff = '';
  DateTime _date = DateTime.now();
  String _type = 'Advance';
  String _mode = 'Cash';
  bool _busy = false;

  static final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);

  @override
  void initState() {
    super.initState();
    final p = widget.existing;
    if (p != null) {
      _staff = p.staffName;
      _date = p.date;
      _type = p.type;
      _mode = p.mode;
      _amountController.text = p.amount == p.amount.roundToDouble() ? p.amount.toStringAsFixed(0) : '${p.amount}';
      _referenceController.text = p.reference;
      _noteController.text = p.note;
    } else {
      _staff = widget.staffName;
      if (widget.amount > 0) {
        _amountController.text = widget.amount.round().toString();
        _type = 'Settlement';
      }
    }
    _loadStaff();
  }

  Future<void> _loadStaff() async {
    final names = await CrmListsService.staff();
    if (!mounted) return;
    setState(() {
      _staffList = names;
      if (_staff.isNotEmpty && !_staffList.contains(_staff)) _staffList.insert(0, _staff);
    });
  }

  @override
  void dispose() {
    _amountController.dispose();
    _referenceController.dispose();
    _noteController.dispose();
    super.dispose();
  }

  void _toast(String msg, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(
      content: Text(msg),
      backgroundColor: error ? Colors.red : AppColors.success,
      behavior: SnackBarBehavior.floating,
    ));
  }

  Future<void> _save() async {
    final amount = double.tryParse(_amountController.text.trim()) ?? 0;
    if (_staff.isEmpty) return _toast('Please select the Staff.', error: true);
    if (amount <= 0) return _toast('Please enter the amount.', error: true);
    setState(() => _busy = true);
    try {
      await ExpenseService.savePayment(
        id: widget.existing?.id ?? '',
        staffName: _staff,
        date: _date,
        amount: amount,
        type: _type,
        mode: _mode,
        reference: _referenceController.text,
        note: _noteController.text,
        createdBy: RolePermissionService.instance.userName,
      );
      if (!mounted) return;
      _toast(widget.existing == null ? 'Payment added.' : 'Payment updated.');
      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      _toast('Could not save the payment: $e', error: true);
    }
  }

  Future<void> _delete() async {
    final p = widget.existing!;
    final ok = await AppDialogs.confirm(
      context,
      title: 'Delete Payment',
      message: 'Delete the payment of ${_inr.format(p.amount)} to ${p.staffName}? This cannot be undone.',
      confirmText: 'Delete',
      icon: Icons.delete_outline_rounded,
      destructive: true,
    );
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    try {
      await ExpenseService.deletePayment(p.id);
      if (!mounted) return;
      _toast('Payment deleted.');
      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      _toast('Could not delete: $e', error: true);
    }
  }

  Widget _label(String text, {bool required = false}) => RichText(
        text: TextSpan(
          text: text,
          style: const TextStyle(fontSize: 13, color: Color(0xFF757575), fontWeight: FontWeight.w500),
          children: required
              ? [const TextSpan(text: ' *', style: TextStyle(color: Colors.red, fontWeight: FontWeight.bold))]
              : null,
        ),
      );

  Widget _dropdown(String value, List<String> items, ValueChanged<String> onChanged, {String Function(String)? label}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          borderRadius: BorderRadius.circular(12),
          dropdownColor: Colors.white,
          menuMaxHeight: 380,
          value: items.contains(value) ? value : null,
          hint: const Text('Please Select'),
          isExpanded: true,
          icon: const Icon(Icons.keyboard_arrow_down, color: Color(0xFF475569)),
          items: items
              .map((s) => DropdownMenuItem(
                    value: s,
                    child: Text(label?.call(s) ?? s,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 15, color: Color(0xFF1E293B), fontWeight: FontWeight.w500)),
                  ))
              .toList(),
          onChanged: (v) => v == null ? null : onChanged(v),
        ),
      ),
    );
  }

  InputDecoration _underline({String? hint, String? prefix}) => InputDecoration(
        hintText: hint,
        hintStyle: const TextStyle(color: Color(0xFFBDBDBD), fontSize: 14),
        prefixText: prefix,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
        enabledBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Color(0xFFD6D6D6))),
        focusedBorder: const UnderlineInputBorder(borderSide: BorderSide(color: _kPrimaryBlue, width: 2)),
      );

  Widget _balancePreview() {
    if (_staff.isEmpty) return const SizedBox.shrink();
    final others = widget.payments.where((p) => p.id != widget.existing?.id).toList();
    final now = StaffBalance.of(_staff, widget.expenses, others).balance;
    final after = now + (double.tryParse(_amountController.text.trim()) ?? 0);
    String say(double b) => b < -0.5 ? 'company to pay ${_inr.format(-b)}' : 'advance ${_inr.format(b)}';
    Color col(double b) => b < -0.5 ? AppColors.error : AppColors.success;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: const Color(0xFFF8FAFC), borderRadius: BorderRadius.circular(8), border: Border.all(color: AppColors.border)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text.rich(TextSpan(children: [
            const TextSpan(text: 'Now: ', style: TextStyle(color: AppColors.textSecondary)),
            TextSpan(text: say(now), style: TextStyle(fontWeight: FontWeight.w700, color: col(now))),
          ])),
          const SizedBox(height: 4),
          Text.rich(TextSpan(children: [
            const TextSpan(text: 'After this payment: ', style: TextStyle(color: AppColors.textSecondary)),
            TextSpan(text: say(after), style: TextStyle(fontWeight: FontWeight.w700, color: col(after))),
          ])),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(icon: const Icon(Icons.arrow_back, color: Colors.white), onPressed: () => Navigator.pop(context)),
        title: Text(widget.existing == null ? 'Add Company Payment' : 'Edit Company Payment',
            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18)),
        actions: [
          if (widget.existing != null)
            IconButton(icon: const Icon(Icons.delete_outline, color: Colors.white), onPressed: _busy ? null : _delete),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
        children: [
          _label('Staff', required: true),
          const SizedBox(height: 8),
          _dropdown(_staff, _staffList, (v) => setState(() => _staff = v)),
          const SizedBox(height: 22),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _label('Date', required: true),
                    InkWell(
                      onTap: () async {
                        final d = await showDatePicker(
                          context: context,
                          initialDate: _date,
                          firstDate: DateTime(2020),
                          lastDate: DateTime.now().add(const Duration(days: 365)),
                        );
                        if (d != null) setState(() => _date = d);
                      },
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
                        decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD6D6D6)))),
                        child: Row(
                          children: [
                            Expanded(child: Text(DateFormat('dd-MMM-yyyy').format(_date), style: const TextStyle(fontSize: 15))),
                            const Icon(Icons.calendar_month_outlined, color: Colors.grey, size: 20),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 20),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _label('Amount', required: true),
                    TextField(
                      controller: _amountController,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                      onChanged: (_) => setState(() {}),
                      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                      decoration: _underline(prefix: '₹ '),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 22),
          _label('Type'),
          const SizedBox(height: 8),
          _dropdown(_type, ExpenseService.paymentTypes, (v) => setState(() => _type = v),
              label: (t) => t == 'Advance'
                  ? 'Advance (before expenses)'
                  : (t == 'Settlement' ? 'Settlement (pay back claims)' : 'Other')),
          const SizedBox(height: 22),
          _label('Mode'),
          const SizedBox(height: 8),
          _dropdown(_mode, ExpenseService.paymentModes, (v) => setState(() => _mode = v)),
          const SizedBox(height: 22),
          _label('Reference (UTR / cheque no.)'),
          TextField(controller: _referenceController, decoration: _underline()),
          const SizedBox(height: 22),
          _label('Note'),
          TextField(
            controller: _noteController,
            minLines: 1,
            maxLines: 4,
            textCapitalization: TextCapitalization.sentences,
            decoration: _underline(),
          ),
          const SizedBox(height: 22),
          _balancePreview(),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
          child: SizedBox(
            height: 50,
            child: ElevatedButton(
              onPressed: _busy ? null : _save,
              style: ElevatedButton.styleFrom(
                backgroundColor: _kPrimaryBlue,
                foregroundColor: Colors.white,
                elevation: 0,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              child: _busy
                  ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                  : const Text('Save', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            ),
          ),
        ),
      ),
    );
  }
}
