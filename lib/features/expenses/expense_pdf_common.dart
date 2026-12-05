import '../../widgets/app_snack.dart';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import '../../theme/app_colors.dart';
import '../crm/data/services/bill_pdf_service.dart';

/// Shared parts of the expense PDFs (ledger and monthly report): fonts, company header, money, preview.
class ExpensePdf {
  ExpensePdf._();

  static const navy = PdfColor.fromInt(0xFF1A237E);
  static const slate = PdfColor.fromInt(0xFF64748B);
  static const ink = PdfColor.fromInt(0xFF0F172A);
  static const line = PdfColor.fromInt(0xFFE2E8F0);
  static const green = PdfColor.fromInt(0xFF047857);
  static const red = PdfColor.fromInt(0xFFB91C1C);
  static const amber = PdfColor.fromInt(0xFFB45309);

  static const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  /// ₹ when the Noto font loaded, else "Rs." (the built-in PDF font has no ₹)
  static String get rupee => BillPdfService.rupeeOk ? '₹' : 'Rs.';

  /// web inr(): ₹12,345 (rounded, Indian grouping)
  static String inr(num v) => '$rupee${NumberFormat('#,##,##0', 'en_IN').format(v.round())}';

  /// web money(): 12,345.00 without sign, '' for 0
  static String money(num v) => v == 0 ? '' : NumberFormat('#,##,##0.00', 'en_IN').format(v.abs());

  static String ymd(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  /// company name + logo for the report header (web companyInfo)
  static Future<({String name, pw.ImageProvider? logo})> company() async {
    try {
      final c = await BillPdfService.loadCompany();
      pw.ImageProvider? logo;
      if (c.logoUrl.isNotEmpty) {
        try {
          logo = await networkImage(c.logoUrl).timeout(const Duration(seconds: 10));
        } catch (_) {}
      }
      return (name: c.companyName.isNotEmpty ? c.companyName : c.brandName, logo: logo);
    } catch (_) {
      return (name: '', logo: null);
    }
  }

  static Future<pw.ThemeData> theme() => BillPdfService.pdfTheme();

  static pw.TextStyle t(double size, {PdfColor color = ink, bool bold = false}) =>
      pw.TextStyle(fontSize: size, color: color, fontWeight: bold ? pw.FontWeight.bold : pw.FontWeight.normal);

  /// a table cell
  static pw.Widget cell(String text,
          {bool right = false, bool bold = false, PdfColor color = ink, double size = 8.5, PdfColor? bg, String sub = ''}) =>
      pw.Container(
        color: bg,
        padding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 3.5),
        alignment: right ? pw.Alignment.topRight : pw.Alignment.topLeft,
        child: sub.isEmpty
            ? pw.Text(text, style: t(size, color: color, bold: bold), textAlign: right ? pw.TextAlign.right : pw.TextAlign.left)
            : pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
                pw.Text(text, style: t(size, color: color, bold: bold)),
                pw.Text(sub, style: t(size - 1, color: slate)),
              ]),
      );

  /// a header cell (navy band, white text)
  static pw.Widget head(String text, {bool right = false}) => pw.Container(
        color: navy,
        padding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 5),
        alignment: right ? pw.Alignment.centerRight : pw.Alignment.centerLeft,
        child: pw.Text(text, style: t(8.5, color: PdfColors.white, bold: true)),
      );

  /// writes the PDF to a temp file (for sharing)
  static Future<File> save(Uint8List bytes, String fileName) async {
    final dir = await getTemporaryDirectory();
    final safe = fileName.replaceAll(RegExp(r'[\\/:*?"<>|]'), ' ');
    final f = File('${dir.path}/$safe');
    await f.writeAsBytes(bytes, flush: true);
    return f;
  }
}

/// Shows a finished PDF with Print / Share (WhatsApp etc.) — like the invoice PDF screen.
class ExpensePdfPreviewScreen extends StatelessWidget {
  final String title;
  final Uint8List bytes;
  /// with .pdf
  final String fileName;
  const ExpensePdfPreviewScreen({super.key, required this.title, required this.bytes, required this.fileName});

  Future<void> _share(BuildContext context) async {
    try {
      final f = await ExpensePdf.save(bytes, fileName);
      await SharePlus.instance.share(ShareParams(files: [XFile(f.path, mimeType: 'application/pdf')], subject: title));
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(content: Text('Could not share the PDF: $e')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: AppColors.primary,
        foregroundColor: Colors.white,
        title: Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
        actions: [
          IconButton(tooltip: 'Share PDF', icon: const Icon(Icons.share_outlined), onPressed: () => _share(context)),
        ],
      ),
      body: Theme(
        data: Theme.of(context).copyWith(primaryColor: AppColors.primary),
        child: PdfPreview(
          build: (_) async => bytes,
          pdfFileName: fileName,
          canChangePageFormat: false,
          canChangeOrientation: false,
          canDebug: false,
          allowSharing: false,
          allowPrinting: true,
        ),
      ),
    );
  }
}

/// "Preparing…" dialog while [work] runs; returns its result, or null (and a message) when it fails.
Future<T?> runWithProgress<T>(BuildContext context, String label, Future<T> Function() work) async {
  showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => PopScope(
      canPop: false,
      child: AlertDialog(
        content: Row(children: [
          const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.5, color: AppColors.primary)),
          const SizedBox(width: 18),
          Expanded(child: Text(label)),
        ]),
      ),
    ),
  );
  try {
    final r = await work();
    if (context.mounted) Navigator.of(context, rootNavigator: true).pop();
    return r;
  } catch (e) {
    if (context.mounted) {
      Navigator.of(context, rootNavigator: true).pop();
      ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(
        content: Text(e.toString().replaceFirst('Exception: ', '')),
        backgroundColor: Colors.red,
        behavior: SnackBarBehavior.floating,
      ));
    }
    return null;
  }
}
