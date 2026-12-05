import 'package:supabase_flutter/supabase_flutter.dart';

/// WhatsApp / Email message templates (Settings → Templates on the web; table message_templates).
/// Same lists, variables and wording as the web's templateService / SendMessageModal.
class MessageTemplate {
  final String id;
  final String name;

  /// Leads | Customers | Invoices | Proforma Invoices | General
  final String module;

  /// whatsapp | email
  final String channel;
  final String subject;
  final String content;
  final bool isDefault;
  const MessageTemplate({
    required this.id,
    required this.name,
    required this.module,
    this.channel = 'whatsapp',
    this.subject = '',
    required this.content,
    this.isDefault = false,
  });

  factory MessageTemplate.fromRow(Map<String, dynamic> r) => MessageTemplate(
        id: (r['id'] ?? '').toString(),
        name: (r['title'] ?? '').toString(),
        module: ((r['category'] ?? '').toString().isEmpty ? 'General' : r['category']).toString(),
        channel: r['channel'] == 'email' ? 'email' : 'whatsapp',
        subject: (r['subject'] ?? '').toString(),
        content: (r['content'] ?? '').toString(),
        isDefault: r['is_default'] == true,
      );
}

/// who the message is for (web MessageTarget)
class MessageTarget {
  final String name;
  final String company;
  final String phone;
  final String email;
  final String staffName;
  final String id;
  final String stage;
  final String amount;
  final String link;

  /// extra variables, e.g. courier / trackingNo / dispatchDate for the dispatch message
  final Map<String, String> extra;
  const MessageTarget({
    required this.name,
    this.company = '',
    this.phone = '',
    this.email = '',
    this.staffName = '',
    this.id = '',
    this.stage = '',
    this.amount = '',
    this.link = '',
    this.extra = const {},
  });
}

class MessageTemplates {
  MessageTemplates._();

  static SupabaseClient get _db => Supabase.instance.client;

  /// built-in templates, used only when the company has none saved (web DEFAULT_TEMPLATES)
  static const defaults = [
    MessageTemplate(
      id: 'tmpl-lead-followup',
      name: 'First Follow-Up Greeting',
      module: 'Leads',
      content:
          'Hello {{name}}, following up on our recent discussion regarding your requirements with {{brand_name}}. Please let us know how we can assist you!',
      isDefault: true,
    ),
    MessageTemplate(
      id: 'tmpl-lead-intro',
      name: 'Company Introduction & Catalog',
      module: 'Leads',
      content:
          'Dear {{name}}, greetings from {{brand_name}}! We received your inquiry and would be glad to share our product catalog and pricing with you.',
    ),
    MessageTemplate(
      id: 'tmpl-customer-welcome',
      name: 'Customer Welcome Onboarding',
      module: 'Customers',
      content: 'Dear {{name}}, welcome to {{brand_name}}! Thank you for partnering with us. Your account is active.',
      isDefault: true,
    ),
    MessageTemplate(
      id: 'tmpl-pfi-share',
      name: 'Proforma Invoice Share',
      module: 'Proforma Invoices',
      content: 'Dear {{name}}, please find your Proforma Invoice {{id}} from {{brand_name}}. Total Amount: {{total}}. Kindly review.',
      isDefault: true,
    ),
    MessageTemplate(
      id: 'tmpl-invoice-payment',
      name: 'Invoice Payment Receipt',
      module: 'Invoices',
      content:
          'Dear {{name}}, we have received your payment of {{amount}} against Invoice {{id}}. Thank you for your business with {{brand_name}}!',
      isDefault: true,
    ),
  ];

  static List<MessageTemplate>? _cache;
  static DateTime? _cacheAt;
  static String? _brand;

  static Future<List<MessageTemplate>> all({bool force = false}) async {
    if (!force && _cache != null && _cacheAt != null && DateTime.now().difference(_cacheAt!) < const Duration(minutes: 5)) {
      return _cache!;
    }
    try {
      final rows = await _db.from('message_templates').select('*').order('category').order('title');
      final list = (rows as List).map((r) => MessageTemplate.fromRow(Map<String, dynamic>.from(r as Map))).toList();
      _cache = list.isNotEmpty ? list : defaults;
      _cacheAt = DateTime.now();
    } catch (_) {
      _cache ??= defaults;
    }
    return _cache!;
  }

  /// templates of one module and channel (web getTemplates)
  static Future<List<MessageTemplate>> forModule(String module, {String channel = 'whatsapp'}) async =>
      (await all()).where((t) => t.module == module && t.channel == channel).toList();

  /// company brand name for {{brand_name}} (brand name, else company name)
  static Future<String> brandName() async {
    if (_brand != null) return _brand!;
    try {
      final r = await _db.from('company_settings').select('brand_name, company_name').limit(1).maybeSingle();
      final b = (r?['brand_name'] ?? '').toString().trim();
      _brand = b.isNotEmpty ? b : (r?['company_name'] ?? '').toString().trim();
    } catch (_) {
      _brand = '';
    }
    return _brand!;
  }

  /// UpTeams + MyTeams variables (web templateVariables)
  static Map<String, String> variables(MessageTarget t, String brand) {
    final company = t.company.isNotEmpty ? t.company : t.name;
    return {
      'name': t.name,
      'contactName': t.name,
      'companyName': company,
      'customerCompanyName': company,
      'brand_name': brand,
      'fk_user_id': t.staffName,
      'staff_name': t.staffName,
      'id': t.id,
      'lead_number': t.id,
      'stage': t.stage,
      'phone': t.phone,
      'amount': t.amount,
      'total': t.amount,
      'link': t.link,
      ...t.extra,
    };
  }

  /// fills {{ key }} (any case, spaces allowed) like the web formatMessage
  static String format(String content, Map<String, String> vars) {
    var result = content;
    vars.forEach((key, val) {
      result = result.replaceAll(RegExp('{{\\s*${RegExp.escape(key)}\\s*}}', caseSensitive: false), val);
    });
    return result;
  }

  /// UpTeams saves rich text (HTML): plain text for WhatsApp / mail (web htmlToText)
  static String htmlToText(String html) {
    if (!RegExp(r'<[a-z][\s\S]*>', caseSensitive: false).hasMatch(html)) return html;
    var s = html
        .replaceAll(RegExp(r'<br\s*/?>', caseSensitive: false), '\n')
        .replaceAll(RegExp(r'</p>\s*<p[^>]*>', caseSensitive: false), '\n\n')
        .replaceAll(RegExp(r'</(p|div|li)>', caseSensitive: false), '\n')
        .replaceAll(RegExp(r'<li[^>]*>', caseSensitive: false), '• ')
        .replaceAll(RegExp(r'<[^>]+>'), '')
        .replaceAll('&nbsp;', ' ')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll(RegExp(r'&#39;|&apos;'), "'");
    s = s.replaceAllMapped(RegExp(r'&#x([0-9a-f]+);', caseSensitive: false), (m) => _cp(int.tryParse(m[1]!, radix: 16)));
    s = s.replaceAllMapped(RegExp(r'&#(\d+);'), (m) => _cp(int.tryParse(m[1]!)));
    return s
        .replaceAll('&amp;', '&')
        .replaceAll(RegExp(r'[ \t]+\n'), '\n')
        .replaceAll(RegExp(r'\n{3,}'), '\n\n')
        .trim();
  }

  static String _cp(int? n) {
    if (n == null) return '';
    try {
      return String.fromCharCode(n);
    } catch (_) {
      return '';
    }
  }
}
