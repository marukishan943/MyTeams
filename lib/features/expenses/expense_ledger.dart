import 'dart:typed_data';

import 'package:excel/excel.dart' as xl;
import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:share_plus/share_plus.dart';

import '../../theme/app_colors.dart';
import 'expense_pdf_common.dart';
import 'expense_service.dart';

/*
 * Tally-style ledger of a staff member's expense account (web ExpenseLedger).
 *   Debit  (Dr) = money the company paid to the staff member (advance / settlement)
 *   Credit (Cr) = expense claims the company owes the staff member
 *   Balance Dr  = advance still with the staff member · Balance Cr = company has to pay
 */

class LedgerRow {
  final String date; // yyyy-mm-dd
  final String particulars;
  final String detail;
  final String vchType;
  final String vchNo;
  final double debit;
  final double credit;
  final double balance;
  final bool pending;
  const LedgerRow(this.date, this.particulars, this.detail, this.vchType, this.vchNo, this.debit, this.credit, this.balance,
      {this.pending = false});
}

class Ledger {
  final String name;
  final double opening;
  final List<LedgerRow> rows;
  final double debit;
  final double credit;
  final double closing;
  const Ledger(this.name, this.opening, this.rows, this.debit, this.credit, this.closing);
}

class ExpenseLedgerBook {
  ExpenseLedgerBook._();

  static String _norm(String s) => s.trim().toLowerCase();
  static String _key(DateTime? d) => d == null ? '' : ExpensePdf.ymd(d);

  /// web drcr(): "1,200.00 Dr" / "500.00 Cr" / "Nil"
  static String drcr(double n) => n.abs() < 0.005 ? 'Nil' : '${ExpensePdf.money(n)} ${n > 0 ? 'Dr' : 'Cr'}';

  /// web day(): 05-Dec-26
  static String day(String ymd) {
    final p = ymd.split('-');
    if (p.length < 3) return ymd;
    const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    final mi = int.tryParse(p[1]) ?? 1;
    return '${p[2]}-${m[(mi - 1).clamp(0, 11)]}-${p[0].substring(2)}';
  }

  /// financial year start (1 April) of a date
  static DateTime fyStart(DateTime d) => DateTime(d.month >= 4 ? d.year : d.year - 1, 4, 1);

  /// people with expenses or company payments (the database already limits them to own / team / all)
  static List<String> people(List<Expense> expenses, List<ExpensePayment> payments, String currentUser) {
    final m = <String, String>{};
    for (final n in [...expenses.map((e) => e.staffName), ...payments.map((p) => p.staffName)]) {
      final t = n.trim();
      if (t.isNotEmpty) m.putIfAbsent(t.toLowerCase(), () => t);
    }
    if (currentUser.trim().isNotEmpty) m.putIfAbsent(currentUser.trim().toLowerCase(), () => currentUser.trim());
    return m.values.toList()..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
  }

  static Ledger build(String name, List<Expense> expenses, List<ExpensePayment> payments, String from, String to,
      {required bool includePending}) {
    final n = _norm(name);
    final exp = includePending ? expenses : expenses.where((e) => !e.isPending).toList();
    // opening = paid to staff − claims, before "from" (web staffBalance(..., before))
    final opening = payments.where((p) => _norm(p.staffName) == n && _key(p.date).compareTo(from) < 0).fold(0.0, (s, p) => s + p.amount) -
        exp.where((e) => _norm(e.staffName) == n && _key(e.date).compareTo(from) < 0).fold(0.0, (s, e) => s + e.claimValue);
    bool inPeriod(String d) => d.compareTo(from) >= 0 && d.compareTo(to) <= 0;

    final entries = <({String date, String created, LedgerRow row})>[];
    for (final p in payments) {
      final d = _key(p.date);
      if (_norm(p.staffName) != n || !inPeriod(d)) continue;
      entries.add((
        date: d,
        created: p.createdAt?.toIso8601String() ?? '',
        row: LedgerRow(
          d,
          'By ${p.mode.isNotEmpty ? p.mode : 'Cash'}',
          [p.type, p.reference.isNotEmpty ? 'Ref ${p.reference}' : '', p.note].where((x) => x.isNotEmpty).join(' · '),
          'Payment',
          '',
          p.amount,
          0,
          0,
        ),
      ));
    }
    for (final e in exp) {
      final d = _key(e.date);
      if (_norm(e.staffName) != n || !inPeriod(d) || e.isRejected) continue;
      final v = e.claimValue;
      if (v == 0) continue;
      final detail = [
        e.note,
        e.isPending
            ? 'Pending approval'
            : (e.hasApprovedAmount && e.approvedAmount != e.amount ? 'Claimed ${ExpensePdf.money(e.amount)}' : ''),
      ].where((x) => x.isNotEmpty).join(' · ');
      entries.add((
        date: d,
        created: e.createdAt?.toIso8601String() ?? '',
        row: LedgerRow(d, 'To ${e.category.isNotEmpty ? e.category : 'Other'} Expenses', detail, 'Expense Claim', e.expenseNumber, 0, v, 0,
            pending: e.isPending),
      ));
    }
    entries.sort((a, b) => a.date == b.date ? a.created.compareTo(b.created) : a.date.compareTo(b.date));
    var bal = opening;
    final rows = entries.map((x) {
      bal += x.row.debit - x.row.credit;
      final r = x.row;
      return LedgerRow(r.date, r.particulars, r.detail, r.vchType, r.vchNo, r.debit, r.credit, bal, pending: r.pending);
    }).toList();
    final debit = rows.fold(0.0, (s, r) => s + r.debit);
    final credit = rows.fold(0.0, (s, r) => s + r.credit);
    return Ledger(name, opening, rows, debit, credit, opening + debit - credit);
  }

  static String closingNote(Ledger l) => l.closing > 0.005
      ? '${l.name} holds an advance of ${ExpensePdf.rupee}${ExpensePdf.money(l.closing)}.'
      : l.closing < -0.005
          ? 'Company has to pay ${ExpensePdf.rupee}${ExpensePdf.money(l.closing)} to ${l.name}.'
          : 'Account settled.';

  // ─── PDF (web downloadLedgerPdf) ───
  static Future<Uint8List> pdf(List<Ledger> ledgers, String from, String to) async {
    final results = await Future.wait([ExpensePdf.theme(), ExpensePdf.company()]);
    final theme = results[0] as pw.ThemeData;
    final company = results[1] as ({String name, pw.ImageProvider? logo});
    final doc = pw.Document(theme: theme);
    final t = ExpensePdf.t;

    pw.Widget header(String title) => pw.Container(
          padding: const pw.EdgeInsets.only(bottom: 8),
          margin: const pw.EdgeInsets.only(bottom: 10),
          decoration: const pw.BoxDecoration(border: pw.Border(bottom: pw.BorderSide(color: ExpensePdf.navy, width: 2.5))),
          child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            pw.Expanded(
              child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
                pw.Text(company.name.isNotEmpty ? company.name : 'MyTeams', style: t(16, color: ExpensePdf.navy, bold: true)),
                pw.Text(title, style: t(10, color: ExpensePdf.slate)),
              ]),
            ),
            pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
              pw.Text('Ledger Account', style: t(11, bold: true)),
              pw.Text('${day(from)} to ${day(to)}', style: t(9.5, color: ExpensePdf.slate)),
            ]),
          ]),
        );
    final c = ExpensePdf.cell;
    final h = ExpensePdf.head;
    const tot = PdfColor.fromInt(0xFFF1F5F9);
    const cl = PdfColor.fromInt(0xFFEEF2FF);

    if (ledgers.length > 1) {
      doc.addPage(pw.MultiPage(
        pageFormat: PdfPageFormat.a4,
        margin: const pw.EdgeInsets.all(28),
        build: (_) => [
          header('Group Summary · Staff Expense Accounts'),
          pw.Table(
            columnWidths: const {0: pw.FlexColumnWidth(2.4), 1: pw.FlexColumnWidth(1.2), 2: pw.FlexColumnWidth(1.1), 3: pw.FlexColumnWidth(1.1), 4: pw.FlexColumnWidth(1.2)},
            border: const pw.TableBorder(horizontalInside: pw.BorderSide(color: ExpensePdf.line, width: 0.6)),
            children: [
              pw.TableRow(repeat: true, children: [h('Particulars'), h('Opening', right: true), h('Debit', right: true), h('Credit', right: true), h('Closing', right: true)]),
              for (final l in ledgers)
                pw.TableRow(children: [c(l.name), c(drcr(l.opening), right: true), c(ExpensePdf.money(l.debit), right: true), c(ExpensePdf.money(l.credit), right: true), c(drcr(l.closing), right: true)]),
              pw.TableRow(decoration: const pw.BoxDecoration(color: tot), children: [
                c('Grand Total', bold: true),
                c(drcr(ledgers.fold(0.0, (s, l) => s + l.opening)), right: true, bold: true),
                c(ExpensePdf.money(ledgers.fold(0.0, (s, l) => s + l.debit)), right: true, bold: true),
                c(ExpensePdf.money(ledgers.fold(0.0, (s, l) => s + l.credit)), right: true, bold: true),
                c(drcr(ledgers.fold(0.0, (s, l) => s + l.closing)), right: true, bold: true),
              ]),
            ],
          ),
          pw.SizedBox(height: 12),
          pw.Text('Dr = advance still with the staff member · Cr = company has to pay the staff member.', style: t(9, color: ExpensePdf.slate)),
        ],
      ));
    }

    for (final l in ledgers) {
      const pend = PdfColor.fromInt(0xFF92400E);
      doc.addPage(pw.MultiPage(
        pageFormat: PdfPageFormat.a4,
        margin: const pw.EdgeInsets.all(28),
        build: (_) => [
          header('${l.name} · Expense Account'),
          pw.Table(
            columnWidths: const {
              0: pw.FixedColumnWidth(52),
              1: pw.FlexColumnWidth(3),
              2: pw.FixedColumnWidth(66),
              3: pw.FixedColumnWidth(40),
              4: pw.FixedColumnWidth(64),
              5: pw.FixedColumnWidth(64),
              6: pw.FixedColumnWidth(78),
            },
            border: const pw.TableBorder(horizontalInside: pw.BorderSide(color: ExpensePdf.line, width: 0.6)),
            children: [
              pw.TableRow(repeat: true, children: [
                h('Date'), h('Particulars'), h('Vch Type'), h('Vch No.'), h('Debit', right: true), h('Credit', right: true), h('Balance', right: true),
              ]),
              pw.TableRow(decoration: const pw.BoxDecoration(color: tot), children: [
                c(day(from), bold: true),
                c('Opening Balance', bold: true),
                c(''),
                c(''),
                c(l.opening > 0 ? ExpensePdf.money(l.opening) : '', right: true, bold: true),
                c(l.opening < 0 ? ExpensePdf.money(l.opening) : '', right: true, bold: true),
                c(drcr(l.opening), right: true, bold: true),
              ]),
              for (final r in l.rows)
                pw.TableRow(children: [
                  c(day(r.date), color: r.pending ? pend : ExpensePdf.ink),
                  c(r.particulars, sub: r.detail, color: r.pending ? pend : ExpensePdf.ink),
                  c(r.vchType, color: r.pending ? pend : ExpensePdf.ink),
                  c(r.vchNo, color: r.pending ? pend : ExpensePdf.ink),
                  c(ExpensePdf.money(r.debit), right: true, color: r.pending ? pend : ExpensePdf.ink),
                  c(ExpensePdf.money(r.credit), right: true, color: r.pending ? pend : ExpensePdf.ink),
                  c(drcr(r.balance), right: true, color: r.pending ? pend : ExpensePdf.ink),
                ]),
              pw.TableRow(
                decoration: const pw.BoxDecoration(border: pw.Border(top: pw.BorderSide(color: ExpensePdf.navy, width: 1.5))),
                children: [
                  c(''), c('Current Total', bold: true), c(''), c(''),
                  c(ExpensePdf.money(l.debit), right: true, bold: true), c(ExpensePdf.money(l.credit), right: true, bold: true), c(''),
                ],
              ),
              pw.TableRow(decoration: const pw.BoxDecoration(color: cl), children: [
                c(''),
                c('Closing Balance', bold: true),
                c(''),
                c(''),
                c(l.closing > 0 ? ExpensePdf.money(l.closing) : '', right: true, bold: true),
                c(l.closing < 0 ? ExpensePdf.money(l.closing) : '', right: true, bold: true),
                c(drcr(l.closing), right: true, bold: true),
              ]),
            ],
          ),
          pw.SizedBox(height: 12),
          pw.Text(
            '${closingNote(l)} Dr = paid to staff (advance / settlement) · Cr = expense claims'
            '${l.rows.any((r) => r.pending) ? ' · brown rows are waiting for approval' : ''}.',
            style: t(9, color: ExpensePdf.slate),
          ),
        ],
      ));
    }
    return doc.save();
  }

  // ─── Excel (web downloadLedgerXlsx) ───
  static Uint8List excel(List<Ledger> ledgers, String from, String to) {
    final book = xl.Excel.createExcel();
    final first = book.getDefaultSheet() ?? 'Sheet1';
    xl.CellValue? v(Object? o) => o == null || o == ''
        ? null
        : o is num
            ? xl.DoubleCellValue(o.toDouble())
            : xl.TextCellValue(o.toString());
    final used = <String>{};
    String sheetName(String n) {
      var s = n.replaceAll(RegExp(r'[\\/?*\[\]:]'), ' ').trim();
      if (s.length > 31) s = s.substring(0, 31);
      if (s.isEmpty) s = 'Ledger';
      var out = s;
      for (var i = 2; used.contains(out.toLowerCase()); i++) {
        out = '${s.substring(0, s.length.clamp(0, 28))} $i';
      }
      used.add(out.toLowerCase());
      return out;
    }

    final names = <String>[];
    if (ledgers.length > 1) {
      final name = sheetName('Summary');
      names.add(name);
      final sh = book[name];
      sh.appendRow([v('Group Summary'), v('${day(from)} to ${day(to)}')]);
      sh.appendRow([]);
      sh.appendRow([v('Staff'), v('Opening'), v('Debit'), v('Credit'), v('Closing')]);
      for (final l in ledgers) {
        sh.appendRow([v(l.name), v(drcr(l.opening)), v(l.debit), v(l.credit), v(drcr(l.closing))]);
      }
    }
    for (final l in ledgers) {
      final name = sheetName(l.name);
      names.add(name);
      final sh = book[name];
      sh.appendRow([v('${l.name} · Expense Account'), v('${day(from)} to ${day(to)}')]);
      sh.appendRow([]);
      sh.appendRow(['Date', 'Particulars', 'Details', 'Vch Type', 'Vch No.', 'Debit', 'Credit', 'Balance'].map(v).toList());
      sh.appendRow([v(day(from)), v('Opening Balance'), null, null, null, v(l.opening > 0 ? l.opening : ''), v(l.opening < 0 ? -l.opening : ''), v(drcr(l.opening))]);
      for (final r in l.rows) {
        sh.appendRow([v(day(r.date)), v(r.particulars), v(r.detail), v(r.vchType), v(r.vchNo), v(r.debit == 0 ? '' : r.debit), v(r.credit == 0 ? '' : r.credit), v(drcr(r.balance))]);
      }
      sh.appendRow([null, v('Current Total'), null, null, null, v(l.debit), v(l.credit), null]);
      sh.appendRow([null, v('Closing Balance'), null, null, null, v(l.closing > 0 ? l.closing : ''), v(l.closing < 0 ? -l.closing : ''), v(drcr(l.closing))]);
      const widths = [11.0, 24.0, 36.0, 14.0, 9.0, 12.0, 12.0, 16.0];
      for (var i = 0; i < widths.length; i++) {
        sh.setColumnWidth(i, widths[i]);
      }
    }
    if (!names.contains(first)) book.delete(first);
    return Uint8List.fromList(book.save() ?? const []);
  }
}

/// Expenses → Ledger (web Expense Ledger): pick a person (or all staff), a period, include pending claims;
/// shows the account like Tally and exports it to PDF / Excel.
class ExpenseLedgerScreen extends StatefulWidget {
  final List<Expense> expenses;
  final List<ExpensePayment> payments;
  final String currentUserName;
  const ExpenseLedgerScreen({super.key, required this.expenses, required this.payments, this.currentUserName = ''});

  @override
  State<ExpenseLedgerScreen> createState() => _ExpenseLedgerScreenState();
}

class _ExpenseLedgerScreenState extends State<ExpenseLedgerScreen> {
  static const _all = '__all__';
  late final List<String> _people = ExpenseLedgerBook.people(widget.expenses, widget.payments, widget.currentUserName);
  late String _person = _people.length > 1 ? _all : (_people.isNotEmpty ? _people.first : '');
  late DateTime _from = ExpenseLedgerBook.fyStart(DateTime.now());
  DateTime _to = DateTime.now();
  bool _includePending = true;

  String get _fromKey => ExpensePdf.ymd(_from);
  String get _toKey => ExpensePdf.ymd(_to);

  List<Ledger> get _ledgers => (_person == _all ? _people : (_person.isEmpty ? <String>[] : [_person]))
      .map((n) => ExpenseLedgerBook.build(n, widget.expenses, widget.payments, _fromKey, _toKey, includePending: _includePending))
      .toList();

  String get _fileBase => 'LEDGER ${_person == _all ? 'ALL STAFF' : _person.toUpperCase()} $_fromKey to $_toKey';

  Future<void> _pick(bool from) async {
    final p = await showDatePicker(
      context: context,
      initialDate: from ? _from : _to,
      firstDate: from ? DateTime(2015) : _from,
      lastDate: from ? _to : DateTime(DateTime.now().year + 1, 12, 31),
    );
    if (p != null) setState(() => from ? _from = p : _to = p);
  }

  Future<void> _pdf() async {
    final ledgers = _ledgers;
    final bytes = await runWithProgress(context, 'Preparing ledger PDF…', () => ExpenseLedgerBook.pdf(ledgers, _fromKey, _toKey));
    if (bytes == null || !mounted) return;
    Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => ExpensePdfPreviewScreen(title: 'Expense Ledger', bytes: bytes, fileName: '$_fileBase.pdf')),
    );
  }

  Future<void> _excel() async {
    final ledgers = _ledgers;
    final file = await runWithProgress(context, 'Preparing Excel…', () async {
      final bytes = ExpenseLedgerBook.excel(ledgers, _fromKey, _toKey);
      return ExpensePdf.save(bytes, '$_fileBase.xlsx');
    });
    if (file == null) return;
    await SharePlus.instance.share(ShareParams(
      files: [XFile(file.path, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')],
      subject: 'Expense Ledger',
    ));
  }

  Color _balColor(double v) => v > 0.005 ? const Color(0xFFB45309) : (v < -0.005 ? const Color(0xFFBE123C) : const Color(0xFF047857));

  @override
  Widget build(BuildContext context) {
    final ledgers = _ledgers;
    final one = ledgers.length == 1 ? ledgers.first : null;
    final canExport = ledgers.isNotEmpty;
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.primary,
        foregroundColor: Colors.white,
        title: const Text('Expense Ledger', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 18)),
        actions: [
          IconButton(tooltip: 'Excel', icon: const Icon(Icons.grid_on_outlined), onPressed: canExport ? _excel : null),
          IconButton(tooltip: 'PDF', icon: const Icon(Icons.picture_as_pdf_outlined), onPressed: canExport ? _pdf : null),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 30),
        children: [
          // filters
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0xFFE2E8F0))),
            child: Column(children: [
              DropdownButtonFormField<String>(
                borderRadius: BorderRadius.circular(12),
                dropdownColor: Colors.white,
                menuMaxHeight: 380,
                value: _person,
                isExpanded: true,
                decoration: InputDecoration(labelText: 'Ledger', isDense: true, border: OutlineInputBorder(borderRadius: BorderRadius.circular(8))),
                items: [
                  if (_people.length > 1) const DropdownMenuItem(value: _all, child: Text('All staff (Group Summary)')),
                  for (final p in _people) DropdownMenuItem(value: p, child: Text(p, overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => setState(() => _person = v ?? _person),
              ),
              const SizedBox(height: 10),
              Row(children: [
                Expanded(child: _dateButton('From', _from, () => _pick(true))),
                const SizedBox(width: 10),
                Expanded(child: _dateButton('To', _to, () => _pick(false))),
              ]),
              CheckboxListTile(
                value: _includePending,
                onChanged: (v) => setState(() => _includePending = v ?? true),
                dense: true,
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                activeColor: AppColors.primary,
                title: const Text('Include pending claims', style: TextStyle(fontSize: 14)),
              ),
            ]),
          ),
          const SizedBox(height: 14),
          if (_people.isEmpty)
            const Padding(
              padding: EdgeInsets.all(30),
              child: Center(child: Text('No expenses or company payments yet.', style: TextStyle(color: Colors.grey))),
            )
          else if (one == null)
            _summary(ledgers)
          else
            _account(one),
        ],
      ),
    );
  }

  Widget _dateButton(String label, DateTime d, VoidCallback onTap) => OutlinedButton(
        onPressed: onTap,
        style: OutlinedButton.styleFrom(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
        ),
        child: Row(children: [
          const Icon(Icons.calendar_month_outlined, size: 18, color: AppColors.primary),
          const SizedBox(width: 6),
          Expanded(
            child: Text('$label: ${ExpenseLedgerBook.day(ExpensePdf.ymd(d))}',
                style: const TextStyle(color: Color(0xFF0F172A), fontWeight: FontWeight.w600)),
          ),
        ]),
      );

  Widget _box({required Widget child}) => Container(
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0xFFE2E8F0))),
        clipBehavior: Clip.antiAlias,
        child: child,
      );

  Widget _summary(List<Ledger> ledgers) {
    final d = ExpenseLedgerBook.drcr;
    double sum(double Function(Ledger) f) => ledgers.fold(0.0, (s, l) => s + f(l));
    return _box(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(
          color: AppColors.primary,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: const Text('Group Summary · tap a name to open the ledger',
              style: TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
        ),
        for (final l in ledgers)
          InkWell(
            onTap: () => setState(() => _person = l.name),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFF1F5F9)))),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(l.name, style: const TextStyle(fontWeight: FontWeight.w700, color: AppColors.primary, fontSize: 15)),
                    const SizedBox(height: 3),
                    Text('Opening ${d(l.opening)} · Dr ${ExpensePdf.money(l.debit).isEmpty ? '0' : ExpensePdf.money(l.debit)} · Cr ${ExpensePdf.money(l.credit).isEmpty ? '0' : ExpensePdf.money(l.credit)}',
                        style: const TextStyle(fontSize: 12, color: Color(0xFF64748B))),
                  ]),
                ),
                Text(d(l.closing), style: TextStyle(fontWeight: FontWeight.w800, color: _balColor(l.closing))),
              ]),
            ),
          ),
        Container(
          color: const Color(0xFFF1F5F9),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Grand Total', style: TextStyle(fontWeight: FontWeight.w800)),
                Text('Opening ${d(sum((l) => l.opening))} · Dr ${ExpensePdf.money(sum((l) => l.debit))} · Cr ${ExpensePdf.money(sum((l) => l.credit))}',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF64748B))),
              ]),
            ),
            Text(d(sum((l) => l.closing)), style: const TextStyle(fontWeight: FontWeight.w800)),
          ]),
        ),
      ]),
    );
  }

  Widget _account(Ledger l) {
    final d = ExpenseLedgerBook.drcr;
    Widget amountLine(String label, String value, {bool bold = false}) => Row(children: [
          Expanded(child: Text(label, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600))),
          Text(value, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600)),
        ]);
    return _box(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(
          color: const Color(0xFFF8FAFC),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${l.name} · Expense Account', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
            Text('${ExpenseLedgerBook.day(_fromKey)} to ${ExpenseLedgerBook.day(_toKey)}', style: const TextStyle(color: Color(0xFF64748B), fontSize: 12.5)),
          ]),
        ),
        Container(
          color: const Color(0xFFF1F5F9),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: amountLine('${ExpenseLedgerBook.day(_fromKey)}  Opening Balance', d(l.opening), bold: true),
        ),
        if (l.rows.isEmpty)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: Text('No entries in this period.', style: TextStyle(color: Colors.grey))),
          ),
        for (final r in l.rows) _entry(r),
        Container(
          decoration: const BoxDecoration(border: Border(top: BorderSide(color: AppColors.primary, width: 2))),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Column(children: [
            amountLine('Current Total  Dr', ExpensePdf.money(l.debit).isEmpty ? '0.00' : ExpensePdf.money(l.debit)),
            const SizedBox(height: 4),
            amountLine('Current Total  Cr', ExpensePdf.money(l.credit).isEmpty ? '0.00' : ExpensePdf.money(l.credit)),
          ]),
        ),
        Container(
          color: const Color(0xFFEEF2FF),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          child: amountLine('Closing Balance', d(l.closing), bold: true),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
          child: Text(
            '${ExpenseLedgerBook.closingNote(l)}\nDr = paid to staff (advance / settlement) · Cr = expense claims (approved amount; pending at claimed amount).',
            style: const TextStyle(fontSize: 12, color: Color(0xFF64748B)),
          ),
        ),
      ]),
    );
  }

  Widget _entry(LedgerRow r) {
    final color = r.pending ? const Color(0xFF92400E) : const Color(0xFF0F172A);
    final dr = r.debit > 0;
    return Container(
      color: r.pending ? const Color(0xFFFFFBEB) : null,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
      decoration: null,
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
          width: 74,
          child: Text(ExpenseLedgerBook.day(r.date), style: TextStyle(fontSize: 12.5, color: color, fontWeight: FontWeight.w600)),
        ),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(r.particulars, style: TextStyle(fontSize: 13.5, color: color, fontWeight: FontWeight.w600)),
            Text('${r.vchType}${r.vchNo.isNotEmpty ? ' #${r.vchNo}' : ''}', style: const TextStyle(fontSize: 11.5, color: Color(0xFF64748B))),
            if (r.detail.isNotEmpty) Text(r.detail, style: const TextStyle(fontSize: 11.5, color: Color(0xFF64748B))),
          ]),
        ),
        const SizedBox(width: 8),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text('${ExpensePdf.money(dr ? r.debit : r.credit)} ${dr ? 'Dr' : 'Cr'}',
              style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: dr ? const Color(0xFF047857) : color)),
          Text('Bal ${ExpenseLedgerBook.drcr(r.balance)}', style: const TextStyle(fontSize: 11.5, color: Color(0xFF64748B))),
        ]),
      ]),
    );
  }
}
