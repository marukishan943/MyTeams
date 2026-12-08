import 'dart:async';

import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';

class LocationProblem implements Exception {
  LocationProblem(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Asks for everything the tracking needs. Returns null when OK, otherwise a message.
/// Only "While using the app" location is needed: tracking runs as a foreground
/// service started from the open app.
Future<String?> ensurePermissions() async {
  if (!await Geolocator.isLocationServiceEnabled()) {
    return 'Location (GPS) is turned off. Turn it on and try again.';
  }
  var perm = await Geolocator.checkPermission();
  if (perm == LocationPermission.denied) {
    perm = await Geolocator.requestPermission();
  }
  if (perm == LocationPermission.deniedForever) {
    await Geolocator.openAppSettings();
    return 'Location permission is blocked. Allow it in App settings → Permissions → Location.';
  }
  if (perm == LocationPermission.denied || perm == LocationPermission.unableToDetermine) {
    return 'Location permission is needed to punch in.';
  }
  final notif = await FlutterForegroundTask.checkNotificationPermission();
  if (notif != NotificationPermission.granted) {
    await FlutterForegroundTask.requestNotificationPermission();
  }
  return null;
}

/// Listens for up to [maxWait] and returns the most accurate fix, stopping early
/// once accuracy is at or below [goodEnoughM]. [onProgress] gets each fix (for the UI meter).
Future<Position> bestFix({
  Duration maxWait = const Duration(seconds: 20),
  double goodEnoughM = 30,
  void Function(Position p)? onProgress,
}) async {
  Position? best;
  final done = Completer<void>();
  final sub = Geolocator.getPositionStream(
    locationSettings: AndroidSettings(accuracy: LocationAccuracy.best, distanceFilter: 0),
  ).listen((p) {
    if (best == null || p.accuracy < best!.accuracy) best = p;
    onProgress?.call(p);
    if (p.accuracy <= goodEnoughM && !done.isCompleted) done.complete();
  }, onError: (Object e) {
    if (!done.isCompleted) done.completeError(e);
  });
  try {
    await done.future.timeout(maxWait, onTimeout: () {});
  } catch (_) {
    // fall through to whatever we have
  } finally {
    await sub.cancel();
  }
  if (best != null) return best!;
  // stream gave nothing: one last direct attempt
  try {
    return await Geolocator.getCurrentPosition(
      locationSettings: AndroidSettings(accuracy: LocationAccuracy.high, timeLimit: const Duration(seconds: 15)),
    );
  } catch (_) {
    throw LocationProblem('Could not get your location. Go near a window or outside and try again.');
  }
}
