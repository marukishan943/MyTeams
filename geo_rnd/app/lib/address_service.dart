import 'dart:async';

import 'package:geocoding/geocoding.dart';
import 'package:material_ui/material_ui.dart';

/// Turns coordinates into a readable address with the phone's own geocoder (free, no API key).
/// Results are cached (rounded to ~10 m) and looked up one at a time, so a long list of points
/// doesn't flood the geocoder.
class AddressService {
  AddressService._();

  static final _geo = Geocoding();
  static final _cache = <String, String?>{};
  static final _pending = <String, Future<String?>>{};
  static Future<void> _chain = Future.value();

  static String _key(double lat, double lng) => '${lat.toStringAsFixed(4)},${lng.toStringAsFixed(4)}';

  static String? cached(double lat, double lng) => _cache[_key(lat, lng)];

  /// for screenshots/tests only (there is no phone geocoder there)
  @visibleForTesting
  static void seed(double lat, double lng, String? address) => _cache[_key(lat, lng)] = address;

  static Future<String?> lookup(double lat, double lng) {
    final k = _key(lat, lng);
    if (_cache.containsKey(k)) return Future.value(_cache[k]);
    return _pending.putIfAbsent(k, () {
      final done = Completer<String?>();
      _chain = _chain.then((_) async {
        String? text;
        try {
          final list = await _geo.placemarkFromCoordinates(lat, lng).timeout(const Duration(seconds: 8));
          if (list.isNotEmpty) text = format(list.first);
        } catch (_) {
          // no internet / no geocoder on this phone: show coordinates only
        }
        _cache[k] = text;
        _pending.remove(k);
        done.complete(text);
      });
      return done.future;
    });
  }

  @visibleForTesting
  static String? format(Placemark p) {
    bool good(String? s) => s != null && s.trim().isNotEmpty && !s.contains('+'); // skip plus codes
    final parts = <String>[];
    void add(String? s) {
      if (!good(s)) return;
      final t = s!.trim();
      final low = t.toLowerCase();
      // already there, e.g. "Rajkot" after "Bhakti Nagar, Rajkot"
      if (parts.any((x) => x.toLowerCase().contains(low))) return;
      // the new part repeats an earlier one, e.g. name "2-4" then street "2-4, Subhash Nagar Rd": keep only the longer one
      final i = parts.indexWhere((x) => low.contains(x.toLowerCase()));
      if (i >= 0) {
        parts[i] = t;
        parts.removeWhere((x) => !identical(x, t) && low.contains(x.toLowerCase()));
        return;
      }
      parts.add(t);
    }

    add(p.name);
    add(p.street);
    add(p.subLocality);
    add(p.locality);
    add(p.postalCode);
    return parts.isEmpty ? null : parts.join(', ');
  }
}

/// Address of a coordinate, filled in when the lookup finishes.
class AddressText extends StatelessWidget {
  const AddressText(this.lat, this.lng, {super.key, this.style, this.maxLines = 2});

  final double lat, lng;
  final TextStyle? style;
  final int maxLines;

  @override
  Widget build(BuildContext context) {
    final muted = Theme.of(context).colorScheme.onSurfaceVariant;
    final cached = AddressService.cached(lat, lng);
    return FutureBuilder<String?>(
      future: cached != null ? Future.value(cached) : AddressService.lookup(lat, lng),
      initialData: cached,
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
