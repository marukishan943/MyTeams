import 'package:flutter/material.dart';

import '../theme/app_colors.dart';

/// One row of a compact menu ([MoreActionsButton] / [CompactMenuButton]).
class SheetAction<T> {
  final T value;
  final IconData icon;
  final String label;
  /// kept for callers; the compact menu shows the label only
  final String? subtitle;
  /// red, and grouped at the bottom after a divider (cancel / delete)
  final bool destructive;
  /// icon colour (default: app blue, red when destructive)
  final Color? color;
  const SheetAction({
    required this.value,
    required this.icon,
    required this.label,
    this.subtitle,
    this.destructive = false,
    this.color,
  });
}

const _red = Color(0xFFE11D48);

/// compact rows: small icon + label, destructive rows after a divider, optional check on the chosen row
List<PopupMenuEntry<T>> _entries<T>(List<SheetAction<T>> actions, T? selected) {
  PopupMenuItem<T> item(SheetAction<T> a) {
    final tone = a.color ?? (a.destructive ? _red : AppColors.primary);
    final isSel = selected != null && a.value == selected;
    return PopupMenuItem<T>(
      value: a.value,
      height: 42,
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: Row(children: [
        Icon(a.icon, size: 18, color: tone),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            a.label,
            style: TextStyle(
              fontSize: 14,
              fontWeight: isSel ? FontWeight.w700 : FontWeight.w500,
              color: a.destructive ? _red : (isSel ? AppColors.primary : AppColors.textPrimary),
            ),
          ),
        ),
        if (isSel) const Icon(Icons.check, size: 18, color: AppColors.primary),
      ]),
    );
  }

  final normal = actions.where((a) => !a.destructive).toList();
  final danger = actions.where((a) => a.destructive).toList();
  return [
    for (final a in normal) item(a),
    if (normal.isNotEmpty && danger.isNotEmpty) const PopupMenuDivider(height: 8),
    for (final a in danger) item(a),
  ];
}

const _menuConstraints = BoxConstraints(minWidth: 168, maxWidth: 260);
final _menuShape = RoundedRectangleBorder(
  borderRadius: BorderRadius.circular(12),
  side: const BorderSide(color: Color(0xFFE5E7EB)),
);

/// The ⋮ button: a small pop-up menu right under the button. Hidden when there are no actions.
class MoreActionsButton<T> extends StatelessWidget {
  final String? title;
  final String? subtitle;
  final List<SheetAction<T>> Function() actions;
  final void Function(T value) onSelected;
  final Color color;
  final double size;
  const MoreActionsButton({
    super.key,
    this.title,
    this.subtitle,
    required this.actions,
    required this.onSelected,
    this.color = Colors.white,
    this.size = 24,
  });

  @override
  Widget build(BuildContext context) {
    final list = actions();
    if (list.isEmpty) return const SizedBox.shrink();
    return PopupMenuButton<T>(
      tooltip: 'More actions',
      icon: Icon(Icons.more_vert, color: color, size: size),
      position: PopupMenuPosition.under,
      offset: const Offset(0, 4),
      constraints: _menuConstraints,
      shape: _menuShape,
      color: Colors.white,
      surfaceTintColor: Colors.transparent,
      elevation: 6,
      menuPadding: const EdgeInsets.symmetric(vertical: 4),
      onSelected: onSelected,
      itemBuilder: (_) => _entries(list, null),
    );
  }
}

/// A pick-one pop-up opened from any [child] (e.g. a "Date" or "Category" chip); the chosen row is ticked.
class CompactMenuButton<T> extends StatelessWidget {
  final Widget child;
  final List<SheetAction<T>> actions;
  final T? selected;
  final ValueChanged<T> onSelected;
  final String? tooltip;
  const CompactMenuButton({super.key, required this.child, required this.actions, required this.onSelected, this.selected, this.tooltip});

  @override
  Widget build(BuildContext context) {
    return PopupMenuButton<T>(
      tooltip: tooltip,
      position: PopupMenuPosition.under,
      offset: const Offset(0, 4),
      constraints: _menuConstraints,
      shape: _menuShape,
      color: Colors.white,
      surfaceTintColor: Colors.transparent,
      elevation: 6,
      menuPadding: const EdgeInsets.symmetric(vertical: 4),
      onSelected: onSelected,
      itemBuilder: (_) => _entries(actions, selected),
      child: child,
    );
  }
}
