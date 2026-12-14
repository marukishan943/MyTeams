import 'package:flutter_test/flutter_test.dart';
import 'package:myteams/features/geo/screens/health_sheet.dart';

void main() {
  test('a failing check says what is wrong, not how it should be', () {
    final off = HealthCheck('Location (GPS) is on', false, problem: 'Location (GPS) is off', hint: 'Turn on Location.');
    final on = HealthCheck('Location (GPS) is on', true, problem: 'Location (GPS) is off', hint: 'Turn on Location.');
    expect(off.label, 'Location (GPS) is off');
    expect(on.label, 'Location (GPS) is on');
  });
}
