import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_timezone/flutter_timezone.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import 'role_permission_service.dart';

/// Reminders the phone shows by itself 1 hour before my tasks / follow-ups are due (no server, nothing running in
/// the background). One switch in the drawer turns them on / off for this phone. They are planned again whenever the
/// app opens or comes back, and whenever tasks change in the app.
class NotificationService {
  NotificationService._();
  static final NotificationService instance = NotificationService._();

  final _plugin = FlutterLocalNotificationsPlugin();
  bool _ready = false;
  Timer? _debounce;
  Future<void>? _running;

  /// set by the app: opens a screen when a notification is tapped (e.g. '/tasks')
  void Function(String route)? onOpen;

  /// the drawer switch: reminders on this phone on / off
  final ValueNotifier<bool> enabled = ValueNotifier(true);

  /// how long before the due time the reminder comes
  static const _before = Duration(hours: 1);

  static const _taskChannel = AndroidNotificationChannel(
    'task_reminders',
    'Task & follow-up reminders',
    description: 'Before a task or follow-up is due',
    importance: Importance.high,
  );

  // notification ids: 1000+ task reminders
  static const _taskBase = 1000;
  static const _maxTasks = 300; // Android keeps at most ~500 alarms per app

  AndroidFlutterLocalNotificationsPlugin? get _android =>
      _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();

  /// once, at app start
  Future<void> init() async {
    if (_ready || kIsWeb) return;
    try {
      tzdata.initializeTimeZones();
      try {
        final zone = await FlutterTimezone.getLocalTimezone();
        tz.setLocalLocation(tz.getLocation(zone.identifier));
      } catch (_) {
        tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));
      }
      await _plugin.initialize(
        const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')),
        onDidReceiveNotificationResponse: (r) => _open(r.payload),
      );
      await _android?.createNotificationChannel(_taskChannel);
      // channels of notifications that were removed for now (earlier test builds created them)
      for (final id in ['daily_summary', 'updates']) {
        try {
          await _android?.deleteNotificationChannel(id);
        } catch (_) {}
      }
      await _loadPrefs();
      _ready = true;
      // app opened by tapping a notification
      final launch = await _plugin.getNotificationAppLaunchDetails();
      if (launch?.didNotificationLaunchApp == true) {
        _pendingOpen = launch!.notificationResponse?.payload;
      }
    } catch (e) {
      debugPrint('Notifications could not start: $e');
    }
  }

  String? _pendingOpen;

  /// called once the user is signed in and the dashboard is up: opens the screen of the tapped notification
  void openPendingIfAny() {
    final p = _pendingOpen;
    _pendingOpen = null;
    if (p != null) _open(p);
  }

  void _open(String? payload) {
    if (payload == null || payload.isEmpty) return;
    onOpen?.call(payload.startsWith('/') ? payload : '/tasks');
  }

  // ── settings (this phone) ──

  static const _key = 'notif_enabled';

  Future<void> _loadPrefs() async {
    final sp = await SharedPreferences.getInstance();
    enabled.value = sp.getBool(_key) ?? true;
  }

  /// the drawer switch
  Future<void> setEnabled(bool on) async {
    enabled.value = on;
    final sp = await SharedPreferences.getInstance();
    await sp.setBool(_key, on);
    if (on) await askPermission();
    await sync();
  }

  // ── phone permission ──

  /// shows Android's "Allow notifications?" (only asks when not decided yet)
  Future<bool> askPermission() async => (await _android?.requestNotificationsPermission()) ?? true;

  // ── planning ──

  /// Plans again soon (many calls in a row are merged into one).
  void syncSoon() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(seconds: 2), sync);
  }

  /// Plans all reminders again from my current pending tasks. Calls at the same time share one run.
  Future<void> sync() {
    _debounce?.cancel();
    return _running ??= _sync().whenComplete(() => _running = null);
  }

  Future<void> _sync() async {
    if (!_ready) return;
    try {
      final user = Supabase.instance.client.auth.currentUser;
      // who I am: known once the dashboard has loaded; before that, read the way the app does
      var me = RolePermissionService.instance.userName;
      if (me.isEmpty && user != null) me = await _myName(user.email ?? '');

      await _plugin.cancelAllPendingNotifications();
      if (!enabled.value || user == null || me.isEmpty) return;

      final rows = await Supabase.instance.client
          .from('crm_tasks')
          .select('id,title,type,due_at,lead:leads(name,company),customer:customers(name,company)')
          .eq('assigned_to', me)
          .eq('status', 'pending')
          .gt('due_at', DateTime.now().toUtc().toIso8601String())
          .order('due_at', ascending: true)
          .limit(_maxTasks) as List<dynamic>;

      final now = tz.TZDateTime.now(tz.local);
      var count = 0;
      for (final r in rows) {
        final t = _Task.fromJson(Map<String, dynamic>.from(r as Map));
        if (t.due == null) continue;
        final at = tz.TZDateTime.from(t.due!, tz.local).subtract(_before);
        if (!at.isAfter(now)) continue;
        await _plugin.zonedSchedule(_taskBase + count, '${t.typeLabel} due in 1 hour', t.line, at, _details(t.line),
            androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle, payload: '/tasks');
        count++;
      }
    } catch (e) {
      debugPrint('Reminders could not be planned: $e');
    }
  }

  /// "First Last" from my team_users row: tasks are given to people by this name (RolePermissionService does the same)
  static Future<String> _myName(String email) async {
    if (email.isEmpty) return '';
    try {
      final r = await Supabase.instance.client.from('team_users').select('first_name, last_name').ilike('email', email).maybeSingle();
      return r == null ? '' : '${r['first_name'] ?? ''} ${r['last_name'] ?? ''}'.trim();
    } catch (_) {
      return '';
    }
  }

  /// Sign out: nothing of this user may ring on the phone any more.
  Future<void> clear() async {
    if (!_ready) return;
    try {
      await _plugin.cancelAll();
    } catch (_) {}
  }

  static NotificationDetails _details(String body) => NotificationDetails(
        android: AndroidNotificationDetails(
          _taskChannel.id,
          _taskChannel.name,
          channelDescription: _taskChannel.description,
          importance: Importance.high,
          priority: Priority.high,
          icon: '@mipmap/ic_launcher',
          color: const Color(0xFF3949AB),
          styleInformation: BigTextStyleInformation(body),
          category: AndroidNotificationCategory.reminder,
        ),
      );
}

/// the parts of a task a reminder needs
class _Task {
  final String title;
  final String type;
  final DateTime? due;
  final String party;
  _Task(this.title, this.type, this.due, this.party);

  factory _Task.fromJson(Map<String, dynamic> j) {
    final rel = j['lead'] is Map ? j['lead'] as Map : (j['customer'] is Map ? j['customer'] as Map : null);
    var party = '';
    if (rel != null) {
      final name = (rel['name'] ?? '').toString();
      final company = (rel['company'] ?? '').toString();
      party = company.isNotEmpty && company != name ? '$name, $company' : name;
    }
    return _Task(
      (j['title'] ?? '').toString(),
      (j['type'] ?? '').toString(),
      DateTime.tryParse((j['due_at'] ?? '').toString())?.toLocal(),
      party,
    );
  }

  /// the app's task types (kTaskTypeLabels); "Other" reads better as "Task" in a reminder
  String get typeLabel => switch (type) {
        'call' => 'Call',
        'whatsapp' => 'WhatsApp',
        'meeting' => 'Meeting',
        'visit' => 'Visit',
        _ => 'Task',
      };

  /// e.g. "Call back about the quote — Raj, ABC Solar · 3:30 PM"
  String get line {
    final w = title.isNotEmpty ? title : typeLabel;
    final what = party.isNotEmpty ? '$w — $party' : w;
    return due == null ? what : '$what · ${DateFormat('h:mm a').format(due!)}';
  }
}
