import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../theme/app_colors.dart';
import 'crm_task_service.dart';

const Color kTaskBlue = AppColors.primary;

IconData taskTypeIcon(String type) {
  switch (type) {
    case 'call':
      return Icons.call_outlined;
    case 'whatsapp':
      return Icons.chat_outlined;
    case 'meeting':
      return Icons.groups_outlined;
    case 'visit':
      return Icons.place_outlined;
    default:
      return Icons.assignment_outlined;
  }
}

({Color fg, Color bg, Color border}) priorityStyle(String p) {
  switch (p) {
    case 'high':
      return (fg: const Color(0xFFBE123C), bg: const Color(0xFFFFF1F2), border: const Color(0xFFFECDD3));
    case 'medium':
      return (fg: const Color(0xFFB45309), bg: const Color(0xFFFFFBEB), border: const Color(0xFFFDE68A));
    default:
      return (fg: const Color(0xFF4B5563), bg: const Color(0xFFF9FAFB), border: const Color(0xFFE5E7EB));
  }
}

({String label, Color fg, Color bg, Color border}) taskStatusStyle(CrmTask t) {
  if (t.isDone) return (label: 'Done', fg: const Color(0xFF047857), bg: const Color(0xFFECFDF5), border: const Color(0xFFA7F3D0));
  if (t.isCancelled) return (label: 'Cancelled', fg: const Color(0xFF6B7280), bg: const Color(0xFFF9FAFB), border: const Color(0xFFE5E7EB));
  if (t.isOverdue) return (label: 'Overdue', fg: const Color(0xFFBE123C), bg: const Color(0xFFFFF1F2), border: const Color(0xFFFECDD3));
  return (label: 'Pending', fg: const Color(0xFFB45309), bg: const Color(0xFFFFFBEB), border: const Color(0xFFFDE68A));
}

String fmtTaskWhen(DateTime d) {
  final sameYear = d.year == DateTime.now().year;
  return '${DateFormat(sameYear ? 'dd MMM' : 'dd MMM yyyy').format(d)} · ${DateFormat('hh:mm a').format(d)}';
}

String fmtTaskFull(DateTime d) => '${DateFormat('dd MMM yyyy').format(d)} · ${DateFormat('hh:mm a').format(d)}';

class TaskChip extends StatelessWidget {
  final String text;
  final Color fg;
  final Color bg;
  final Color border;
  const TaskChip({super.key, required this.text, required this.fg, required this.bg, required this.border});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2.5),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12), border: Border.all(color: border)),
        child: Text(text, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: fg)),
      );
}

class TaskStatusChip extends StatelessWidget {
  final CrmTask task;
  const TaskStatusChip(this.task, {super.key});
  @override
  Widget build(BuildContext context) {
    final s = taskStatusStyle(task);
    return TaskChip(text: s.label, fg: s.fg, bg: s.bg, border: s.border);
  }
}

class TaskPriorityChip extends StatelessWidget {
  final String priority;
  const TaskPriorityChip(this.priority, {super.key});
  @override
  Widget build(BuildContext context) {
    final s = priorityStyle(priority);
    return TaskChip(
        text: priority.isEmpty ? '' : priority[0].toUpperCase() + priority.substring(1), fg: s.fg, bg: s.bg, border: s.border);
  }
}

class FollowupLabelChip extends StatelessWidget {
  final String text;
  const FollowupLabelChip(this.text, {super.key});
  @override
  Widget build(BuildContext context) => TaskChip(
      text: text, fg: const Color(0xFF4338CA), bg: const Color(0xFFEEF2FF), border: const Color(0xFFE0E7FF));
}

/// one task in a list: when, who / what it is for, what to do, status
class TaskCard extends StatelessWidget {
  final CrmTask task;
  final bool showAssignee;
  /// done tasks show when they were done (Done tab)
  final bool showDoneTime;
  /// hide the lead / customer line (inside a lead's own screen)
  final bool showRelated;
  final VoidCallback onTap;

  const TaskCard({
    super.key,
    required this.task,
    required this.onTap,
    this.showAssignee = false,
    this.showDoneTime = false,
    this.showRelated = true,
  });

  @override
  Widget build(BuildContext context) {
    final t = task;
    final when = showDoneTime && t.isDone && t.completedAt != null ? t.completedAt! : t.dueAt;
    final whenColor = t.isOverdue ? const Color(0xFFE11D48) : (t.isDone ? const Color(0xFF047857) : kTaskBlue);
    final rel = t.related;
    return InkWell(
      onTap: onTap,
      child: Container(
        margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: t.isCancelled ? const Color(0xFFFAFAFA) : Colors.white,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppColors.border),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 58,
              padding: const EdgeInsets.symmetric(vertical: 8),
              decoration: BoxDecoration(color: whenColor.withValues(alpha: 0.08), borderRadius: BorderRadius.circular(8)),
              child: Column(
                children: [
                  Icon(taskTypeIcon(t.type), size: 18, color: whenColor),
                  const SizedBox(height: 4),
                  Text(DateFormat('dd MMM').format(when),
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: whenColor)),
                  Text(DateFormat('hh:mm a').format(when),
                      style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: whenColor.withValues(alpha: 0.8))),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (showRelated)
                    Text(
                      rel == null
                          ? (t.leadId != null
                              ? 'Lead (not visible)'
                              : (t.customerId != null ? 'Customer (not visible)' : 'General task'))
                          : '${rel.name}${rel.company.isNotEmpty ? ' · ${rel.company}' : ''}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: rel == null ? AppColors.textSecondary : AppColors.textPrimary,
                      ),
                    ),
                  if (showRelated && rel != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 1),
                      child: Text('${rel.kind}${rel.number.isNotEmpty ? ' #${rel.number}' : ''}${rel.phone.isNotEmpty ? ' · ${rel.phone}' : ''}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary)),
                    ),
                  const SizedBox(height: 4),
                  Text(t.title,
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13.5,
                        color: t.isCancelled ? AppColors.textSecondary : const Color(0xFF334155),
                        decoration: t.isCancelled ? TextDecoration.lineThrough : null,
                      )),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      if (t.followupLabel.isNotEmpty) FollowupLabelChip(t.followupLabel),
                      TaskPriorityChip(t.priority),
                      if (showAssignee)
                        Row(mainAxisSize: MainAxisSize.min, children: [
                          const Icon(Icons.badge_outlined, size: 13, color: AppColors.textSecondary),
                          const SizedBox(width: 3),
                          Text(t.assignedTo, style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary)),
                        ]),
                      if (t.notes.isNotEmpty)
                        Text('${t.notes.length} note${t.notes.length > 1 ? 's' : ''}',
                            style: const TextStyle(fontSize: 11.5, color: AppColors.textLight)),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            TaskStatusChip(t),
          ],
        ),
      ),
    );
  }
}
