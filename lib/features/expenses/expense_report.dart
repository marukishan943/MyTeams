import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../../theme/app_colors.dart';
import 'expense_pdf_common.dart';
import 'expense_service.dart';

/*
 * Monthly Expense Report (PDF) — web expenseReport.ts: "Travelling Expenses Statement" per person with summary
 * tiles, advance & settlement balance, graphs, the claims table, company payments and the bill photos
 * (8 per page, labelled with the expense ID). "All staff" adds a team summary page first.
 */

class _Person {
  final String name;
  final List<Expense> rows;
  final double claimed, approved, pending, rejected;
  final int withBill, cash;
  final List<({String label, double value, int count, PdfColor color})> cats;
  final List<double> daily;
  final double opening, receivedMonth, claimsMonth, closing;
  final List<ExpensePayment> monthPayments;
  const _Person({
    required this.name,
    required this.rows,
    required this.claimed,
    required this.approved,
    required this.pending,
    required this.rejected,
    required this.withBill,
    required this.cash,
    required this.cats,
    required this.daily,
    required this.opening,
    required this.receivedMonth,
    required this.claimsMonth,
    required this.closing,
    required this.monthPayments,
  });
}

class ExpenseReport {
  ExpenseReport._();

  static const _catColors = {
    'travel': PdfColor.fromInt(0xFF3949AB),
    'food': PdfColor.fromInt(0xFFF59E0B),
    'hotel': PdfColor.fromInt(0xFF10B981),
    'advance': PdfColor.fromInt(0xFFEF4444),
    'other': PdfColor.fromInt(0xFF8B5CF6),
  };
  static PdfColor catColor(String c, [int i = 0]) =>
      _catColors[c.trim().toLowerCase()] ?? PdfColorHsl(((i * 67 + 190) % 360).toDouble(), 0.6, 0.52);

  static String _norm(String s) => s.trim().toLowerCase();
  static String _key(DateTime? d) => d == null ? '' : ExpensePdf.ymd(d);
  static String _ddmmyyyy(DateTime? d) => d == null
      ? ''
      : '${d.day.toString().padLeft(2, '0')}/${d.month.toString().padLeft(2, '0')}/${d.year}';
  static bool _isImage(String url) => RegExp(r'\.(jpe?g|png|webp|gif|bmp)(\?|$)', caseSensitive: false).hasMatch(url);

  static List<String> bills(Expense e) {
    final list = e.attachments.map((a) => a.url).where((u) => u.isNotEmpty).toList();
    if (list.isEmpty && e.receiptUrl.isNotEmpty) list.add(e.receiptUrl);
    return list.toSet().toList();
  }

  static double _approvedOf(Expense e) => e.isApproved ? (e.approvedAmount > 0 ? e.approvedAmount : e.amount) : 0;
  static String _what(Expense e) => (e.head.isNotEmpty ? e.head : e.note).trim();

  /// "Advance with staff ₹500" / "Company to pay ₹1,200" / "Settled"
  static String balanceText(double v) =>
      v < -0.5 ? 'Company to pay ${ExpensePdf.inr(-v)}' : (v > 0.5 ? 'Advance with staff ${ExpensePdf.inr(v)}' : 'Settled');
  static PdfColor balanceColor(double v) =>
      v < -0.5 ? ExpensePdf.red : (v > 0.5 ? ExpensePdf.green : const PdfColor.fromInt(0xFF475569));

  /// staff (and own name) who have claims or payments — web: people of the report window
  static List<String> people(List<Expense> expenses, List<ExpensePayment> payments) {
    final m = <String, String>{};
    for (final n in [...expenses.map((e) => e.staffName), ...payments.map((p) => p.staffName)]) {
      final t = n.trim();
      if (t.isNotEmpty) m.putIfAbsent(t.toLowerCase(), () => t);
    }
    return m.values.toList()..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
  }

  static _Person _person(String name, List<Expense> expenses, List<ExpensePayment> pays, int y, int m, bool approvedOnly) {
    final n = _norm(name);
    final rows = expenses
        .where((e) => _norm(e.staffName) == n && e.date != null && e.date!.year == y && e.date!.month == m)
        .where((e) => approvedOnly ? e.isApproved : true)
        .toList()
      ..sort((a, b) {
        final c = _key(b.date).compareTo(_key(a.date));
        return c != 0 ? c : (int.tryParse(b.expenseNumber) ?? 0).compareTo(int.tryParse(a.expenseNumber) ?? 0);
      });
    final catMap = <String, ({double value, int count})>{};
    for (final e in rows) {
      final k = e.category.trim().isNotEmpty ? e.category.trim() : 'Other';
      final c = catMap[k] ?? (value: 0.0, count: 0);
      catMap[k] = (value: c.value + e.amount, count: c.count + 1);
    }
    final daysIn = DateTime(y, m + 1, 0).day;
    final daily = List<double>.filled(daysIn, 0);
    for (final e in rows) {
      daily[e.date!.day - 1] += e.amount;
    }
    final start = ExpensePdf.ymd(DateTime(y, m, 1));
    final end = ExpensePdf.ymd(DateTime(y, m + 1, 1));
    double received(bool Function(String) inRange) =>
        pays.where((p) => _norm(p.staffName) == n && inRange(_key(p.date))).fold(0.0, (s, p) => s + p.amount);
    double claims(bool Function(String) inRange) =>
        expenses.where((e) => _norm(e.staffName) == n && inRange(_key(e.date))).fold(0.0, (s, e) => s + e.claimValue);
    bool before(String d) => d.compareTo(start) < 0;
    bool inMonth(String d) => d.compareTo(start) >= 0 && d.compareTo(end) < 0;
    final opening = received(before) - claims(before);
    final recM = received(inMonth);
    final claimM = claims(inMonth);
    final sortedCats = catMap.entries.toList()..sort((a, b) => b.value.value.compareTo(a.value.value));
    return _Person(
      name: name,
      rows: rows,
      claimed: rows.fold(0.0, (s, e) => s + e.amount),
      approved: rows.fold(0.0, (s, e) => s + _approvedOf(e)),
      pending: rows.where((e) => e.isPending).fold(0.0, (s, e) => s + e.amount),
      rejected: rows.where((e) => e.isRejected).fold(0.0, (s, e) => s + e.amount),
      withBill: rows.where((e) => bills(e).isNotEmpty).length,
      cash: rows.where((e) => bills(e).isEmpty).length,
      cats: [
        for (var i = 0; i < sortedCats.length; i++)
          (label: sortedCats[i].key, value: sortedCats[i].value.value, count: sortedCats[i].value.count, color: catColor(sortedCats[i].key, i)),
      ],
      daily: daily,
      opening: opening,
      receivedMonth: recM,
      claimsMonth: claimM,
      closing: opening + recM - claimM,
      monthPayments: pays.where((p) => _norm(p.staffName) == n && inMonth(_key(p.date))).toList()
        ..sort((a, b) => _key(a.date).compareTo(_key(b.date))),
    );
  }

  /// claims (and how many have bills) the report window shows before downloading
  static ({int count, int bills}) preview(List<Expense> expenses, List<String> names, int y, int m, bool approvedOnly) {
    final set = names.map(_norm).toSet();
    final inMonth = expenses.where((e) =>
        e.date != null && e.date!.year == y && e.date!.month == m && set.contains(_norm(e.staffName)) && (!approvedOnly || e.isApproved));
    return (count: inMonth.length, bills: inMonth.where((e) => bills(e).isNotEmpty).length);
  }

  // ─── PDF ───
  static Future<Uint8List> build({
    required List<Expense> expenses,
    required List<ExpensePayment> payments,
    required List<String> staffNames,
    required int y,
    required int m,
    required bool approvedOnly,
    required bool includeBills,
  }) async {
    final people = staffNames
        .map((n) => _person(n, expenses, payments, y, m, approvedOnly))
        .where((p) => p.rows.isNotEmpty || p.receivedMonth != 0 || p.opening.abs() > 0.5 || staffNames.length == 1)
        .toList();
    if (!people.any((p) => p.rows.isNotEmpty || p.receivedMonth != 0)) {
      throw Exception('No expenses found for ${ExpensePdf.months[m - 1]} $y.');
    }
    final results = await Future.wait([ExpensePdf.theme(), ExpensePdf.company()]);
    final theme = results[0] as pw.ThemeData;
    final company = results[1] as ({String name, pw.ImageProvider? logo});

    // bill photos, downloaded a few at a time
    final images = <String, pw.ImageProvider?>{};
    if (includeBills) {
      final urls = people.expand((p) => p.rows.expand(bills)).where(_isImage).toSet().toList();
      for (var i = 0; i < urls.length; i += 6) {
        await Future.wait(urls.skip(i).take(6).map((u) async {
          try {
            images[u] = await networkImage(u).timeout(const Duration(seconds: 15));
          } catch (_) {
            images[u] = null;
          }
        }));
      }
    }

    final doc = pw.Document(theme: theme);
    final b = _Builder(company.name, company.logo, y, m, approvedOnly);
    if (staffNames.length > 1) b.teamPage(doc, people);
    for (final p in people) {
      b.personPages(doc, p);
      if (includeBills) b.billPages(doc, p, images);
    }
    return doc.save();
  }
}

class _Builder {
  final String companyName;
  final pw.ImageProvider? logo;
  final int y, m;
  final bool approvedOnly;
  _Builder(this.companyName, this.logo, this.y, this.m, this.approvedOnly);

  static const _margin = pw.EdgeInsets.all(26);
  final t = ExpensePdf.t;
  String get _month => ExpensePdf.months[m - 1];

  pw.Widget header(String title, String sub) => pw.Container(
        padding: const pw.EdgeInsets.only(bottom: 8),
        margin: const pw.EdgeInsets.only(bottom: 10),
        decoration: const pw.BoxDecoration(border: pw.Border(bottom: pw.BorderSide(color: ExpensePdf.navy, width: 2.5))),
        child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.center, children: [
          if (logo != null) pw.Container(height: 38, width: 90, margin: const pw.EdgeInsets.only(right: 10), child: pw.Image(logo!, fit: pw.BoxFit.contain)),
          pw.Expanded(
            child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
              pw.Text(title, style: t(15, color: ExpensePdf.navy, bold: true)),
              pw.Text(sub, style: t(9, color: ExpensePdf.slate)),
            ]),
          ),
          pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
            pw.Text('$_month $y', style: t(10.5, bold: true)),
            if (companyName.isNotEmpty) pw.Text(companyName, style: t(8.5, color: ExpensePdf.slate)),
            pw.Text('Generated ${_today()}', style: t(8.5, color: ExpensePdf.slate)),
          ]),
        ]),
      );

  static String _today() {
    final n = DateTime.now();
    return '${n.day.toString().padLeft(2, '0')}/${n.month.toString().padLeft(2, '0')}/${n.year}';
  }

  pw.Widget tile(String k, String v, {String n = '', PdfColor color = ExpensePdf.ink, PdfColor bg = PdfColors.white}) => pw.Container(
        width: 128,
        padding: const pw.EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: pw.BoxDecoration(color: bg, border: pw.Border.all(color: ExpensePdf.line), borderRadius: pw.BorderRadius.circular(6)),
        child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          pw.Text(k.toUpperCase(), style: t(6.8, color: ExpensePdf.slate, bold: true)),
          pw.SizedBox(height: 2),
          pw.Text(v, style: t(12, color: color, bold: true), maxLines: 1),
          if (n.isNotEmpty) pw.Text(n, style: t(7.2, color: ExpensePdf.slate), maxLines: 1),
        ]),
      );

  pw.Widget tiles(List<pw.Widget> list) => pw.Wrap(spacing: 6.5, runSpacing: 6.5, children: list);

  pw.Widget box(String title, pw.Widget child) => pw.Container(
        margin: const pw.EdgeInsets.only(top: 9),
        padding: const pw.EdgeInsets.all(8),
        decoration: pw.BoxDecoration(border: pw.Border.all(color: ExpensePdf.line), borderRadius: pw.BorderRadius.circular(6)),
        child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          pw.Text(title, style: t(9.5, bold: true)),
          pw.SizedBox(height: 6),
          child,
        ]),
      );

  /// vertical bars with the value on top (web vBars)
  pw.Widget bars(List<({String label, double value, PdfColor color})> rows, double height, {String Function(double)? fmt, double labelSize = 7}) {
    final max = rows.fold(0.0, (s, r) => r.value > s ? r.value : s);
    final f = fmt ?? (double v) => ExpensePdf.inr(v);
    return pw.SizedBox(
      height: height,
      child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
        for (final r in rows)
          pw.Expanded(
            child: pw.Column(mainAxisAlignment: pw.MainAxisAlignment.end, children: [
              if (r.value > 0) pw.Text(f(r.value), style: t(labelSize - 0.5, color: ExpensePdf.slate), maxLines: 1),
              pw.Container(
                height: max <= 0 ? 0 : (height - 26) * (r.value / max),
                margin: const pw.EdgeInsets.symmetric(horizontal: 1.5),
                color: r.color,
              ),
              pw.SizedBox(height: 2),
              pw.Text(r.label, style: t(labelSize, color: ExpensePdf.slate), maxLines: 1),
            ]),
          ),
      ]),
    );
  }

  pw.Widget donut(List<({String label, double value, PdfColor color})> rows) {
    final total = rows.fold(0.0, (s, r) => s + r.value);
    final pie = rows.where((r) => r.value > 0).toList();
    return pw.SizedBox(
      width: 110,
      height: 110,
      child: pw.Stack(alignment: pw.Alignment.center, children: [
        if (pie.isNotEmpty)
          pw.Chart(
            grid: pw.PieGrid(),
            datasets: [
              for (final r in pie)
                pw.PieDataSet(value: r.value, color: r.color, legendPosition: pw.PieLegendPosition.none, innerRadius: 32, drawBorder: false),
            ],
          ),
        pw.Column(mainAxisSize: pw.MainAxisSize.min, children: [
          pw.Text('Total', style: t(7, color: ExpensePdf.slate)),
          pw.Text(ExpensePdf.inr(total), style: t(9, bold: true)),
        ]),
      ]),
    );
  }

  pw.Widget legend(List<({String label, double value, int count, PdfColor color})> cats, {bool counts = true}) => pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.start,
        children: cats.isEmpty
            ? [pw.Text('No expenses', style: t(8, color: ExpensePdf.slate))]
            : [
                for (final c in cats)
                  pw.Padding(
                    padding: const pw.EdgeInsets.only(bottom: 3),
                    child: pw.Row(mainAxisSize: pw.MainAxisSize.min, children: [
                      pw.Container(width: 8, height: 8, color: c.color),
                      pw.SizedBox(width: 4),
                      pw.Text(c.label, style: t(8, bold: true)),
                      pw.Text(' ${ExpensePdf.inr(c.value)}${counts ? ' (${c.count})' : ''}', style: t(8)),
                    ]),
                  ),
              ],
      );

  pw.Widget status(String s) {
    final c = s == 'Approved'
        ? (const PdfColor.fromInt(0xFFD1FAE5), ExpensePdf.green)
        : s == 'Rejected'
            ? (const PdfColor.fromInt(0xFFFEE2E2), ExpensePdf.red)
            : (const PdfColor.fromInt(0xFFFEF3C7), ExpensePdf.amber);
    return pw.Container(
      padding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 1),
      decoration: pw.BoxDecoration(color: c.$1, borderRadius: pw.BorderRadius.circular(3)),
      child: pw.Text(s, style: t(7, color: c.$2, bold: true)),
    );
  }

  pw.Widget claimsTable(_Person p) {
    final c = ExpensePdf.cell;
    final h = ExpensePdf.head;
    const tot = PdfColor.fromInt(0xFFF8FAFC);
    return pw.Table(
      columnWidths: const {
        0: pw.FixedColumnWidth(50),
        1: pw.FixedColumnWidth(30),
        2: pw.FixedColumnWidth(50),
        3: pw.FlexColumnWidth(3),
        4: pw.FixedColumnWidth(34),
        5: pw.FixedColumnWidth(50),
        6: pw.FixedColumnWidth(52),
        7: pw.FixedColumnWidth(52),
      },
      border: const pw.TableBorder(horizontalInside: pw.BorderSide(color: ExpensePdf.line, width: 0.6)),
      children: [
        pw.TableRow(repeat: true, children: [
          h('Date'), h('ID'), h('Category'), h('Expense For'), h('Bill'), h('Status'), h('Claimed', right: true), h('Approved', right: true),
        ]),
        for (final e in p.rows)
          pw.TableRow(verticalAlignment: pw.TableCellVerticalAlignment.middle, children: [
            c(ExpenseReport._ddmmyyyy(e.date), size: 7.8),
            c(e.expenseNumber, size: 7.8),
            c(e.category.isNotEmpty ? e.category : 'Other', bold: true, color: ExpenseReport.catColor(e.category.isNotEmpty ? e.category : 'Other'), size: 7.8),
            c(ExpenseReport._what(e), size: 7.8),
            () {
              final n = ExpenseReport.bills(e).length;
              return c(n > 0 ? 'Bill${n > 1 ? ' x$n' : ''}' : 'Cash',
                  color: n > 0 ? const PdfColor.fromInt(0xFF3949AB) : const PdfColor.fromInt(0xFF94A3B8), bold: n > 0, size: 7.8);
            }(),
            pw.Padding(padding: const pw.EdgeInsets.all(3), child: status(e.status)),
            c(ExpensePdf.inr(e.amount), right: true, size: 7.8),
            c(e.isApproved ? ExpensePdf.inr(ExpenseReport._approvedOf(e)) : '—', right: true, size: 7.8),
          ]),
        pw.TableRow(
          decoration: const pw.BoxDecoration(color: tot, border: pw.Border(top: pw.BorderSide(color: PdfColor.fromInt(0xFFCBD5E1), width: 1.5))),
          children: [
            c('TOTAL EXPENSE (${p.rows.length} claims)', bold: true, size: 7.8),
            c(''), c(''), c(''), c(''), c(''),
            c(ExpensePdf.inr(p.claimed), right: true, bold: true, size: 7.8),
            c(ExpensePdf.inr(p.approved), right: true, bold: true, size: 7.8),
          ],
        ),
      ],
    );
  }

  pw.Widget balanceStrip(_Person p) {
    pw.Widget cell(String label, String value, String sub, PdfColor color, {bool big = false}) => pw.Expanded(
          child: pw.Column(children: [
            pw.Text(label.toUpperCase(), style: t(6.8, color: ExpensePdf.slate, bold: true), textAlign: pw.TextAlign.center),
            pw.Text(value, style: t(big ? 11 : 10, color: color, bold: true), textAlign: pw.TextAlign.center),
            if (sub.isNotEmpty) pw.Text(sub, style: t(6.8, color: const PdfColor.fromInt(0xFF94A3B8))),
          ]),
        );
    return box(
      'Advance & settlement with company',
      pw.Row(children: [
        cell('Opening balance', ExpenseReport.balanceText(p.opening), 'before this month', ExpenseReport.balanceColor(p.opening)),
        cell('+ Received from company', ExpensePdf.inr(p.receivedMonth),
            '${p.monthPayments.length} payment${p.monthPayments.length == 1 ? '' : 's'}', ExpensePdf.ink),
        cell('- Claims this month', ExpensePdf.inr(p.claimsMonth), 'approved + pending', ExpensePdf.ink),
        cell('= Closing balance', ExpenseReport.balanceText(p.closing), 'end of month', ExpenseReport.balanceColor(p.closing), big: true),
      ]),
    );
  }

  List<pw.Widget> paymentsTable(_Person p) {
    if (p.monthPayments.isEmpty) return [];
    final c = ExpensePdf.cell;
    final h = ExpensePdf.head;
    return [
      pw.SizedBox(height: 10),
      pw.Text('Payments received from company (${p.monthPayments.length})', style: t(9.5, bold: true)),
      pw.SizedBox(height: 5),
      pw.Table(
        columnWidths: const {0: pw.FixedColumnWidth(56), 1: pw.FixedColumnWidth(62), 2: pw.FixedColumnWidth(70), 3: pw.FlexColumnWidth(3), 4: pw.FixedColumnWidth(64)},
        border: const pw.TableBorder(horizontalInside: pw.BorderSide(color: ExpensePdf.line, width: 0.6)),
        children: [
          pw.TableRow(children: [h('Date'), h('Type'), h('Mode'), h('Reference / Note'), h('Amount', right: true)]),
          for (final x in p.monthPayments)
            pw.TableRow(children: [
              c(ExpenseReport._ddmmyyyy(x.date), size: 7.8),
              c(x.type, size: 7.8),
              c(x.mode, size: 7.8),
              c([x.reference, x.note].where((s) => s.isNotEmpty).join(' · '), size: 7.8),
              c(ExpensePdf.inr(x.amount), right: true, size: 7.8),
            ]),
          pw.TableRow(decoration: const pw.BoxDecoration(color: PdfColor.fromInt(0xFFF8FAFC)), children: [
            c('TOTAL RECEIVED', bold: true, size: 7.8), c(''), c(''), c(''),
            c(ExpensePdf.inr(p.receivedMonth), right: true, bold: true, size: 7.8),
          ]),
        ],
      ),
    ];
  }

  pw.Widget signBlock() => pw.Padding(
        padding: const pw.EdgeInsets.only(top: 26),
        child: pw.Row(children: [
          for (final s in ['Prepared by', 'Checked by', 'Approved by']) ...[
            pw.Expanded(
              child: pw.Container(
                padding: const pw.EdgeInsets.only(top: 4),
                decoration: const pw.BoxDecoration(border: pw.Border(top: pw.BorderSide(color: PdfColor.fromInt(0xFF94A3B8)))),
                child: pw.Text(s, style: t(8, color: const PdfColor.fromInt(0xFF475569)), textAlign: pw.TextAlign.center),
              ),
            ),
            if (s != 'Approved by') pw.SizedBox(width: 24),
          ],
        ]),
      );

  void personPages(pw.Document doc, _Person p) {
    final sub = 'Name: ${p.name} · Month: ${_month.substring(0, 3)}-${y.toString().substring(2)}${approvedOnly ? ' · Approved claims only' : ''}';
    final topCat = p.cats.isNotEmpty ? p.cats.first : null;
    doc.addPage(pw.MultiPage(
      pageFormat: PdfPageFormat.a4,
      margin: _margin,
      header: (ctx) => ctx.pageNumber == 1 ? pw.SizedBox() : header('Travelling Expenses Statement', sub),
      build: (_) => [
        header('Travelling Expenses Statement', sub),
        tiles([
          tile('Total claimed', ExpensePdf.inr(p.claimed), n: '${p.rows.length} claims'),
          tile('Approved', ExpensePdf.inr(p.approved), color: ExpensePdf.green, bg: const PdfColor.fromInt(0xFFECFDF5)),
          tile('Pending', ExpensePdf.inr(p.pending), color: ExpensePdf.amber, bg: const PdfColor.fromInt(0xFFFFFBEB)),
          tile('Rejected', ExpensePdf.inr(p.rejected), color: ExpensePdf.red, bg: const PdfColor.fromInt(0xFFFEF2F2)),
          tile('With bill', '${p.withBill}', n: '${p.cash} cash / no bill'),
          tile('Biggest category', topCat?.label ?? '—',
              n: topCat == null ? '' : '${ExpensePdf.inr(topCat.value)} · ${(topCat.value / (p.claimed == 0 ? 1 : p.claimed) * 100).round()}%'),
          tile('Days with expenses', '${p.daily.where((v) => v > 0).length}', n: 'of ${p.daily.length}'),
          tile('Average per claim', ExpensePdf.inr(p.rows.isEmpty ? 0 : p.claimed / p.rows.length)),
        ]),
        balanceStrip(p),
        pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          pw.Expanded(
            child: box(
              'By category',
              pw.Row(children: [
                donut(p.cats.map((c) => (label: c.label, value: c.value, color: c.color)).toList()),
                pw.SizedBox(width: 10),
                pw.Expanded(child: legend(p.cats)),
              ]),
            ),
          ),
          pw.SizedBox(width: 9),
          pw.Expanded(
            child: box(
              'Claim status',
              bars([
                (label: 'Approved', value: p.approved, color: const PdfColor.fromInt(0xFF10B981)),
                (label: 'Pending', value: p.pending, color: const PdfColor.fromInt(0xFFF59E0B)),
                (label: 'Rejected', value: p.rejected, color: const PdfColor.fromInt(0xFFEF4444)),
              ], 110),
            ),
          ),
        ]),
        box(
          'Day-wise spend ($_month)',
          bars(
            [for (var i = 0; i < p.daily.length; i++) (label: '${i + 1}', value: p.daily[i], color: const PdfColor.fromInt(0xFF5C6BC0))],
            110,
            fmt: (v) => v >= 1000 ? '${(v / 1000).toStringAsFixed(1).replaceAll('.0', '')}K' : '${v.round()}',
            labelSize: 5.5,
          ),
        ),
        pw.SizedBox(height: 9),
        pw.Text('Expenses (${p.rows.length})', style: t(9.5, bold: true)),
        pw.SizedBox(height: 5),
        if (p.rows.isEmpty)
          pw.Text('No expenses in this month', style: t(8.5, color: ExpensePdf.slate))
        else
          claimsTable(p),
        ...paymentsTable(p),
        signBlock(),
      ],
    ));
  }

  void billPages(pw.Document doc, _Person p, Map<String, pw.ImageProvider?> images) {
    final list = <({Expense e, String url, int k, int n})>[];
    for (final e in p.rows) {
      final b = ExpenseReport.bills(e);
      for (var k = 0; k < b.length; k++) {
        list.add((e: e, url: b[k], k: k, n: b.length));
      }
    }
    for (var i = 0; i < list.length; i += 8) {
      final chunk = list.skip(i).take(8).toList();
      doc.addPage(pw.Page(
        pageFormat: PdfPageFormat.a4,
        margin: _margin,
        build: (_) => pw.Column(children: [
          header('Bills', '${p.name} · $_month $y · ${i + 1}–${i + chunk.length} of ${list.length}'),
          pw.Wrap(spacing: 9, runSpacing: 9, children: [
            for (final x in chunk)
              pw.Container(
                width: 266,
                height: 172,
                padding: const pw.EdgeInsets.all(5),
                decoration: pw.BoxDecoration(border: pw.Border.all(color: ExpensePdf.line), borderRadius: pw.BorderRadius.circular(6)),
                child: pw.Column(children: [
                  pw.Row(children: [
                    pw.Expanded(
                      child: pw.Text(
                        'ID : ${x.e.expenseNumber}${x.n > 1 ? ' (${x.k + 1}/${x.n})' : ''} · ${ExpenseReport._ddmmyyyy(x.e.date)}',
                        style: t(7.5, bold: true),
                      ),
                    ),
                    pw.Text('${x.e.category} · ${ExpensePdf.inr(x.e.amount)}', style: t(7.5, color: const PdfColor.fromInt(0xFF475569))),
                  ]),
                  pw.SizedBox(height: 4),
                  pw.Expanded(
                    child: pw.Container(
                      color: const PdfColor.fromInt(0xFFF8FAFC),
                      alignment: pw.Alignment.center,
                      child: images[x.url] != null
                          ? pw.Image(images[x.url]!, fit: pw.BoxFit.contain)
                          : pw.Text(
                              '${Uri.decodeComponent(x.url.split('/').last.split('?').first)}\n(open in MyTeams to view)',
                              style: t(7.5, color: const PdfColor.fromInt(0xFF3949AB)),
                              textAlign: pw.TextAlign.center,
                            ),
                    ),
                  ),
                ]),
              ),
          ]),
        ]),
      ));
    }
  }

  void teamPage(pw.Document doc, List<_Person> people) {
    final sorted = [...people]..sort((a, b) => b.claimed.compareTo(a.claimed));
    double sum(double Function(_Person) f) => sorted.fold(0.0, (s, p) => s + f(p));
    final catMap = <String, double>{};
    for (final p in sorted) {
      for (final c in p.cats) {
        catMap[c.label] = (catMap[c.label] ?? 0) + c.value;
      }
    }
    final catEntries = catMap.entries.toList()..sort((a, b) => b.value.compareTo(a.value));
    final cats = [
      for (var i = 0; i < catEntries.length; i++)
        (label: catEntries[i].key, value: catEntries[i].value, count: 0, color: ExpenseReport.catColor(catEntries[i].key, i)),
    ];
    final net = sum((p) => p.closing);
    final c = ExpensePdf.cell;
    final h = ExpensePdf.head;
    final claims = sorted.fold(0, (s, p) => s + p.rows.length);
    doc.addPage(pw.MultiPage(
      pageFormat: PdfPageFormat.a4,
      margin: _margin,
      build: (_) => [
        header('Team Expense Report', '${sorted.length} people${approvedOnly ? ' · Approved claims only' : ''}'),
        tiles([
          tile('Total claimed', ExpensePdf.inr(sum((p) => p.claimed)), n: '$claims claims'),
          tile('Approved', ExpensePdf.inr(sum((p) => p.approved)), color: ExpensePdf.green, bg: const PdfColor.fromInt(0xFFECFDF5)),
          tile('Pending', ExpensePdf.inr(sum((p) => p.pending)), color: ExpensePdf.amber, bg: const PdfColor.fromInt(0xFFFFFBEB)),
          tile('Rejected', ExpensePdf.inr(sum((p) => p.rejected)), color: ExpensePdf.red, bg: const PdfColor.fromInt(0xFFFEF2F2)),
          tile('Received from company', ExpensePdf.inr(sum((p) => p.receivedMonth)), n: 'this month'),
          tile('Advance with staff', ExpensePdf.inr(sum((p) => p.closing > 0 ? p.closing : 0)), n: 'at month end', color: ExpensePdf.green, bg: const PdfColor.fromInt(0xFFECFDF5)),
          tile('Company to pay', ExpensePdf.inr(sum((p) => p.closing < 0 ? -p.closing : 0)), n: 'at month end', color: ExpensePdf.red, bg: const PdfColor.fromInt(0xFFFEF2F2)),
          tile('Net balance', ExpenseReport.balanceText(net), color: ExpenseReport.balanceColor(net)),
        ]),
        box(
          'Advance & settlement by person',
          pw.Table(
            border: const pw.TableBorder(horizontalInside: pw.BorderSide(color: ExpensePdf.line, width: 0.6)),
            columnWidths: const {0: pw.FlexColumnWidth(2), 1: pw.FlexColumnWidth(2), 2: pw.FlexColumnWidth(1.2), 3: pw.FlexColumnWidth(1.2), 4: pw.FlexColumnWidth(2)},
            children: [
              pw.TableRow(children: [h('Person'), h('Opening', right: true), h('+ Received', right: true), h('- Claims', right: true), h('Closing balance', right: true)]),
              for (final p in sorted)
                pw.TableRow(children: [
                  c(p.name, bold: true, size: 8),
                  c(ExpenseReport.balanceText(p.opening), right: true, color: ExpenseReport.balanceColor(p.opening), size: 8),
                  c(ExpensePdf.inr(p.receivedMonth), right: true, size: 8),
                  c(ExpensePdf.inr(p.claimsMonth), right: true, size: 8),
                  c(ExpenseReport.balanceText(p.closing), right: true, bold: true, color: ExpenseReport.balanceColor(p.closing), size: 8),
                ]),
            ],
          ),
        ),
        pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          pw.Expanded(
            child: box(
              'By category',
              pw.Row(children: [
                donut(cats.map((x) => (label: x.label, value: x.value, color: x.color)).toList()),
                pw.SizedBox(width: 10),
                pw.Expanded(child: legend(cats, counts: false)),
              ]),
            ),
          ),
          pw.SizedBox(width: 9),
          pw.Expanded(
            child: box(
              'Claimed by person',
              bars([for (final p in sorted) (label: p.name.split(' ').first, value: p.claimed, color: const PdfColor.fromInt(0xFF5C6BC0))], 120),
            ),
          ),
        ]),
        box(
          'Person × category',
          pw.Table(
            border: const pw.TableBorder(horizontalInside: pw.BorderSide(color: ExpensePdf.line, width: 0.6)),
            children: [
              pw.TableRow(children: [
                h('Person'),
                for (final k in catEntries) h(k.key, right: true),
                h('Claimed', right: true), h('Approved', right: true), h('Pending', right: true), h('Claims', right: true),
              ]),
              for (final p in sorted)
                pw.TableRow(children: [
                  c(p.name, bold: true, size: 7.5),
                  for (final k in catEntries)
                    c(() {
                      final v = p.cats.where((x) => x.label == k.key).fold(0.0, (s, x) => s + x.value);
                      return v != 0 ? ExpensePdf.inr(v) : '—';
                    }(), right: true, size: 7.5),
                  c(ExpensePdf.inr(p.claimed), right: true, bold: true, size: 7.5),
                  c(ExpensePdf.inr(p.approved), right: true, size: 7.5),
                  c(ExpensePdf.inr(p.pending), right: true, size: 7.5),
                  c('${p.rows.length}', right: true, size: 7.5),
                ]),
              pw.TableRow(decoration: const pw.BoxDecoration(color: PdfColor.fromInt(0xFFF8FAFC)), children: [
                c('TOTAL', bold: true, size: 7.5),
                for (final k in catEntries) c(ExpensePdf.inr(k.value), right: true, bold: true, size: 7.5),
                c(ExpensePdf.inr(sum((p) => p.claimed)), right: true, bold: true, size: 7.5),
                c(ExpensePdf.inr(sum((p) => p.approved)), right: true, bold: true, size: 7.5),
                c(ExpensePdf.inr(sum((p) => p.pending)), right: true, bold: true, size: 7.5),
                c('$claims', right: true, bold: true, size: 7.5),
              ]),
            ],
          ),
        ),
        pw.SizedBox(height: 8),
        pw.Text("Each person's statement and bills follow.", style: t(8.5, color: ExpensePdf.slate)),
      ],
    ));
  }
}

/// Expenses → Download Report (web ExpenseReportModal): month, person (or all staff), claims, bill photos.
class ExpenseReportSheet extends StatefulWidget {
  final List<Expense> expenses;
  final List<ExpensePayment> payments;
  const ExpenseReportSheet({super.key, required this.expenses, required this.payments});

  static Future<void> show(BuildContext context, List<Expense> expenses, List<ExpensePayment> payments) =>
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.white,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
        builder: (_) => ExpenseReportSheet(expenses: expenses, payments: payments),
      );

  @override
  State<ExpenseReportSheet> createState() => _ExpenseReportSheetState();
}

class _ExpenseReportSheetState extends State<ExpenseReportSheet> {
  static const _all = '__all__';
  late final List<String> _people = ExpenseReport.people(widget.expenses, widget.payments);
  late final List<DateTime> _months;
  late DateTime _month;
  late String _person = _people.length == 1 ? _people.first : _all;
  bool _approvedOnly = false;
  bool _includeBills = true;

  @override
  void initState() {
    super.initState();
    // default = the latest month that has expenses (web)
    final dates = widget.expenses.map((e) => e.date).whereType<DateTime>().toList();
    final latest = dates.isEmpty ? DateTime.now() : dates.reduce((a, b) => a.isAfter(b) ? a : b);
    _month = DateTime(latest.year, latest.month);
    final set = <String, DateTime>{};
    final now = DateTime.now();
    set['${now.year}-${now.month}'] = DateTime(now.year, now.month);
    for (final d in [...dates, ...widget.payments.map((p) => p.date)]) {
      set['${d.year}-${d.month}'] = DateTime(d.year, d.month);
    }
    set['${_month.year}-${_month.month}'] = _month;
    _months = set.values.toList()..sort((a, b) => b.compareTo(a));
  }

  List<String> get _names => _person == _all ? _people : [_person];

  Future<void> _download() async {
    final mon = ExpensePdf.months[_month.month - 1].substring(0, 3).toUpperCase();
    final yy = _month.year.toString().substring(2);
    final fileName = _person == _all ? 'EXPENSE $mon $yy TEAM' : 'EXPENSE $mon $yy ${_person.toUpperCase()}';
    final nav = Navigator.of(context);
    final bytes = await runWithProgress(
      context,
      'Preparing expense report…',
      () => ExpenseReport.build(
        expenses: widget.expenses,
        payments: widget.payments,
        staffNames: _names,
        y: _month.year,
        m: _month.month,
        approvedOnly: _approvedOnly,
        includeBills: _includeBills,
      ),
    );
    if (bytes == null || !mounted) return;
    nav.pop();
    nav.push(MaterialPageRoute(
      builder: (_) => ExpensePdfPreviewScreen(title: 'Expense Report', bytes: bytes, fileName: '$fileName.pdf'),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final info = ExpenseReport.preview(widget.expenses, _names, _month.year, _month.month, _approvedOnly);
    final monthKey = ExpensePdf.ymd(_month).substring(0, 7);
    final hasPayments = widget.payments.any((p) => ExpensePdf.ymd(p.date).startsWith(monthKey));
    final border = OutlineInputBorder(borderRadius: BorderRadius.circular(8));
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(context).viewInsets.bottom + 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Download Expense Report', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 14),
            Row(children: [
              Expanded(
                child: DropdownButtonFormField<DateTime>(
                  borderRadius: BorderRadius.circular(12),
                  dropdownColor: Colors.white,
                  menuMaxHeight: 380,
                  value: _month,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: 'Month', isDense: true, border: border),
                  items: [
                    for (final d in _months)
                      DropdownMenuItem(value: d, child: Text('${ExpensePdf.months[d.month - 1].substring(0, 3)} ${d.year}')),
                  ],
                  onChanged: (v) => setState(() => _month = v ?? _month),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: DropdownButtonFormField<String>(
                  borderRadius: BorderRadius.circular(12),
                  dropdownColor: Colors.white,
                  menuMaxHeight: 380,
                  value: _person,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: 'Person', isDense: true, border: border),
                  items: [
                    if (_people.length > 1) const DropdownMenuItem(value: _all, child: Text('All staff (team report)')),
                    for (final p in _people) DropdownMenuItem(value: p, child: Text(p, overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) => setState(() => _person = v ?? _person),
                ),
              ),
            ]),
            const SizedBox(height: 12),
            const Text('Claims', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Colors.black54)),
            Row(children: [
              for (final o in const [(false, 'All claims'), (true, 'Approved only')])
                Expanded(
                  child: RadioListTile<bool>(
                    value: o.$1,
                    groupValue: _approvedOnly,
                    onChanged: (v) => setState(() => _approvedOnly = v ?? false),
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    activeColor: AppColors.primary,
                    title: Text(o.$2, style: const TextStyle(fontSize: 14)),
                  ),
                ),
            ]),
            CheckboxListTile(
              value: _includeBills,
              onChanged: (v) => setState(() => _includeBills = v ?? true),
              dense: true,
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              activeColor: AppColors.primary,
              title: const Text('Include bill photos (8 per page, labelled with the expense ID)', style: TextStyle(fontSize: 14)),
            ),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: const Color(0xFFF8FAFC),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: Text(
                '${info.count} claim${info.count == 1 ? '' : 's'} · ${info.bills} with bills'
                '${_person == _all && _people.length > 1 ? ' · team summary + one statement per person' : ''}',
                style: const TextStyle(color: Color(0xFF475569)),
              ),
            ),
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton.icon(
                onPressed: info.count == 0 && !hasPayments ? null : _download,
                icon: const Icon(Icons.picture_as_pdf_outlined),
                label: const Text('Download PDF', style: TextStyle(fontWeight: FontWeight.w600)),
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
