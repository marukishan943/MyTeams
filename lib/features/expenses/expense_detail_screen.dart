import '../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/services/role_permission_service.dart';
import '../../theme/app_colors.dart';
import '../../widgets/app_dialogs.dart';
import 'expense_service.dart';

const Color _kPrimaryBlue = AppColors.primary;

/// One expense claim. People with the Expenses "decision" right review it here (web: Review Expense Claim):
/// approve with the sanctioned amount, or reject, with comments. Returns true when something changed.
class ExpenseDetailScreen extends StatefulWidget {
  final Expense expense;
  const ExpenseDetailScreen({super.key, required this.expense});

  @override
  State<ExpenseDetailScreen> createState() => _ExpenseDetailScreenState();
}

class _ExpenseDetailScreenState extends State<ExpenseDetailScreen> {
  late final TextEditingController _approvedController;
  late final TextEditingController _commentsController;
  bool _busy = false;

  Expense get e => widget.expense;
  bool get _canDecide => RolePermissionService.instance.canDecide('expenses');
  bool get _canDelete => RolePermissionService.instance.canDelete('expenses');

  static final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);

  @override
  void initState() {
    super.initState();
    // web: starts with the approved amount (or the claimed amount)
    final start = e.isApproved ? e.approvedAmount : (e.approvedAmount > 0 ? e.approvedAmount : e.amount);
    _approvedController = TextEditingController(text: _plain(start));
    _commentsController = TextEditingController(text: e.decisionComments);
  }

  static String _plain(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2);

  @override
  void dispose() {
    _approvedController.dispose();
    _commentsController.dispose();
    super.dispose();
  }

  void _toast(String msg, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(
      content: Text(msg),
      backgroundColor: error ? Colors.red : AppColors.success,
      behavior: SnackBarBehavior.floating,
    ));
  }

  Future<void> _decide(bool approve) async {
    final amount = double.tryParse(_approvedController.text.trim()) ?? 0;
    if (approve && amount <= 0) {
      _toast('Please enter the approved amount.', error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await ExpenseService.decide(e.id, approve: approve, approvedAmount: amount, comments: _commentsController.text.trim());
      if (!mounted) return;
      _toast('Expense claim #${e.expenseNumber} marked as ${approve ? 'Approved' : 'Rejected'}.');
      Navigator.pop(context, true);
    } catch (err) {
      if (!mounted) return;
      setState(() => _busy = false);
      _toast('Could not save the decision: $err', error: true);
    }
  }

  Future<void> _delete() async {
    final ok = await AppDialogs.confirm(
      context,
      title: 'Delete Expense',
      message: 'Delete expense #${e.expenseNumber}? This cannot be undone.',
      confirmText: 'Delete',
      icon: Icons.delete_outline_rounded,
      destructive: true,
    );
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    try {
      await ExpenseService.deleteExpense(e.id);
      if (!mounted) return;
      _toast('Expense claim deleted.');
      Navigator.pop(context, true);
    } catch (err) {
      if (!mounted) return;
      setState(() => _busy = false);
      _toast('Could not delete: $err', error: true);
    }
  }

  Future<void> _open(String url) async {
    final uri = Uri.tryParse(url);
    if (uri != null) await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  // ── pieces ──

  Widget _info(String label, Widget value) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label.toUpperCase(),
              style: const TextStyle(fontSize: 11, color: AppColors.textLight, fontWeight: FontWeight.w600, letterSpacing: 0.4)),
          const SizedBox(height: 4),
          value,
        ],
      );

  Widget _section(String title, Widget child) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(bottom: 14),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppColors.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title.toUpperCase(),
                style: const TextStyle(fontSize: 11, color: AppColors.textLight, fontWeight: FontWeight.w600, letterSpacing: 0.4)),
            const SizedBox(height: 8),
            child,
          ],
        ),
      );

  Widget _image(String url) => GestureDetector(
        onTap: () => _open(url),
        child: Container(
          margin: const EdgeInsets.only(bottom: 8),
          constraints: const BoxConstraints(maxHeight: 260),
          width: double.infinity,
          decoration: BoxDecoration(color: const Color(0xFFF8FAFC), borderRadius: BorderRadius.circular(8)),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Image.network(
              url,
              fit: BoxFit.contain,
              cacheWidth: 1000,
              errorBuilder: (_, __, ___) => const Padding(
                padding: EdgeInsets.all(20),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.insert_drive_file_outlined, color: _kPrimaryBlue),
                    SizedBox(width: 8),
                    Text('Open file', style: TextStyle(color: _kPrimaryBlue, fontWeight: FontWeight.w600)),
                  ],
                ),
              ),
            ),
          ),
        ),
      );

  InputDecoration _box(String? hint) => InputDecoration(
        hintText: hint,
        hintStyle: TextStyle(color: Colors.grey[500]),
        filled: true,
        fillColor: const Color(0xFFF8FAFC),
        isDense: true,
        contentPadding: const EdgeInsets.all(12),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: const BorderSide(color: Color(0xFFCBD5E1), width: 1.2),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: const BorderSide(color: _kPrimaryBlue, width: 1.6),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final status = expenseStatusStyle(e.status);
    final images = [if (e.receiptUrl.isNotEmpty) e.receiptUrl, ...e.attachments.map((a) => a.url)];
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(icon: const Icon(Icons.arrow_back, color: Colors.white), onPressed: () => Navigator.pop(context)),
        title: Text('Expense #${e.expenseNumber}',
            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18)),
        actions: [
          if (_canDelete)
            IconButton(
              icon: const Icon(Icons.delete_outline, color: Colors.white),
              tooltip: 'Delete',
              onPressed: _busy ? null : _delete,
            ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
        children: [
          // ── summary ──
          Container(
            margin: const EdgeInsets.only(bottom: 14),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppColors.border),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(_inr.format(e.amount),
                          style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: AppColors.textPrimary)),
                    ),
                    ExpenseStatusBadge(status: e.status),
                  ],
                ),
                if (e.isApproved) ...[
                  const SizedBox(height: 4),
                  Text('Approved ${_inr.format(e.approvedAmount)}',
                      style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: status.fg)),
                ],
                const Divider(height: 26, color: AppColors.border),
                Row(
                  children: [
                    Expanded(child: _info('Staff Member', Text(e.staffName, style: _valueStyle))),
                    Expanded(
                      child: _info(
                        'Category',
                        Text('${e.categoryLabel}${e.units > 0 ? ' (${_plain(e.units)} km)' : ''}', style: _valueStyle),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: _info('Claim Date',
                          Text(e.date != null ? DateFormat('dd-MMM-yyyy').format(e.date!) : '-', style: _valueStyle)),
                    ),
                    Expanded(child: _info('Expense #', Text(e.expenseNumber, style: _valueStyle))),
                  ],
                ),
              ],
            ),
          ),

          if (e.head.isNotEmpty) _section('Expense For', Text(e.head, style: _bodyStyle)),
          if (e.note.isNotEmpty && e.note.trim() != e.head.trim()) _section('Staff Note', Text(e.note, style: _bodyStyle)),
          if (images.isNotEmpty)
            _section(
              images.length == 1 ? 'Attached Bill Receipt' : 'Attached Bills',
              Column(children: [for (final u in images) _image(u)]),
            ),
          if (!_canDecide && e.decisionComments.isNotEmpty) _section('Decision Comments', Text(e.decisionComments, style: _bodyStyle)),

          // ── review (decision right only) ──
          if (_canDecide)
            _section(
              'Review',
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Sanctioned / Approved Amount',
                      style: TextStyle(fontSize: 13, color: Color(0xFF757575), fontWeight: FontWeight.w500)),
                  const SizedBox(height: 6),
                  TextField(
                    controller: _approvedController,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                    decoration: _box(null).copyWith(prefixText: '₹ '),
                  ),
                  const SizedBox(height: 4),
                  const Text('Allows a part payment when the bills do not cover the full claim.',
                      style: TextStyle(fontSize: 12, color: AppColors.textSecondary)),
                  const SizedBox(height: 14),
                  const Text('Decision Comments',
                      style: TextStyle(fontSize: 13, color: Color(0xFF757575), fontWeight: FontWeight.w500)),
                  const SizedBox(height: 6),
                  TextField(
                    controller: _commentsController,
                    minLines: 2,
                    maxLines: 4,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: _box('e.g. Approved as per the travel allowance policy.'),
                  ),
                ],
              ),
            ),
        ],
      ),
      bottomNavigationBar: !_canDecide
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _busy ? null : () => _decide(false),
                        icon: const Icon(Icons.cancel_outlined),
                        label: const Text('Reject'),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: AppColors.error,
                          iconColor: AppColors.error,
                          side: const BorderSide(color: AppColors.error),
                          minimumSize: const Size.fromHeight(50),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                          textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: ElevatedButton.icon(
                        onPressed: _busy ? null : () => _decide(true),
                        icon: _busy
                            ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                            : const Icon(Icons.check_circle_outline),
                        label: const Text('Approve'),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.success,
                          foregroundColor: Colors.white,
                          iconColor: Colors.white,
                          elevation: 0,
                          minimumSize: const Size.fromHeight(50),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                          textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
    );
  }

  static const _valueStyle = TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: AppColors.textPrimary);
  static const _bodyStyle = TextStyle(fontSize: 14.5, height: 1.4, color: AppColors.textPrimary);
}

/// Colours of a claim's status (same meaning as the web: amber Pending, green Approved, red Rejected).
({Color bg, Color fg, IconData icon}) expenseStatusStyle(String status) {
  switch (status.toLowerCase()) {
    case 'approved':
      return (bg: const Color(0xFFE8F5E9), fg: const Color(0xFF2E7D32), icon: Icons.check_circle_outline);
    case 'rejected':
      return (bg: const Color(0xFFFFEBEE), fg: const Color(0xFFC62828), icon: Icons.cancel_outlined);
    default:
      return (bg: const Color(0xFFFFF8E1), fg: const Color(0xFFF57F17), icon: Icons.schedule);
  }
}

class ExpenseStatusBadge extends StatelessWidget {
  final String status;
  const ExpenseStatusBadge({super.key, required this.status});

  @override
  Widget build(BuildContext context) {
    final s = expenseStatusStyle(status);
    final label = status.isEmpty ? 'Pending' : status[0].toUpperCase() + status.substring(1).toLowerCase();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: s.bg, borderRadius: BorderRadius.circular(12)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(s.icon, size: 13, color: s.fg),
          const SizedBox(width: 4),
          Text(label, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: s.fg)),
        ],
      ),
    );
  }
}
