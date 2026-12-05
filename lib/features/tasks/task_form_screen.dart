import '../../widgets/app_snack.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../core/services/crm_lists_service.dart';
import '../../theme/app_colors.dart';
import 'crm_task_service.dart';
import 'task_widgets.dart';

/// Add a task / follow-up (web TaskFormModal), or — Admin with automatic follow-ups on — edit one (web TaskEditModal).
/// Fields: For (lead / customer, optional), Assign to (Admin / Manager), When, Type, Priority, Task / note.
class TaskFormScreen extends StatefulWidget {
  /// pre-selected lead / customer (opened from a lead / customer screen): cannot be changed
  final TaskRelated? relation;
  /// editing this task
  final CrmTask? existing;

  const TaskFormScreen({super.key, this.relation, this.existing});

  @override
  State<TaskFormScreen> createState() => _TaskFormScreenState();
}

class _TaskFormScreenState extends State<TaskFormScreen> {
  final _titleController = TextEditingController();
  final _searchController = TextEditingController();
  Timer? _debounce;

  TaskRelated? _relation;
  String _relType = 'Lead';
  List<TaskRelated> _matches = [];
  bool _searching = false;

  List<String> _staff = [];
  late String _assignee;
  late DateTime _date;
  TimeOfDay _time = const TimeOfDay(hour: 10, minute: 0);
  String _type = 'call';
  String _priority = 'medium';
  bool _saving = false;

  bool get _isEdit => widget.existing != null;
  bool get _canAssign => CrmTaskService.canAssign;

  static const _chips = [
    ('Today', 0),
    ('Tomorrow', 1),
    ('3 days', 3),
    ('7 days', 7),
    ('10 days', 10),
    ('15 days', 15),
    ('30 days', 30),
  ];

  DateTime get _today {
    final n = DateTime.now();
    return DateTime(n.year, n.month, n.day);
  }

  @override
  void initState() {
    super.initState();
    final e = widget.existing;
    _relation = widget.relation ?? e?.related;
    _assignee = e?.assignedTo ?? CrmTaskService.me;
    _date = e != null ? DateTime(e.dueAt.year, e.dueAt.month, e.dueAt.day) : _today;
    if (e != null) {
      _time = TimeOfDay(hour: e.dueAt.hour, minute: e.dueAt.minute);
      _type = e.type;
      _priority = e.priority;
      _titleController.text = e.title;
    }
    _loadStaff();
  }

  @override
  void dispose() {
    _titleController.dispose();
    _searchController.dispose();
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _loadStaff() async {
    if (!_canAssign) return;
    final all = await CrmListsService.staff();
    final names = await CrmTaskService.assignableStaff(all);
    if (!mounted) return;
    setState(() {
      final me = CrmTaskService.me;
      _staff = [if (me.isNotEmpty) me, ...names.where((n) => n.trim().toLowerCase() != me.trim().toLowerCase())];
      if (_isEdit && !_staff.contains(_assignee)) _staff.add(_assignee);
      // a lead / customer task goes to the person who owns it by default
      final owner = widget.relation?.staffName ?? '';
      if (!_isEdit && owner.isNotEmpty) {
        final match = _staff.where((s) => s.trim().toLowerCase() == owner.trim().toLowerCase());
        if (match.isNotEmpty) _assignee = match.first;
      }
    });
  }

  void _onSearch(String v) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () => _search(v));
  }

  Future<void> _search(String v) async {
    final term = v.trim().replaceAll(RegExp(r'[,()%*]'), ' ').trim();
    if (term.isEmpty) {
      setState(() => _matches = []);
      return;
    }
    setState(() => _searching = true);
    try {
      final db = Supabase.instance.client;
      final isLead = _relType == 'Lead';
      final numCol = isLead ? 'lead_number' : 'customer_number';
      final rows = await db
          .from(isLead ? 'leads' : 'customers')
          .select('id,name,company,phone,staff_name,$numCol${isLead ? ',stage' : ''}')
          .or('name.ilike.%$term%,company.ilike.%$term%,phone.ilike.%$term%,$numCol.ilike.%$term%')
          .limit(8) as List<dynamic>;
      if (!mounted) return;
      setState(() {
        _searching = false;
        _matches = rows.map((r) {
          final m = Map<String, dynamic>.from(r as Map);
          return TaskRelated(
            kind: _relType,
            id: m['id'].toString(),
            name: (m['name'] ?? '').toString(),
            company: (m['company'] ?? '').toString(),
            phone: (m['phone'] ?? '').toString(),
            number: (m[numCol] ?? '').toString(),
            staffName: (m['staff_name'] ?? '').toString(),
            stage: (m['stage'] ?? '').toString(),
          );
        }).toList();
      });
    } catch (_) {
      if (mounted) setState(() => _searching = false);
    }
  }

  void _pickRelation(TaskRelated r) {
    setState(() {
      _relation = r;
      _matches = [];
      _searchController.clear();
      if (_canAssign && r.staffName.isNotEmpty) {
        final match = _staff.where((s) => s.trim().toLowerCase() == r.staffName.trim().toLowerCase());
        if (match.isNotEmpty) _assignee = match.first;
      }
    });
  }

  Future<void> _pickDate() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _date.isBefore(_today) ? _today : _date,
      firstDate: _isEdit && _date.isBefore(_today) ? _date : _today,
      lastDate: DateTime(_today.year + 5),
    );
    if (d != null) setState(() => _date = d);
  }

  Future<void> _pickTime() async {
    final t = await showTimePicker(context: context, initialTime: _time);
    if (t != null) setState(() => _time = t);
  }

  void _toast(String msg, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(
      content: Text(msg),
      backgroundColor: error ? Colors.red : AppColors.success,
      behavior: SnackBarBehavior.floating,
    ));
  }

  Future<void> _save() async {
    final who = _canAssign ? _assignee : CrmTaskService.me;
    final title = _titleController.text.trim();
    if (who.trim().isEmpty) return _toast('Choose who the task is for.', error: true);
    if (title.isEmpty) return _toast('Write what has to be done (e.g. "Call about price").', error: true);
    final due = DateTime(_date.year, _date.month, _date.day, _time.hour, _time.minute);
    setState(() => _saving = true);
    try {
      if (_isEdit) {
        final updated = await CrmTaskService.update(widget.existing!,
            title: title, type: _type, priority: _priority, assignedTo: who, dueAt: due);
        if (!mounted) return;
        _toast('Task updated.');
        Navigator.pop(context, updated);
      } else {
        final created = await CrmTaskService.createTask(
          title: title,
          type: _type,
          priority: _priority,
          assignedTo: who,
          assignedBy: CrmTaskService.me,
          dueAt: due,
          leadId: _relation?.isLead == true ? _relation!.id : null,
          customerId: _relation != null && !_relation!.isLead ? _relation!.id : null,
        );
        if (!mounted) return;
        _toast('Task saved.');
        Navigator.pop(context, created);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      _toast('Could not save the task: $e', error: true);
    }
  }

  // ── UI pieces (same look as the other add forms) ──

  Widget _label(String text, {bool required = false}) => RichText(
        text: TextSpan(
          text: text,
          style: const TextStyle(fontSize: 13, color: Color(0xFF757575), fontWeight: FontWeight.w500),
          children: required
              ? [const TextSpan(text: ' *', style: TextStyle(color: Colors.red, fontWeight: FontWeight.bold))]
              : null,
        ),
      );

  InputDecoration _underline({String? hint, Widget? suffix}) => InputDecoration(
        hintText: hint,
        hintStyle: const TextStyle(color: Color(0xFFBDBDBD), fontSize: 14),
        suffixIcon: suffix,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
        enabledBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Color(0xFFD6D6D6))),
        focusedBorder: const UnderlineInputBorder(borderSide: BorderSide(color: kTaskBlue, width: 2)),
      );

  Widget _choice(String label, bool on, VoidCallback onTap, {IconData? icon}) => GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          decoration: BoxDecoration(
            color: on ? kTaskBlue : const Color(0xFFE8EAF6),
            borderRadius: BorderRadius.circular(6),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (icon != null) ...[
              Icon(icon, size: 15, color: on ? Colors.white : kTaskBlue),
              const SizedBox(width: 5),
            ],
            Text(label, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: on ? Colors.white : kTaskBlue)),
          ]),
        ),
      );

  Widget _relationField() {
    if (_relation != null) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
        decoration: BoxDecoration(
          color: const Color(0xFFF1F5F9),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: const Color(0xFFE2E8F0)),
        ),
        child: Row(
          children: [
            Icon(_relation!.isLead ? Icons.monetization_on_outlined : Icons.person_pin_outlined, size: 18, color: kTaskBlue),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                '${_relation!.kind}${_relation!.number.isNotEmpty ? ' #${_relation!.number}' : ''} ${_relation!.name}'
                '${_relation!.company.isNotEmpty ? ' · ${_relation!.company}' : ''}',
                style: const TextStyle(fontSize: 14.5, color: Color(0xFF1E293B), fontWeight: FontWeight.w600),
              ),
            ),
            if (widget.relation == null && !_isEdit)
              GestureDetector(
                onTap: () => setState(() => _relation = null),
                child: const Icon(Icons.close, size: 18, color: AppColors.textSecondary),
              ),
          ],
        ),
      );
    }
    if (_isEdit) {
      return const Text('General task', style: TextStyle(fontSize: 14.5, color: AppColors.textSecondary));
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(children: [
          for (final k in const ['Lead', 'Customer'])
            Padding(
              padding: const EdgeInsets.only(right: 10),
              child: _choice(k, _relType == k, () {
                setState(() {
                  _relType = k;
                  _matches = [];
                });
                if (_searchController.text.trim().isNotEmpty) _search(_searchController.text);
              }),
            ),
        ]),
        TextField(
          controller: _searchController,
          onChanged: _onSearch,
          style: const TextStyle(fontSize: 15, color: Color(0xFF212121)),
          decoration: _underline(
            hint: 'Search ${_relType.toLowerCase()} by name, company, phone or number',
            suffix: _searching
                ? const Padding(
                    padding: EdgeInsets.all(12),
                    child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                  )
                : const Icon(Icons.search, color: Color(0xFF757575), size: 22),
          ),
        ),
        if (_matches.isNotEmpty)
          Container(
            margin: const EdgeInsets.only(top: 6),
            decoration: BoxDecoration(border: Border.all(color: AppColors.border), borderRadius: BorderRadius.circular(8)),
            child: Column(
              children: [
                for (final m in _matches)
                  ListTile(
                    dense: true,
                    onTap: () => _pickRelation(m),
                    title: Text('#${m.number} ${m.name}${m.company.isNotEmpty ? ' · ${m.company}' : ''}',
                        maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13.5)),
                    trailing: Text(m.phone, style: const TextStyle(fontSize: 12, color: AppColors.textSecondary)),
                  ),
              ],
            ),
          ),
        const Padding(
          padding: EdgeInsets.only(top: 6),
          child: Text('Leave empty for a general task.', style: TextStyle(fontSize: 12, color: AppColors.textLight)),
        ),
      ],
    );
  }

  Widget _assigneeField() {
    final items = _staff.isEmpty ? [_assignee] : _staff;
    return DropdownButtonFormField<String>(
      borderRadius: BorderRadius.circular(12),
      dropdownColor: Colors.white,
      menuMaxHeight: 380,
      value: items.contains(_assignee) ? _assignee : null,
      isExpanded: true,
      decoration: _underline(),
      icon: const Icon(Icons.keyboard_arrow_down, color: Color(0xFF757575)),
      items: items
          .map((s) => DropdownMenuItem(
                value: s,
                child: Text(s == CrmTaskService.me ? '$s (me)' : s, style: const TextStyle(fontSize: 15)),
              ))
          .toList(),
      onChanged: (v) => setState(() => _assignee = v ?? _assignee),
    );
  }

  Widget _pickerBox(String text, IconData icon, VoidCallback onTap) => InkWell(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD6D6D6)))),
          child: Row(children: [
            Expanded(
              child: Text(text, style: const TextStyle(fontSize: 15, color: Color(0xFF212121), fontWeight: FontWeight.w500)),
            ),
            Icon(icon, color: Colors.grey, size: 20),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final title = _isEdit ? 'Edit Task' : (_canAssign ? 'Assign Task' : 'Schedule Follow-up');
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: kTaskBlue,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
        title: Text(title, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18)),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
        children: [
          _label('For (lead / customer)'),
          const SizedBox(height: 8),
          _relationField(),
          const SizedBox(height: 24),

          if (_canAssign) ...[
            _label('Assign to', required: true),
            _assigneeField(),
            const SizedBox(height: 24),
          ],

          _label('When', required: true),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final c in _chips)
                _choice(c.$1, _date == _today.add(Duration(days: c.$2)),
                    () => setState(() => _date = _today.add(Duration(days: c.$2)))),
            ],
          ),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: _pickerBox(DateFormat('dd-MMM-yyyy').format(_date), Icons.calendar_month_outlined, _pickDate)),
            const SizedBox(width: 20),
            Expanded(child: _pickerBox(_time.format(context), Icons.access_time, _pickTime)),
          ]),
          const SizedBox(height: 24),

          _label('Type'),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final t in kTaskTypes)
                _choice(kTaskTypeLabels[t]!, _type == t, () => setState(() => _type = t), icon: taskTypeIcon(t)),
            ],
          ),
          const SizedBox(height: 24),

          _label('Priority'),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            children: [
              for (final p in const ['low', 'medium', 'high'])
                _choice(p[0].toUpperCase() + p.substring(1), _priority == p, () => setState(() => _priority = p)),
            ],
          ),
          const SizedBox(height: 24),

          _label('Task / note', required: true),
          TextField(
            controller: _titleController,
            minLines: 2,
            maxLines: 5,
            keyboardType: TextInputType.multiline,
            textCapitalization: TextCapitalization.sentences,
            style: const TextStyle(fontSize: 15, color: Color(0xFF212121)),
            decoration: _underline(hint: 'e.g. Customer said call after 10 days for price'),
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
          child: SizedBox(
            height: 50,
            child: ElevatedButton(
              onPressed: _saving ? null : _save,
              style: ElevatedButton.styleFrom(
                backgroundColor: kTaskBlue,
                foregroundColor: Colors.white,
                elevation: 0,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              child: _saving
                  ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                  : Text(_isEdit ? 'Save Changes' : 'Save Task', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            ),
          ),
        ),
      ),
    );
  }
}
