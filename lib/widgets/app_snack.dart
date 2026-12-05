import 'package:flutter/material.dart';

/// The app's message bar ("snackbar"): a dark rounded card floating above the bottom edge, with a
/// coloured icon that says what happened — green tick = done, red = problem, blue = information.
///
/// Drop-in for `SnackBar(...)`: the old background colour only chooses the kind (a red colour → error,
/// a green colour → success, none → information); the card itself always has the same look.
class AppSnack {
  AppSnack._();

  static const _surface = Color(0xFF1E293B);
  static const _success = Color(0xFF22C55E);
  static const _error = Color(0xFFF43F5E);
  static const _info = Color(0xFF60A5FA);

  static SnackBar bar({
    required Widget content,
    Color? backgroundColor,
    SnackBarBehavior? behavior,
    ShapeBorder? shape,
    Duration? duration,
    SnackBarAction? action,
  }) {
    final kind = _kindOf(backgroundColor);
    final (icon, tone) = switch (kind) {
      _Kind.success => (Icons.check_rounded, _success),
      _Kind.error => (Icons.priority_high_rounded, _error),
      _Kind.info => (Icons.info_outline_rounded, _info),
    };
    return SnackBar(
      behavior: SnackBarBehavior.floating,
      backgroundColor: _surface,
      elevation: 8,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 18),
      padding: const EdgeInsets.fromLTRB(12, 12, 16, 12),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      duration: duration ?? (kind == _Kind.error ? const Duration(seconds: 4) : const Duration(seconds: 3)),
      dismissDirection: DismissDirection.horizontal,
      action: action,
      content: Row(children: [
        Container(
          width: 28,
          height: 28,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: tone.withValues(alpha: 0.18), shape: BoxShape.circle),
          child: Icon(icon, size: 18, color: tone),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: DefaultTextStyle.merge(
            style: const TextStyle(color: Colors.white, fontSize: 14.5, fontWeight: FontWeight.w500, height: 1.35),
            child: content,
          ),
        ),
      ]),
    );
  }

  static void success(BuildContext context, String message) => _show(context, message, const Color(0xFF16A34A));
  static void error(BuildContext context, String message) => _show(context, message, Colors.red);
  static void info(BuildContext context, String message) => _show(context, message, null);

  static void _show(BuildContext context, String message, Color? color) {
    final m = ScaffoldMessenger.of(context);
    m.hideCurrentSnackBar();
    m.showSnackBar(bar(content: Text(message), backgroundColor: color));
  }

  static _Kind _kindOf(Color? c) {
    if (c == null) return _Kind.info;
    final r = c.r, g = c.g, b = c.b;
    if (r > g * 1.25 && r > b * 1.25) return _Kind.error;
    if (g > r * 1.15 && g >= b) return _Kind.success;
    return _Kind.info;
  }
}

enum _Kind { success, error, info }
