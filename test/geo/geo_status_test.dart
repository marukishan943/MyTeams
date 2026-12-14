import 'package:flutter_test/flutter_test.dart';
import 'package:myteams/features/geo/geo_status.dart';

void main() {
  test('switch off (or database script not run): nothing shown, nothing failed', () {
    const s = GeoStatus({'enabled': false});
    expect(s.enabled, isFalse);
    expect(s.failed, isFalse);
    expect(s.open, isNull);
  });

  test('no internet is "failed", never "switched off" (tracking must not be stopped because of it)', () {
    const s = GeoStatus({'enabled': false, 'failed': true});
    expect(s.enabled, isFalse);
    expect(s.failed, isTrue);
  });

  test('switch on: who I am, my rights, open day with upload token, settings', () {
    const s = GeoStatus({
      'enabled': true,
      'me': {'id': 'u1', 'name': 'Sonu Staff', 'role': 'Staff'},
      'can_track': true,
      'is_admin': false,
      'can_view_team': false,
      'settings': {'retention_days': 60, 'track_min_move_m': 100},
      'open': {'id': 'a1', 'upload_token': 't1'},
    });
    expect(s.enabled && s.canTrack && !s.canViewTeam && !s.isAdmin, isTrue);
    expect(s.myId, 'u1');
    expect(s.myName, 'Sonu Staff');
    expect(s.settings['retention_days'], 60);
    expect(s.open?['upload_token'], 't1');
  });
}
