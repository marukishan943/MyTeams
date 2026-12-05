import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../../core/services/crm_lists_service.dart';
import '../../../../theme/app_colors.dart';
import '../../domain/entities/lead_order.dart';

/// Shared pieces of the Proforma Invoice / Invoice / Sales Order forms, so the app asks for exactly
/// what the web portal's sales form asks for: ID, Staff, the company's sales fields, Notes,
/// Terms and Conditions, the dispatch choice on a new invoice and (when enabled) the warehouse.

const Color _kBoxFill = Color(0xFFF8FAFC);
const Color _kBoxBorder = Color(0xFFCBD5E1);

/// Company settings the sales forms need (web: Settings > Sales Settings, and feature flags).
class SalesDocSettings {
  final Map<String, String> prefixes;
  final String invoiceNotes;
  final String terms;
  final bool multiWarehouse;

  const SalesDocSettings({
    this.prefixes = const {},
    this.invoiceNotes = '',
    this.terms = '',
    this.multiWarehouse = false,
  });

  static String defaultPrefix(String type) =>
      type == 'proforma_invoice' ? 'PFI-' : (type == 'invoice' ? 'INV-' : 'ORD-');

  /// the company's prefix for this document type, else the standard one (same rule as the web)
  String prefixFor(String type) {
    final p = (prefixes[type] ?? '').trim();
    return p.isNotEmpty ? p : defaultPrefix(type);
  }

  static Future<SalesDocSettings> load() async {
    try {
      final row = await Supabase.instance.client.from('company_settings').select('*').limit(1).maybeSingle();
      if (row == null) return const SalesDocSettings();
      final flags = row['feature_flags'];
      return SalesDocSettings(
        prefixes: {
          'proforma_invoice': (row['proforma_prefix'] ?? '').toString(),
          'invoice': (row['invoice_prefix'] ?? '').toString(),
          'order': (row['order_prefix'] ?? '').toString(),
        },
        invoiceNotes: (row['invoice_notes'] ?? '').toString(),
        terms: (row['terms'] ?? '').toString(),
        multiWarehouse: flags is Map && flags['multi_warehouse'] == true,
      );
    } catch (_) {
      return const SalesDocSettings();
    }
  }
}

class SalesWarehouse {
  final String id;
  final String name;
  final bool isDefault;
  final bool isActive;
  const SalesWarehouse({required this.id, required this.name, this.isDefault = false, this.isActive = true});
}

/// Same totals as the web portal (salesUtils.calcTotals): the order discount (₹ or % of the taxable
/// amount) comes off after tax, then the optional round-off to the nearest rupee.
class SalesTotals {
  final double taxable;
  final double tax;
  final double totalDiscount;
  final double roundOffAmount;
  final double total;
  const SalesTotals(this.taxable, this.tax, this.totalDiscount, this.roundOffAmount, this.total);

  static double r2(double v) => (v * 100).roundToDouble() / 100;

  factory SalesTotals.of(List<OrderItem> items, String discountType, double discountValue, bool roundOff) {
    var taxable = 0.0;
    var tax = 0.0;
    for (final it in items) {
      taxable += it.taxableAmount;
      tax += it.taxAmount;
    }
    taxable = r2(taxable);
    tax = r2(tax);
    final totalDiscount = r2(discountType == 'percentage' ? taxable * discountValue / 100 : discountValue);
    final raw = r2(taxable + tax - totalDiscount);
    final total = roundOff ? raw.roundToDouble() : raw;
    return SalesTotals(taxable, tax, totalDiscount, r2(total - raw), total);
  }
}

class SalesDocs {
  SalesDocs._();

  static SupabaseClient get _db => Supabase.instance.client;

  /// The number the database will give next (shown as the ID hint, like the web).
  static Future<String> nextNumber(String type) async {
    var max = 0;
    try {
      const page = 1000;
      for (var from = 0;; from += page) {
        final rows = await _db.from('lead_orders').select('order_number').eq('type', type).range(from, from + page - 1) as List<dynamic>;
        for (final r in rows) {
          final n = int.tryParse((r['order_number'] ?? '').toString().replaceAll(RegExp(r'\D'), '')) ?? 0;
          if (n > max) max = n;
        }
        if (rows.length < page) break;
      }
    } catch (_) {
      return '';
    }
    return '${max + 1}';
  }

  /// Warehouses an invoice can be dispatched from, the default one first.
  static Future<List<SalesWarehouse>> warehouses() async {
    try {
      final rows = await _db
          .from('warehouses')
          .select('id, name, is_default, is_active')
          .order('is_default', ascending: false)
          .order('created_at', ascending: true) as List<dynamic>;
      return rows
          .map((r) => SalesWarehouse(
                id: r['id'].toString(),
                name: (r['name'] ?? '').toString(),
                isDefault: r['is_default'] == true,
                isActive: r['is_active'] != false,
              ))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  /// The dispatch record a new invoice starts with (web: newDispatch).
  static Map<String, dynamic> newDispatch(String choice, String by) {
    final at = DateTime.now().toUtc().toIso8601String();
    return choice == 'self'
        ? {'status': 'done', 'mode': 'self', 'sent_by': by, 'done_by': by, 'done_at': at, 'date': at.substring(0, 10)}
        : {'status': 'pending', 'mode': 'department', 'sent_by': by, 'sent_at': at};
  }

  /// Convert dialog for a Proforma Invoice: asks how the new invoice is dispatched and, for companies with
  /// several warehouses, which warehouse it goes from (same as the web). Null when cancelled.
  static Future<({String dispatch, String warehouseId})?> askConvertToInvoice(
    BuildContext context, {
    List<SalesWarehouse>? warehouses,
  }) {
    var choice = 'department';
    final active = (warehouses ?? const <SalesWarehouse>[]).where((w) => w.isActive).toList();
    var warehouseId = active.isEmpty
        ? ''
        : active.firstWhere((w) => w.isDefault, orElse: () => active.first).id;
    return showDialog<({String dispatch, String warehouseId})>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Dialog(
          insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(22, 24, 22, 18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'Convert to Invoice',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 19, fontWeight: FontWeight.w700, color: AppColors.textPrimary),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'A new invoice is made from this Proforma Invoice.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 14, height: 1.4, color: AppColors.textSecondary),
                  ),
                  const SizedBox(height: 18),
                  DispatchChoiceField(value: choice, onChanged: (v) => setLocal(() => choice = v)),
                  if (active.isNotEmpty) ...[
                    const SizedBox(height: 14),
                    WarehouseField(
                      warehouses: active,
                      value: warehouseId,
                      onChanged: (v) => setLocal(() => warehouseId = v),
                    ),
                  ],
                  const SizedBox(height: 22),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () => Navigator.of(ctx).pop(),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: AppColors.textPrimary,
                            side: const BorderSide(color: AppColors.border),
                            minimumSize: const Size.fromHeight(48),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          child: const Text('Cancel', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: ElevatedButton(
                          onPressed: () => Navigator.of(ctx).pop((dispatch: choice, warehouseId: warehouseId)),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppColors.primary,
                            foregroundColor: Colors.white,
                            elevation: 0,
                            minimumSize: const Size.fromHeight(48),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          child: const Text('Convert', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ─────────────────────────── Widgets ───────────────────────────

class SalesFieldLabel extends StatelessWidget {
  final String text;
  final bool required;
  const SalesFieldLabel(this.text, {super.key, this.required = false});

  @override
  Widget build(BuildContext context) {
    return Text.rich(
      TextSpan(
        text: text,
        style: const TextStyle(fontSize: 13, color: Color(0xFF757575), fontWeight: FontWeight.w400),
        children: [
          if (required)
            const TextSpan(text: ' *', style: TextStyle(color: Colors.red, fontSize: 14, fontWeight: FontWeight.bold)),
        ],
      ),
    );
  }
}

BoxDecoration _boxDecoration() => BoxDecoration(
      color: _kBoxFill,
      border: Border.all(color: _kBoxBorder, width: 1.2),
      borderRadius: BorderRadius.circular(8),
    );

/// web: "ID *" = the company's prefix + the number; empty uses the next number.
class SalesIdField extends StatelessWidget {
  final String prefix;
  final TextEditingController controller;
  final String hint;
  const SalesIdField({super.key, required this.prefix, required this.controller, this.hint = ''});

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SalesFieldLabel('ID', required: true),
        const SizedBox(height: 6),
        Container(
          height: 46,
          decoration: _boxDecoration(),
          child: Row(
            children: [
              Container(
                height: double.infinity,
                alignment: Alignment.center,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: const BoxDecoration(
                  color: Color(0xFFEEF0F4),
                  borderRadius: BorderRadius.horizontal(left: Radius.circular(7)),
                  border: Border(right: BorderSide(color: _kBoxBorder, width: 1.2)),
                ),
                child: Text(prefix, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFF475569))),
              ),
              Expanded(
                child: TextField(
                  controller: controller,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: Color(0xFF1E293B)),
                  decoration: InputDecoration(
                    hintText: hint,
                    hintStyle: TextStyle(color: Colors.grey[500], fontWeight: FontWeight.w400),
                    border: InputBorder.none,
                    isDense: true,
                    contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// web: Dispatch — "Send to Dispatch" (default) / "Self Dispatch Done", on a new invoice.
class DispatchChoiceField extends StatelessWidget {
  final String value;
  final ValueChanged<String> onChanged;
  const DispatchChoiceField({super.key, required this.value, required this.onChanged});

  Widget _option(String id, String title, String hint, IconData icon) {
    final on = value == id;
    return InkWell(
      onTap: () => onChanged(id),
      borderRadius: BorderRadius.circular(10),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: on ? AppColors.primaryContainer : Colors.white,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: on ? AppColors.primary : _kBoxBorder, width: on ? 1.6 : 1.2),
        ),
        child: Row(
          children: [
            Icon(icon, size: 22, color: on ? AppColors.primary : const Color(0xFF64748B)),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: TextStyle(
                          fontSize: 14.5, fontWeight: FontWeight.w700, color: on ? AppColors.primary : AppColors.textPrimary)),
                  const SizedBox(height: 2),
                  Text(hint, style: const TextStyle(fontSize: 12.5, color: AppColors.textSecondary)),
                ],
              ),
            ),
            Icon(on ? Icons.radio_button_checked : Icons.radio_button_off,
                size: 20, color: on ? AppColors.primary : const Color(0xFF94A3B8)),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SalesFieldLabel('Dispatch'),
        const SizedBox(height: 6),
        _option('department', 'Send to Dispatch', 'Dispatch department adds the courier / tracking details',
            Icons.local_shipping_outlined),
        const SizedBox(height: 8),
        _option('self', 'Self Dispatch Done', 'You have already dispatched it yourself', Icons.inventory_2_outlined),
      ],
    );
  }
}

/// web: "Dispatch from warehouse *" (only companies with several warehouses).
class WarehouseField extends StatelessWidget {
  final List<SalesWarehouse> warehouses;
  final String value;
  final bool enabled;
  final ValueChanged<String> onChanged;
  const WarehouseField({
    super.key,
    required this.warehouses,
    required this.value,
    required this.onChanged,
    this.enabled = true,
  });

  @override
  Widget build(BuildContext context) {
    final list = warehouses.where((w) => w.isActive || w.id == value).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SalesFieldLabel('Dispatch from warehouse', required: true),
        const SizedBox(height: 6),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
          decoration: _boxDecoration(),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              borderRadius: BorderRadius.circular(12),
              dropdownColor: Colors.white,
              menuMaxHeight: 380,
              value: list.any((w) => w.id == value) ? value : null,
              hint: const Text('Please Select'),
              isExpanded: true,
              icon: const Icon(Icons.keyboard_arrow_down, color: Color(0xFF475569)),
              items: list
                  .map((w) => DropdownMenuItem(value: w.id, child: Text(w.name, overflow: TextOverflow.ellipsis)))
                  .toList(),
              onChanged: enabled ? (v) => onChanged(v ?? '') : null,
            ),
          ),
        ),
        if (!enabled)
          const Padding(
            padding: EdgeInsets.only(top: 4),
            child: Text('Already dispatched: the warehouse cannot be changed',
                style: TextStyle(fontSize: 12, color: AppColors.textSecondary)),
          ),
      ],
    );
  }
}

/// One of the company's sales fields (web: Settings > Custom Fields > Sales), same input types as the web form.
class SalesCustomFieldInput extends StatefulWidget {
  final CustomFieldDef def;
  final String value;
  final ValueChanged<String> onChanged;
  const SalesCustomFieldInput({super.key, required this.def, required this.value, required this.onChanged});

  @override
  State<SalesCustomFieldInput> createState() => _SalesCustomFieldInputState();
}

class _SalesCustomFieldInputState extends State<SalesCustomFieldInput> {
  late final TextEditingController _ctrl = TextEditingController(text: widget.value);

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<void> _pickDate() async {
    final cur = DateTime.tryParse(widget.value);
    final d = await showDatePicker(
      context: context,
      initialDate: cur ?? DateTime.now(),
      firstDate: DateTime(2000),
      lastDate: DateTime(2040),
    );
    if (d != null) widget.onChanged(DateFormat('yyyy-MM-dd').format(d));
  }

  Future<void> _pickTime() async {
    final parts = widget.value.split(':');
    final cur = parts.length >= 2
        ? TimeOfDay(hour: int.tryParse(parts[0]) ?? 9, minute: int.tryParse(parts[1]) ?? 0)
        : TimeOfDay.now();
    final t = await showTimePicker(context: context, initialTime: cur);
    if (t != null) {
      widget.onChanged('${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final f = widget.def;
    final v = widget.value;
    final label = SalesFieldLabel(f.label, required: f.required);
    Widget input;
    if (f.type == 'dropdown' || f.type == 'radiobuttons') {
      final opts = [if (v.isNotEmpty && !f.options.contains(v)) v, ...f.options];
      input = Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
        decoration: _boxDecoration(),
        child: DropdownButtonHideUnderline(
          child: DropdownButton<String>(
            borderRadius: BorderRadius.circular(12),
            dropdownColor: Colors.white,
            menuMaxHeight: 380,
            value: v.isEmpty ? '' : v,
            isExpanded: true,
            icon: const Icon(Icons.keyboard_arrow_down, color: Color(0xFF475569)),
            items: [
              DropdownMenuItem(value: '', child: Text('Please Select', style: TextStyle(color: Colors.grey[600]))),
              ...opts.map((o) => DropdownMenuItem(value: o, child: Text(o, overflow: TextOverflow.ellipsis))),
            ],
            onChanged: (x) => widget.onChanged(x ?? ''),
          ),
        ),
      );
    } else if (f.type == 'date' || f.type == 'time') {
      final shown = f.type == 'date' && DateTime.tryParse(v) != null ? DateFormat('dd-MMM-yyyy').format(DateTime.parse(v)) : v;
      input = InkWell(
        onTap: f.type == 'date' ? _pickDate : _pickTime,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFBDBDBD)))),
          child: Row(
            children: [
              Expanded(
                child: Text(shown.isEmpty ? 'Please Select' : shown,
                    style: TextStyle(fontSize: 15, color: shown.isEmpty ? Colors.grey[500] : const Color(0xFF212121))),
              ),
              if (v.isNotEmpty)
                GestureDetector(
                  onTap: () => widget.onChanged(''),
                  child: const Padding(
                    padding: EdgeInsets.only(right: 8),
                    child: Icon(Icons.close, size: 18, color: Colors.grey),
                  ),
                ),
              Icon(f.type == 'date' ? Icons.calendar_month_outlined : Icons.access_time, color: Colors.grey, size: 20),
            ],
          ),
        ),
      );
    } else {
      input = TextField(
        controller: _ctrl,
        minLines: f.type == 'textarea' ? 2 : 1,
        maxLines: f.type == 'textarea' ? 4 : 1,
        keyboardType: f.type == 'number'
            ? const TextInputType.numberWithOptions(decimal: true)
            : (f.type == 'textarea' ? TextInputType.multiline : TextInputType.text),
        onChanged: widget.onChanged,
        decoration: const InputDecoration(
          isDense: true,
          contentPadding: EdgeInsets.symmetric(vertical: 10),
          enabledBorder: UnderlineInputBorder(borderSide: BorderSide(color: Color(0xFFBDBDBD))),
          focusedBorder: UnderlineInputBorder(borderSide: BorderSide(color: AppColors.primary, width: 2)),
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [label, const SizedBox(height: 6), input],
    );
  }
}

/// web: "Notes" and "Terms and Conditions" (printed on the document), filled from Sales Settings on a new one.
class NotesTermsFields extends StatelessWidget {
  final TextEditingController notes;
  final TextEditingController terms;
  const NotesTermsFields({super.key, required this.notes, required this.terms});

  Widget _area(String label, TextEditingController c, String hint) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SalesFieldLabel(label),
        const SizedBox(height: 6),
        TextField(
          controller: c,
          minLines: 3,
          maxLines: 8,
          keyboardType: TextInputType.multiline,
          style: const TextStyle(fontSize: 14.5, color: Color(0xFF1E293B)),
          decoration: InputDecoration(
            hintText: hint,
            hintStyle: TextStyle(color: Colors.grey[500]),
            filled: true,
            fillColor: _kBoxFill,
            isDense: true,
            contentPadding: const EdgeInsets.all(12),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(8),
              borderSide: const BorderSide(color: _kBoxBorder, width: 1.2),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(8),
              borderSide: const BorderSide(color: AppColors.primary, width: 1.6),
            ),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _area('Notes', notes, 'Thank you for your business.'),
        const SizedBox(height: 16),
        _area('Terms and Conditions', terms, '1. Goods once sold will not be taken back.'),
      ],
    );
  }
}

/// The "Tax" row of the totals (web shows Taxable Amount, Tax, Discount, Total Discount, Round Off, Total).
class SalesTotalRow extends StatelessWidget {
  final String label;
  final String value;
  const SalesTotalRow({super.key, required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label, style: TextStyle(fontSize: 15, color: Colors.grey[700], fontWeight: FontWeight.w400)),
        Text(value, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: Color(0xFF212121))),
      ],
    );
  }
}

/// State shared by the three sales forms: ID, the company's sales fields, Notes / Terms, dispatch and warehouse.
/// Call [initSalesExtras] from initState and [disposeSalesExtras] from dispose.
mixin SalesDocFormMixin<T extends StatefulWidget> on State<T> {
  SalesDocSettings salesSettings = const SalesDocSettings();
  final TextEditingController docIdController = TextEditingController();
  final TextEditingController docNotesController = TextEditingController();
  final TextEditingController docTermsController = TextEditingController();
  String docNextNumber = '';
  List<CustomFieldDef> salesFields = [];
  final Map<String, String> salesFieldValues = {};
  Map<String, dynamic> _keptCustomFields = {};
  String dispatchChoice = 'department';
  List<SalesWarehouse> salesWarehouses = [];
  String warehouseId = '';
  String _docType = 'invoice';
  LeadOrder? _editing;
  bool _isNewDoc = true;

  /// [type] of the document being saved; [existing] = the document being edited (or, with [isNew],
  /// the one being converted, whose fields are copied).
  void initSalesExtras(String type, {LeadOrder? existing, bool isNew = true}) {
    _docType = type;
    _isNewDoc = isNew || existing == null;
    _editing = _isNewDoc ? null : existing;
    if (existing != null) {
      _keptCustomFields = Map<String, dynamic>.from(existing.customFields);
      existing.customFields.forEach((k, v) {
        if (k != 'doc_notes' && k != 'doc_terms' && v != null) salesFieldValues[k] = v.toString();
      });
      final note = existing.customFields['note']?.toString() ?? existing.notes;
      if (note.isNotEmpty) salesFieldValues['note'] = note;
      if (existing.customFields.containsKey('doc_notes')) docNotesController.text = existing.docNotes;
      if (existing.customFields.containsKey('doc_terms')) docTermsController.text = existing.docTerms;
      warehouseId = existing.warehouseId;
      if (!_isNewDoc) docIdController.text = existing.orderNumber;
    }
    _loadSalesExtras(existing);
  }

  void disposeSalesExtras() {
    docIdController.dispose();
    docNotesController.dispose();
    docTermsController.dispose();
  }

  Future<void> _loadSalesExtras(LeadOrder? existing) async {
    final results = await Future.wait([
      SalesDocSettings.load(),
      CrmListsService.customFields('order'),
      if (_isNewDoc) SalesDocs.nextNumber(_docType) else Future.value(''),
    ]);
    if (!mounted) return;
    final settings = results[0] as SalesDocSettings;
    setState(() {
      salesSettings = settings;
      salesFields = results[1] as List<CustomFieldDef>;
      docNextNumber = results[2] as String;
      // web: a document without its own Notes / Terms shows the ones from Sales Settings
      if (!(existing?.customFields.containsKey('doc_notes') ?? false) && docNotesController.text.isEmpty) {
        docNotesController.text = settings.invoiceNotes;
      }
      if (!(existing?.customFields.containsKey('doc_terms') ?? false) && docTermsController.text.isEmpty) {
        docTermsController.text = settings.terms;
      }
    });
    if (settings.multiWarehouse && _docType == 'invoice') {
      final list = await SalesDocs.warehouses();
      if (!mounted) return;
      setState(() {
        salesWarehouses = list;
        if (warehouseId.isEmpty && list.isNotEmpty) {
          warehouseId = list.firstWhere((w) => w.isDefault, orElse: () => list.first).id;
        }
      });
    }
  }

  bool get _showWarehouse => salesSettings.multiWarehouse && _docType == 'invoice' && salesWarehouses.isNotEmpty;
  bool get _dispatched => _editing?.dispatch?['status'] == 'done';

  String get docPrefix {
    final own = _editing?.idPrefix ?? '';
    return own.isNotEmpty ? own : salesSettings.prefixFor(_docType);
  }

  /// Warehouse, dispatch choice (new invoice only) and ID — shown at the top, as on the web.
  Widget buildSalesExtrasTop() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_showWarehouse) ...[
          WarehouseField(
            warehouses: salesWarehouses,
            value: warehouseId,
            enabled: !_dispatched,
            onChanged: (v) => setState(() => warehouseId = v),
          ),
          const SizedBox(height: 20),
        ],
        if (_isNewDoc && _docType == 'invoice') ...[
          DispatchChoiceField(value: dispatchChoice, onChanged: (v) => setState(() => dispatchChoice = v)),
          const SizedBox(height: 20),
        ],
        SalesIdField(prefix: docPrefix, controller: docIdController, hint: _isNewDoc ? docNextNumber : ''),
      ],
    );
  }

  /// The company's sales fields, then Notes and Terms and Conditions — below the totals, as on the web.
  Widget buildSalesExtrasBottom() {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final f in salesFields) ...[
            SalesCustomFieldInput(
              key: ValueKey('cf_${f.key}'),
              def: f,
              value: salesFieldValues[f.key] ?? '',
              onChanged: (v) => setState(() => salesFieldValues[f.key] = v),
            ),
            const SizedBox(height: 18),
          ],
          NotesTermsFields(notes: docNotesController, terms: docTermsController),
        ],
      ),
    );
  }

  /// null when everything needed is filled, else the message to show.
  String? validateSalesExtras() {
    for (final f in salesFields) {
      if (f.required && (salesFieldValues[f.key] ?? '').trim().isEmpty) return '${f.label} is required.';
    }
    if (_showWarehouse && warehouseId.isEmpty) return 'Please select the warehouse.';
    return null;
  }

  /// Puts the form's ID, fields, notes, dispatch and warehouse on the document (web rules).
  LeadOrder applySalesExtras(LeadOrder doc, {required String byName}) {
    final typed = docIdController.text.trim();
    final number = _isNewDoc
        ? (typed.isNotEmpty && typed != docNextNumber ? typed : '')
        : (typed.isNotEmpty ? typed : (_editing?.orderNumber ?? ''));
    final cf = <String, dynamic>{
      ..._keptCustomFields,
      for (final f in salesFields) f.key: (salesFieldValues[f.key] ?? '').trim(),
      'doc_notes': docNotesController.text,
      'doc_terms': docTermsController.text,
    };
    return doc.copyWith(
      orderNumber: number,
      idPrefix: docPrefix,
      customFields: cf,
      notes: (cf['note'] ?? '').toString(),
      dispatch: _isNewDoc && _docType == 'invoice' ? SalesDocs.newDispatch(dispatchChoice, byName) : null,
      clearDispatch: _isNewDoc && _docType != 'invoice',
      warehouseId: _showWarehouse && !_dispatched ? warehouseId : null,
      createdByName: _isNewDoc ? byName : null,
    );
  }
}
