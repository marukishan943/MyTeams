import '../../widgets/motion.dart';
import '../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';

import '../../core/services/crm_lists_service.dart';
import '../../core/services/role_permission_service.dart';
import '../../theme/app_colors.dart';
import 'expense_service.dart';

const Color _kPrimaryBlue = AppColors.primary;

/// "Add Expense" — the same fields as the web portal's expense claim form:
/// Field Staff, Expense Category, Distance (Km, Travel only), Claim Amount, Date, Bill Receipt, Description.
/// The bill receipt is a photo taken or picked on the phone (the web asks for its link).
class AddExpenseScreen extends StatefulWidget {
  const AddExpenseScreen({super.key});

  @override
  State<AddExpenseScreen> createState() => _AddExpenseScreenState();
}

class _AddExpenseScreenState extends State<AddExpenseScreen> {
  final _formKey = GlobalKey<FormState>();
  final _unitsController = TextEditingController();
  final _amountController = TextEditingController();
  final _noteController = TextEditingController();

  List<String> _staffList = [];
  String _staff = '';
  String _category = 'Travel';
  DateTime _date = DateTime.now();
  Uint8List? _receiptBytes;
  String _receiptName = '';
  bool _saving = false;

  /// Staff can only claim for themselves (the database allows nothing else); Admin / Manager pick the person.
  bool get _canPickStaff => !RolePermissionService.instance.isStaff;

  @override
  void initState() {
    super.initState();
    _staff = RolePermissionService.instance.userName;
    _loadStaff();
  }

  Future<void> _loadStaff() async {
    final names = await CrmListsService.staff();
    if (!mounted) return;
    setState(() {
      _staffList = names;
      if (!_staffList.contains(_staff)) {
        final mine = CrmListsService.defaultStaff(names);
        if (mine.trim().toLowerCase() == _staff.trim().toLowerCase() || _staff.isEmpty) _staff = mine;
      }
      if (_staff.isNotEmpty && !_staffList.contains(_staff)) _staffList.insert(0, _staff);
    });
  }

  @override
  void dispose() {
    _unitsController.dispose();
    _amountController.dispose();
    _noteController.dispose();
    super.dispose();
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2020),
      lastDate: DateTime.now().add(const Duration(days: 365)),
      builder: (context, child) => Theme(
        data: Theme.of(context).copyWith(colorScheme: const ColorScheme.light(primary: _kPrimaryBlue)),
        child: child!,
      ),
    );
    if (picked != null) setState(() => _date = picked);
  }

  Future<void> _pickReceipt() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const SizedBox(height: 8),
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined, color: _kPrimaryBlue),
              title: const Text('Take Photo'),
              onTap: () => Navigator.pop(ctx, ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined, color: _kPrimaryBlue),
              title: const Text('Choose from Gallery'),
              onTap: () => Navigator.pop(ctx, ImageSource.gallery),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (source == null) return;
    final file = await ImagePicker().pickImage(source: source, maxWidth: 1600, imageQuality: 75);
    if (file == null) return;
    final bytes = await file.readAsBytes();
    if (!mounted) return;
    setState(() {
      _receiptBytes = bytes;
      _receiptName = file.name;
    });
  }

  void _toast(String msg, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(
      content: Text(msg),
      backgroundColor: error ? Colors.red : AppColors.success,
      behavior: SnackBarBehavior.floating,
    ));
  }

  Future<void> _save() async {
    if (!FormReveal.validate(_formKey)) return;
    if (_staff.trim().isEmpty) {
      _toast('Please select the Field Staff.', error: true);
      return;
    }
    final amount = double.tryParse(_amountController.text.trim()) ?? 0;
    setState(() => _saving = true);
    try {
      var receiptUrl = '';
      if (_receiptBytes != null) {
        receiptUrl = await ExpenseService.uploadReceipt(_receiptBytes!, _receiptName);
      }
      final saved = await ExpenseService.createExpense(
        staffName: _staff,
        category: _category,
        units: double.tryParse(_unitsController.text.trim()) ?? 0,
        amount: amount,
        date: _date,
        note: _noteController.text.trim(),
        receiptUrl: receiptUrl,
      );
      if (!mounted) return;
      _toast('Expense claim #${saved.expenseNumber} submitted.');
      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      _toast('Could not submit the claim: $e', error: true);
    }
  }

  // ── UI pieces (same look as the other add forms) ──

  Widget _label(String text, {bool required = false}) => RichText(
        text: TextSpan(
          text: text,
          style: const TextStyle(fontSize: 13, color: Color(0xFF757575), fontWeight: FontWeight.w500),
          children: required
              ? [const TextSpan(text: ' *', style: TextStyle(color: Colors.red, fontWeight: FontWeight.bold))]
              : null,
        ),
      );

  InputDecoration _underline({String? hint, String? prefix, IconData? suffix}) => InputDecoration(
        hintText: hint,
        hintStyle: const TextStyle(color: Color(0xFFBDBDBD), fontSize: 14),
        prefixText: prefix,
        prefixStyle: const TextStyle(fontSize: 15, color: Color(0xFF212121), fontWeight: FontWeight.w500),
        suffixIcon: suffix != null ? Icon(suffix, color: const Color(0xFF757575), size: 22) : null,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
        enabledBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Color(0xFFD6D6D6))),
        focusedBorder: const UnderlineInputBorder(borderSide: BorderSide(color: _kPrimaryBlue, width: 2)),
        errorBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Colors.red)),
        focusedErrorBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Colors.red, width: 2)),
        errorMaxLines: 2,
      );

  Widget _staffField() {
    if (!_canPickStaff) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
        decoration: BoxDecoration(
          color: const Color(0xFFF1F5F9),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: const Color(0xFFE2E8F0)),
        ),
        child: Row(
          children: [
            const Icon(Icons.badge_outlined, size: 18, color: _kPrimaryBlue),
            const SizedBox(width: 10),
            Expanded(
              child: Text(_staff.isEmpty ? '-' : _staff,
                  style: const TextStyle(fontSize: 15, color: Color(0xFF1E293B), fontWeight: FontWeight.w500)),
            ),
          ],
        ),
      );
    }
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
          value: _staffList.contains(_staff) ? _staff : null,
          hint: const Text('Please Select'),
          isExpanded: true,
          icon: const Icon(Icons.keyboard_arrow_down, color: Color(0xFF475569)),
          items: _staffList
              .map((s) => DropdownMenuItem(
                    value: s,
                    child: Row(
                      children: [
                        const Icon(Icons.badge_outlined, size: 18, color: _kPrimaryBlue),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(s,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 15, color: Color(0xFF1E293B), fontWeight: FontWeight.w500)),
                        ),
                      ],
                    ),
                  ))
              .toList(),
          onChanged: (v) => setState(() => _staff = v ?? _staff),
        ),
      ),
    );
  }

  Widget _categoryChips() {
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      children: ExpenseService.categories.map((c) {
        final on = _category == c;
        return GestureDetector(
          onTap: () => setState(() => _category = c),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            decoration: BoxDecoration(
              color: on ? _kPrimaryBlue : const Color(0xFFE8EAF6),
              borderRadius: BorderRadius.circular(6),
            ),
            child: Text(
              ExpenseService.categoryLabels[c] ?? c,
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: on ? Colors.white : _kPrimaryBlue),
            ),
          ),
        );
      }).toList(),
    );
  }

  Widget _receiptPicker() {
    if (_receiptBytes == null) {
      return GestureDetector(
        onTap: _pickReceipt,
        child: Container(
          width: 80,
          height: 80,
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: const Color(0xFFE0E0E0), width: 1.5),
          ),
          child: const Icon(Icons.add_a_photo_outlined, size: 30, color: _kPrimaryBlue),
        ),
      );
    }
    return Container(
      width: 80,
      height: 80,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFE0E0E0)),
      ),
      child: Stack(
        fit: StackFit.expand,
        children: [
          ClipRRect(borderRadius: BorderRadius.circular(7), child: Image.memory(_receiptBytes!, fit: BoxFit.cover)),
          Positioned(
            top: 2,
            right: 2,
            child: GestureDetector(
              onTap: () => setState(() => _receiptBytes = null),
              child: Container(
                padding: const EdgeInsets.all(2),
                decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
                child: const Icon(Icons.close, size: 14, color: Colors.white),
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final isTravel = _category == 'Travel';
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
        title: const Text('Add Expense', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18)),
      ),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
          children: [
            _label('Field Staff', required: true),
            const SizedBox(height: 8),
            _staffField(),
            const SizedBox(height: 24),

            _label('Expense Category', required: true),
            const SizedBox(height: 10),
            _categoryChips(),
            const SizedBox(height: 24),

            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (isTravel) ...[
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _label('Distance (Km)'),
                        ShakeOnError(child: TextFormField(
                          controller: _unitsController,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                          style: const TextStyle(fontSize: 15, color: Color(0xFF212121)),
                          decoration: _underline(hint: 'e.g. 24'),
                        )),
                      ],
                    ),
                  ),
                  const SizedBox(width: 20),
                ],
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _label('Claim Amount', required: true),
                      ShakeOnError(child: TextFormField(
                        controller: _amountController,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                        style: const TextStyle(fontSize: 15, color: Color(0xFF212121), fontWeight: FontWeight.w600),
                        decoration: _underline(hint: 'e.g. 450', prefix: '₹ '),
                        validator: (v) => (double.tryParse((v ?? '').trim()) ?? 0) <= 0
                            ? 'Enter a valid amount'
                            : null,
                      )),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 24),

            _label('Date', required: true),
            InkWell(
              onTap: _pickDate,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
                decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD6D6D6)))),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(DateFormat('dd-MMM-yyyy').format(_date),
                          style: const TextStyle(fontSize: 15, color: Color(0xFF212121), fontWeight: FontWeight.w500)),
                    ),
                    const Icon(Icons.calendar_month_outlined, color: Colors.grey, size: 20),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 24),

            _label('Bill Receipt'),
            const SizedBox(height: 10),
            Align(alignment: Alignment.centerLeft, child: _receiptPicker()),
            const SizedBox(height: 24),

            _label('Description / Trip Purpose'),
            ShakeOnError(child: TextFormField(
              controller: _noteController,
              minLines: 2,
              maxLines: 5,
              keyboardType: TextInputType.multiline,
              textCapitalization: TextCapitalization.sentences,
              style: const TextStyle(fontSize: 15, color: Color(0xFF212121)),
              decoration: _underline(hint: 'e.g. Visited the client for a demonstration'),
            )),
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
          child: SizedBox(
            height: 50,
            child: ElevatedButton(
              onPressed: _saving ? null : _save,
              style: ElevatedButton.styleFrom(
                backgroundColor: _kPrimaryBlue,
                foregroundColor: Colors.white,
                elevation: 0,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              child: _saving
                  ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                  : const Text('Submit Claim', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            ),
          ),
        ),
      ),
    );
  }
}
