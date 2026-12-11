import 'package:flutter_test/flutter_test.dart';
import 'package:geo_rnd/address_service.dart';
import 'package:geocoding/geocoding.dart';

// Shapes as the Android geocoder returns them: name = feature name, street = full address line.
Placemark gp({
  String? name,
  String? street,
  String? road,
  String? no,
  String? area,
  String city = 'Rajkot',
  String state = 'Gujarat',
  String? pin,
}) =>
    Placemark(
      name: name,
      street: street,
      thoroughfare: road,
      subThoroughfare: no,
      subLocality: area,
      locality: city,
      subAdministrativeArea: 'Rajkot',
      administrativeArea: state,
      postalCode: pin,
      country: 'India',
      isoCountryCode: 'IN',
    );

void main() {
  test('full line from the geocoder is kept as it is', () {
    final a = AddressService.format(gp(
      name: 'Supad Complex',
      street: 'Supad Complex, 150 Feet Ring Rd, Kidwai Nagar Society, Rajkot, Gujarat 360005, India',
      road: '150 Feet Ring Road',
      area: 'Kidwai Nagar Society',
      pin: '360005',
    ));
    expect(a, 'Supad Complex, 150 Feet Ring Rd, Kidwai Nagar Society, Rajkot, Gujarat 360005, India');
  });

  test('house number that the line already has is not repeated', () {
    final a = AddressService.format(gp(
      name: '2-4',
      street: '2-4, New Subhash Nagar Rd No 3, Morari Nagar, Bhakti Nagar, Rajkot, Gujarat 360002, India',
      area: 'Bhakti Nagar',
      pin: '360002',
    ));
    expect(a, '2-4, New Subhash Nagar Rd No 3, Morari Nagar, Bhakti Nagar, Rajkot, Gujarat 360002, India');
  });

  test('repeated piece inside the line is shown once', () {
    final a = AddressService.format(gp(
      name: 'PLOT NO-7',
      street: 'PLOT NO-7, PLOT NO-7, Kothariya Main Rd, opp. KEDARNATH GATE, Bhakti Nagar, Rajkot, Gujarat 360002, India',
      pin: '360002',
    ));
    expect(a, 'PLOT NO-7, Kothariya Main Rd, opp. KEDARNATH GATE, Bhakti Nagar, Rajkot, Gujarat 360002, India');
  });

  test('city is kept even when a road name contains it', () {
    final a = AddressService.format(gp(
      street: 'Rajkot Bypass, Kothariya, Rajkot, Gujarat 360002, India',
      road: 'Rajkot Bypass',
      pin: '360002',
    ));
    expect(a, 'Rajkot Bypass, Kothariya, Rajkot, Gujarat 360002, India');
  });

  test('shop / building name missing from the line goes in front', () {
    final a = AddressService.format(gp(
      name: 'Shree Ram Medical',
      street: '150 Feet Ring Rd, Nana Mava, Rajkot, Gujarat 360005, India',
      pin: '360005',
    ));
    expect(a, 'Shree Ram Medical, 150 Feet Ring Rd, Nana Mava, Rajkot, Gujarat 360005, India');
  });

  test('plus code is removed, the rest of the line is kept (it used to drop the whole line)', () {
    final a = AddressService.format(gp(
      name: '7RJ8+4Q',
      street: '7RJ8+4Q, Bhakti Nagar, Rajkot, Gujarat 360002, India',
      area: 'Bhakti Nagar',
      pin: '360002',
    ));
    expect(a, 'Bhakti Nagar, Rajkot, Gujarat 360002, India');
  });

  test('when the first answer is only a plus code, the next answer that names the road wins', () {
    final a = AddressService.best([
      gp(name: '7RJ8+4Q', street: '7RJ8+4Q, Bhakti Nagar, Rajkot, Gujarat 360002, India', area: 'Bhakti Nagar', pin: '360002'),
      gp(
        name: 'Kothariya Main Road',
        street: 'Kothariya Main Rd, Bhakti Nagar, Rajkot, Gujarat 360002, India',
        road: 'Kothariya Main Road',
        area: 'Bhakti Nagar',
        pin: '360002',
      ),
      gp(name: 'Bhakti Nagar', street: 'Bhakti Nagar, Rajkot, Gujarat 360002, India', area: 'Bhakti Nagar', pin: '360002'),
    ]);
    expect(a, 'Kothariya Main Rd, Bhakti Nagar, Rajkot, Gujarat 360002, India');
  });

  test('the most exact answer is used when it is a street address', () {
    final a = AddressService.best([
      gp(name: '2-4', street: '2-4, New Subhash Nagar Rd No 3, Bhakti Nagar, Rajkot, Gujarat 360002, India', no: '2-4', pin: '360002'),
      gp(name: 'Bhakti Nagar', street: 'Bhakti Nagar, Rajkot, Gujarat 360002, India', pin: '360002'),
    ]);
    expect(a, '2-4, New Subhash Nagar Rd No 3, Bhakti Nagar, Rajkot, Gujarat 360002, India');
  });

  test('no line at all: built from the separate fields', () {
    final a = AddressService.format(gp(name: '7RJ8+4Q', road: 'Kothariya Main Road', area: 'Bhakti Nagar', pin: '360002'));
    expect(a, 'Kothariya Main Road, Bhakti Nagar, Rajkot, Gujarat 360002, India');
  });

  test('only plus codes everywhere: area-level address, never empty', () {
    final a = AddressService.best([gp(name: '7RJ8+4Q', street: '7RJ8+4Q', pin: '360002')]);
    expect(a, 'Rajkot, Gujarat 360002, India');
  });

  group('fewer lookups', () {
    setUp(() {
      AddressService.reset();
      AddressService.geocoder = (lat, lng) async => [gp(street: 'Road at ${lat.toStringAsFixed(4)}', road: 'Kalavad Rd', pin: '360004')];
    });
    tearDown(() => AddressService.geocoder = null);

    test('points within 15 m share one lookup (sitting at one place: GPS wobble)', () async {
      const lat = 22.3008, lng = 70.7681;
      final a = await AddressService.lookup(lat, lng);
      // 8 m north and 6 m east: same place
      final b = await AddressService.lookup(lat + 8 / 111195, lng + 6 / 102800);
      expect(b, a);
      expect(AddressService.calls, 1);
      // 40 m away: its own lookup
      await AddressService.lookup(lat + 40 / 111195, lng);
      expect(AddressService.calls, 2);
    });

    test('a card scrolled away before its turn is not looked up', () async {
      const lat = 22.31, lng = 70.77;
      AddressService.want(lat, lng);
      AddressService.unwant(lat, lng); // scrolled off screen
      expect(await AddressService.lookup(lat, lng, onlyIfWanted: true), isNull);
      expect(AddressService.calls, 0);
      // back on screen: looked up
      AddressService.want(lat, lng);
      expect(await AddressService.lookup(lat, lng, onlyIfWanted: true), isNotNull);
      expect(AddressService.calls, 1);
      AddressService.unwant(lat, lng);
    });
  });
}
