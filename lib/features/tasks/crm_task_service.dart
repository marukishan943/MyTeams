import '../../core/services/notification_service.dart';
import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../core/services/lead_stages_service.dart';
import '../../core/services/role_permission_service.dart';

/// Tasks & follow-ups — the same `crm_tasks` table, fields and rules the web portal's Tasks module uses
/// (row-level security: Admin all, Manager own + team, Staff own).

const List<String> kTaskTypes = ['call', 'whatsapp', 'meeting', 'visit', 'other'];
const Map<String, String> kTaskTypeLabels = {
  'call': 'Call',
  'whatsapp': 'WhatsApp',
  'meeting': 'Meeting',
  'visit': 'Visit',
  'other': 'Other',
};
const List<String> kTaskPriorities = ['low', 'medium', 'high'];

/// name written as "given by" on automatic follow-ups (same as the web)
const String kAutoFollowupName = 'Auto follow-up';

class TaskNote {
  final String text;
  final String by;
  final DateTime? at;
  /// note | complete | reschedule
  final String kind;
  const TaskNote({required this.text, required this.by, this.at, this.kind = 'note'});

  factory TaskNote.fromJson(Map j) => TaskNote(
        text: (j['text'] ?? '').toString(),
        by: (j['by'] ?? '').toString(),
        at: DateTime.tryParse((j['at'] ?? '').toString())?.toLocal(),
        kind: (j['kind'] ?? 'note').toString(),
      );

  Map<String, dynamic> toJson() => {
        'text': text,
        'by': by,
        'at': (at ?? DateTime.now()).toUtc().toIso8601String(),
        'kind': kind,
      };

  String get kindLabel => kind == 'complete' ? 'Completed' : (kind == 'reschedule' ? 'Rescheduled' : 'Note');
}

/// the lead / customer a task is for (read together with the task)
class TaskRelated {
  /// Lead | Customer
  final String kind;
  final String id;
  final String name;
  final String company;
  final String phone;
  final String number;
  final String staffName;
  final String stage;
  const TaskRelated({
    required this.kind,
    required this.id,
    required this.name,
    this.company = '',
    this.phone = '',
    this.number = '',
    this.staffName = '',
    this.stage = '',
  });
  bool get isLead => kind == 'Lead';
}

class CrmTask {
  final String id;
  final String? leadId;
  final String? customerId;
  final String title;
  final String type;
  final String priority;
  final String assignedTo;
  final String assignedBy;
  final DateTime dueAt;
  /// pending | done | cancelled
  final String status;
  final DateTime? completedAt;
  final String completedBy;
  final DateTime? createdAt;
  final String? autoStage;
  final int? autoStep;
  final int? autoTotal;
  final int? autoCycle;
  final List<TaskNote> notes;
  /// null when the task is general, or the lead / customer is not visible to this user
  final TaskRelated? related;

  const CrmTask({
    required this.id,
    this.leadId,
    this.customerId,
    required this.title,
    this.type = 'call',
    this.priority = 'medium',
    required this.assignedTo,
    this.assignedBy = '',
    required this.dueAt,
    this.status = 'pending',
    this.completedAt,
    this.completedBy = '',
    this.createdAt,
    this.autoStage,
    this.autoStep,
    this.autoTotal,
    this.autoCycle,
    this.notes = const [],
    this.related,
  });

  static int? _int(dynamic v) => v is num ? v.toInt() : int.tryParse('${v ?? ''}');
  static String? _id(dynamic v) {
    final s = (v ?? '').toString();
    return s.isEmpty ? null : s;
  }

  factory CrmTask.fromJson(Map<String, dynamic> j) {
    TaskRelated? rel;
    final l = j['lead'];
    final c = j['customer'];
    if (l is Map) {
      rel = TaskRelated(
        kind: 'Lead',
        id: (l['id'] ?? j['lead_id'] ?? '').toString(),
        name: (l['name'] ?? '').toString(),
        company: (l['company'] ?? '').toString(),
        phone: (l['phone'] ?? '').toString(),
        number: (l['lead_number'] ?? '').toString(),
        staffName: (l['staff_name'] ?? '').toString(),
        stage: (l['stage'] ?? '').toString(),
      );
    } else if (c is Map) {
      rel = TaskRelated(
        kind: 'Customer',
        id: (c['id'] ?? j['customer_id'] ?? '').toString(),
        name: (c['name'] ?? '').toString(),
        company: (c['company'] ?? '').toString(),
        phone: (c['phone'] ?? '').toString(),
        number: (c['customer_number'] ?? '').toString(),
        staffName: (c['staff_name'] ?? '').toString(),
      );
    }
    final rawNotes = j['notes'];
    return CrmTask(
      id: (j['id'] ?? '').toString(),
      leadId: _id(j['lead_id']),
      customerId: _id(j['customer_id']),
      title: (j['title'] ?? '').toString(),
      type: kTaskTypes.contains(j['type']) ? j['type'].toString() : 'other',
      priority: kTaskPriorities.contains(j['priority']) ? j['priority'].toString() : 'medium',
      assignedTo: (j['assigned_to'] ?? '').toString(),
      assignedBy: (j['assigned_by'] ?? '').toString(),
      dueAt: DateTime.tryParse((j['due_at'] ?? '').toString())?.toLocal() ?? DateTime.now(),
      status: (j['status'] ?? 'pending').toString(),
      completedAt: DateTime.tryParse((j['completed_at'] ?? '').toString())?.toLocal(),
      completedBy: (j['completed_by'] ?? '').toString(),
      createdAt: DateTime.tryParse((j['created_at'] ?? '').toString())?.toLocal(),
      autoStage: _id(j['auto_stage']),
      autoStep: _int(j['auto_step']),
      autoTotal: _int(j['auto_total']),
      autoCycle: _int(j['auto_cycle']),
      notes: rawNotes is List ? rawNotes.whereType<Map>().map(TaskNote.fromJson).toList() : const [],
      related: rel,
    );
  }

  CrmTask copyWith({
    String? title,
    String? type,
    String? priority,
    String? assignedTo,
    DateTime? dueAt,
    String? status,
    DateTime? completedAt,
    String? completedBy,
    bool clearCompleted = false,
    List<TaskNote>? notes,
  }) =>
      CrmTask(
        id: id,
        leadId: leadId,
        customerId: customerId,
        title: title ?? this.title,
        type: type ?? this.type,
        priority: priority ?? this.priority,
        assignedTo: assignedTo ?? this.assignedTo,
        assignedBy: assignedBy,
        dueAt: dueAt ?? this.dueAt,
        status: status ?? this.status,
        completedAt: clearCompleted ? null : (completedAt ?? this.completedAt),
        completedBy: clearCompleted ? '' : (completedBy ?? this.completedBy),
        createdAt: createdAt,
        autoStage: autoStage,
        autoStep: autoStep,
        autoTotal: autoTotal,
        autoCycle: autoCycle,
        notes: notes ?? this.notes,
        related: related,
      );

  bool get isPending => status == 'pending';
  bool get isDone => status == 'done';
  bool get isCancelled => status == 'cancelled';
  bool get isOverdue => isPending && dueAt.isBefore(DateTime.now());
  bool get isAuto => (autoStage ?? '').isNotEmpty && (autoStep ?? 0) > 0;

  /// "1st follow-up of 3", "Repeat follow-up 2" … (empty for tasks made by hand) — same text as the web
  String get followupLabel {
    if (!isAuto) return '';
    final total = autoTotal ?? 0;
    final step = autoStep!;
    final cycle = (autoCycle ?? 0) > 1 ? ' · cycle $autoCycle' : '';
    if (total > 0 && step <= total) return '${_ordinal(step)} follow-up of $total$cycle';
    return 'Repeat follow-up ${total > 0 ? step - total : step}$cycle';
  }

  static String _ordinal(int n) => '$n${n == 1 ? 'st' : n == 2 ? 'nd' : n == 3 ? 'rd' : 'th'}';
}

/// One stage's automatic follow-up cycle (web lib/followupRules.ts).
class FollowupStep {
  final int days;
  final String type;
  const FollowupStep(this.days, this.type);
}

class StageFollowupRule {
  final List<FollowupStep> steps;
  /// ask | repeat | stop
  final String end;
  final int repeatDays;
  final String repeatType;
  const StageFollowupRule({required this.steps, this.end = 'stop', this.repeatDays = 0, this.repeatType = 'call'});

  static StageFollowupRule? fromJson(dynamic j) {
    if (j is! Map || j['steps'] is! List) return null;
    final steps = <FollowupStep>[];
    for (final s in j['steps'] as List) {
      if (s is Map) {
        final d = s['days'] is num ? (s['days'] as num).toInt() : int.tryParse('${s['days']}') ?? 0;
        steps.add(FollowupStep(d, kTaskTypes.contains(s['type']) ? s['type'].toString() : 'call'));
      }
    }
    return StageFollowupRule(
      steps: steps,
      end: (j['end'] ?? 'stop').toString(),
      repeatDays: j['repeatDays'] is num ? (j['repeatDays'] as num).toInt() : 0,
      repeatType: kTaskTypes.contains(j['repeatType']) ? j['repeatType'].toString() : 'call',
    );
  }
}

const Map<String, StageFollowupRule> kDefaultFollowupRules = {
  'contacted': StageFollowupRule(
    steps: [FollowupStep(2, 'whatsapp'), FollowupStep(7, 'call'), FollowupStep(15, 'call')],
    end: 'ask',
  ),
  'proposalSent': StageFollowupRule(
    steps: [FollowupStep(2, 'call'), FollowupStep(7, 'call'), FollowupStep(15, 'call')],
    end: 'repeat',
    repeatDays: 10,
    repeatType: 'call',
  ),
  'sampleSent': StageFollowupRule(
    steps: [FollowupStep(2, 'call'), FollowupStep(5, 'call'), FollowupStep(5, 'call')],
    end: 'repeat',
    repeatDays: 10,
    repeatType: 'call',
  ),
  'converted': StageFollowupRule(
    steps: [FollowupStep(25, 'call')],
    end: 'repeat',
    repeatDays: 35,
    repeatType: 'call',
  ),
};

/// company switches for tasks (company_settings.feature_flags) and its follow-up rules
class TaskSettings {
  final bool taskManager;
  final bool autoFollowups;
  final Map<String, StageFollowupRule> rules;
  const TaskSettings({this.taskManager = false, this.autoFollowups = false, this.rules = kDefaultFollowupRules});
}

class CrmTaskService {
  CrmTaskService._();

  static SupabaseClient get _db => Supabase.instance.client;
  static String get me => RolePermissionService.instance.userName;
  static String get _now => DateTime.now().toUtc().toIso8601String();

  /// tasks changed: the phone's reminders are planned again
  static void _changed() => NotificationService.instance.syncSoon();

  static const _base =
      'id,lead_id,customer_id,title,type,priority,assigned_to,assigned_by,due_at,status,completed_at,completed_by,created_at,notes,'
      'auto_stage,auto_step,auto_total,auto_cycle';
  static const _withRelated =
      '$_base,lead:leads(id,name,company,phone,lead_number,staff_name,stage),customer:customers(id,name,company,phone,customer_number,staff_name)';

  // ── settings ──
  static TaskSettings? _settings;
  static DateTime? _settingsAt;

  static Future<TaskSettings> settings({bool force = false}) async {
    if (!force && _settings != null && _settingsAt != null && DateTime.now().difference(_settingsAt!).inMinutes < 5) {
      return _settings!;
    }
    try {
      final row = await _db.from('company_settings').select('*').limit(1).maybeSingle();
      final flags = row?['feature_flags'];
      final custom = row?['followup_rules'];
      var rules = kDefaultFollowupRules;
      if (custom is Map && custom.isNotEmpty) {
        final parsed = <String, StageFollowupRule>{};
        custom.forEach((k, v) {
          final r = StageFollowupRule.fromJson(v);
          if (r != null) parsed[k.toString()] = r;
        });
        if (parsed.isNotEmpty) rules = parsed;
      }
      final tm = flags is Map && flags['task_manager'] == true;
      _settings = TaskSettings(taskManager: tm, autoFollowups: tm && flags['auto_followups'] == true, rules: rules);
      _settingsAt = DateTime.now();
    } catch (_) {
      _settings ??= const TaskSettings();
    }
    return _settings!;
  }

  // ── reading ──

  /// pending tasks + the ones finished in the last 30 days (web fetchTasks)
  static Future<List<CrmTask>> fetchTasks() async {
    final since = DateTime.now().subtract(const Duration(days: 30)).toUtc().toIso8601String();
    const page = 1000;
    final all = <CrmTask>[];
    for (var from = 0;; from += page) {
      final rows = await _db
          .from('crm_tasks')
          .select(_withRelated)
          .or('status.eq.pending,completed_at.gte.$since')
          .order('due_at', ascending: true)
          .order('id')
          .range(from, from + page - 1) as List<dynamic>;
      all.addAll(rows.map((r) => CrmTask.fromJson(Map<String, dynamic>.from(r as Map))));
      if (rows.length < page) break;
    }
    return all;
  }

  /// every task of one lead / customer (also cancelled ones): the follow-up log
  static Future<List<CrmTask>> fetchFor({String? leadId, String? customerId}) async {
    var q = _db.from('crm_tasks').select(_withRelated);
    q = leadId != null ? q.eq('lead_id', leadId) : q.eq('customer_id', customerId ?? '');
    final rows = await q.order('created_at', ascending: true) as List<dynamic>;
    return rows.map((r) => CrmTask.fromJson(Map<String, dynamic>.from(r as Map))).toList();
  }

  /// people a task can be given to: active users (a Manager only their own team)
  static Future<List<String>> assignableStaff(List<String> all) async {
    if (RolePermissionService.instance.isAdmin) return all;
    try {
      final res = await _db.rpc('visible_staff_names');
      if (res is List) {
        final visible = res.map((e) => e.toString().trim().toLowerCase()).toSet();
        return all.where((n) => visible.contains(n.trim().toLowerCase())).toList();
      }
    } catch (_) {}
    return all;
  }

  // ── writing ──

  static Future<CrmTask> createTask({
    required String title,
    required String type,
    required String priority,
    required String assignedTo,
    required String assignedBy,
    required DateTime dueAt,
    String? leadId,
    String? customerId,
    String? autoStage,
    int? autoStep,
    int? autoTotal,
    int? autoCycle,
  }) async {
    final row = await _db.from('crm_tasks').insert({
      'title': title,
      'type': type,
      'priority': priority,
      'assigned_to': assignedTo,
      'assigned_by': assignedBy,
      'due_at': dueAt.toUtc().toIso8601String(),
      'lead_id': leadId,
      'customer_id': customerId,
      if (autoStage != null) ...{
        'auto_stage': autoStage,
        'auto_step': autoStep,
        'auto_total': autoTotal,
        'auto_cycle': autoCycle,
      },
    }).select(_withRelated).single();
    _changed();
    return CrmTask.fromJson(row);
  }

  static TaskNote _note(String text, String kind) => TaskNote(text: text.trim(), by: me, at: DateTime.now(), kind: kind);

  static Future<List<TaskNote>> addNote(CrmTask t, String text) async {
    final notes = [...t.notes, _note(text, 'note')];
    await _db.from('crm_tasks').update({'notes': notes.map((n) => n.toJson()).toList(), 'updated_at': _now}).eq('id', t.id);
    return notes;
  }

  static Future<CrmTask> complete(CrmTask t, String note) async {
    final now = DateTime.now();
    final patch = <String, dynamic>{
      'status': 'done',
      'completed_at': now.toUtc().toIso8601String(),
      'completed_by': me,
      'updated_at': _now,
    };
    var notes = t.notes;
    if (note.trim().isNotEmpty) {
      notes = [...t.notes, _note(note, 'complete')];
      patch['notes'] = notes.map((n) => n.toJson()).toList();
    }
    await _db.from('crm_tasks').update(patch).eq('id', t.id);
    _changed();
    return t.copyWith(status: 'done', completedAt: now, completedBy: me, notes: notes);
  }

  static Future<CrmTask> reschedule(CrmTask t, DateTime due, String note) async {
    final patch = <String, dynamic>{'due_at': due.toUtc().toIso8601String(), 'updated_at': _now};
    var notes = t.notes;
    if (note.trim().isNotEmpty) {
      notes = [...t.notes, _note(note, 'reschedule')];
      patch['notes'] = notes.map((n) => n.toJson()).toList();
    }
    await _db.from('crm_tasks').update(patch).eq('id', t.id);
    _changed();
    return t.copyWith(dueAt: due, notes: notes);
  }

  static Future<CrmTask> reopen(CrmTask t) async {
    await _db
        .from('crm_tasks')
        .update({'status': 'pending', 'completed_at': null, 'completed_by': null, 'updated_at': _now}).eq('id', t.id);
    _changed();
    return t.copyWith(status: 'pending', clearCompleted: true);
  }

  /// Admin edit: what the task is, who it is for, when it is due (also written to the lead's history)
  static Future<CrmTask> update(CrmTask t,
      {required String title, required String type, required String priority, required String assignedTo, required DateTime dueAt}) async {
    await _db.from('crm_tasks').update({
      'title': title,
      'type': type,
      'priority': priority,
      'assigned_to': assignedTo,
      'due_at': dueAt.toUtc().toIso8601String(),
      'updated_at': _now,
    }).eq('id', t.id);
    if (t.leadId != null) {
      final changes = [
        if (!dueAt.isAtSameMomentAs(t.dueAt)) 'due ${_fmtDay(dueAt)}',
        if (assignedTo != t.assignedTo) 'now for $assignedTo',
        if (title != t.title) 'text changed',
        if (type != t.type) 'type $type',
        if (priority != t.priority) 'priority $priority',
      ];
      await FollowupEngine.logLeadEvent(
          t.leadId!, 'Task edited by $me: ${t.title}${changes.isNotEmpty ? ' (${changes.join(', ')})' : ''}');
    }
    _changed();
    return t.copyWith(title: title, type: type, priority: priority, assignedTo: assignedTo, dueAt: dueAt);
  }

  static Future<void> delete(String id) async {
    await _db.from('crm_tasks').delete().eq('id', id);
    _changed();
  }

  /// automatic follow-ups of a lead that are still waiting are replaced (kept as "cancelled" history)
  static Future<int> cancelPendingAuto(String leadId) async {
    final rows = await _db
        .from('crm_tasks')
        .update({'status': 'cancelled', 'updated_at': _now})
        .eq('lead_id', leadId)
        .eq('status', 'pending')
        .not('auto_stage', 'is', null)
        .select('id') as List<dynamic>;
    _changed();
    return rows.length;
  }

  /// the lead got a new sales executive: its waiting automatic follow-ups follow the lead
  static Future<void> reassignPendingAuto(String leadId, String staff) async {
    await _db
        .from('crm_tasks')
        .update({'assigned_to': staff, 'updated_at': _now})
        .eq('lead_id', leadId)
        .eq('status', 'pending')
        .not('auto_stage', 'is', null);
    _changed();
  }

  /// pending automatic follow-ups whose lead is no longer in the stage they were made for
  static Future<void> cancelStaleAuto(List<String> ids) async {
    if (ids.isEmpty) return;
    await _db
        .from('crm_tasks')
        .update({'status': 'cancelled', 'updated_at': _now})
        .inFilter('id', ids)
        .eq('status', 'pending')
        .not('auto_stage', 'is', null);
    _changed();
  }

  // ── who may do what (same rules as the web) ──

  static bool get canAssign => RolePermissionService.instance.isAdmin || RolePermissionService.instance.isManager;

  static bool canDelete(CrmTask t, TaskSettings s) {
    if (s.autoFollowups) {
      final allowed = RolePermissionService.instance.isAdmin || (t.assignedBy != kAutoFollowupName && t.assignedBy == me);
      // a finished task can be deleted only where Admin editing is on
      return allowed && (t.isPending || canEdit(s));
    }
    return t.isPending && (canAssign || t.assignedBy == me);
  }

  static bool canEdit(TaskSettings s) => s.autoFollowups && RolePermissionService.instance.isAdmin;
}

String _fmtDay(DateTime d) {
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${d.day.toString().padLeft(2, '0')} ${m[d.month - 1]} ${d.year}';
}

/// The automatic follow-up cycle (flag `auto_followups`), same steps as the web's followupEngine;
/// every step is also written to the lead's history.
class FollowupEngine {
  FollowupEngine._();

  static SupabaseClient get _db => Supabase.instance.client;
  static const Map<String, String> _typeWord = {
    'call': 'Call',
    'whatsapp': 'Message',
    'meeting': 'Meeting',
    'visit': 'Visit',
    'other': 'Follow-up',
  };

  static String _stageName(String key) => LeadStagesService.instance.of(key).name;

  /// shown in the lead's Notes; system notes are not counted as "contacted"
  static Future<void> logLeadEvent(String leadId, String content) async {
    try {
      await _db.from('lead_notes').insert({
        'lead_id': leadId,
        'content': content,
        'is_system': true,
        'staff_name': CrmTaskService.me,
        'created_at': DateTime.now().toUtc().toIso8601String(),
        if (_db.auth.currentUser?.id != null) 'user_id': _db.auth.currentUser!.id,
      });
    } catch (e) {
      debugPrint('Could not write the follow-up log: $e');
    }
  }

  static Future<CrmTask?> _scheduleStep({
    required String leadId,
    required String leadStaff,
    required String stage,
    required StageFollowupRule rule,
    required int step,
    required int cycle,
  }) async {
    final total = rule.steps.length;
    final inCycle = step <= total;
    final def = inCycle ? rule.steps[step - 1] : null;
    final days = def?.days ?? rule.repeatDays;
    if (days <= 0) return null;
    final type = def?.type ?? rule.repeatType;
    final assignee = leadStaff.trim().isNotEmpty ? leadStaff.trim() : CrmTaskService.me;
    final now = DateTime.now();
    final due = DateTime(now.year, now.month, now.day + days, 10);
    final label = inCycle ? 'Follow-up $step of $total' : 'Repeat follow-up ${step - total}';
    final stageName = _stageName(stage);
    final task = await CrmTaskService.createTask(
      title: '$label · $stageName · ${_typeWord[type]} the customer',
      type: type,
      priority: 'medium',
      assignedTo: assignee,
      assignedBy: kAutoFollowupName,
      dueAt: due,
      leadId: leadId,
      autoStage: stage,
      autoStep: step,
      autoTotal: total,
      autoCycle: cycle,
    );
    await logLeadEvent(leadId,
        '$label scheduled ($stageName${cycle > 1 ? ', cycle $cycle' : ''}): ${_typeWord[type]} on ${_fmtDay(due)} · $assignee');
    return task;
  }

  /// After a lead was added / saved anywhere in the app (web runLeadFollowups): a new stage cancels the
  /// waiting automatic follow-ups and starts the new stage's cycle; a new sales executive takes them over.
  /// Never throws: the lead is already saved.
  static Future<CrmTask?> afterLeadSaved({
    required String leadId,
    required String stage,
    required String staffName,
    String? previousStage,
    String? previousStaff,
    bool isNew = false,
  }) async {
    try {
      final s = await CrmTaskService.settings();
      if (!s.autoFollowups) return null;
      if (isNew || previousStage != stage) {
        final cancelled = await CrmTaskService.cancelPendingAuto(leadId);
        if (cancelled > 0) {
          await logLeadEvent(leadId,
              '$cancelled waiting follow-up${cancelled > 1 ? 's' : ''} cancelled (stage ${previousStage != null && previousStage.isNotEmpty ? '${_stageName(previousStage)} → ' : 'now '}${_stageName(stage)})');
        }
        final rule = s.rules[stage];
        if (rule == null || rule.steps.isEmpty) return null;
        return _scheduleStep(leadId: leadId, leadStaff: staffName, stage: stage, rule: rule, step: 1, cycle: 1);
      }
      if ((previousStaff ?? '') != staffName && staffName.isNotEmpty) {
        await CrmTaskService.reassignPendingAuto(leadId, staffName);
      }
    } catch (e) {
      debugPrint('Follow-up scheduling failed: $e');
    }
    return null;
  }

  /// An automatic follow-up was completed: the next one is scheduled, or `ask` = the cycle is over and the
  /// sales executive chooses (repeat / disqualify). Also writes the finished follow-up to the lead's history.
  static Future<({CrmTask? next, bool ask})> afterComplete(CrmTask task, String note) async {
    final s = await CrmTaskService.settings();
    if (task.leadId == null || !s.autoFollowups) return (next: null, ask: false);
    final label = task.isAuto
        ? (task.autoStep! <= (task.autoTotal ?? 0)
            ? 'Follow-up ${task.autoStep} of ${task.autoTotal}'
            : 'Repeat follow-up ${task.autoStep! - (task.autoTotal ?? 0)}')
        : 'Task';
    await logLeadEvent(task.leadId!,
        '$label completed by ${CrmTaskService.me}${note.trim().isNotEmpty ? ': ${note.trim()}' : ''} — ${task.title}');
    if (!task.isAuto) return (next: null, ask: false);
    // the lead as it is now (it may have moved on since the follow-up was made)
    final lead = await _db.from('leads').select('stage, staff_name').eq('id', task.leadId!).maybeSingle();
    if (lead == null || (lead['stage'] ?? '').toString() != task.autoStage) return (next: null, ask: false);
    final rule = s.rules[task.autoStage];
    if (rule == null) return (next: null, ask: false);
    final total = rule.steps.length;
    final step = task.autoStep!;
    final cycle = task.autoCycle ?? 1;
    if (step < total || (step >= total && rule.end == 'repeat' && rule.repeatDays > 0)) {
      final next = await _scheduleStep(
        leadId: task.leadId!,
        leadStaff: (lead['staff_name'] ?? '').toString(),
        stage: task.autoStage!,
        rule: rule,
        step: step + 1,
        cycle: cycle,
      );
      return (next: next, ask: false);
    }
    if (rule.end == 'ask') {
      await logLeadEvent(task.leadId!,
          'Follow-up cycle finished (${_stageName(task.autoStage!)}): waiting for ${CrmTaskService.me} to repeat the cycle or disqualify the lead');
      return (next: null, ask: true);
    }
    return (next: null, ask: false);
  }

  /// a new cycle for the same stage (the sales executive chose "repeat cycle")
  static Future<CrmTask?> repeatCycle(CrmTask task) async {
    final s = await CrmTaskService.settings();
    final lead = await _db.from('leads').select('stage, staff_name').eq('id', task.leadId!).maybeSingle();
    if (lead == null) return null;
    final stage = (lead['stage'] ?? '').toString();
    final rule = s.rules[stage];
    if (rule == null || rule.steps.isEmpty) return null;
    final cycle = (task.autoCycle ?? 1) + 1;
    await logLeadEvent(task.leadId!, 'Follow-up cycle $cycle started (${_stageName(stage)}) by ${CrmTaskService.me}');
    return _scheduleStep(
      leadId: task.leadId!,
      leadStaff: (lead['staff_name'] ?? '').toString(),
      stage: stage,
      rule: rule,
      step: 1,
      cycle: cycle,
    );
  }

  /// the cycle is closed without a new one
  static Future<void> stopCycle(CrmTask task) async {
    await logLeadEvent(task.leadId!,
        'Follow-up cycle ended (${_stageName(task.autoStage ?? '')}): no more automatic follow-ups');
  }

  /// the lead moves to the company's Disqualified stage (from the end-of-cycle choice)
  static Future<void> disqualify(CrmTask task) async {
    final stages = LeadStagesService.instance;
    String? target;
    for (final st in stages.stages) {
      if (st.key == 'disqualified') target = st.key;
    }
    if (target == null) throw Exception('This company has no "Disqualified" stage.');
    final lead = await _db.from('leads').select('stage, staff_name').eq('id', task.leadId!).single();
    final old = (lead['stage'] ?? '').toString();
    await _db.from('leads').update({
      'stage': target,
      'is_closed': stages.isClosed(target),
      'updated_by_name': CrmTaskService.me,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', task.leadId!);
    try {
      await _db.from('lead_notes').insert({
        'lead_id': task.leadId!,
        'content': '[author: ${CrmTaskService.me.toUpperCase()}]\nStage changed: ${stages.of(old).name} > ${stages.of(target).name}',
        if (_db.auth.currentUser?.id != null) 'user_id': _db.auth.currentUser!.id,
      });
    } catch (_) {}
    await afterLeadSaved(
      leadId: task.leadId!,
      stage: target,
      staffName: (lead['staff_name'] ?? '').toString(),
      previousStage: old,
      previousStaff: (lead['staff_name'] ?? '').toString(),
    );
  }
}
