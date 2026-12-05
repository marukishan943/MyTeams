import 'package:flutter/material.dart';

import '../../theme/app_colors.dart';
import 'crm_task_service.dart';
import 'task_detail_screen.dart';
import 'task_widgets.dart';

/// Every task / follow-up of one lead or customer, oldest first (web LeadFollowupLog), with a done / waiting summary.
/// Change [refreshKey] to reload (e.g. after a task was added from the screen's + button).
class RelatedTasksView extends StatefulWidget {
  final String? leadId;
  final String? customerId;
  final int refreshKey;
  const RelatedTasksView({super.key, this.leadId, this.customerId, this.refreshKey = 0});

  @override
  State<RelatedTasksView> createState() => _RelatedTasksViewState();
}

class _RelatedTasksViewState extends State<RelatedTasksView> {
  List<CrmTask> _tasks = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant RelatedTasksView old) {
    super.didUpdateWidget(old);
    if (old.refreshKey != widget.refreshKey) _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = _tasks.isEmpty;
      _error = null;
    });
    try {
      final rows = await CrmTaskService.fetchFor(leadId: widget.leadId, customerId: widget.customerId);
      if (!mounted) return;
      setState(() {
        _tasks = rows;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = 'Could not load the follow-ups.';
      });
    }
  }

  Future<void> _open(CrmTask t) async {
    final changed = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => CrmTaskDetailScreen(task: t, fromRelated: true)),
    );
    if (changed == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator(color: kTaskBlue));
    final done = _tasks.where((t) => t.isDone).length;
    final waiting = _tasks.where((t) => t.isPending).length;
    return RefreshIndicator(
      color: kTaskBlue,
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.only(top: 12, bottom: 90),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(children: [
              _stat('$done', 'done', const Color(0xFF047857)),
              const SizedBox(width: 10),
              _stat('$waiting', 'waiting', const Color(0xFFB45309)),
              const SizedBox(width: 10),
              _stat('${_tasks.length}', 'in total', AppColors.textSecondary),
            ]),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.all(16),
              child: Text(_error!, style: const TextStyle(color: Color(0xFF92400E))),
            ),
          if (_tasks.isEmpty && _error == null)
            const Padding(
              padding: EdgeInsets.only(top: 80),
              child: Center(
                child: Text('No follow-ups yet.\nTap + to add a task.',
                    textAlign: TextAlign.center, style: TextStyle(color: Colors.grey, fontSize: 15)),
              ),
            ),
          const SizedBox(height: 6),
          for (final t in _tasks) TaskCard(task: t, showAssignee: true, showRelated: false, onTap: () => _open(t)),
        ],
      ),
    );
  }

  Widget _stat(String n, String label, Color color) => Expanded(
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.border),
          ),
          child: Column(children: [
            Text(n, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: color)),
            Text(label, style: const TextStyle(fontSize: 12, color: AppColors.textSecondary)),
          ]),
        ),
      );
}
