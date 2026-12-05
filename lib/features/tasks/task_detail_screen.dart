import '../../widgets/app_snack.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/di/injection_container.dart';
import '../../theme/app_colors.dart';
import '../../widgets/app_dialogs.dart';
import '../crm/data/models/customer_model.dart';
import '../../core/services/lead_stages_service.dart';
import '../crm/data/services/message_templates.dart';
import '../crm/presentation/widgets/send_message_sheet.dart';
import '../crm/presentation/bloc/customer_bloc.dart';
import '../crm/presentation/screens/customer_detail_screen.dart';
import 'crm_task_service.dart';
import 'task_form_screen.dart';
import 'task_widgets.dart';

/// One task (web TaskDetailModal): details, the lead / customer it is for, Complete / Reschedule with a note,
/// notes, Reopen, Admin Edit, Delete. Pops `true` when something changed.
class CrmTaskDetailScreen extends StatefulWidget {
  final CrmTask task;
  /// opened from inside that lead / customer: no "Open lead" button
  final bool fromRelated;
  const CrmTaskDetailScreen({super.key, required this.task, this.fromRelated = false});

  @override
  State<CrmTaskDetailScreen> createState() => _CrmTaskDetailScreenState();
}

class _CrmTaskDetailScreenState extends State<CrmTaskDetailScreen> {
  late CrmTask _task = widget.task;
  TaskSettings _settings = const TaskSettings();
  final _noteController = TextEditingController();
  bool _busy = false;
  bool _changed = false;

  @override
  void initState() {
    super.initState();
    CrmTaskService.settings().then((s) {
      if (mounted) setState(() => _settings = s);
    });
  }

  @override
  void dispose() {
    _noteController.dispose();
    super.dispose();
  }

  void _toast(String msg, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(
      content: Text(msg),
      backgroundColor: error ? Colors.red : AppColors.success,
      behavior: SnackBarBehavior.floating,
    ));
  }

  Future<void> _run(Future<void> Function() fn) async {
    setState(() => _busy = true);
    try {
      await fn();
      _changed = true;
    } catch (e) {
      _toast('Could not save: $e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // ── actions ──

  Future<void> _addNote() async {
    final text = _noteController.text.trim();
    if (text.isEmpty) return;
    await _run(() async {
      final notes = await CrmTaskService.addNote(_task, text);
      _noteController.clear();
      setState(() => _task = _task.copyWith(notes: notes));
    });
  }

  Future<void> _complete() async {
    final note = await _noteSheet(
      title: 'Complete task',
      hint: 'Note (optional): what happened?',
      button: 'Mark as complete',
    );
    if (note == null) return;
    CrmTask? done;
    await _run(() async {
      done = await CrmTaskService.complete(_task, note);
      setState(() => _task = done!);
    });
    if (done == null || !mounted) return;
    _toast('Task completed.');
    // automatic follow-ups: the next step, or the end-of-cycle choice
    try {
      final r = await FollowupEngine.afterComplete(done!, note);
      if (!mounted) return;
      if (r.next != null) {
        _toast('Next: ${r.next!.followupLabel} on ${DateFormat('dd MMM').format(r.next!.dueAt)}.');
      }
      if (r.ask) await _cycleDecision(done!);
    } catch (e) {
      if (mounted) _toast('Task completed, but the next follow-up could not be scheduled.', error: true);
    }
  }

  Future<void> _cycleDecision(CrmTask task) async {
    final rel = task.related;
    final choice = await showDialog<String>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: const Text('Follow-up cycle finished', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'All ${task.autoTotal ?? 0} follow-ups of cycle ${task.autoCycle ?? 1} are done'
              '${rel != null ? ' for ${rel.name}${rel.company.isNotEmpty ? ' (${rel.company})' : ''}' : ''}. What next?',
              style: const TextStyle(fontSize: 14, color: AppColors.textPrimary, height: 1.4),
            ),
            const SizedBox(height: 16),
            _decisionTile(ctx, 'repeat', Icons.refresh, kTaskBlue, 'Repeat the cycle', 'Start the same follow-ups again for this lead.'),
            const SizedBox(height: 10),
            _decisionTile(ctx, 'disqualify', Icons.person_off_outlined, AppColors.error, 'Move to Disqualified',
                'The lead moves to the Disqualified stage. No more follow-ups.'),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, 'skip'),
            child: const Text('Skip: no more automatic follow-ups', style: TextStyle(color: AppColors.textSecondary)),
          ),
        ],
      ),
    );
    if (!mounted) return;
    await _run(() async {
      if (choice == 'repeat') {
        final next = await FollowupEngine.repeatCycle(task);
        if (next != null && mounted) {
          _toast('Cycle ${next.autoCycle} started: ${next.followupLabel} on ${DateFormat('dd MMM').format(next.dueAt)}.');
        }
      } else if (choice == 'disqualify') {
        await FollowupEngine.disqualify(task);
        if (mounted) _toast('Lead moved to Disqualified.');
      } else {
        await FollowupEngine.stopCycle(task);
      }
    });
  }

  Widget _decisionTile(BuildContext ctx, String value, IconData icon, Color color, String title, String sub) => InkWell(
        onTap: () => Navigator.pop(ctx, value),
        borderRadius: BorderRadius.circular(10),
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(border: Border.all(color: AppColors.border), borderRadius: BorderRadius.circular(10)),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(icon, color: color, size: 20),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppColors.textPrimary)),
                const SizedBox(height: 2),
                Text(sub, style: const TextStyle(fontSize: 12.5, color: AppColors.textSecondary)),
              ]),
            ),
          ]),
        ),
      );

  Future<void> _reschedule() async {
    final r = await showModalBottomSheet<({DateTime due, String note})>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => _RescheduleSheet(currentDue: _task.dueAt),
    );
    if (r == null) return;
    await _run(() async {
      final t = await CrmTaskService.reschedule(_task, r.due, r.note);
      setState(() => _task = t);
    });
    if (mounted) _toast('Task rescheduled.');
  }

  Future<String?> _noteSheet({required String title, required String hint, required String button}) {
    return showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => _NoteSheet(title: title, hint: hint, button: button),
    );
  }

  Future<void> _reopen() async {
    await _run(() async {
      final t = await CrmTaskService.reopen(_task);
      setState(() => _task = t);
    });
  }

  Future<void> _edit() async {
    final updated = await Navigator.push<CrmTask>(
      context,
      MaterialPageRoute(builder: (_) => TaskFormScreen(existing: _task)),
    );
    if (updated != null && mounted) {
      setState(() {
        _task = updated;
        _changed = true;
      });
    }
  }

  Future<void> _delete() async {
    final ok = await AppDialogs.confirm(
      context,
      title: 'Delete task?',
      message: 'Delete this task? This cannot be undone.',
      confirmText: 'Delete',
      icon: Icons.delete_outline,
      destructive: true,
    );
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    try {
      await CrmTaskService.delete(_task.id);
      if (!mounted) return;
      _toast('Task deleted.');
      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      _toast('Could not delete: $e', error: true);
    }
  }

  Future<void> _openRelated() async {
    final rel = _task.related;
    if (rel == null) return;
    if (rel.isLead) {
      await context.push('/leads/${rel.id}');
      return;
    }
    try {
      final row = await Supabase.instance.client.from('customers').select('*').eq('id', rel.id).single();
      if (!mounted) return;
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => BlocProvider.value(
            value: sl<CustomerBloc>(),
            child: CustomerDetailScreen(customer: CustomerModel.fromJson(row)),
          ),
        ),
      );
    } catch (e) {
      if (mounted) _toast('Could not open the customer: $e', error: true);
    }
  }

  // ── UI ──

  Widget _info(String label, String value, {Color? color}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 100, child: Text(label, style: const TextStyle(fontSize: 13, color: AppColors.textSecondary))),
          Expanded(
            child: Text(value,
                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: color ?? AppColors.textPrimary)),
          ),
        ]),
      );

  BoxDecoration get _card => BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.border),
      );

  @override
  Widget build(BuildContext context) {
    final t = _task;
    final rel = t.related;
    final canEdit = CrmTaskService.canEdit(_settings);
    final canDelete = CrmTaskService.canDelete(t, _settings);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.pop(context, _changed);
      },
      child: Scaffold(
        backgroundColor: AppColors.background,
        appBar: AppBar(
          backgroundColor: kTaskBlue,
          elevation: 0,
          leading: IconButton(
            icon: const Icon(Icons.arrow_back, color: Colors.white),
            onPressed: () => Navigator.pop(context, _changed),
          ),
          title: const Text('Task Details', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18)),
          actions: [
            if (canEdit && !t.isCancelled)
              IconButton(
                icon: const Icon(Icons.edit_outlined, color: Colors.white),
                tooltip: 'Edit',
                onPressed: _busy ? null : _edit,
              ),
            if (canDelete)
              IconButton(
                icon: const Icon(Icons.delete_outline, color: Colors.white),
                tooltip: 'Delete',
                onPressed: _busy ? null : _delete,
              ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          children: [
            // the task
            Container(
              padding: const EdgeInsets.all(14),
              decoration: _card,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(color: AppColors.primaryContainer, borderRadius: BorderRadius.circular(8)),
                      child: Icon(taskTypeIcon(t.type), color: kTaskBlue, size: 20),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(t.title,
                          style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, color: AppColors.textPrimary, height: 1.35)),
                    ),
                    const SizedBox(width: 8),
                    TaskStatusChip(t),
                  ]),
                  if (t.followupLabel.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    FollowupLabelChip('${t.followupLabel} · automatic'),
                  ],
                  const Divider(height: 24),
                  _info('Due', fmtTaskFull(t.dueAt), color: t.isOverdue ? const Color(0xFFE11D48) : null),
                  _info('Type', kTaskTypeLabels[t.type] ?? t.type),
                  _info('Assigned to', t.assignedTo),
                  _info('Priority', t.priority[0].toUpperCase() + t.priority.substring(1)),
                  if (t.assignedBy.isNotEmpty && t.assignedBy != t.assignedTo) _info('Given by', t.assignedBy),
                  if (t.isDone && t.completedAt != null)
                    _info('Done', '${fmtTaskFull(t.completedAt!)}${t.completedBy.isNotEmpty ? ' · ${t.completedBy}' : ''}'),
                ],
              ),
            ),
            const SizedBox(height: 12),

            // who it is for
            if (rel != null)
              Container(
                padding: const EdgeInsets.all(14),
                decoration: _card,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(rel.kind.toUpperCase(),
                        style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textSecondary, letterSpacing: 0.5)),
                    const SizedBox(height: 4),
                    Text('${rel.number.isNotEmpty ? '#${rel.number} ' : ''}${rel.name}',
                        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: AppColors.textPrimary)),
                    if (rel.company.isNotEmpty)
                      Text(rel.company, style: const TextStyle(fontSize: 13, color: AppColors.textSecondary)),
                    if (rel.phone.isNotEmpty)
                      Text(rel.phone, style: const TextStyle(fontSize: 13, color: AppColors.textSecondary)),
                    const SizedBox(height: 12),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      if (rel.phone.isNotEmpty)
                        _smallButton(Icons.call_outlined, 'Call', kTaskBlue,
                            () => launchUrl(Uri(scheme: 'tel', path: rel.phone.replaceAll(RegExp(r'[^0-9+]'), '')))),
                      if (rel.phone.isNotEmpty)
                        _smallButton(Icons.chat_outlined, 'WhatsApp', const Color(0xFF059669),
                            // web TaskBoard: the company's Leads / Customers WhatsApp templates
                            () => SendMessageSheet.show(
                                  context,
                                  channel: 'whatsapp',
                                  module: rel.isLead ? 'Leads' : 'Customers',
                                  target: MessageTarget(
                                    name: rel.name,
                                    company: rel.company,
                                    phone: rel.phone,
                                    staffName: rel.staffName,
                                    id: rel.number,
                                    stage: rel.isLead && rel.stage.isNotEmpty ? LeadStagesService.instance.of(rel.stage).name : '',
                                  ),
                                )),
                      if (!widget.fromRelated)
                        _smallButton(Icons.open_in_new, 'Open ${rel.kind.toLowerCase()}', AppColors.textSecondary, _openRelated,
                            outlined: true),
                    ]),
                  ],
                ),
              )
            else
              Container(
                padding: const EdgeInsets.all(14),
                decoration: _card,
                child: Text(
                  t.leadId != null
                      ? 'Lead (not visible to you)'
                      : (t.customerId != null ? 'Customer (not visible to you)' : 'General task (no lead / customer)'),
                  style: const TextStyle(fontSize: 13.5, color: AppColors.textSecondary),
                ),
              ),
            const SizedBox(height: 12),

            // notes
            Container(
              padding: const EdgeInsets.all(14),
              decoration: _card,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('NOTES',
                      style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textSecondary, letterSpacing: 0.5)),
                  const SizedBox(height: 8),
                  if (t.notes.isEmpty)
                    const Text('No notes yet.', style: TextStyle(fontSize: 13.5, color: AppColors.textLight)),
                  for (final n in t.notes.reversed)
                    Container(
                      width: double.infinity,
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF8FAFC),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: const Color(0xFFF1F5F9)),
                      ),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [
                          Expanded(
                            child: Text('${n.kindLabel} · ${n.by}',
                                style: const TextStyle(fontSize: 11.5, color: AppColors.textLight)),
                          ),
                          if (n.at != null)
                            Text(fmtTaskFull(n.at!), style: const TextStyle(fontSize: 11.5, color: AppColors.textLight)),
                        ]),
                        const SizedBox(height: 3),
                        Text(n.text, style: const TextStyle(fontSize: 13.5, color: AppColors.textPrimary)),
                      ]),
                    ),
                  if (!t.isCancelled)
                    Row(children: [
                      Expanded(
                        child: TextField(
                          controller: _noteController,
                          textCapitalization: TextCapitalization.sentences,
                          onSubmitted: (_) => _addNote(),
                          decoration: InputDecoration(
                            hintText: 'Add a note…',
                            isDense: true,
                            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      IconButton.filled(
                        onPressed: _busy ? null : _addNote,
                        style: IconButton.styleFrom(backgroundColor: kTaskBlue),
                        icon: const Icon(Icons.send, color: Colors.white, size: 20),
                      ),
                    ]),
                ],
              ),
            ),
          ],
        ),
        bottomNavigationBar: t.isCancelled
            ? null
            : SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                  child: t.isPending
                      ? Row(children: [
                          Expanded(
                            child: SizedBox(
                              height: 50,
                              child: OutlinedButton.icon(
                                onPressed: _busy ? null : _reschedule,
                                icon: const Icon(Icons.event_repeat, size: 20),
                                label: const Text('Reschedule', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: kTaskBlue,
                                  side: const BorderSide(color: kTaskBlue),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: SizedBox(
                              height: 50,
                              child: ElevatedButton.icon(
                                onPressed: _busy ? null : _complete,
                                icon: const Icon(Icons.check, size: 20),
                                label: const Text('Complete', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AppColors.success,
                                  foregroundColor: Colors.white,
                                  iconColor: Colors.white,
                                  elevation: 0,
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                                ),
                              ),
                            ),
                          ),
                        ])
                      : SizedBox(
                          height: 50,
                          child: OutlinedButton.icon(
                            onPressed: _busy ? null : _reopen,
                            icon: const Icon(Icons.undo, size: 20),
                            label: const Text('Reopen task', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                            style: OutlinedButton.styleFrom(
                              foregroundColor: kTaskBlue,
                              side: const BorderSide(color: kTaskBlue),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                            ),
                          ),
                        ),
                ),
              ),
      ),
    );
  }

  Widget _smallButton(IconData icon, String label, Color color, VoidCallback onTap, {bool outlined = false}) => SizedBox(
        height: 36,
        child: outlined
            ? OutlinedButton.icon(
                onPressed: onTap,
                icon: Icon(icon, size: 16),
                label: Text(label),
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppColors.textPrimary,
                  side: const BorderSide(color: AppColors.border),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
              )
            : ElevatedButton.icon(
                onPressed: onTap,
                icon: Icon(icon, size: 16),
                label: Text(label),
                style: ElevatedButton.styleFrom(
                  backgroundColor: color,
                  foregroundColor: Colors.white,
                  iconColor: Colors.white,
                  elevation: 0,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
              ),
      );
}

/// Reschedule sheet: quick +days chips, date / time pickers and an optional note.
/// It owns its note controller, so the controller lives as long as the sheet (also while it slides away).
class _RescheduleSheet extends StatefulWidget {
  final DateTime currentDue;
  const _RescheduleSheet({required this.currentDue});

  @override
  State<_RescheduleSheet> createState() => _RescheduleSheetState();
}

class _RescheduleSheetState extends State<_RescheduleSheet> {
  final _noteCtrl = TextEditingController();
  late final DateTime _today;
  late DateTime _date;
  late TimeOfDay _time;

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _today = DateTime(now.year, now.month, now.day);
    final d = widget.currentDue;
    _date = d.isAfter(now) ? DateTime(d.year, d.month, d.day) : _today.add(const Duration(days: 1));
    _time = TimeOfDay(hour: d.hour, minute: d.minute);
  }

  @override
  void dispose() {
    _noteCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(context).viewInsets.bottom + 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('Reschedule', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          const SizedBox(height: 14),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final n in const [1, 3, 7, 10, 15, 30])
              ActionChip(
                label: Text('+$n day${n > 1 ? 's' : ''}'),
                backgroundColor: _date == _today.add(Duration(days: n)) ? kTaskBlue : const Color(0xFFE8EAF6),
                labelStyle: TextStyle(
                    fontWeight: FontWeight.w600,
                    color: _date == _today.add(Duration(days: n)) ? Colors.white : kTaskBlue),
                side: BorderSide.none,
                onPressed: () => setState(() => _date = _today.add(Duration(days: n))),
              ),
          ]),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                icon: const Icon(Icons.calendar_month_outlined, size: 18),
                label: Text(DateFormat('dd-MMM-yyyy').format(_date)),
                onPressed: () async {
                  final p = await showDatePicker(
                      context: context, initialDate: _date, firstDate: _today, lastDate: DateTime(_today.year + 5));
                  if (p != null && mounted) setState(() => _date = p);
                },
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: OutlinedButton.icon(
                icon: const Icon(Icons.access_time, size: 18),
                label: Text(_time.format(context)),
                onPressed: () async {
                  final p = await showTimePicker(context: context, initialTime: _time);
                  if (p != null && mounted) setState(() => _time = p);
                },
              ),
            ),
          ]),
          const SizedBox(height: 12),
          TextField(
            controller: _noteCtrl,
            minLines: 2,
            maxLines: 4,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(
              hintText: 'Note (optional): why is it moved?',
              border: OutlineInputBorder(),
              isDense: true,
            ),
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: ElevatedButton(
              onPressed: () => Navigator.pop(context, (
                due: DateTime(_date.year, _date.month, _date.day, _time.hour, _time.minute),
                note: _noteCtrl.text,
              )),
              style: ElevatedButton.styleFrom(
                backgroundColor: kTaskBlue,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              child: const Text('Save new date', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
            ),
          ),
        ],
      ),
    );
  }
}

/// Sheet with one note box and a button (Complete task). Pops the typed text, or null when closed.
class _NoteSheet extends StatefulWidget {
  final String title;
  final String hint;
  final String button;
  const _NoteSheet({required this.title, required this.hint, required this.button});

  @override
  State<_NoteSheet> createState() => _NoteSheetState();
}

class _NoteSheetState extends State<_NoteSheet> {
  final _ctrl = TextEditingController();

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(context).viewInsets.bottom + 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(widget.title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          const SizedBox(height: 14),
          TextField(
            controller: _ctrl,
            autofocus: true,
            minLines: 2,
            maxLines: 4,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(hintText: widget.hint, border: const OutlineInputBorder(), isDense: true),
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: ElevatedButton(
              onPressed: () => Navigator.pop(context, _ctrl.text),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.success,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              child: Text(widget.button, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
            ),
          ),
        ],
      ),
    );
  }
}
