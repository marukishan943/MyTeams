import 'package:supabase_flutter/supabase_flutter.dart';

/// What the signed-in user may do with GPS tracking, from the database (geo_my_status()).
///
/// Tracking shows only when the company switch `geo_tracking` is on. If the database script is not
/// run yet, or there is no internet, the status is "not enabled" and nothing tracking-related is shown.
class GeoStatus {
  const GeoStatus(this.raw);

  final Map<String, dynamic> raw;

  bool get enabled => raw['enabled'] == true;

  /// the status could not be loaded (no internet, database script not run): nothing may be
  /// switched off because of it – it only means "do not show tracking right now"
  bool get failed => raw['failed'] == true;
  Map<String, dynamic> get _me => Map<String, dynamic>.from(raw['me'] as Map? ?? const {});

  /// team_users.id of the signed-in person (all tracking rows use this id)
  String get myId => _me['id'] as String? ?? '';
  String get myName => _me['name'] as String? ?? '';

  /// the person's own "GPS Tracking" switch (Settings → Users) is on: may punch in
  bool get canTrack => raw['can_track'] == true;
  bool get isAdmin => raw['is_admin'] == true;

  /// Admin, or a role with "Location Tracking" ticked: may see the team's tracking
  bool get canViewTeam => raw['can_view_team'] == true;
  Map<String, dynamic> get settings => Map<String, dynamic>.from(raw['settings'] as Map? ?? const {});

  /// the open duty session (with its upload token), or null when not punched in
  Map<String, dynamic>? get open => raw['open'] == null ? null : Map<String, dynamic>.from(raw['open'] as Map);

  static GeoStatus? _last;

  /// last loaded status (null until [load] has run once)
  static GeoStatus? get last => _last;

  static const off = GeoStatus({'enabled': false});

  static Future<GeoStatus> load() async {
    try {
      final r = await Supabase.instance.client.rpc('geo_my_status');
      _last = r is Map ? GeoStatus(Map<String, dynamic>.from(r)) : off;
    } catch (_) {
      _last = const GeoStatus({'enabled': false, 'failed': true});
    }
    return _last!;
  }

  /// for tests / previews only
  static void setForTest(GeoStatus? s) => _last = s;
}
