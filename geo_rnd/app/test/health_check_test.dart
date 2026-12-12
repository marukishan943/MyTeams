import 'package:flutter_test/flutter_test.dart';
import 'package:geo_rnd/device_settings.dart';
import 'package:geo_rnd/screens/health_sheet.dart';

void main() {
  test('a failing check says what is wrong, not how it should be', () {
    final off = HealthCheck('Location (GPS) is on', false, problem: 'Location (GPS) is off', hint: 'Turn on Location.');
    final on = HealthCheck('Location (GPS) is on', true, problem: 'Location (GPS) is off', hint: 'Turn on Location.');
    expect(off.label, 'Location (GPS) is off');
    expect(on.label, 'Location (GPS) is on');
  });

  test('phone-setting checks are skipped (not shown as problems) when the phone cannot tell', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    final d = await DeviceSettings.status(); // no Android here
    expect([d.devOptions, d.autoTime, d.batterySaver, d.unusedExempt, d.mockApp], everyElement(isNull));
  });

  test('a chosen fake GPS app blocks punch in; none chosen or unknown does not', () {
    expect(const DeviceStatus(mockApp: 'Fake GPS Go').mockAppSelected, isTrue);
    expect(const DeviceStatus(mockApp: '').mockAppSelected, isFalse);
    expect(const DeviceStatus().mockAppSelected, isFalse);
  });
}
