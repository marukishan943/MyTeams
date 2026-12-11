import 'dart:async';
import 'dart:math' as math;

import 'package:geocoding/geocoding.dart';
import 'package:material_ui/material_ui.dart';

/// Turns coordinates into a full, readable address with the phone's own geocoder (Google's address
/// data on Android – free, no API key).
///
/// How the address is chosen (the geocoder returns up to 5 answers per point, most exact first):
///  * the first answer that is a real street address wins; an answer that is only a plus code
///    ("7RJ8+4Q") is skipped in favour of the next one that names the road
///  * plus codes are removed from the text, the rest of the line is kept
///  * missing parts (area, city, state + PIN, country) are added, repeated parts removed
///  * always English (India), whatever the phone language
///
/// Lookups run one at a time (the geocoder refuses floods), are cached per ~1 m, and a failed
/// lookup (no internet, geocoder busy) is retried once and not remembered, so it is tried again later.
///
/// Fewer lookups on long days (hundreds of points):
///  * a point within [reuseM] of a point already looked up gets that address (the "still here"
///    points every 10 minutes while sitting at one place are all the same address – GPS wobble)
///  * the list asks only for the cards on screen; a card scrolled away before its turn in the
///    queue is dropped from the queue, so fast scrolling does not queue the whole day
class AddressService {
  AddressService._();

  /// closer than this to an address already found = same address (GPS is ±5–15 m anyway)
  static const reuseM = 15.0;
  static const _maxCache = 5000;

  static final _geo = Geocoding(locale: const Locale('en', 'IN'));
  static final _cache = <String, ({double lat, double lng, String text})>{};
  static final _failedAt = <String, DateTime>{};
  static final _pending = <String, Future<String?>>{};
  static final _wanted = <String, int>{};
  static Future<void> _chain = Future.value();

  /// how many geocoder calls were made (for tests)
  @visibleForTesting
  static int calls = 0;

  /// for tests only: replaces the phone geocoder
  @visibleForTesting
  static Future<List<Placemark>> Function(double lat, double lng)? geocoder;

  /// 5 decimals ≈ 1.1 m
  static String _key(double lat, double lng) => '${lat.toStringAsFixed(5)},${lng.toStringAsFixed(5)}';

  static String? cached(double lat, double lng) {
    final hit = _cache[_key(lat, lng)];
    if (hit != null) return hit.text;
    // nearest address already found within reuseM (quick box check before the exact distance)
    const deg = reuseM / 111000;
    String? best;
    var bestM = reuseM;
    for (final e in _cache.values) {
      if ((e.lat - lat).abs() > deg || (e.lng - lng).abs() > deg * 2) continue;
      final m = _meters(lat, lng, e.lat, e.lng);
      if (m <= bestM) {
        bestM = m;
        best = e.text;
      }
    }
    return best;
  }

  static double _meters(double lat1, double lng1, double lat2, double lng2) {
    double r(double d) => d * math.pi / 180;
    final h = math.pow(math.sin(r(lat2 - lat1) / 2), 2) +
        math.cos(r(lat1)) * math.cos(r(lat2)) * math.pow(math.sin(r(lng2 - lng1) / 2), 2);
    return 2 * 6371000 * math.asin(math.min(1.0, math.sqrt(h)));
  }

  static void _put(String k, double lat, double lng, String text) {
    if (_cache.length >= _maxCache) _cache.remove(_cache.keys.first);
    _cache[k] = (lat: lat, lng: lng, text: text);
  }

  /// for tests only
  @visibleForTesting
  static void reset() {
    _cache.clear();
    _failedAt.clear();
    _pending.clear();
    _wanted.clear();
    calls = 0;
  }

  /// for screenshots/tests only (there is no phone geocoder there)
  @visibleForTesting
  static void seed(double lat, double lng, String? address) {
    final k = _key(lat, lng);
    if (address == null) {
      _cache.remove(k);
    } else {
      _put(k, lat, lng, address);
    }
  }

  /// A card showing this point is on screen ([AddressText] calls these); only wanted points are
  /// looked up when [lookup] is called with onlyIfWanted.
  static void want(double lat, double lng) => _wanted.update(_key(lat, lng), (n) => n + 1, ifAbsent: () => 1);
  static void unwant(double lat, double lng) {
    final k = _key(lat, lng);
    final n = (_wanted[k] ?? 1) - 1;
    n <= 0 ? _wanted.remove(k) : _wanted[k] = n;
  }

  static Future<String?> lookup(double lat, double lng, {bool onlyIfWanted = false}) {
    final k = _key(lat, lng);
    final hit = cached(lat, lng);
    if (hit != null) return Future.value(hit);
    final failed = _failedAt[k];
    if (failed != null && DateTime.now().difference(failed) < const Duration(minutes: 1)) return Future.value(null);
    return _pending.putIfAbsent(k, () {
      final done = Completer<String?>();
      _chain = _chain.then((_) async {
        // scrolled away while waiting in the queue: skip (asked again if it comes back on screen)
        if (onlyIfWanted && !_wanted.containsKey(k)) {
          _pending.remove(k);
          done.complete(null);
          return;
        }
        // a nearby point found while this one waited
        final near = cached(lat, lng);
        if (near != null) {
          _pending.remove(k);
          done.complete(near);
          return;
        }
        String? text;
        for (var attempt = 0; attempt < 2 && text == null; attempt++) {
          if (attempt > 0) await Future<void>.delayed(const Duration(milliseconds: 1500));
          try {
            calls++;
            final list = await (geocoder?.call(lat, lng) ?? _geo.placemarkFromCoordinates(lat, lng)).timeout(const Duration(seconds: 8));
            text = best(list);
          } catch (_) {
            // no internet / geocoder busy: try once more, then show coordinates only
          }
        }
        if (text != null) {
          _put(k, lat, lng, text);
          _failedAt.remove(k);
        } else {
          _failedAt[k] = DateTime.now();
        }
        _pending.remove(k);
        done.complete(text);
      });
      return done.future;
    });
  }

  // ---------------------------------------------------------------- choosing and formatting

  /// Open Location Code ("plus code") like 7RJ8+4Q or 7JCM7RJ8+4Q – a grid reference, not an address
  static final _plusCode = RegExp(r'\b[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{0,3}\b', caseSensitive: false);

  static bool _hasText(String? s) => s != null && s.trim().isNotEmpty;
  static bool _isPlusCode(String? s) => _hasText(s) && _plusCode.hasMatch(s!) && s.replaceAll(_plusCode, '').trim().isEmpty;

  /// names a road, a house / plot number or a building – not only an area or a plus code
  static bool _streetLevel(Placemark p) {
    if (_hasText(p.thoroughfare) || _hasText(p.subThoroughfare)) return true;
    final n = p.name?.trim();
    if (!_hasText(n) || _isPlusCode(n)) return false;
    final area = {p.subLocality, p.locality, p.subAdministrativeArea, p.administrativeArea, p.postalCode, p.country}
        .where(_hasText)
        .map((s) => s!.trim().toLowerCase());
    return !area.contains(n!.toLowerCase());
  }

  /// The most exact address among the geocoder's answers (they come most exact first).
  @visibleForTesting
  static String? best(List<Placemark> list) {
    for (final p in list) {
      if (_streetLevel(p)) {
        final a = format(p);
        if (a != null) return a;
      }
    }
    for (final p in list) {
      final a = format(p);
      if (a != null) return a;
    }
    return null;
  }

  /// One answer as a full address line. The geocoder's own line is already in the right order
  /// (building, road, area, city, state PIN, country), so it is kept as it is – only plus codes and
  /// repeated pieces are removed. The building / house name goes in front when the line leaves it
  /// out. When the line is short or missing, the rest is built from the separate fields.
  @visibleForTesting
  static String? format(Placemark p) {
    String clean(String s) => s.replaceAll(_plusCode, '').replaceAll(RegExp(r'\s+'), ' ').trim();
    final parts = <String>[];
    // "Kothariya Main Road" and "Kothariya Main Rd" are the same road
    String norm(String a) => a
        .toLowerCase()
        .replaceAll('.', '')
        .replaceAllMapped(RegExp(r'\b(road|street|lane)\b'), (m) => switch (m[1]) {
              'road' => 'rd',
              'street' => 'st',
              'lane' => 'ln',
              _ => m[1]!,
            })
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
    bool same(String a, String b) => norm(a) == norm(b);
    // "Gujarat" is in "Gujarat 360005", "360005" is in "Gujarat 360005"
    bool present(String t) => parts.any((x) =>
        same(x, t) ||
        x.toLowerCase().startsWith('${t.toLowerCase()} ') && RegExp(r'^\d{6}$').hasMatch(x.substring(t.length).trim()) ||
        RegExp(r'^\d{6}$').hasMatch(t) && x.contains(t));
    void add(String? s, {bool front = false}) {
      if (!_hasText(s)) return;
      final t = clean(s!);
      if (t.isEmpty || present(t)) return;
      front ? parts.insert(0, t) : parts.add(t);
    }

    for (final piece in (p.street ?? '').split(',')) {
      add(piece);
    }
    final fromLine = parts.length;

    // building / house name in front, unless the line already starts with it
    final name = p.name;
    if (_hasText(name) && !_isPlusCode(name)) {
      final n = clean(name!);
      final known = parts.any((x) => same(x, n) || x.toLowerCase().startsWith('${n.toLowerCase()} '));
      // the road's own name or an area name is not a building
      final isArea = [p.thoroughfare, p.subLocality, p.locality, p.administrativeArea, p.postalCode, p.country]
          .any((a) => _hasText(a) && same(a!.trim(), n));
      if (n.isNotEmpty && !known && !isArea) parts.insert(0, n);
    }

    // short or missing line: complete it from the separate fields
    if (fromLine < 3) {
      final road = p.thoroughfare;
      if (_hasText(road) && !parts.any((x) => norm(x).contains(norm(road!)))) add(road);
      add(p.subLocality);
      add(p.locality);
      final state = p.administrativeArea, pin = p.postalCode;
      if (_hasText(state) && _hasText(pin) && !present(state!.trim()) && !present(pin!.trim())) {
        add('${state.trim()} ${pin.trim()}');
      } else {
        add(state);
        add(pin);
      }
      add(p.country);
    }
    return parts.isEmpty ? null : parts.join(', ');
  }
}

/// Address of a coordinate, filled in when the lookup finishes. Looked up only while on screen.
class AddressText extends StatefulWidget {
  const AddressText(this.lat, this.lng, {super.key, this.style, this.maxLines = 2});

  final double lat, lng;
  final TextStyle? style;
  final int maxLines;

  @override
  State<AddressText> createState() => _AddressTextState();
}

class _AddressTextState extends State<AddressText> {
  late String? _cached;
  late Future<String?> _future;

  @override
  void initState() {
    super.initState();
    _start();
  }

  void _start() {
    AddressService.want(widget.lat, widget.lng);
    _cached = AddressService.cached(widget.lat, widget.lng);
    _future = _cached != null ? Future.value(_cached) : AddressService.lookup(widget.lat, widget.lng, onlyIfWanted: true);
  }

  @override
  void didUpdateWidget(AddressText old) {
    super.didUpdateWidget(old);
    if (old.lat != widget.lat || old.lng != widget.lng) {
      AddressService.unwant(old.lat, old.lng);
      _start();
    }
  }

  @override
  void dispose() {
    AddressService.unwant(widget.lat, widget.lng);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final muted = Theme.of(context).colorScheme.onSurfaceVariant;
    final style = widget.style;
    final maxLines = widget.maxLines;
    return FutureBuilder<String?>(
      future: _future,
      initialData: _cached,
      builder: (context, snap) {
        final waiting = snap.connectionState != ConnectionState.done && snap.data == null;
        return Text(
          snap.data ?? (waiting ? 'Finding address…' : 'Address not available'),
          maxLines: maxLines,
          overflow: TextOverflow.ellipsis,
          style: (style ?? Theme.of(context).textTheme.bodyMedium)?.copyWith(
            color: snap.data == null ? muted : null,
            fontStyle: snap.data == null ? FontStyle.italic : null,
          ),
        );
      },
    );
  }
}
