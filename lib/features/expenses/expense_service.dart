import 'dart:typed_data';

import 'package:supabase_flutter/supabase_flutter.dart';

/// An expense claim — the same `expenses` table and fields the web portal's Expenses module uses.
class Expense {
  final String id;
  final String expenseNumber;
  final String staffName;
  /// Travel / Food / Hotel / Advance / Other (older imported claims may use other spellings, e.g. HOTEL)
  final String category;
  /// km for a Travel claim
  final double units;
  final double amount;
  final double approvedAmount;
  /// approved_amount is filled in (web: `approved_amount != null`)
  final bool hasApprovedAmount;
  final DateTime? date;
  /// Pending / Approved / Rejected
  final String status;
  final String note;
  final String receiptUrl;
  final String decisionComments;
  /// "Expense for" (claims imported from the old system)
  final String head;
  /// bill photos / files (claims imported from the old system)
  final List<({String url, String name})> attachments;
  final DateTime? createdAt;

  const Expense({
    required this.id,
    required this.expenseNumber,
    required this.staffName,
    required this.category,
    this.units = 0,
    required this.amount,
    this.approvedAmount = 0,
    this.hasApprovedAmount = false,
    this.date,
    this.status = 'Pending',
    this.note = '',
    this.receiptUrl = '',
    this.decisionComments = '',
    this.head = '',
    this.attachments = const [],
    this.createdAt,
  });

  static double _num(dynamic v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}') ?? 0;

  factory Expense.fromJson(Map<String, dynamic> j) {
    final att = <({String url, String name})>[];
    final raw = j['attachments'];
    if (raw is List) {
      for (final a in raw) {
        if (a is Map && (a['url'] ?? '').toString().isNotEmpty) {
          att.add((url: a['url'].toString(), name: (a['name'] ?? '').toString()));
        }
      }
    }
    return Expense(
      id: (j['id'] ?? '').toString(),
      expenseNumber: (j['expense_number'] ?? '').toString(),
      staffName: (j['staff_name'] ?? '').toString(),
      category: (j['category'] ?? 'Other').toString(),
      units: _num(j['units']),
      amount: _num(j['amount']),
      approvedAmount: _num(j['approved_amount']),
      hasApprovedAmount: j['approved_amount'] != null,
      date: DateTime.tryParse((j['date'] ?? '').toString()),
      status: (j['status'] ?? 'Pending').toString(),
      note: (j['note'] ?? '').toString(),
      receiptUrl: (j['receipt_url'] ?? '').toString(),
      decisionComments: (j['decision_comments'] ?? '').toString(),
      head: (j['head'] ?? '').toString(),
      attachments: att,
      createdAt: DateTime.tryParse((j['created_at'] ?? '').toString()),
    );
  }

  bool get isPending => status.toLowerCase() == 'pending';
  bool get isApproved => status.toLowerCase() == 'approved';
  bool get isRejected => status.toLowerCase() == 'rejected';

  /// "Hotel" for HOTEL / hotel, so filters and labels match the web's categories
  String get categoryLabel {
    final c = category.trim();
    if (c.isEmpty) return 'Other';
    return c[0].toUpperCase() + c.substring(1).toLowerCase();
  }

  /// web rule (claimValue): approved -> approved amount, pending -> claimed, rejected -> 0
  double get claimValue => isRejected ? 0 : (isApproved ? (approvedAmount > 0 ? approvedAmount : amount) : amount);
}

/// Money paid by the company to a staff member for expenses (web: Company Payments), table `expense_payments`.
class ExpensePayment {
  final String id;
  final String staffName;
  final DateTime date;
  final double amount;
  /// Advance / Settlement / Other
  final String type;
  /// Cash / UPI / Bank Transfer / Cheque
  final String mode;
  final String reference;
  final String note;
  final DateTime? createdAt;

  const ExpensePayment({
    required this.id,
    required this.staffName,
    required this.date,
    required this.amount,
    this.type = 'Advance',
    this.mode = 'Cash',
    this.reference = '',
    this.note = '',
    this.createdAt,
  });

  factory ExpensePayment.fromJson(Map<String, dynamic> j) => ExpensePayment(
        id: (j['id'] ?? '').toString(),
        staffName: (j['staff_name'] ?? '').toString(),
        date: DateTime.tryParse((j['date'] ?? '').toString()) ?? DateTime.now(),
        amount: Expense._num(j['amount']),
        type: (j['type'] ?? 'Advance').toString(),
        mode: (j['mode'] ?? 'Cash').toString(),
        reference: (j['reference'] ?? '').toString(),
        note: (j['note'] ?? '').toString(),
        createdAt: DateTime.tryParse((j['created_at'] ?? '').toString()),
      );
}

/// One person's expense account (web: staffBalance).
class StaffBalance {
  final String name;
  /// paid by the company
  final double received;
  /// claims (approved + pending; rejected ignored)
  final double expenses;
  /// claims still waiting for a decision
  final double pending;
  const StaffBalance(this.name, this.received, this.expenses, this.pending);

  /// > 0 advance still with the staff member, < 0 company still has to pay
  double get balance => received - expenses;

  static String _norm(String s) => s.trim().toLowerCase();

  static StaffBalance of(String name, List<Expense> expenses, List<ExpensePayment> payments) {
    final n = _norm(name);
    final exp = expenses.where((e) => _norm(e.staffName) == n);
    final pay = payments.where((p) => _norm(p.staffName) == n);
    return StaffBalance(
      name,
      pay.fold(0.0, (s, p) => s + p.amount),
      exp.fold(0.0, (s, e) => s + e.claimValue),
      exp.where((e) => e.isPending).fold(0.0, (s, e) => s + e.amount),
    );
  }
}

class ExpenseService {
  ExpenseService._();

  static SupabaseClient get _db => Supabase.instance.client;

  /// web: the Expense Category choices of the claim form
  static const categories = ['Travel', 'Food', 'Hotel', 'Advance', 'Other'];
  static const categoryLabels = {
    'Travel': 'Travel (Fuel / Km)',
    'Food': 'Food / Meals',
    'Hotel': 'Hotel Stay',
    'Advance': 'Advance Request',
    'Other': 'Other Expenses',
  };
  static const paymentTypes = ['Advance', 'Settlement', 'Other'];
  static const paymentModes = ['Cash', 'UPI', 'Bank Transfer', 'Cheque'];

  static String _day(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  /// The claims this user may see (the database returns own / team / everyone for Admin), newest first.
  static Future<List<Expense>> fetchExpenses() async {
    final out = <Expense>[];
    const page = 1000;
    for (var from = 0;; from += page) {
      final rows = await _db
          .from('expenses')
          .select('id, expense_number, staff_name, category, units, amount, approved_amount, date, status, note, '
              'receipt_url, decision_comments, head, attachments, created_at')
          .order('date', ascending: false)
          .order('created_at', ascending: false)
          .order('id')
          .range(from, from + page - 1) as List<dynamic>;
      out.addAll(rows.map((r) => Expense.fromJson(Map<String, dynamic>.from(r as Map))));
      if (rows.length < page) break;
    }
    return out;
  }

  /// Submits a claim. The database gives it the next expense number.
  static Future<Expense> createExpense({
    required String staffName,
    required String category,
    required double units,
    required double amount,
    required DateTime date,
    required String note,
    required String receiptUrl,
  }) async {
    final row = await _db
        .from('expenses')
        .insert({
          'expense_number': '',
          'staff_name': staffName,
          'category': category,
          'units': category == 'Travel' ? units : 0,
          'amount': amount,
          // web: the approved amount starts as the claimed amount
          'approved_amount': amount,
          'date': _day(date),
          'status': 'Pending',
          'note': note,
          'receipt_url': receiptUrl,
        })
        .select()
        .single();
    return Expense.fromJson(row);
  }

  /// Approve (with the sanctioned amount) or reject a claim (web: Review Expense Claim).
  static Future<void> decide(String id, {required bool approve, required double approvedAmount, required String comments}) async {
    await _db.from('expenses').update({
      'status': approve ? 'Approved' : 'Rejected',
      'approved_amount': approve ? approvedAmount : 0,
      'decision_comments': comments,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', id);
  }

  static Future<void> deleteExpense(String id) async {
    await _db.from('expenses').delete().eq('id', id);
  }

  /// Uploads a bill photo to the shared file store the web uses and returns its link.
  static Future<String> uploadReceipt(Uint8List bytes, String fileName) async {
    String company = 'company';
    try {
      final id = await _db.rpc('current_company_id');
      if (id != null && id.toString().isNotEmpty) company = id.toString();
    } catch (_) {}
    final ext = fileName.contains('.') ? fileName.split('.').last.toLowerCase() : 'jpg';
    final path = 'expense-receipts/$company/${DateTime.now().microsecondsSinceEpoch}.$ext';
    await _db.storage.from('crm-files').uploadBinary(
          path,
          bytes,
          fileOptions: FileOptions(contentType: ext == 'png' ? 'image/png' : 'image/jpeg'),
        );
    return _db.storage.from('crm-files').getPublicUrl(path);
  }

  // ─── Company payments (advances / settlements) ───

  static Future<List<ExpensePayment>> fetchPayments() async {
    try {
      final rows = await _db.from('expense_payments').select('*').order('date', ascending: false) as List<dynamic>;
      return rows.map((r) => ExpensePayment.fromJson(Map<String, dynamic>.from(r as Map))).toList();
    } catch (_) {
      return const [];
    }
  }

  /// Adds ([id] empty) or changes a company payment. Only an Admin may (the database checks it too).
  static Future<void> savePayment({
    String id = '',
    required String staffName,
    required DateTime date,
    required double amount,
    required String type,
    required String mode,
    required String reference,
    required String note,
    required String createdBy,
  }) async {
    final row = {
      'staff_name': staffName.trim(),
      'date': _day(date),
      'amount': amount,
      'type': type,
      'mode': mode,
      'reference': reference.trim(),
      'note': note.trim(),
      if (id.isEmpty) 'created_by': createdBy,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    };
    if (id.isEmpty) {
      await _db.from('expense_payments').insert(row);
    } else {
      await _db.from('expense_payments').update(row).eq('id', id);
    }
  }

  static Future<void> deletePayment(String id) async {
    await _db.from('expense_payments').delete().eq('id', id);
  }
}
