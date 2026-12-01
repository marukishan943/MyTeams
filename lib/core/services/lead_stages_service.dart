import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// One lead stage as the company set it up on the web portal (Settings → Lead Stages).
class StageInfo {
  final String key;
  final String name;
  /// a closed stage moves the lead to "Closed" (web portal rule: lead_stages.status = 'closed')
  final bool closed;
  final Color color;
  final bool isDefault;

  const StageInfo({required this.key, required this.name, required this.closed, required this.color, this.isDefault = false});

  Color get background => color.withValues(alpha: 0.12);
}

/// The company's lead stages from the shared `lead_stages` table, so the app shows, offers and saves exactly
/// the stages the web portal uses (including a company's own stages, e.g. "HOLD").
class LeadStagesService extends ChangeNotifier {
  LeadStagesService._();
  static final LeadStagesService instance = LeadStagesService._();

  List<StageInfo> _stages = [];

  /// used only until the company's stages are loaded (or if loading fails)
  static const List<StageInfo> _fallback = [
    StageInfo(key: 'newLead', name: 'New', closed: false, color: Color(0xFF3949AB), isDefault: true),
    StageInfo(key: 'contacted', name: 'Contacted', closed: false, color: Color(0xFFF9A825)),
    StageInfo(key: 'proposalSent', name: 'Proposal Sent', closed: false, color: Color(0xFF0097A7)),
    StageInfo(key: 'sampleSent', name: 'Sample Sent', closed: false, color: Color(0xFF28A745)),
    StageInfo(key: 'disqualified', name: 'Disqualified', closed: false, color: Color(0xFFE53935)),
    StageInfo(key: 'converted', name: 'Converted', closed: true, color: Color(0xFF2E7D32)),
  ];

  /// stages in the company's order
  List<StageInfo> get stages => _stages.isNotEmpty ? _stages : _fallback;

  /// the stage a new lead starts in (marked default on the web, else the first)
  String get defaultKey {
    for (final s in stages) {
      if (s.isDefault) return s.key;
    }
    return stages.first.key;
  }

  StageInfo of(String key) {
    for (final s in stages) {
      if (s.key == key) return s;
    }
    for (final s in _fallback) {
      if (s.key == key) return s;
    }
    // a stage that was removed in Settings: show its key, keep it open
    return StageInfo(key: key, name: key.isEmpty ? 'No stage' : key, closed: false, color: const Color(0xFF64748B));
  }

  bool isClosed(String key) => of(key).closed;

  /// the stage named like a converted stage (web: key 'converted', else the first closed stage)
  String get convertedKey {
    for (final s in stages) {
      if (s.key == 'converted') return s.key;
    }
    for (final s in stages) {
      if (s.closed) return s.key;
    }
    return 'converted';
  }

  static Color _parse(String? hex, Color fallback) {
    final h = (hex ?? '').replaceAll('#', '').trim();
    if (h.length == 6) {
      final v = int.tryParse(h, radix: 16);
      if (v != null) return Color(0xFF000000 | v);
    }
    return fallback;
  }

  Future<void> load() async {
    try {
      final rows = await Supabase.instance.client
          .from('lead_stages')
          .select('key, name, color, status, order_no, is_default')
          .order('order_no', ascending: true) as List<dynamic>;
      final list = <StageInfo>[];
      for (final r in rows) {
        final key = (r['key'] ?? '').toString();
        if (key.isEmpty || list.any((s) => s.key == key)) continue;
        final fb = _fallback.firstWhere((f) => f.key == key, orElse: () => _fallback.first);
        list.add(StageInfo(
          key: key,
          name: (r['name'] ?? key).toString(),
          closed: (r['status'] ?? '').toString() == 'closed',
          color: _parse(r['color']?.toString(), fb.color),
          isDefault: r['is_default'] == true,
        ));
      }
      _stages = list;
      notifyListeners();
    } catch (e) {
      debugPrint('Could not load lead stages: $e');
    }
  }

  void clear() {
    _stages = [];
    notifyListeners();
  }
}
