import '../../../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../data/services/message_templates.dart';
import '../../domain/utils/whatsapp_template_helper.dart';

const Color _kBlue = Color(0xFF3949AB);

/// Web SendMessageModal: pick one of the company's templates (Settings → Templates), check / edit the
/// message, then open WhatsApp (or the mail app) with it. Returns true when the message was opened.
class SendMessageSheet extends StatefulWidget {
  /// whatsapp | email
  final String channel;

  /// Leads | Customers | Invoices | Proforma Invoices
  final String module;
  final MessageTarget target;

  /// pre-selects the template with this name, if the company has one
  final String? preferTemplate;

  /// used as that template when the company has none with the preferred name
  final String? fallbackContent;

  const SendMessageSheet({
    super.key,
    required this.channel,
    required this.module,
    required this.target,
    this.preferTemplate,
    this.fallbackContent,
  });

  static Future<bool> show(
    BuildContext context, {
    required String channel,
    required String module,
    required MessageTarget target,
    String? preferTemplate,
    String? fallbackContent,
  }) async {
    final r = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => SendMessageSheet(
        channel: channel,
        module: module,
        target: target,
        preferTemplate: preferTemplate,
        fallbackContent: fallbackContent,
      ),
    );
    return r == true;
  }

  @override
  State<SendMessageSheet> createState() => _SendMessageSheetState();
}

class _SendMessageSheetState extends State<SendMessageSheet> {
  final _body = TextEditingController();
  final _subject = TextEditingController();
  List<MessageTemplate> _templates = [];
  String _templateId = '';
  String _brand = '';
  bool _loading = true;

  bool get _wa => widget.channel == 'whatsapp';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _body.dispose();
    _subject.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final results = await Future.wait([
      MessageTemplates.forModule(widget.module, channel: widget.channel),
      MessageTemplates.brandName(),
    ]);
    var list = List<MessageTemplate>.from(results[0] as List<MessageTemplate>);
    _brand = results[1] as String;
    final want = widget.preferTemplate?.trim().toLowerCase();
    MessageTemplate? wanted;
    if (want != null) {
      for (final t in list) {
        if (t.name.trim().toLowerCase() == want) wanted = t;
      }
    }
    if (want != null && wanted == null && widget.fallbackContent != null) {
      // the company has no template of that name yet: offer the built-in one
      wanted = MessageTemplate(
        id: '__fallback',
        name: widget.preferTemplate!,
        module: widget.module,
        channel: widget.channel,
        content: widget.fallbackContent!,
      );
      list = [wanted, ...list];
    }
    MessageTemplate? def = wanted;
    if (def == null) {
      for (final t in list) {
        if (t.isDefault) {
          def = t;
          break;
        }
      }
    }
    def ??= list.isNotEmpty ? list.first : null;
    if (!mounted) return;
    setState(() {
      _templates = list;
      _loading = false;
    });
    _apply(def?.id ?? '');
  }

  void _apply(String id) {
    MessageTemplate? t;
    for (final x in _templates) {
      if (x.id == id) t = x;
    }
    final vars = MessageTemplates.variables(widget.target, _brand);
    setState(() {
      _templateId = id;
      _body.text = t != null
          ? MessageTemplates.htmlToText(MessageTemplates.format(t.content, vars))
          : 'Dear ${widget.target.name},';
      _subject.text = t != null && t.subject.isNotEmpty
          ? MessageTemplates.format(t.subject, vars)
          : 'Regarding ${widget.target.company.isNotEmpty ? widget.target.company : widget.target.name}';
    });
  }

  Future<void> _send() async {
    final messenger = ScaffoldMessenger.of(context);
    void warn(String m) =>
        messenger.showSnackBar(AppSnack.bar(content: Text(m), backgroundColor: Colors.red, behavior: SnackBarBehavior.floating));
    if (_wa) {
      if (widget.target.phone.trim().isEmpty) return warn('No phone number available for WhatsApp.');
      final ok = await WhatsAppTemplateHelper.openWhatsApp(phone: widget.target.phone, message: _body.text);
      if (!ok) return warn('Could not open WhatsApp.');
    } else {
      if (widget.target.email.trim().isEmpty) return warn('No email address available for this contact.');
      final uri = Uri(
        scheme: 'mailto',
        path: widget.target.email.trim(),
        query: 'subject=${Uri.encodeComponent(_subject.text)}&body=${Uri.encodeComponent(_body.text)}',
      );
      final ok = await launchUrl(uri, mode: LaunchMode.externalApplication).catchError((_) => false);
      if (!ok) return warn('Could not open the mail app.');
    }
    if (mounted) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    final inputBorder = OutlineInputBorder(borderRadius: BorderRadius.circular(8));
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(context).viewInsets.bottom + 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(_wa ? 'Select WhatsApp Template' : 'Send Email',
                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(
              [widget.target.company.isNotEmpty ? widget.target.company : widget.target.name, _wa ? widget.target.phone : widget.target.email]
                  .where((s) => s.trim().isNotEmpty)
                  .join(' · '),
              style: const TextStyle(color: Colors.black54),
            ),
            const SizedBox(height: 14),
            if (_loading)
              const Padding(
                padding: EdgeInsets.all(24),
                child: Center(child: CircularProgressIndicator(color: _kBlue)),
              )
            else ...[
              DropdownButtonFormField<String>(
                borderRadius: BorderRadius.circular(12),
                dropdownColor: Colors.white,
                menuMaxHeight: 380,
                value: _templateId,
                isExpanded: true,
                decoration: InputDecoration(labelText: 'Template', border: inputBorder, isDense: true),
                items: [
                  const DropdownMenuItem(value: '', child: Text('No template')),
                  for (final t in _templates)
                    DropdownMenuItem(value: t.id, child: Text('${t.name}${t.isDefault ? ' (default)' : ''}', overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => _apply(v ?? ''),
              ),
              if (!_wa) ...[
                const SizedBox(height: 12),
                TextField(
                  controller: _subject,
                  decoration: InputDecoration(labelText: 'Subject', border: inputBorder, isDense: true),
                ),
              ],
              const SizedBox(height: 12),
              TextField(
                controller: _body,
                minLines: 6,
                maxLines: 12,
                decoration: InputDecoration(labelText: 'Message', border: inputBorder, alignLabelWithHint: true),
              ),
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: ElevatedButton.icon(
                  onPressed: _send,
                  icon: Icon(_wa ? Icons.chat_outlined : Icons.mail_outline),
                  label: Text(_wa ? 'Send on WhatsApp' : 'Open in Mail', style: const TextStyle(fontWeight: FontWeight.w600)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _wa ? const Color(0xFF059669) : _kBlue,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
