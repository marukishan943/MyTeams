import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:intl/intl.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../domain/entities/lead_order.dart';

/// Proforma Invoice / Invoice PDF — same layout and wording as the web portal's bill
/// (admin_portal/src/components/sales/orderDocument.ts), so a bill looks the same from both.
class BillPdfService {
  BillPdfService._();

  static SupabaseClient get _db => Supabase.instance.client;

  /* ───────────── labels (web salesUtils.ts) ───────────── */

  static String docName(String type) =>
      type == 'proforma_invoice' ? 'Proforma Invoice' : (type == 'invoice' ? 'Invoice' : 'Sales Order');

  static String _defaultPrefix(String type) =>
      type == 'proforma_invoice' ? 'PFI-' : (type == 'invoice' ? 'INV-' : 'ORD-');

  /// "PFI-141" (used in messages)
  static String docLabel(LeadOrder o) {
    final n = o.orderNumber;
    if (RegExp(r'^[A-Z]+-', caseSensitive: false).hasMatch(n)) return n;
    return '${o.idPrefix.isNotEmpty ? o.idPrefix : _defaultPrefix(o.type)}$n';
  }

  /// "PFI-003" (the PDF pads the number to 3 digits, like UpTeams)
  static String billNumber(LeadOrder o) {
    final raw = o.orderNumber;
    if (RegExp(r'^[A-Z]+-', caseSensitive: false).hasMatch(raw)) return raw;
    final prefix = o.idPrefix.isNotEmpty ? o.idPrefix : _defaultPrefix(o.type);
    return '$prefix${RegExp(r'^\d+$').hasMatch(raw) ? raw.padLeft(3, '0') : raw}';
  }

  static double _r2(double n) => (n * 100).roundToDouble() / 100;

  /// plain numbers like the web bill: 4860, 874.8, 5734.85
  static String _num(num v) {
    final r = _r2(v.toDouble());
    if (r == r.roundToDouble()) return r.toStringAsFixed(0);
    return r.toStringAsFixed(2).replaceFirst(RegExp(r'0$'), '');
  }

  static final _inr = NumberFormat('#,##,##0.##', 'en_IN');

  /// "PFI-003 - Shree Traders"
  static String fileName(LeadOrder o, BillContact c) {
    final who = (c.company.isNotEmpty ? c.company : c.name)
        .replaceAll(RegExp(r'[\\/:*?"<>|\r\n\t]+'), ' ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
    final cut = who.length > 80 ? who.substring(0, 80) : who;
    return cut.isEmpty ? billNumber(o) : '${billNumber(o)} - $cut';
  }

  /// UpTeams / web share message
  static String shareMessage(LeadOrder o, BillContact c, BillCompany company) {
    final who = c.company.isNotEmpty ? c.company : (c.name.isNotEmpty ? c.name : 'Customer');
    return 'Hello *$who*,\nThanks for your business!\n\n'
        '${docName(o.type)}: *${docLabel(o)}*\n'
        'Total: *₹ ${_inr.format(o.totalAmount)}/-*'
        '\n\nBest Regards,\nTeam ${company.companyName}';
  }

  /* ───────────── amount in words (web billAmountInWords) ───────────── */

  static const _ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
    'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  static const _tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  static String _w2(int n) =>
      n < 20 ? _ones[n] : '${_tens[n ~/ 10]}${n % 10 != 0 ? '-${_ones[n % 10].toLowerCase()}' : ''}';
  static String _w3(int n) => n >= 100 ? '${_ones[n ~/ 100]} Hundred${n % 100 != 0 ? ' ${_w2(n % 100)}' : ''}' : _w2(n);

  static String amountInWords(double amount) {
    final a = amount.abs();
    final rupees = a.floor();
    final paise = ((a - rupees) * 100).round();
    final parts = <String>[];
    final crore = rupees ~/ 10000000;
    final lakh = (rupees % 10000000) ~/ 100000;
    final thousand = (rupees % 100000) ~/ 1000;
    final rest = rupees % 1000;
    if (crore > 0) parts.add('${_w3(crore)} Crore');
    if (lakh > 0) parts.add('${_w2(lakh)} Lakh');
    if (thousand > 0) parts.add('${_w2(thousand)} Thousand');
    if (rest > 0) parts.add(_w3(rest));
    var s = '${parts.isEmpty ? 'Zero' : parts.join(' ')} Rupees';
    if (paise > 0) s += ' and ${_w2(paise)} Paise';
    return '$s Only.';
  }

  /* ───────────── GST state codes ───────────── */

  static const _stateCodes = {
    '01': 'JAMMU AND KASHMIR', '02': 'HIMACHAL PRADESH', '03': 'PUNJAB', '04': 'CHANDIGARH', '05': 'UTTARAKHAND',
    '06': 'HARYANA', '07': 'DELHI', '08': 'RAJASTHAN', '09': 'UTTAR PRADESH', '10': 'BIHAR', '11': 'SIKKIM',
    '12': 'ARUNACHAL PRADESH', '13': 'NAGALAND', '14': 'MANIPUR', '15': 'MIZORAM', '16': 'TRIPURA', '17': 'MEGHALAYA',
    '18': 'ASSAM', '19': 'WEST BENGAL', '20': 'JHARKHAND', '21': 'ODISHA', '22': 'CHHATTISGARH', '23': 'MADHYA PRADESH',
    '24': 'GUJARAT', '26': 'DADRA AND NAGAR HAVELI AND DAMAN AND DIU', '27': 'MAHARASHTRA', '29': 'KARNATAKA', '30': 'GOA',
    '31': 'LAKSHADWEEP', '32': 'KERALA', '33': 'TAMIL NADU', '34': 'PUDUCHERRY', '35': 'ANDAMAN AND NICOBAR ISLANDS',
    '36': 'TELANGANA', '37': 'ANDHRA PRADESH', '38': 'LADAKH',
  };
  static String _norm(String s) => s.toUpperCase().replaceAll('&', 'AND').replaceAll(RegExp(r'[^A-Z]'), '');
  static String _stateCodeFor(String gst, [String state = '']) {
    final g = gst.trim().length >= 2 ? gst.trim().substring(0, 2) : '';
    if (_stateCodes.containsKey(g)) return g;
    final n = _norm(state);
    if (n.isEmpty) return '';
    for (final e in _stateCodes.entries) {
      if (_norm(e.value) == n) return e.key;
    }
    return '';
  }

  /* ───────────── UPI ───────────── */

  static String upiLink(String upiId, double amount) =>
      'upi://pay?pa=${Uri.encodeComponent(upiId.trim()).replaceAll('%40', '@')}${amount > 0 ? '&am=${_num(amount)}' : ''}';

  /// amount still payable (UPI QR / Due row)
  static double billDue(LeadOrder o, double paid) => o.status == OrderStatus.cancelled
      ? 0
      : (_r2(o.totalAmount - (o.type == 'invoice' ? paid : 0))).clamp(0, double.infinity).toDouble();

  /* ───────────── data ───────────── */

  static Future<BillCompany> loadCompany() async {
    final row = await _db.from('company_settings').select('*').limit(1).maybeSingle();
    return BillCompany.fromJson(row ?? const {});
  }

  static Future<BillContact> loadContact(LeadOrder o) async {
    try {
      if (o.customerId.isNotEmpty) {
        final r = await _db.from('customers').select('*').eq('id', o.customerId).maybeSingle();
        if (r != null) return BillContact.fromJson(r);
      }
      if (o.leadId.isNotEmpty) {
        final r = await _db.from('leads').select('*').eq('id', o.leadId).maybeSingle();
        if (r != null) return BillContact.fromJson(r);
      }
    } catch (_) {}
    return BillContact(name: o.referenceName);
  }

  /// paid on an invoice: its payments, else the amount saved on the document (web rule)
  static Future<double> paidFor(LeadOrder o) async {
    if (o.type != 'invoice') return 0;
    if (o.payments.isNotEmpty) return o.paidAmount;
    try {
      final r = await _db.from('lead_orders').select('payment_amount').eq('id', o.id).maybeSingle();
      return (r?['payment_amount'] as num?)?.toDouble() ?? 0;
    } catch (_) {
      return 0;
    }
  }

  static Future<Map<String, String>> _productImageUrls() async {
    final m = <String, String>{};
    try {
      final rows = await _db.from('inventory').select('id,name,image_url,upteams_id');
      for (final p in rows) {
        final url = (p['image_url'] ?? '').toString();
        if (url.isEmpty) continue;
        m[(p['id'] ?? '').toString()] = url;
        final up = (p['upteams_id'] ?? '').toString();
        if (up.isNotEmpty) m[up] = url;
        final name = (p['name'] ?? '').toString();
        if (name.isNotEmpty) m[name] = url;
      }
    } catch (_) {}
    return m;
  }

  /// a picture that cannot be fetched (in 8 s) is left out instead of failing the bill
  static Future<pw.ImageProvider?> _image(String url) async {
    if (url.trim().isEmpty) return null;
    try {
      return await networkImage(url).timeout(const Duration(seconds: 8));
    } catch (_) {
      return null;
    }
  }

  /* ───────────── fonts (₹ needs a font that has it) ───────────── */

  static pw.ThemeData? _theme;
  static bool _rupeeOk = false;

  /// the PDF fonts (Noto Sans, so ₹ prints) for other reports, e.g. the expense ledger / report
  static Future<pw.ThemeData> pdfTheme() => _loadTheme();

  /// false when the fonts could not be downloaded: print "Rs." instead of ₹
  static bool get rupeeOk => _rupeeOk;

  static Future<pw.ThemeData> _loadTheme() async {
    if (_theme != null) return _theme!;
    try {
      final f = await Future.wait([
        PdfGoogleFonts.notoSansRegular(),
        PdfGoogleFonts.notoSansBold(),
        PdfGoogleFonts.notoSansItalic(),
        PdfGoogleFonts.notoSansBoldItalic(),
      ]).timeout(const Duration(seconds: 20));
      _rupeeOk = true;
      return _theme = pw.ThemeData.withFont(base: f[0], bold: f[1], italic: f[2], boldItalic: f[3]);
    } catch (_) {
      // offline and never downloaded: built-in font, ₹ printed as "Rs."
      _rupeeOk = false;
      return pw.ThemeData.base();
    }
  }

  /* ───────────── build ───────────── */

  static Future<BillFile> build(LeadOrder order) async {
    final results = await Future.wait([
      loadCompany(),
      loadContact(order),
      paidFor(order),
      _productImageUrls(),
      _loadTheme(),
    ]);
    final company = results[0] as BillCompany;
    final contact = results[1] as BillContact;
    final paid = results[2] as double;
    final imageUrls = results[3] as Map<String, String>;
    final theme = results[4] as pw.ThemeData;

    final itemImageUrls = [
      for (final it in order.items) imageUrls[it.productId] ?? imageUrls[it.product] ?? '',
    ];
    final pics = await Future.wait([
      _image(company.logoUrl),
      _image(company.signatureUrl),
      ...itemImageUrls.map(_image),
    ]);

    final bytes = await _render(
      order: order,
      contact: contact,
      company: company,
      paid: paid,
      theme: theme,
      logo: pics[0],
      signature: pics[1],
      itemImages: pics.sublist(2),
    );
    final name = fileName(order, contact);
    final dir = await getTemporaryDirectory();
    final file = File('${dir.path}/$name.pdf');
    await file.writeAsBytes(bytes, flush: true);
    return BillFile(order: order, contact: contact, company: company, bytes: bytes, file: file, name: '$name.pdf');
  }

  static Future<Uint8List> _render({
    required LeadOrder order,
    required BillContact contact,
    required BillCompany company,
    required double paid,
    required pw.ThemeData theme,
    pw.ImageProvider? logo,
    pw.ImageProvider? signature,
    required List<pw.ImageProvider?> itemImages,
  }) async {
    final o = order;
    final c = contact;
    String rs(String s) => _rupeeOk ? s : s.replaceAll('₹', 'Rs.');

    final items = o.items;
    double taxable = 0, tax = 0;
    for (final it in items) {
      taxable += it.taxableAmount;
      tax += it.taxAmount;
    }
    taxable = items.isNotEmpty ? _r2(taxable) : o.taxableAmount;
    tax = items.isNotEmpty ? _r2(tax) : o.totalTax;
    final paidAmt = o.type == 'invoice' ? paid : 0.0;
    final total = o.totalAmount;
    final due = billDue(o, paidAmt);
    final cancelled = o.status == OrderStatus.cancelled;

    final ownCode = _stateCodeFor(company.gstin);
    final posCode = _stateCodeFor(c.gst, c.state);
    final interState = ownCode.isNotEmpty && posCode.isNotEmpty && ownCode != posCode;

    const base = 8.25; // the web bill's 11px on a 794px-wide page
    const grey = PdfColor.fromInt(0xFFD5D5D5);
    const dotted = PdfColor.fromInt(0xFFC9C9C9);
    const ink = PdfColor.fromInt(0xFF222222);
    pw.TextStyle st({double size = base, bool bold = false, bool italic = false, PdfColor color = ink}) => pw.TextStyle(
          fontSize: size,
          color: color,
          lineSpacing: 1.6,
          fontWeight: bold ? pw.FontWeight.bold : pw.FontWeight.normal,
          fontStyle: italic ? pw.FontStyle.italic : pw.FontStyle.normal,
        );
    pw.Widget t(String s, {bool bold = false, double size = base, PdfColor color = ink, pw.TextAlign? align}) =>
        pw.Text(s, style: st(bold: bold, size: size, color: color), textAlign: align);
    pw.Widget labelValue(String label, String value) => pw.RichText(
          text: pw.TextSpan(style: st(), children: [
            pw.TextSpan(text: label),
            pw.TextSpan(text: value, style: st(bold: true)),
          ]),
        );

    final companyName = company.companyName.isNotEmpty ? company.companyName : company.brandName;

    // ── header ──
    final header = pw.Container(
      decoration: pw.BoxDecoration(border: pw.Border.all(color: grey, width: 0.75)),
      padding: const pw.EdgeInsets.all(7.5),
      child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
        if (logo != null)
          pw.Container(
            width: 69,
            padding: const pw.EdgeInsets.only(right: 6),
            child: pw.Image(logo, width: 63, height: 63, fit: pw.BoxFit.contain),
          ),
        pw.Expanded(
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            t(companyName, bold: true),
            if (company.gstin.isNotEmpty || company.pan.isNotEmpty)
              pw.RichText(
                text: pw.TextSpan(style: st(), children: [
                  if (company.gstin.isNotEmpty) ...[
                    pw.TextSpan(text: 'GSTIN ', style: st(bold: true)),
                    pw.TextSpan(text: company.gstin),
                  ],
                  if (company.gstin.isNotEmpty && company.pan.isNotEmpty) const pw.TextSpan(text: '   '),
                  if (company.pan.isNotEmpty) ...[
                    pw.TextSpan(text: 'PAN ', style: st(bold: true)),
                    pw.TextSpan(text: company.pan),
                  ],
                ]),
              ),
            if (company.billingAddress.isNotEmpty) t(company.billingAddress),
            if (company.phone.isNotEmpty || company.email.isNotEmpty)
              t([
                if (company.phone.isNotEmpty) 'Phone: ${company.phone}',
                if (company.email.isNotEmpty) 'Email: ${company.email}',
              ].join('    ')),
            if (company.website.isNotEmpty) t('Website: ${company.website}'),
          ]),
        ),
        pw.SizedBox(
          width: 128,
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
            t(docName(o.type).toUpperCase(), size: 8.6),
            t('# ${billNumber(o)}', bold: true),
            if (cancelled) t('CANCELLED', bold: true, color: const PdfColor.fromInt(0xFFC62828)),
          ]),
        ),
      ]),
    );

    // ── bill to ──
    final cityLine = [c.city, c.state, c.country].map((x) => x.trim()).where((x) => x.isNotEmpty).join(', ');
    final cityFull = cityLine.isNotEmpty ? '$cityLine${c.pincode.isNotEmpty ? ' - ${c.pincode}' : ''}.' : c.pincode;
    final street = c.streetArea.isNotEmpty ? c.streetArea : (cityLine.isEmpty ? c.address : '');
    final billTo = pw.Container(
      decoration: const pw.BoxDecoration(
        border: pw.Border(
          left: pw.BorderSide(color: grey, width: 0.75),
          right: pw.BorderSide(color: grey, width: 0.75),
          bottom: pw.BorderSide(color: grey, width: 0.75),
        ),
      ),
      padding: const pw.EdgeInsets.fromLTRB(7.5, 7.5, 7.5, 9),
      child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
        pw.Expanded(
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            t('Bill To'),
            t(c.company.isNotEmpty ? c.company : c.name, bold: true),
            if (c.gst.isNotEmpty) t('GSTIN: ${c.gst}', bold: true),
            if (street.isNotEmpty) t('$street${cityFull.isNotEmpty ? ',' : ''}'),
            if (cityFull.isNotEmpty) t(cityFull),
            if (c.phone.isNotEmpty) t('Phone: ${c.phone}'),
            if (posCode.isNotEmpty)
              pw.Padding(
                padding: const pw.EdgeInsets.only(top: 9),
                child: pw.RichText(
                  text: pw.TextSpan(style: st(), children: [
                    pw.TextSpan(text: 'Place of Supply: ', style: st(bold: true)),
                    pw.TextSpan(text: '$posCode - ${_stateCodes[posCode]}'),
                  ]),
                ),
              ),
          ]),
        ),
        pw.SizedBox(
          width: 150,
          child: pw.Align(alignment: pw.Alignment.topRight, child: labelValue('Date: ', _billDate(o.date))),
        ),
      ]),
    );

    // ── items ──
    const cellPad = pw.EdgeInsets.symmetric(horizontal: 4.5, vertical: 5.25);
    pw.Widget hcell(String s, {pw.TextAlign align = pw.TextAlign.left}) =>
        pw.Padding(padding: const pw.EdgeInsets.symmetric(horizontal: 4.5, vertical: 4.5), child: t(rs(s), bold: true, align: align));
    pw.Widget cell(pw.Widget w) => pw.Padding(padding: cellPad, child: w);
    final rowBorder = pw.BoxDecoration(
      border: pw.Border(bottom: pw.BorderSide(color: dotted, width: 0.75, style: pw.BorderStyle.dotted)),
    );

    final rows = <pw.TableRow>[
      pw.TableRow(
        decoration: const pw.BoxDecoration(
          border: pw.Border(bottom: pw.BorderSide(color: PdfColor.fromInt(0xFFBBBBBB), width: 0.75)),
        ),
        children: [
          hcell('#'),
          hcell('Product'),
          hcell('HSN/SAC', align: pw.TextAlign.center),
          hcell('Rate (₹)', align: pw.TextAlign.right),
          hcell('Quantity', align: pw.TextAlign.right),
          hcell('Taxable', align: pw.TextAlign.right),
          hcell('Tax', align: pw.TextAlign.right),
          hcell('Amount (₹)', align: pw.TextAlign.right),
        ],
      ),
    ];
    for (var i = 0; i < items.length; i++) {
      final it = items[i];
      final img = i < itemImages.length ? itemImages[i] : null;
      rows.add(pw.TableRow(
        decoration: rowBorder,
        verticalAlignment: pw.TableCellVerticalAlignment.top,
        children: [
          cell(t('${i + 1}')),
          cell(pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            t(it.product, bold: true),
            if (it.discount > 0)
              t(rs('Discount: ${it.isPercentageDiscount ? '${_num(it.discount)}%' : '₹${_num(it.discount)}/unit'}'),
                  size: 7.5, color: const PdfColor.fromInt(0xFF555555)),
            if (img != null || it.description.isNotEmpty)
              pw.Padding(
                padding: const pw.EdgeInsets.only(top: 4.5),
                child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.center, children: [
                  if (img != null) pw.Image(img, width: 25.5, height: 25.5, fit: pw.BoxFit.contain),
                  if (img != null && it.description.isNotEmpty) pw.SizedBox(width: 6),
                  if (it.description.isNotEmpty)
                    pw.Expanded(child: t(it.description, size: 7.9, color: const PdfColor.fromInt(0xFF333333))),
                ]),
              ),
          ])),
          cell(t(it.hsn, align: pw.TextAlign.center)),
          cell(t(_num(it.rate), bold: true, align: pw.TextAlign.right)),
          cell(t('${_num(it.quantity)}${it.unit.isNotEmpty ? ' ${it.unit}' : ''}', align: pw.TextAlign.right)),
          cell(t(_num(it.taxableAmount), align: pw.TextAlign.right)),
          cell(t('${_num(it.taxAmount)} (${_num(it.taxPercent)}%)', align: pw.TextAlign.right)),
          cell(t(_num(it.total), align: pw.TextAlign.right)),
        ],
      ));
    }
    if (items.isEmpty) {
      rows.add(pw.TableRow(children: [
        cell(t('')),
        cell(t('No items')),
        for (var k = 0; k < 6; k++) cell(t('')),
      ]));
    }
    final itemsTable = pw.Table(
      columnWidths: const {
        0: pw.FixedColumnWidth(16.5),
        1: pw.FlexColumnWidth(3.2),
        2: pw.IntrinsicColumnWidth(),
        3: pw.IntrinsicColumnWidth(),
        4: pw.IntrinsicColumnWidth(),
        5: pw.IntrinsicColumnWidth(),
        6: pw.IntrinsicColumnWidth(),
        7: pw.IntrinsicColumnWidth(),
      },
      children: rows,
    );

    // ── totals ──
    pw.Widget totRow(String label, String value, {bool bold = false}) => pw.Container(
          decoration: rowBorder,
          padding: const pw.EdgeInsets.symmetric(horizontal: 4.5, vertical: 4.5),
          child: pw.Row(children: [
            pw.Expanded(child: t(label, bold: bold, align: pw.TextAlign.right)),
            pw.SizedBox(width: 82, child: t(value, bold: bold, align: pw.TextAlign.right)),
          ]),
        );
    final totals = pw.Column(children: [
      totRow('Taxable', _num(taxable), bold: true),
      if (interState)
        totRow('IGST', _num(tax))
      else ...[
        totRow('SGST', _num(tax / 2)),
        totRow('CGST', _num(tax - _r2(tax / 2))),
      ],
      if (o.totalDiscount != 0) totRow('Discount', '-${_num(o.totalDiscount)}'),
      if (o.roundOffAmount != 0) totRow('Round Off', _num(o.roundOffAmount)),
      totRow('Total', _num(total), bold: true),
      if (paidAmt > 0) totRow('Paid', _num(paidAmt), bold: true),
      if (!cancelled && due > 0.009) totRow('Due', _num(due), bold: true),
    ]);
    final words = pw.Padding(
      padding: const pw.EdgeInsets.only(top: 4.5),
      child: pw.Align(
        alignment: pw.Alignment.centerRight,
        child: pw.Text('Total amount (in words): ${amountInWords(total)}', style: st(italic: true)),
      ),
    );

    // ── footer: UPI · bank · signatory ──
    final upiAmount = billDue(o, paidAmt);
    final showUpi = company.upiId.trim().isNotEmpty && upiAmount > 0;
    final hasBank = [company.bankName, company.bankAccountNo, company.bankIfsc, company.bankBranch].any((x) => x.isNotEmpty);
    final footer = pw.Padding(
      padding: const pw.EdgeInsets.only(top: 9),
      child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
        if (showUpi)
          pw.SizedBox(
            width: 84,
            child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
              t('Pay using UPI:', bold: true),
              pw.SizedBox(height: 1.5),
              pw.BarcodeWidget(
                barcode: pw.Barcode.qrCode(errorCorrectLevel: pw.BarcodeQRCorrectionLevel.medium),
                data: upiLink(company.upiId, upiAmount),
                width: 63,
                height: 63,
                drawText: false,
              ),
            ]),
          ),
        pw.Expanded(
          child: pw.Padding(
            padding: const pw.EdgeInsets.symmetric(horizontal: 3),
            child: hasBank
                ? pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
                    t('Bank Details:', bold: true),
                    if (company.bankName.isNotEmpty) labelValue('Bank: ', company.bankName),
                    if (company.bankAccountNo.isNotEmpty) labelValue('Account #: ', company.bankAccountNo),
                    if (company.bankIfsc.isNotEmpty) labelValue('IFSC Code: ', company.bankIfsc),
                    if (company.bankBranch.isNotEmpty) labelValue('Branch: ', company.bankBranch),
                  ])
                : pw.SizedBox(),
          ),
        ),
        pw.SizedBox(
          width: 195,
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
            t('For $companyName', size: 7.5, align: pw.TextAlign.right),
            if (signature != null)
              pw.Padding(
                padding: const pw.EdgeInsets.symmetric(vertical: 4),
                child: pw.Image(signature, width: 120, height: 52, fit: pw.BoxFit.contain),
              )
            else
              pw.SizedBox(height: 43.5),
            t('Authorized Signatory', size: 7.5),
          ]),
        ),
      ]),
    );

    final notes = (o.customFields['doc_notes'] ?? company.invoiceNotes).toString().trim();
    final terms = (o.customFields['doc_terms'] ?? company.terms).toString().trim();
    pw.Widget section(String title, String body, {double size = base}) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.SizedBox(height: 16.5),
            t(title, bold: true, size: 9.75),
            pw.SizedBox(height: 3),
            t(body, size: size),
          ],
        );

    final doc = pw.Document(
      theme: theme,
      title: '${docName(o.type)} ${billNumber(o)}',
      author: companyName,
    );
    doc.addPage(
      pw.MultiPage(
        pageFormat: PdfPageFormat.a4,
        margin: const pw.EdgeInsets.fromLTRB(18, 16.5, 18, 21),
        build: (_) => [
          header,
          billTo,
          pw.SizedBox(height: 12),
          itemsTable,
          totals,
          words,
          footer,
          if (notes.isNotEmpty) section('Notes:', notes),
          if (terms.isNotEmpty) section('Terms and Conditions:', terms, size: 7.5),
        ],
      ),
    );
    return doc.save();
  }

  static const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /// "21 Jul 2026"
  static String _billDate(DateTime d) => '${d.day} ${_months[d.month - 1]} ${d.year}';

  /* ───────────── link (web copyBillLink / uploadBillPdf) ───────────── */

  /// Stores the PDF in crm-files/bills/(order id)/… and returns a public link that downloads it.
  static Future<String> uploadAndLink(BillFile bill) async {
    final path = 'bills/${bill.order.id}/${bill.name.replaceAll(RegExp(r'[^\w.-]+'), '_')}';
    await _db.storage.from('crm-files').uploadBinary(
          path,
          bill.bytes,
          fileOptions: const FileOptions(upsert: true, contentType: 'application/pdf', cacheControl: '60'),
        );
    final url = _db.storage.from('crm-files').getPublicUrl(path);
    // "?download=" makes the link save the file (Content-Disposition: attachment), like the web link
    return '$url?download=${Uri.encodeComponent(bill.name)}';
  }
}

class BillFile {
  final LeadOrder order;
  final BillContact contact;
  final BillCompany company;
  final Uint8List bytes;
  final File file;
  final String name;
  const BillFile({
    required this.order,
    required this.contact,
    required this.company,
    required this.bytes,
    required this.file,
    required this.name,
  });

  String get label => '${BillPdfService.docName(order.type)} ${BillPdfService.docLabel(order)}';
  String get message => BillPdfService.shareMessage(order, contact, company);
}

/// the customer / lead a bill is for (web SalesContact)
class BillContact {
  final String name, company, phone, email, gst, address, state, streetArea, city, pincode, country;
  const BillContact({
    this.name = '',
    this.company = '',
    this.phone = '',
    this.email = '',
    this.gst = '',
    this.address = '',
    this.state = '',
    this.streetArea = '',
    this.city = '',
    this.pincode = '',
    this.country = '',
  });

  factory BillContact.fromJson(Map<String, dynamic> j) {
    // the web bill is HTML: spaces and line breaks inside these values show as one space
    String s(String k) => (j[k] ?? '').toString().replaceAll(RegExp(r'\s+'), ' ').trim();
    return BillContact(
      name: s('name'),
      company: s('company'),
      phone: s('phone'),
      email: s('email'),
      gst: s('gst'),
      address: s('address'),
      state: s('state'),
      streetArea: [s('street').isNotEmpty ? s('street') : s('address'), s('area')].where((x) => x.isNotEmpty).join(', '),
      city: s('city'),
      pincode: s('pincode'),
      country: s('country'),
    );
  }
}

/// Settings → Company Profile / Sales (company_settings)
class BillCompany {
  final String companyName, brandName, logoUrl, signatureUrl, gstin, pan, billingAddress, phone, email, website;
  final String bankName, bankBranch, bankAccountNo, bankIfsc, upiId, invoiceNotes, terms;
  const BillCompany({
    this.companyName = '',
    this.brandName = '',
    this.logoUrl = '',
    this.signatureUrl = '',
    this.gstin = '',
    this.pan = '',
    this.billingAddress = '',
    this.phone = '',
    this.email = '',
    this.website = '',
    this.bankName = '',
    this.bankBranch = '',
    this.bankAccountNo = '',
    this.bankIfsc = '',
    this.upiId = '',
    this.invoiceNotes = '',
    this.terms = '',
  });

  factory BillCompany.fromJson(Map<String, dynamic> j) {
    // the web bill is HTML: spaces and line breaks inside these values show as one space
    String s(String k) => (j[k] ?? '').toString().replaceAll(RegExp(r'\s+'), ' ').trim();
    return BillCompany(
      companyName: s('company_name'),
      brandName: s('brand_name'),
      logoUrl: s('logo_url'),
      signatureUrl: s('signature_url'),
      gstin: s('gstin'),
      pan: s('pan'),
      billingAddress: s('billing_address'),
      phone: s('phone'),
      email: s('email'),
      website: s('website'),
      bankName: s('bank_name'),
      bankBranch: s('bank_branch'),
      bankAccountNo: s('bank_account_no'),
      bankIfsc: s('bank_ifsc'),
      upiId: s('upi_id'),
      invoiceNotes: (j['invoice_notes'] ?? '').toString(),
      terms: (j['terms'] ?? '').toString(),
    );
  }
}
