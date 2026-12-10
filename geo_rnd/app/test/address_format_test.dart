import 'package:flutter_test/flutter_test.dart';
import 'package:geo_rnd/address_service.dart';
import 'package:geocoding/geocoding.dart';

void main() {
  test('house number repeated in the street is shown once', () {
    final a = AddressService.format(Placemark(
      name: '2-4',
      street: '2-4, New Subhash Nagar Rd No 3',
      subLocality: 'Bhakti Nagar',
      locality: 'Rajkot',
      postalCode: '360002',
    ));
    expect(a, '2-4, New Subhash Nagar Rd No 3, Bhakti Nagar, Rajkot, 360002');
  });

  test('part already inside an earlier one is skipped', () {
    final a = AddressService.format(Placemark(name: 'Bhakti Nagar, Rajkot', street: 'Rajkot', locality: 'Rajkot', postalCode: '360002'));
    expect(a, 'Bhakti Nagar, Rajkot, 360002');
  });

  test('plus codes are skipped', () {
    final a = AddressService.format(Placemark(name: '7RJ8+4Q', street: 'Kothariya Main Rd', locality: 'Rajkot'));
    expect(a, 'Kothariya Main Rd, Rajkot');
  });
}
