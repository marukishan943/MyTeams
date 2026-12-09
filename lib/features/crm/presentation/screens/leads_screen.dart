import '../../../../widgets/app_snack.dart';
import '../../../../widgets/motion.dart';
import 'dart:async';

import '../../../../core/services/role_permission_service.dart';
import 'package:flutter/material.dart';
import '../../../../core/services/crm_lists_service.dart';
import '../../../../core/services/lead_stages_service.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import '../../data/services/lead_list_service.dart';
import '../../domain/entities/lead.dart';
import '../bloc/lead_bloc.dart';
import '../bloc/lead_state.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

/// one Open / Closed list, loaded page by page from the server
class _LeadPages {
  final List<Lead> items = [];
  bool loading = false;
  bool done = false;
  String? error;

  /// bumps on every reset, so an old page that arrives late is ignored
  int generation = 0;

  /// stage chip ('' = all stages of the tab)
  String stage = '';
}

class LeadsScreen extends StatefulWidget {
  const LeadsScreen({super.key});

  @override
  State<LeadsScreen> createState() => _LeadsScreenState();
}

class _LeadsScreenState extends State<LeadsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final TextEditingController _searchController = TextEditingController();
  Timer? _searchDebounce;

  LeadFilter _filter = const LeadFilter();
  Map<String, int> _counts = {};
  bool _countsLoading = true;
  int _countsGeneration = 0;
  final _open = _LeadPages();
  final _closed = _LeadPages();
  /// the + button hides while scrolling down a list
  final _fab = FabScrollController();

  // Filters sheet choices (same lists as the web)
  List<({String key, String name})> _sources = const [];
  List<String> _staff = const [];
  List<String> _campaigns = const [];

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _tabController.addListener(() {
      if (mounted) setState(() {});
    });
    _reloadAll();
    _loadChoices();
  }

  @override
  void dispose() {
    _tabController.dispose();
    _searchController.dispose();
    _searchDebounce?.cancel();
    _fab.dispose();
    super.dispose();
  }

  Future<void> _loadChoices() async {
    try {
      final results = await Future.wait([
        CrmListsService.leadSources(),
        CrmListsService.staff(),
        CrmListsService.campaigns(),
      ]);
      if (!mounted) return;
      setState(() {
        _sources = (results[0] as ({List<({String key, String name})> items, String defaultKey})).items;
        _staff = results[1] as List<String>;
        _campaigns = results[2] as List<String>;
      });
    } catch (_) {}
  }

  /// filters changed / a lead changed: counts + both lists from the first page
  void _reloadAll() {
    _loadCounts();
    _loadPage(_open, closed: false, reset: true);
    _loadPage(_closed, closed: true, reset: true);
  }

  Future<void> _loadCounts() async {
    final gen = ++_countsGeneration;
    setState(() => _countsLoading = true);
    final c = await LeadListService.stageCounts(_filter);
    if (!mounted || gen != _countsGeneration) return;
    setState(() {
      _counts = c;
      _countsLoading = false;
    });
  }

  Future<void> _loadPage(_LeadPages p, {required bool closed, bool reset = false}) async {
    if (reset) {
      p.generation++;
      p.items.clear();
      p.done = false;
      p.error = null;
      p.loading = false;
    }
    if (p.loading || p.done) return;
    final gen = p.generation;
    setState(() => p.loading = true);
    try {
      final rows = await LeadListService.page(_filter, closed: closed, stage: p.stage, offset: p.items.length);
      if (!mounted || gen != p.generation) return;
      setState(() {
        p.items.addAll(rows);
        p.done = rows.length < LeadListService.pageSize;
        p.loading = false;
      });
    } catch (e) {
      if (!mounted || gen != p.generation) return;
      setState(() {
        p.loading = false;
        p.error = 'Could not load leads. Pull down to try again.';
      });
    }
  }

  void _setFilter(LeadFilter f) {
    setState(() => _filter = f);
    _reloadAll();
  }

  void _onSearch(String q) {
    setState(() {});
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 400), () {
      if (mounted) _setFilter(_filter.copyWith(search: q));
    });
  }

  int _count(String key) => _counts[key] ?? 0;
  int _tabTotal(bool closed) =>
      LeadListService.stageKeys(closed: closed).fold(0, (s, k) => s + _count(k));

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final screenWidth = media.size.width;
    final isSmall = screenWidth < 360;

    return Scaffold(
      backgroundColor: const Color(0xFFF5F5F5),
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => context.pop(),
        ),
        title: Text(
          'Leads',
          style: TextStyle(
            color: Colors.white,
            fontSize: isSmall ? 18 : 20,
            fontWeight: FontWeight.w600,
          ),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh, color: Colors.white),
            onPressed: _reloadAll,
          ),
          IconButton(
            tooltip: 'Filters',
            icon: Badge(
              isLabelVisible: _filter.activeCount > 0,
              label: Text('${_filter.activeCount}'),
              child: const Icon(Icons.filter_alt, color: Colors.white),
            ),
            onPressed: _showFilterSheet,
          ),
        ],
        bottom: TabBar(
          controller: _tabController,
          indicatorColor: Colors.white,
          indicatorWeight: 3,
          labelColor: Colors.white,
          unselectedLabelColor: Colors.white70,
          labelStyle: TextStyle(
            fontSize: isSmall ? 14 : 15,
            fontWeight: FontWeight.w600,
          ),
          unselectedLabelStyle: TextStyle(
            fontSize: isSmall ? 14 : 15,
            fontWeight: FontWeight.w400,
          ),
          tabs: const [
            Tab(text: 'Stats'),
            Tab(text: 'Open'),
            Tab(text: 'Closed'),
          ],
        ),
      ),
      body: BlocListener<LeadBloc, LeadState>(
        listener: (context, state) {
          if (state is LeadOperationSuccess) {
            ScaffoldMessenger.of(context).showSnackBar(
              AppSnack.bar(
                content: Text(state.message),
                backgroundColor: const Color(0xFF2E7D32),
                behavior: SnackBarBehavior.floating,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
            );
          } else if (state is LeadError) {
            ScaffoldMessenger.of(context).showSnackBar(
              AppSnack.bar(
                content: Text(state.message),
                backgroundColor: Colors.red,
                behavior: SnackBarBehavior.floating,
              ),
            );
          } else if (state is LeadListChanged) {
            _reloadAll();
          }
        },
        child: NotificationListener<UserScrollNotification>(
          onNotification: _fab.onScroll,
          child: TabBarView(
          controller: _tabController,
          children: [
            _buildStatsTab(context),
            _buildLeadsListTab(context, _open, closed: false),
            _buildLeadsListTab(context, _closed, closed: true),
          ],
        ),
        ),
      ),
      floatingActionButton: RolePermissionService.instance.canAddLead
          ? ScrollHideFab(
              controller: _fab,
              child: FloatingActionButton(
                onPressed: () async {
                  await context.push('/leads/add');
                  if (mounted) _reloadAll();
                },
                backgroundColor: _kPrimaryBlue,
                child: const Icon(Icons.add, color: Colors.white, size: 28),
              ),
            )
          : null,
    );
  }

  // ─── Stats Tab ──────────────────────────────────────────────────────
  Widget _buildStatsTab(BuildContext context) {
    final stages = LeadStagesService.instance.stages;
    final media = MediaQuery.of(context);
    final screenWidth = media.size.width;
    final isSmall = screenWidth < 360;
    final isTablet = screenWidth >= 600;

    final hPadding = (screenWidth * 0.05).clamp(12.0, 32.0);
    final cardSpacing = isSmall ? 8.0 : (isTablet ? 16.0 : 12.0);
    final total = stages.fold<int>(0, (s, st) => s + _count(st.key));

    return RefreshIndicator(
      color: _kPrimaryBlue,
      onRefresh: () async => _reloadAll(),
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.symmetric(horizontal: hPadding, vertical: 16),
        child: Column(
          children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              decoration: BoxDecoration(
                color: const Color(0xFFE2E8F0),
                borderRadius: BorderRadius.circular(20),
              ),
              child: Text(
                _filter.activeCount > 0 || _filter.search.isNotEmpty ? 'FILTERED LEADS' : 'ALL LEADS',
                style: TextStyle(
                  fontSize: isSmall ? 12 : 13,
                  fontWeight: FontWeight.w700,
                  color: const Color(0xFF475569),
                  letterSpacing: 0.8,
                ),
              ),
            ),
            if (_countsLoading)
              const Padding(
                padding: EdgeInsets.only(top: 10),
                child: LinearProgressIndicator(color: _kPrimaryBlue, minHeight: 2),
              ),
            SizedBox(height: isSmall ? 14 : 18),
            // one card per stage the company uses (web Settings > Lead Stages), 3 per row
            for (var i = 0; i < stages.length; i += 3) ...[
              if (i > 0) SizedBox(height: cardSpacing),
              Row(
                children: [
                  for (var j = i; j < i + 3; j++) ...[
                    if (j > i) SizedBox(width: cardSpacing),
                    Expanded(
                      child: j < stages.length
                          ? _buildStatCard(
                              label: stages[j].name,
                              count: _count(stages[j].key),
                              countColor: stages[j].color,
                              bgColor: stages[j].background,
                              borderColor: stages[j].color.withValues(alpha: 0.35),
                              icon: _stageIcon(stages[j].key),
                              screenWidth: screenWidth,
                              onTap: () => _openStage(stages[j].key, stages[j].closed),
                            )
                          : const SizedBox.shrink(),
                    ),
                  ],
                ],
              ),
            ],
            SizedBox(height: cardSpacing),
            _buildStatCard(
              label: 'Total Leads',
              count: total,
              countColor: const Color(0xFF475569),
              bgColor: const Color(0xFFF8FAFC),
              borderColor: const Color(0xFFCBD5E1),
              icon: Icons.people_alt_outlined,
              screenWidth: screenWidth,
              onTap: () => _tabController.animateTo(1),
            ),
          ],
        ),
      ),
    );
  }

  /// a stage card: that tab with only that stage
  void _openStage(String key, bool closed) {
    final p = closed ? _closed : _open;
    if (p.stage != key) {
      p.stage = key;
      _loadPage(p, closed: closed, reset: true);
    }
    _tabController.animateTo(closed ? 2 : 1);
  }

  // ─── Leads List Tab (Open / Closed) ────────────────────────────────
  Widget _buildLeadsListTab(BuildContext context, _LeadPages p, {required bool closed}) {
    final media = MediaQuery.of(context);
    final screenWidth = media.size.width;
    final hPadding = (screenWidth * 0.04).clamp(12.0, 20.0);
    final stages = LeadStagesService.instance.stages.where((s) => s.closed == closed).toList();
    final shown = p.stage.isEmpty ? _tabTotal(closed) : _count(p.stage);
    final leads = p.items;

    return Column(
      children: [
        // Search bar + Filters
        Container(
          color: Colors.white,
          padding: EdgeInsets.fromLTRB(hPadding, 10, hPadding, 6),
          child: Row(children: [
            Expanded(
              child: Container(
                decoration: BoxDecoration(
                  color: const Color(0xFFF8FAFC),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
                ),
                child: TextField(
                  controller: _searchController,
                  onChanged: _onSearch,
                  style: const TextStyle(fontSize: 15, color: Color(0xFF1E293B), fontWeight: FontWeight.w500),
                  decoration: InputDecoration(
                    hintText: 'Search name, company, phone, city...',
                    hintStyle: const TextStyle(color: Color(0xFF94A3B8), fontSize: 14),
                    prefixIcon: const Icon(Icons.search, color: Color(0xFF64748B), size: 20),
                    suffixIcon: _searchController.text.isNotEmpty
                        ? IconButton(
                            icon: const Icon(Icons.close, color: Color(0xFF94A3B8), size: 18),
                            onPressed: () {
                              _searchController.clear();
                              _onSearch('');
                            },
                          )
                        : null,
                    border: InputBorder.none,
                    enabledBorder: InputBorder.none,
                    focusedBorder: InputBorder.none,
                    errorBorder: InputBorder.none,
                    disabledBorder: InputBorder.none,
                    focusedErrorBorder: InputBorder.none,
                    filled: false,
                    fillColor: Colors.transparent,
                    isDense: true,
                    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            OutlinedButton.icon(
              onPressed: _showFilterSheet,
              icon: Badge(
                isLabelVisible: _filter.activeCount > 0,
                label: Text('${_filter.activeCount}'),
                child: const Icon(Icons.tune, size: 18),
              ),
              label: const Text('Filters'),
              style: OutlinedButton.styleFrom(
                foregroundColor: const Color(0xFF334155),
                side: const BorderSide(color: Color(0xFFCBD5E1), width: 1.2),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
            ),
          ]),
        ),
        // stage chips with counts (web stage tabs)
        Container(
          color: Colors.white,
          height: 46,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: EdgeInsets.fromLTRB(hPadding, 4, hPadding, 8),
            children: [
              _stageChip(p, closed, '', 'All', _tabTotal(closed), _kPrimaryBlue),
              for (final s in stages) _stageChip(p, closed, s.key, s.name, _count(s.key), s.color),
            ],
          ),
        ),
        if (_filter.activeCount > 0)
          Container(
            width: double.infinity,
            color: const Color(0xFFEEF2FF),
            padding: EdgeInsets.symmetric(horizontal: hPadding, vertical: 6),
            child: Row(children: [
              Expanded(
                child: Text('$shown lead${shown == 1 ? '' : 's'} · ${_filter.activeCount} filter${_filter.activeCount == 1 ? '' : 's'} on',
                    style: const TextStyle(fontSize: 12.5, color: Color(0xFF3730A3), fontWeight: FontWeight.w600)),
              ),
              GestureDetector(
                onTap: () => _setFilter(LeadFilter(search: _filter.search)),
                child: const Text('Clear filters',
                    style: TextStyle(fontSize: 12.5, color: Color(0xFFE11D48), fontWeight: FontWeight.w700)),
              ),
            ]),
          ),
        // Leads list (next page loads near the bottom)
        Expanded(
          child: RefreshIndicator(
            color: _kPrimaryBlue,
            onRefresh: () async => _reloadAll(),
            child: leads.isEmpty && p.loading
                ? const PageLoader(label: 'Loading leads…')
                : leads.isEmpty && !p.loading
                ? ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [
                      SizedBox(height: 360, child: p.error != null ? Center(child: Text(p.error!)) : _buildEmptyState(closed ? 'closed' : 'open')),
                    ],
                  )
                : NotificationListener<ScrollNotification>(
                    onNotification: (n) {
                      if (n.metrics.pixels > n.metrics.maxScrollExtent - 600) _loadPage(p, closed: closed);
                      return false;
                    },
                    child: ListView.builder(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      itemCount: leads.length + 1,
                      itemBuilder: (context, index) {
                        if (index == leads.length) {
                          if (p.loading) {
                            return const Padding(
                              padding: EdgeInsets.all(20),
                              child: Center(child: CircularProgressIndicator(color: _kPrimaryBlue)),
                            );
                          }
                          if (p.error != null) {
                            return Padding(
                              padding: const EdgeInsets.all(16),
                              child: Center(
                                child: TextButton(onPressed: () => _loadPage(p, closed: closed), child: const Text('Load more')),
                              ),
                            );
                          }
                          return Padding(
                            padding: const EdgeInsets.fromLTRB(16, 12, 16, 90),
                            child: Center(
                              child: Text('${leads.length} of $shown leads',
                                  style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 12.5)),
                            ),
                          );
                        }
                        final lead = leads[index];
                        final showDateHeader = index == 0 || !_isSameDay(leads[index - 1].date, lead.date);
                        return FadeSlideIn(
                          onceKey: 'lead-${lead.id}',
                          delay: FadeSlideIn.stagger(index, stepMs: 35),
                          child: Column(
                            children: [
                              if (showDateHeader) _buildDateHeader(context, lead.date),
                              PressScale(child: _buildLeadCard(context, lead)),
                            ],
                          ),
                        );
                      },
                    ),
                  ),
          ),
        ),
      ],
    );
  }

  Widget _stageChip(_LeadPages p, bool closed, String key, String label, int n, Color color) {
    final active = p.stage == key;
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: () {
          if (p.stage == key) return;
          setState(() => p.stage = key);
          _loadPage(p, closed: closed, reset: true);
        },
        child: AnimatedContainer(
          duration: Motion.fast,
          curve: Motion.curve,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            color: active ? color : Colors.white,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: active ? color : const Color(0xFFCBD5E1)),
          ),
          child: Text(
            '$label  ${_countsLoading && _counts.isEmpty ? '…' : n}',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: active ? Colors.white : const Color(0xFF475569)),
          ),
        ),
      ),
    );
  }

  IconData _stageIcon(String key) {
    switch (key) {
      case 'newLead':
        return Icons.fiber_new_outlined;
      case 'contacted':
        return Icons.phone_in_talk_outlined;
      case 'proposalSent':
        return Icons.send_outlined;
      case 'sampleSent':
        return Icons.inventory_2_outlined;
      case 'disqualified':
        return Icons.cancel_outlined;
      case 'converted':
        return Icons.check_circle_outline;
      default:
        return Icons.label_outline;
    }
  }

  Widget _buildStatCard({
    required String label,
    required int count,
    required Color countColor,
    required Color bgColor,
    required Color borderColor,
    required IconData icon,
    required double screenWidth,
    VoidCallback? onTap,
  }) {
    final isSmall = screenWidth < 360;
    final isTablet = screenWidth >= 600;

    final vPadding = isSmall ? 12.0 : (isTablet ? 20.0 : 16.0);
    final hPadding = isSmall ? 6.0 : (isTablet ? 14.0 : 10.0);
    final labelSize = isSmall ? 10.5 : (isTablet ? 13.5 : 12.0);
    final countSize = isSmall ? 22.0 : (isTablet ? 30.0 : 25.0);

    return Material(
      color: bgColor,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: EdgeInsets.symmetric(vertical: vPadding, horizontal: hPadding),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: borderColor, width: 1.2),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: isSmall ? 16 : 18, color: countColor.withValues(alpha: 0.8)),
              const SizedBox(height: 6),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: labelSize,
                    color: const Color(0xFF64748B),
                    fontWeight: FontWeight.w600,
                  ),
                  textAlign: TextAlign.center,
                  maxLines: 1,
                ),
              ),
              SizedBox(height: isSmall ? 6 : 8),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: CountUp(
                  count,
                  style: TextStyle(
                    fontSize: countSize,
                    fontWeight: FontWeight.w800,
                    color: countColor,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildEmptyState(String type) {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(
            Icons.people_outline,
            size: 72,
            color: Colors.grey[300],
          ),
          const SizedBox(height: 16),
          Text(
            'No ${type == 'open' ? 'open' : 'closed'} leads',
            style: TextStyle(
              fontSize: 16,
              color: Colors.grey[500],
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDateHeader(BuildContext context, DateTime date) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final dateOnly = DateTime(date.year, date.month, date.day);

    String label;
    if (dateOnly == today) {
      label = 'TODAY';
    } else if (dateOnly == today.subtract(const Duration(days: 1))) {
      label = 'YESTERDAY';
    } else {
      final dayOfWeek = DateFormat('EEE').format(date).toUpperCase();
      label = '${DateFormat('dd MMM').format(date)} ($dayOfWeek)';
    }

    final media = MediaQuery.of(context);
    final hPadding = (media.size.width * 0.04).clamp(12.0, 20.0);

    return Padding(
      padding: EdgeInsets.symmetric(horizontal: hPadding, vertical: 8),
      child: Row(
        children: [
          Expanded(
            child: Divider(color: Colors.grey[300], thickness: 1),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Text(
              label,
              style: TextStyle(
                fontSize: 12,
                color: Colors.grey[500],
                fontWeight: FontWeight.w500,
                letterSpacing: 0.5,
              ),
            ),
          ),
          Expanded(
            child: Divider(color: Colors.grey[300], thickness: 1),
          ),
        ],
      ),
    );
  }

  Widget _buildLeadCard(BuildContext context, Lead lead) {
    final media = MediaQuery.of(context);
    final screenWidth = media.size.width;
    final isSmall = screenWidth < 360;

    final boxSize = (screenWidth * 0.12).clamp(44.0, 52.0);
    final cardHPadding = (screenWidth * 0.035).clamp(10.0, 16.0);
    final cardHMargin = (screenWidth * 0.03).clamp(8.0, 16.0);

    return Container(
      margin: EdgeInsets.symmetric(horizontal: cardHMargin, vertical: 4.5),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        elevation: 0,
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () async {
            await context.push('/leads/${lead.id}');
            if (mounted) _reloadAll();
          },
          child: Container(
            padding: EdgeInsets.all(cardHPadding),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFE2E8F0), width: 1.1),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                // Lead number block with soft blue container
                Container(
                  width: boxSize,
                  height: boxSize,
                  decoration: BoxDecoration(
                    color: const Color(0xFFEEF2FF),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: const Color(0xFFC7D2FE), width: 0.8),
                  ),
                  child: Center(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Padding(
                        padding: const EdgeInsets.all(4.0),
                        child: Text(
                          lead.leadNumber,
                          style: TextStyle(
                            fontSize: isSmall ? 13 : 15,
                            fontWeight: FontWeight.w700,
                            color: _kPrimaryBlue,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                SizedBox(width: isSmall ? 10 : 12),
                // Lead info
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        lead.name,
                        style: TextStyle(
                          fontSize: isSmall ? 14 : 15,
                          fontWeight: FontWeight.w600,
                          color: const Color(0xFF0F172A),
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      if (lead.company.isNotEmpty && lead.company.toLowerCase() != lead.name.toLowerCase()) ...[
                        const SizedBox(height: 2),
                        Row(
                          children: [
                            const Icon(Icons.business_outlined, size: 12, color: Color(0xFF64748B)),
                            const SizedBox(width: 4),
                            Expanded(
                              child: Text(
                                lead.company,
                                style: TextStyle(
                                  fontSize: isSmall ? 11.5 : 12.5,
                                  color: const Color(0xFF475569),
                                  fontWeight: FontWeight.w500,
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                      ],
                      if (lead.city.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Row(
                          children: [
                            const Icon(Icons.location_on_outlined, size: 12, color: Color(0xFF94A3B8)),
                            const SizedBox(width: 4),
                            Expanded(
                              child: Text(
                                lead.city,
                                style: TextStyle(
                                  fontSize: isSmall ? 11 : 12,
                                  color: const Color(0xFF64748B),
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 5),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2.5),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF1F5F9),
                          borderRadius: BorderRadius.circular(4),
                          border: Border.all(color: const Color(0xFFE2E8F0)),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.badge_outlined,
                              size: 12,
                              color: Color(0xFF64748B),
                            ),
                            const SizedBox(width: 4),
                            Flexible(
                              child: Text(
                                lead.staffName.isNotEmpty ? lead.staffName : 'No Reference',
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w500,
                                  color: Color(0xFF475569),
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                // Stage badge & star rating indicator
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      padding: EdgeInsets.symmetric(
                        horizontal: isSmall ? 8 : 10,
                        vertical: 5,
                      ),
                      decoration: BoxDecoration(
                        color: LeadStagesService.instance.of(lead.stageCode).background,
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        LeadStagesService.instance.of(lead.stageCode).name,
                        style: TextStyle(
                          fontSize: isSmall ? 11 : 12,
                          fontWeight: FontWeight.w600,
                          color: LeadStagesService.instance.of(lead.stageCode).color,
                        ),
                      ),
                    ),
                    if (lead.rating > 0) ...[
                      const SizedBox(height: 5),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: List.generate(
                          lead.rating,
                          (_) => const Icon(Icons.star, size: 12, color: Color(0xFFF59E0B)),
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  bool _isSameDay(DateTime a, DateTime b) {
    return a.year == b.year && a.month == b.month && a.day == b.day;
  }

  Future<void> _showFilterSheet() async {
    final f = await showModalBottomSheet<LeadFilter>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => _LeadFilterSheet(
        initial: _filter,
        sources: _sources,
        staff: _staff,
        campaigns: _campaigns,
      ),
    );
    if (f != null && mounted) _setFilter(f);
  }
}

/// Web lead filters: Source · Staff · Date (presets / custom range) · City · State · Title contains ·
/// Rating · Campaign. Pops the new filter (search text is kept).
class _LeadFilterSheet extends StatefulWidget {
  final LeadFilter initial;
  final List<({String key, String name})> sources;
  final List<String> staff;
  final List<String> campaigns;
  const _LeadFilterSheet({required this.initial, required this.sources, required this.staff, required this.campaigns});

  @override
  State<_LeadFilterSheet> createState() => _LeadFilterSheetState();
}

class _LeadFilterSheetState extends State<_LeadFilterSheet> {
  late String _source = widget.initial.source;
  late String _staff = widget.initial.staff;
  late String _preset = widget.initial.datePreset;
  late DateTime? _from = widget.initial.from;
  late DateTime? _to = widget.initial.to;
  late final _city = TextEditingController(text: widget.initial.city);
  late final _state = TextEditingController(text: widget.initial.state);
  late final _title = TextEditingController(text: widget.initial.title);
  late String _campaign = widget.initial.campaign;
  late int _rating = widget.initial.minRating;

  @override
  void dispose() {
    _city.dispose();
    _state.dispose();
    _title.dispose();
    super.dispose();
  }

  InputDecoration _deco(String label) => InputDecoration(
        labelText: label,
        isDense: true,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
      );

  Widget _dropdown(String label, String value, List<DropdownMenuItem<String>> items, ValueChanged<String> onChanged) =>
      DropdownButtonFormField<String>(
        borderRadius: BorderRadius.circular(12),
        dropdownColor: Colors.white,
        menuMaxHeight: 380,
        value: items.any((i) => i.value == value) ? value : '',
        isExpanded: true,
        decoration: _deco(label),
        items: items,
        onChanged: (v) => setState(() => onChanged(v ?? '')),
      );

  Future<void> _pick(bool from) async {
    final now = DateTime.now();
    final p = await showDatePicker(
      context: context,
      initialDate: (from ? _from : _to) ?? now,
      firstDate: DateTime(2015),
      lastDate: DateTime(now.year + 1),
    );
    if (p != null) setState(() => from ? _from = p : _to = p);
  }

  @override
  Widget build(BuildContext context) {
    final fmt = DateFormat('dd-MMM-yyyy');
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(context).viewInsets.bottom + 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              const Expanded(child: Text('Filters', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700))),
              TextButton(
                onPressed: () => Navigator.pop(context, LeadFilter(search: widget.initial.search)),
                child: const Text('Clear all', style: TextStyle(color: Color(0xFFE11D48))),
              ),
            ]),
            const SizedBox(height: 10),
            _dropdown('Source', _source, [
              const DropdownMenuItem(value: '', child: Text('All')),
              for (final s in widget.sources) DropdownMenuItem(value: s.key, child: Text(s.name)),
            ], (v) => _source = v),
            const SizedBox(height: 12),
            _dropdown('Staff', _staff, [
              const DropdownMenuItem(value: '', child: Text('All')),
              for (final s in widget.staff) DropdownMenuItem(value: s, child: Text(s, overflow: TextOverflow.ellipsis)),
            ], (v) => _staff = v),
            const SizedBox(height: 14),
            const Text('Date', style: TextStyle(fontSize: 13, color: Colors.black54, fontWeight: FontWeight.w600)),
            const SizedBox(height: 6),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final e in LeadFilter.datePresets.entries)
                ChoiceChip(
                  label: Text(e.value),
                  selected: _preset == e.key,
                  selectedColor: _kPrimaryBlue,
                  labelStyle: TextStyle(color: _preset == e.key ? Colors.white : const Color(0xFF334155), fontWeight: FontWeight.w600),
                  showCheckmark: false,
                  onSelected: (_) => setState(() => _preset = e.key),
                ),
            ]),
            if (_preset == 'custom') ...[
              const SizedBox(height: 10),
              Row(children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _pick(true),
                    icon: const Icon(Icons.calendar_month_outlined, size: 18),
                    label: Text(_from == null ? 'From' : fmt.format(_from!)),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _pick(false),
                    icon: const Icon(Icons.calendar_month_outlined, size: 18),
                    label: Text(_to == null ? 'To' : fmt.format(_to!)),
                  ),
                ),
              ]),
            ],
            const SizedBox(height: 14),
            Row(children: [
              Expanded(child: TextField(controller: _city, decoration: _deco('City'))),
              const SizedBox(width: 10),
              Expanded(child: TextField(controller: _state, decoration: _deco('State'))),
            ]),
            const SizedBox(height: 12),
            TextField(controller: _title, decoration: _deco('Title contains')),
            const SizedBox(height: 12),
            _dropdown('Rating', '$_rating', [
              const DropdownMenuItem(value: '0', child: Text('Any')),
              for (var r = 1; r <= 5; r++) DropdownMenuItem(value: '$r', child: Text('$r+ stars')),
            ], (v) => _rating = int.tryParse(v) ?? 0),
            if (widget.campaigns.isNotEmpty) ...[
              const SizedBox(height: 12),
              _dropdown('Campaign', _campaign, [
                const DropdownMenuItem(value: '', child: Text('All')),
                for (final c in widget.campaigns) DropdownMenuItem(value: c, child: Text(c, overflow: TextOverflow.ellipsis)),
              ], (v) => _campaign = v),
            ],
            const SizedBox(height: 18),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(
                onPressed: () => Navigator.pop(
                  context,
                  widget.initial.copyWith(
                    source: _source,
                    staff: _staff,
                    datePreset: _preset,
                    from: _preset == 'custom' ? _from : null,
                    to: _preset == 'custom' ? _to : null,
                    clearDates: _preset != 'custom',
                    city: _city.text.trim(),
                    state: _state.text.trim(),
                    title: _title.text.trim(),
                    campaign: _campaign,
                    minRating: _rating,
                  ),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: _kPrimaryBlue,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
                child: const Text('Apply', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
