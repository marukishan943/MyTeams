import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../../core/services/lead_stages_service.dart';
import '../models/lead_model.dart';

/// Web lead list filters (LeadsList.tsx): search, source, staff, date preset, city, state, title,
/// campaign, minimum rating — applied on the server, so the phone loads one page at a time.
class LeadFilter {
  final String search;
  final String source; // '' = all
  final String staff; // '' = all
  final String datePreset; // all | today | yesterday | last7 | last30 | thisMonth | lastMonth | custom
  final DateTime? from;
  final DateTime? to;
  final String city;
  final String state;
  final String title;
  final String campaign;
  final int minRating;

  const LeadFilter({
    this.search = '',
    this.source = '',
    this.staff = '',
    this.datePreset = 'all',
    this.from,
    this.to,
    this.city = '',
    this.state = '',
    this.title = '',
    this.campaign = '',
    this.minRating = 0,
  });

  LeadFilter copyWith({
    String? search,
    String? source,
    String? staff,
    String? datePreset,
    DateTime? from,
    DateTime? to,
    bool clearDates = false,
    String? city,
    String? state,
    String? title,
    String? campaign,
    int? minRating,
  }) =>
      LeadFilter(
        search: search ?? this.search,
        source: source ?? this.source,
        staff: staff ?? this.staff,
        datePreset: datePreset ?? this.datePreset,
        from: clearDates ? null : (from ?? this.from),
        to: clearDates ? null : (to ?? this.to),
        city: city ?? this.city,
        state: state ?? this.state,
        title: title ?? this.title,
        campaign: campaign ?? this.campaign,
        minRating: minRating ?? this.minRating,
      );

  /// filters set from the Filters sheet (search and the stage tab are not counted, like the web)
  int get activeCount =>
      (source.isNotEmpty ? 1 : 0) +
      (staff.isNotEmpty ? 1 : 0) +
      (datePreset != 'all' ? 1 : 0) +
      (city.trim().isNotEmpty ? 1 : 0) +
      (state.trim().isNotEmpty ? 1 : 0) +
      (title.trim().isNotEmpty ? 1 : 0) +
      (campaign.isNotEmpty ? 1 : 0) +
      (minRating > 0 ? 1 : 0);

  static const datePresets = {
    'all': 'All',
    'today': 'Today',
    'yesterday': 'Yesterday',
    'last7': 'Last 7 Days',
    'last30': 'Last 30 Days',
    'thisMonth': 'This Month',
    'lastMonth': 'Last Month',
    'custom': 'Custom Range',
  };

  /// [start, end) in local time (web dateRange)
  (DateTime, DateTime)? range() {
    final n = DateTime.now();
    final today = DateTime(n.year, n.month, n.day);
    final tomorrow = today.add(const Duration(days: 1));
    switch (datePreset) {
      case 'today':
        return (today, tomorrow);
      case 'yesterday':
        return (today.subtract(const Duration(days: 1)), today);
      case 'last7':
        return (today.subtract(const Duration(days: 6)), tomorrow);
      case 'last30':
        return (today.subtract(const Duration(days: 29)), tomorrow);
      case 'thisMonth':
        return (DateTime(n.year, n.month, 1), tomorrow);
      case 'lastMonth':
        return (DateTime(n.year, n.month - 1, 1), DateTime(n.year, n.month, 1));
      case 'custom':
        if (from == null && to == null) return null;
        final f = from == null ? DateTime(2000) : DateTime(from!.year, from!.month, from!.day);
        final t = to == null ? DateTime(2100) : DateTime(to!.year, to!.month, to!.day).add(const Duration(days: 1));
        return (f, t);
    }
    return null;
  }
}

class LeadListService {
  LeadListService._();

  static SupabaseClient get _db => Supabase.instance.client;

  static const pageSize = 50;

  static const _columns =
      'id,lead_number,staff_name,name,company,phone,email,website,gst,territory,address,street,area,lat_long,'
      'city,state,pincode,country,date,source,stage,rating,title,value,note,campaign,custom_fields,visit_images,'
      'is_closed,created_at,updated_at';

  /// text the web search looks in
  static const _searchFields = ['name', 'company', 'phone', 'lead_number', 'email', 'title', 'note', 'city', 'state', 'area', 'staff_name'];

  /// characters that would break a PostgREST or() filter
  static String _clean(String s) => s.replaceAll(RegExp(r'[,()*\\%]'), ' ').trim();

  /// stage keys of the Open / Closed tab (web: the stage's status; old leads' is_closed flag is not used)
  static List<String> stageKeys({required bool closed}) =>
      LeadStagesService.instance.stages.where((s) => s.closed == closed).map((s) => s.key).toList();

  static PostgrestFilterBuilder<T> _apply<T>(PostgrestFilterBuilder<T> q, LeadFilter f) {
    final term = _clean(f.search);
    if (term.isNotEmpty) {
      q = q.or(_searchFields.map((c) => '$c.ilike.*$term*').join(','));
    }
    if (f.source.isNotEmpty) q = q.eq('source', f.source);
    if (f.staff.isNotEmpty) q = q.eq('staff_name', f.staff);
    final r = f.range();
    if (r != null) {
      q = q.gte('date', r.$1.toUtc().toIso8601String()).lt('date', r.$2.toUtc().toIso8601String());
    }
    if (_clean(f.city).isNotEmpty) q = q.ilike('city', '%${_clean(f.city)}%');
    if (_clean(f.state).isNotEmpty) q = q.ilike('state', '%${_clean(f.state)}%');
    if (_clean(f.title).isNotEmpty) q = q.ilike('title', '%${_clean(f.title)}%');
    if (f.campaign.isNotEmpty) q = q.eq('campaign', f.campaign);
    if (f.minRating > 0) q = q.gte('rating', f.minRating);
    return q;
  }

  /// one page of the Open / Closed list, newest first (web default sort: date, then lead number)
  static Future<List<LeadModel>> page(LeadFilter f, {required bool closed, String stage = '', int offset = 0}) async {
    var q = _apply(_db.from('leads').select(_columns), f);
    if (stage.isNotEmpty) {
      q = q.eq('stage', stage);
    } else {
      q = q.inFilter('stage', stageKeys(closed: closed));
    }
    final rows = await q
        .order('date', ascending: false)
        .order('created_at', ascending: false)
        // many imported leads share the same date + time: without a unique last key the pages
        // overlap / skip leads
        .order('id', ascending: false)
        .range(offset, offset + pageSize - 1);
    return rows.map((r) => LeadModel.fromJson(Map<String, dynamic>.from(r))).toList();
  }

  /// leads per stage with these filters (Stats tab, stage chips), counted by the database
  static Future<Map<String, int>> stageCounts(LeadFilter f) async {
    final stages = LeadStagesService.instance.stages;
    final counts = await Future.wait(stages.map((s) async {
      try {
        final res = await _apply(_db.from('leads').select('id'), f).eq('stage', s.key).count(CountOption.exact);
        return res.count;
      } catch (_) {
        return 0;
      }
    }));
    return {for (var i = 0; i < stages.length; i++) stages[i].key: counts[i]};
  }
}
