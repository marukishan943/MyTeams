import '../../widgets/motion.dart';
import 'package:flutter/material.dart';

import '../../theme/app_colors.dart';
import 'crm_task_service.dart';
import 'task_detail_screen.dart';
import 'task_form_screen.dart';
import 'task_widgets.dart';

/// Tasks & Follow-ups (web TaskBoard, module page): Overdue / Today / Upcoming / (Later) / Done, search and filters.
/// Admin / Manager see their team's tasks and can assign; Staff see their own.
class TasksScreen extends StatefulWidget {
  const TasksScreen({super.key});

  @override
  State<TasksScreen> createState() => _TasksScreenState();
}

class _TasksScreenState extends State<TasksScreen> {
  final _searchController = TextEditingController();
  /// the Add button hides while scrolling down the list
  final _fab = FabScrollController();
  List<CrmTask> _tasks = [];
  TaskSettings _settings = const TaskSettings();
  bool _loading = true;
  /// any load running (first one or a refresh): shows the thin line at the top
  bool _busy = true;
  String? _error;

  String _tab = 'today';
  String _search = '';
  String _staff = 'all';
  String _type = 'all';
  String _priority = 'all';
  String _forKind = 'all';
  String _datePreset = 'any';

  bool get _canAssign => CrmTaskService.canAssign;
  /// with automatic follow-ups the Upcoming tab shows only the next 3 days (web upcomingDays)
  int? get _upcomingDays => _settings.autoFollowups ? 3 : null;

  static const _dateLabels = {
    'any': 'Any date',
    'today': 'Due today',
    'tomorrow': 'Due tomorrow',
    'next7': 'Next 7 days',
    'month': 'This month',
  };

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchController.dispose();
    _fab.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = _tasks.isEmpty;
      _busy = true;
      _error = null;
    });
    try {
      final s = await CrmTaskService.settings(force: true);
      var tasks = await CrmTaskService.fetchTasks();
      // an automatic follow-up belongs to the stage it was made for: when the lead has moved on, it is hidden and cancelled
      if (s.autoFollowups) {
        final stale = tasks
            .where((t) =>
                t.isPending && t.isAuto && t.related != null && t.related!.isLead && t.related!.stage != t.autoStage)
            .map((t) => t.id)
            .toList();
        if (stale.isNotEmpty) {
          tasks = tasks.where((t) => !stale.contains(t.id)).toList();
          CrmTaskService.cancelStaleAuto(stale).catchError((_) {});
        }
      }
      if (!mounted) return;
      setState(() {
        _settings = s;
        _tasks = tasks;
        _loading = false;
        _busy = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _busy = false;
        _error = 'Tasks could not be loaded. $e';
      });
    }
  }

  // ── filtering ──

  List<CrmTask> get _filtered {
    final term = _search.trim().toLowerCase();
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    DateTime? from;
    DateTime? to;
    switch (_datePreset) {
      case 'today':
        from = today;
        to = today.add(const Duration(days: 1));
      case 'tomorrow':
        from = today.add(const Duration(days: 1));
        to = today.add(const Duration(days: 2));
      case 'next7':
        from = today;
        to = today.add(const Duration(days: 8));
      case 'month':
        from = DateTime(now.year, now.month);
        to = DateTime(now.year, now.month + 1);
    }
    return _tasks.where((t) {
      if (_staff != 'all' && t.assignedTo != _staff) return false;
      if (_type != 'all' && t.type != _type) return false;
      if (_priority != 'all' && t.priority != _priority) return false;
      if (_forKind == 'lead' && t.leadId == null) return false;
      if (_forKind == 'customer' && t.customerId == null) return false;
      if (_forKind == 'general' && (t.leadId != null || t.customerId != null)) return false;
      if (from != null && (t.dueAt.isBefore(from) || !t.dueAt.isBefore(to!))) return false;
      if (term.isNotEmpty) {
        final r = t.related;
        final hay = [t.title, t.assignedTo, t.assignedBy, r?.name, r?.company, r?.phone, r?.number, ...t.notes.map((n) => n.text)]
            .whereType<String>()
            .join(' ')
            .toLowerCase();
        if (!hay.contains(term)) return false;
      }
      return true;
    }).toList();
  }

  Map<String, List<CrmTask>> get _buckets {
    final list = _filtered;
    final now = DateTime.now();
    final today0 = DateTime(now.year, now.month, now.day);
    final tomorrow = today0.add(const Duration(days: 1));
    final windowEnd = _upcomingDays != null ? today0.add(Duration(days: _upcomingDays! + 1)) : null;
    final pending = list.where((t) => t.isPending).toList()..sort((a, b) => a.dueAt.compareTo(b.dueAt));
    final done = list.where((t) => t.isDone).toList()
      ..sort((a, b) => (b.completedAt ?? b.dueAt).compareTo(a.completedAt ?? a.dueAt));
    return {
      'all': [...list]..sort((a, b) => a.dueAt.compareTo(b.dueAt)),
      'overdue': pending.where((t) => t.dueAt.isBefore(now)).toList(),
      'today': pending.where((t) => !t.dueAt.isBefore(now) && t.dueAt.isBefore(tomorrow)).toList(),
      'upcoming': pending
          .where((t) => !t.dueAt.isBefore(tomorrow) && (windowEnd == null || t.dueAt.isBefore(windowEnd)))
          .toList(),
      'later': windowEnd == null ? <CrmTask>[] : pending.where((t) => !t.dueAt.isBefore(windowEnd)).toList(),
      'done': done,
    };
  }

  int get _filterCount =>
      (_staff != 'all' ? 1 : 0) +
      (_type != 'all' ? 1 : 0) +
      (_priority != 'all' ? 1 : 0) +
      (_forKind != 'all' ? 1 : 0) +
      (_datePreset != 'any' ? 1 : 0);

  List<String> get _staffNames {
    final s = _tasks.map((t) => t.assignedTo).where((n) => n.trim().isNotEmpty).toSet().toList()..sort();
    return s;
  }

  // ── navigation ──

  Future<void> _openAdd() async {
    final created = await Navigator.push<CrmTask>(context, MaterialPageRoute(builder: (_) => const TaskFormScreen()));
    if (created != null) _load();
  }

  Future<void> _open(CrmTask t) async {
    final changed = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => CrmTaskDetailScreen(task: t)));
    if (changed == true) _load();
  }

  // ── UI ──

  Future<void> _openFilters() async {
    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) {
          void set(VoidCallback f) {
            setState(f);
            setSheet(() {});
          }

          Widget group(String title, String value, Map<String, String> options, void Function(String) onPick) => Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 14, bottom: 8),
                    child: Text(title,
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppColors.textSecondary)),
                  ),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final e in options.entries)
                      ChoiceChip(
                        label: Text(e.value),
                        selected: value == e.key,
                        showCheckmark: false,
                        selectedColor: kTaskBlue,
                        backgroundColor: const Color(0xFFE8EAF6),
                        side: BorderSide.none,
                        labelStyle: TextStyle(
                            fontWeight: FontWeight.w600, color: value == e.key ? Colors.white : kTaskBlue, fontSize: 13),
                        onSelected: (_) => set(() => onPick(e.key)),
                      ),
                  ]),
                ],
              );

          return SafeArea(
            child: ConstrainedBox(
              constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.85),
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      const Expanded(child: Text('Filters', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700))),
                      if (_filterCount > 0)
                        TextButton(
                          onPressed: () => set(() {
                            _staff = 'all';
                            _type = 'all';
                            _priority = 'all';
                            _forKind = 'all';
                            _datePreset = 'any';
                          }),
                          child: const Text('Clear', style: TextStyle(color: AppColors.error)),
                        ),
                    ]),
                    if (_canAssign)
                      group('Assigned to', _staff, {'all': 'All staff', for (final s in _staffNames) s: s}, (v) => _staff = v),
                    group('Type', _type, {'all': 'All types', ...kTaskTypeLabels}, (v) => _type = v),
                    group('Priority', _priority, const {'all': 'All', 'high': 'High', 'medium': 'Medium', 'low': 'Low'},
                        (v) => _priority = v),
                    group('Related to', _forKind,
                        const {'all': 'Leads & customers', 'lead': 'Lead tasks', 'customer': 'Customer tasks', 'general': 'General tasks'},
                        (v) => _forKind = v),
                    group('Due date', _datePreset, _dateLabels, (v) => _datePreset = v),
                    const SizedBox(height: 20),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: ElevatedButton(
                        onPressed: () => Navigator.pop(ctx),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: kTaskBlue,
                          foregroundColor: Colors.white,
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                        ),
                        child: const Text('Show tasks', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _pill(String id, String label, int n, Color color) {
    final on = _tab == id;
    return GestureDetector(
      onTap: () => setState(() => _tab = id),
      child: AnimatedContainer(
        duration: Motion.fast,
        curve: Motion.curve,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: on ? color : Colors.white,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: on ? color : AppColors.border),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Text(label, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: on ? Colors.white : color)),
          const SizedBox(width: 6),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
            decoration: BoxDecoration(
              color: on ? Colors.white24 : const Color(0xFFF1F5F9),
              borderRadius: BorderRadius.circular(10),
            ),
            child: PopNumber('$n',
                style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: on ? Colors.white : AppColors.textSecondary)),
          ),
        ]),
      ),
    );
  }

  String get _emptyText {
    if (_search.trim().isNotEmpty || _filterCount > 0) return 'No tasks match your search / filters.';
    switch (_tab) {
      case 'overdue':
        return 'Nothing overdue 🎉';
      case 'today':
        return 'No tasks for today';
      case 'upcoming':
        return _upcomingDays != null ? 'No follow-ups in the next $_upcomingDays days' : 'No upcoming tasks';
      case 'later':
        return 'Nothing scheduled later';
      case 'done':
        return 'No completed tasks yet';
      default:
        return 'No tasks yet';
    }
  }

  @override
  Widget build(BuildContext context) {
    final buckets = _buckets;
    final rows = buckets[_tab] ?? const <CrmTask>[];
    final showAssignee = _canAssign || _staff != 'all';
    final tabs = <(String, String, Color)>[
      ('all', 'All', AppColors.textPrimary),
      ('overdue', 'Overdue', const Color(0xFFE11D48)),
      ('today', 'Today', kTaskBlue),
      ('upcoming', _upcomingDays != null ? 'Upcoming ${_upcomingDays}d' : 'Upcoming', const Color(0xFFB45309)),
      if (_upcomingDays != null) ('later', 'Later', AppColors.textSecondary),
      ('done', 'Done', const Color(0xFF047857)),
    ];

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: kTaskBlue,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
        title: Text(_canAssign ? 'Tasks & Follow-ups' : 'My Tasks',
            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18)),
        actions: [
          IconButton(icon: const Icon(Icons.refresh, color: Colors.white), tooltip: 'Refresh', onPressed: _load),
        ],
        // thin line while a refresh runs (the first load shows the loader in the middle)
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(2),
          child: Container(color: Colors.white, alignment: Alignment.topCenter, height: 2, child: LoadingLine(loading: _busy && !_loading, color: kTaskBlue)),
        ),
      ),
      body: NotificationListener<UserScrollNotification>(
        onNotification: _fab.onScroll,
        child: RefreshIndicator(
        color: kTaskBlue,
        onRefresh: _load,
        child: CustomScrollView(
          slivers: [
            SliverToBoxAdapter(
              child: Container(
                color: Colors.white,
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                child: Column(children: [
                  Row(children: [
                    Expanded(
                      child: SizedBox(
                        height: 44,
                        child: TextField(
                          controller: _searchController,
                          onChanged: (v) => setState(() => _search = v),
                          decoration: InputDecoration(
                            hintText: 'Search task, lead / customer, phone, staff',
                            hintStyle: const TextStyle(fontSize: 14, color: AppColors.textLight),
                            prefixIcon: const Icon(Icons.search, color: AppColors.textSecondary, size: 20),
                            suffixIcon: _search.isEmpty
                                ? null
                                : IconButton(
                                    icon: const Icon(Icons.close, size: 18),
                                    onPressed: () => setState(() {
                                      _search = '';
                                      _searchController.clear();
                                    }),
                                  ),
                            filled: true,
                            fillColor: const Color(0xFFF8FAFC),
                            contentPadding: EdgeInsets.zero,
                            enabledBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(10),
                              borderSide: const BorderSide(color: AppColors.border),
                            ),
                            focusedBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(10),
                              borderSide: const BorderSide(color: kTaskBlue, width: 1.4),
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Badge(
                      isLabelVisible: _filterCount > 0,
                      label: Text('$_filterCount'),
                      child: InkWell(
                        onTap: _openFilters,
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          height: 44,
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          decoration: BoxDecoration(
                            color: _filterCount > 0 ? AppColors.primaryContainer : const Color(0xFFF8FAFC),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: _filterCount > 0 ? kTaskBlue : AppColors.border),
                          ),
                          child: Row(mainAxisSize: MainAxisSize.min, children: [
                            Icon(Icons.tune, size: 18, color: _filterCount > 0 ? kTaskBlue : AppColors.textSecondary),
                            const SizedBox(width: 6),
                            Text('Filters',
                                style: TextStyle(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w600,
                                    color: _filterCount > 0 ? kTaskBlue : AppColors.textSecondary)),
                          ]),
                        ),
                      ),
                    ),
                  ]),
                  const SizedBox(height: 12),
                  SizedBox(
                    height: 36,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (final t in tabs)
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: _pill(t.$1, t.$2, buckets[t.$1]!.length, t.$3),
                          ),
                      ],
                    ),
                  ),
                ]),
              ),
            ),
            if (_error != null)
              SliverToBoxAdapter(
                child: Container(
                  margin: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFFBEB),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: const Color(0xFFFDE68A)),
                  ),
                  child: Text(_error!, style: const TextStyle(fontSize: 13, color: Color(0xFF92400E))),
                ),
              ),
            if (_loading)
              const SliverFillRemaining(
                hasScrollBody: false,
                child: PageLoader(label: 'Loading tasks…', color: kTaskBlue),
              )
            else if (rows.isEmpty)
              SliverFillRemaining(
                hasScrollBody: false,
                child: Center(child: Text(_emptyText, style: const TextStyle(color: Colors.grey, fontSize: 15))),
              )
            else
              SliverPadding(
                padding: const EdgeInsets.only(top: 8, bottom: 90),
                sliver: SliverList.builder(
                  itemCount: rows.length,
                  itemBuilder: (_, i) => FadeSlideIn(
                    onceKey: 'task-${rows[i].id}-$_tab',
                    delay: FadeSlideIn.stagger(i, stepMs: 35),
                    child: PressScale(
                      child: TaskCard(
                        task: rows[i],
                        showAssignee: showAssignee,
                        showDoneTime: _tab == 'done',
                        onTap: () => _open(rows[i]),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
      ),
      floatingActionButton: ScrollHideFab(
        controller: _fab,
        child: FloatingActionButton.extended(
          backgroundColor: kTaskBlue,
          onPressed: _openAdd,
          icon: const Icon(Icons.add, color: Colors.white),
          label: Text(_canAssign ? 'Assign Task' : 'Add Follow-up',
              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
        ),
      ),
    );
  }
}
