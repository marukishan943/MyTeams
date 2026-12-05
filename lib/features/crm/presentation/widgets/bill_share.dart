import '../../../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import '../../data/services/bill_pdf_service.dart';
import '../../domain/entities/lead_order.dart';

const Color _kBlue = Color(0xFF3949AB);

/// Proforma Invoice / Invoice: View PDF · Share PDF on WhatsApp · Copy link · Email
/// (the web bill's Download / Share / Email, in the phone's own way).
class BillShare {
  BillShare._();

  /// Share menu of a bill (the app bar's share button).
  static Future<void> openMenu(BuildContext context, LeadOrder order) async {
    final label = '${BillPdfService.docName(order.type)} ${BillPdfService.docLabel(order)}';
    final choice = await showModalBottomSheet<String>(
      context: context,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(label, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
              const SizedBox(height: 10),
              ListTile(
                leading: const Icon(Icons.picture_as_pdf_outlined, color: _kBlue),
                title: const Text('View / Download PDF'),
                onTap: () => Navigator.pop(ctx, 'view'),
              ),
              ListTile(
                leading: const Icon(Icons.chat_outlined, color: Color(0xFF059669)),
                title: const Text('Share PDF on WhatsApp'),
                onTap: () => Navigator.pop(ctx, 'whatsapp'),
              ),
              ListTile(
                leading: const Icon(Icons.link, color: _kBlue),
                title: const Text('Copy link'),
                subtitle: const Text('Anyone with the link can download the PDF'),
                onTap: () => Navigator.pop(ctx, 'link'),
              ),
              ListTile(
                leading: const Icon(Icons.mail_outline, color: _kBlue),
                title: const Text('Email'),
                onTap: () => Navigator.pop(ctx, 'email'),
              ),
            ],
          ),
        ),
      ),
    );
    if (choice == null || !context.mounted) return;
    final bill = await _make(context, order);
    if (bill == null || !context.mounted) return;
    switch (choice) {
      case 'view':
        await Navigator.push(context, MaterialPageRoute(builder: (_) => BillPreviewScreen(bill: bill)));
      case 'whatsapp':
        await shareOnWhatsApp(context, bill);
      case 'link':
        await copyLink(context, bill);
      case 'email':
        await email(context, bill);
    }
  }

  /// creates the PDF with a "Preparing…" dialog; null (and a message) when it fails
  static Future<BillFile?> _make(BuildContext context, LeadOrder order) async {
    final label = '${BillPdfService.docName(order.type)} ${BillPdfService.docLabel(order)}';
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => PopScope(
        canPop: false,
        child: AlertDialog(
          content: Row(children: [
            const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.5, color: _kBlue)),
            const SizedBox(width: 18),
            Expanded(child: Text('Preparing $label PDF…')),
          ]),
        ),
      ),
    );
    BillFile? bill;
    String? error;
    try {
      bill = await BillPdfService.build(order);
    } catch (e) {
      error = e.toString();
    }
    if (context.mounted) Navigator.of(context, rootNavigator: true).pop();
    if (error != null && context.mounted) _toast(context, 'Could not create the PDF: $error', error: true);
    return bill;
  }

  /// Share sheet with the PDF attached and the message filled in → pick WhatsApp → the person → Send.
  static Future<void> shareOnWhatsApp(BuildContext context, BillFile bill) async {
    try {
      await SharePlus.instance.share(ShareParams(
        files: [XFile(bill.file.path, mimeType: 'application/pdf', name: bill.name)],
        text: bill.message,
        subject: bill.label,
        title: bill.label,
      ));
    } catch (e) {
      if (context.mounted) _toast(context, 'Could not share: $e', error: true);
    }
  }

  /// Email: the PDF attached, the message without WhatsApp's *bold* marks.
  static Future<void> email(BuildContext context, BillFile bill) async {
    try {
      await SharePlus.instance.share(ShareParams(
        files: [XFile(bill.file.path, mimeType: 'application/pdf', name: bill.name)],
        text: bill.message.replaceAll('*', ''),
        subject: '${bill.label} - ${bill.company.companyName}',
        title: bill.label,
      ));
    } catch (e) {
      if (context.mounted) _toast(context, 'Could not share: $e', error: true);
    }
  }

  /// Uploads the PDF to the company's files and copies a link that downloads it (same link as the web).
  static Future<void> copyLink(BuildContext context, BillFile bill) async {
    _toast(context, 'Creating link for ${bill.label}…');
    try {
      final url = await BillPdfService.uploadAndLink(bill);
      await Clipboard.setData(ClipboardData(text: url));
      if (context.mounted) _toast(context, 'Link copied. Anyone with the link can download the ${bill.label} PDF.');
    } catch (e) {
      if (context.mounted) _toast(context, 'Could not create the link: $e', error: true);
    }
  }

  static void _toast(BuildContext context, String msg, {bool error = false}) {
    final m = ScaffoldMessenger.of(context);
    m.hideCurrentSnackBar();
    m.showSnackBar(AppSnack.bar(
      content: Text(msg),
      backgroundColor: error ? Colors.red : const Color(0xFF2E7D32),
      behavior: SnackBarBehavior.floating,
    ));
  }
}

/// The bill as it will be sent; the print button also offers "Save as PDF" (download).
class BillPreviewScreen extends StatelessWidget {
  final BillFile bill;
  const BillPreviewScreen({super.key, required this.bill});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: _kBlue,
        foregroundColor: Colors.white,
        title: Text(BillPdfService.billNumber(bill.order),
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600)),
        actions: [
          IconButton(
            tooltip: 'Share PDF on WhatsApp',
            icon: const Icon(Icons.chat_outlined),
            onPressed: () => BillShare.shareOnWhatsApp(context, bill),
          ),
          IconButton(
            tooltip: 'Copy link',
            icon: const Icon(Icons.link),
            onPressed: () => BillShare.copyLink(context, bill),
          ),
        ],
      ),
      // the preview's print bar takes the theme's primary colour: keep it the app blue
      body: Theme(
        data: Theme.of(context).copyWith(primaryColor: _kBlue),
        child: PdfPreview(
          build: (_) async => bill.bytes,
          pdfFileName: bill.name,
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
