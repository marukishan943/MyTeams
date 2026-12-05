import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../theme/app_colors.dart';

/// Opens a filter panel from the bottom of the screen (the mobile pattern used by Leads and Tasks),
/// instead of a dialog over the whole screen.
Future<T?> showFilterSheet<T>(BuildContext context, {required WidgetBuilder builder}) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: builder,
    );

/// Layout of a filter sheet: handle, "Filters" + Clear all, the fields (scroll when long), Apply at the bottom.
class FilterSheetLayout extends StatelessWidget {
  final String title;
  final VoidCallback onClear;
  final VoidCallback onApply;
  final List<Widget> children;
  const FilterSheetLayout({
    super.key,
    this.title = 'Filters',
    required this.onClear,
    required this.onApply,
    required this.children,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 10),
          Center(
            child: Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(color: const Color(0xFFD1D5DB), borderRadius: BorderRadius.circular(2)),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 10, 8, 4),
            child: Row(children: [
              Expanded(
                child: Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: AppColors.textPrimary)),
              ),
              TextButton(
                onPressed: onClear,
                child: const Text('Clear all', style: TextStyle(color: Color(0xFFE11D48))),
              ),
            ]),
          ),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 6, 20, 8),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
            ),
          ),
          Padding(
            padding: EdgeInsets.fromLTRB(20, 8, 20, 12 + MediaQuery.of(context).padding.bottom),
            child: SizedBox(
              height: 50,
              child: ElevatedButton(
                onPressed: onApply,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  foregroundColor: Colors.white,
                  elevation: 0,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                ),
                child: const Text('Apply', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// A labelled dropdown in a filter sheet.
class FilterDropdown extends StatelessWidget {
  final String label;
  final String value;
  /// (value, text)
  final List<(String, String)> items;
  final ValueChanged<String> onChanged;
  const FilterDropdown({super.key, required this.label, required this.value, required this.items, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: DropdownButtonFormField<String>(
        borderRadius: BorderRadius.circular(12),
        dropdownColor: Colors.white,
        menuMaxHeight: 380,
        value: items.any((i) => i.$1 == value) ? value : (items.isNotEmpty ? items.first.$1 : null),
        isExpanded: true,
        icon: const Icon(Icons.keyboard_arrow_down_rounded),
        decoration: InputDecoration(
          labelText: label,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        ),
        items: [
          for (final i in items)
            DropdownMenuItem(value: i.$1, child: Text(i.$2, overflow: TextOverflow.ellipsis)),
        ],
        onChanged: (v) {
          if (v != null) onChanged(v);
        },
      ),
    );
  }
}

/// From / To date buttons in a filter sheet.
class FilterDateRange extends StatelessWidget {
  final String label;
  final DateTime? from;
  final DateTime? to;
  final ValueChanged<DateTime?> onFrom;
  final ValueChanged<DateTime?> onTo;
  const FilterDateRange({super.key, this.label = 'Date', this.from, this.to, required this.onFrom, required this.onTo});

  @override
  Widget build(BuildContext context) {
    final fmt = DateFormat('dd-MMM-yyyy');
    Future<void> pick(bool isFrom) async {
      final p = await showDatePicker(
        context: context,
        initialDate: (isFrom ? from : to) ?? DateTime.now(),
        firstDate: DateTime(2015),
        lastDate: DateTime(DateTime.now().year + 2),
      );
      if (p != null) (isFrom ? onFrom : onTo)(p);
    }

    Widget button(bool isFrom) {
      final d = isFrom ? from : to;
      return Expanded(
        child: OutlinedButton(
          onPressed: () => pick(isFrom),
          style: OutlinedButton.styleFrom(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
            side: const BorderSide(color: AppColors.border),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          ),
          child: Row(children: [
            const Icon(Icons.calendar_month_outlined, size: 18, color: AppColors.primary),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                d == null ? (isFrom ? 'From' : 'To') : fmt.format(d),
                style: TextStyle(color: d == null ? AppColors.textLight : AppColors.textPrimary, fontWeight: FontWeight.w600),
                overflow: TextOverflow.ellipsis,
              ),
            ),
            if (d != null)
              InkWell(
                onTap: () => (isFrom ? onFrom : onTo)(null),
                child: const Icon(Icons.close, size: 16, color: AppColors.textSecondary),
              ),
          ]),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppColors.textSecondary)),
        const SizedBox(height: 6),
        Row(children: [button(true), const SizedBox(width: 10), button(false)]),
      ]),
    );
  }
}
