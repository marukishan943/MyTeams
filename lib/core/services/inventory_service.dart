import 'package:supabase_flutter/supabase_flutter.dart';

/// A product from the company's Inventory (the same `inventory` table the web portal's Sales / Purchase use).
class InventoryProduct {
  final String id;
  final String name;
  final String category;
  final String unit;
  final double rate;
  final double taxPercent;
  final String hsn;
  final double quantity;
  final double minStock;
  /// false for services (e.g. TRANSPORT): no stock is kept
  final bool trackStock;

  const InventoryProduct({
    required this.id,
    required this.name,
    this.category = '',
    this.unit = '',
    this.rate = 0,
    this.taxPercent = 0,
    this.hsn = '',
    this.quantity = 0,
    this.minStock = 0,
    this.trackStock = true,
  });

  bool get isOutOfStock => trackStock && quantity <= 0;
  bool get isLow => trackStock && minStock > 0 && quantity <= minStock;

  String get initials {
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first.substring(0, parts.first.length >= 2 ? 2 : 1).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  static double _n(dynamic v) => v is num ? v.toDouble() : double.tryParse(v?.toString() ?? '') ?? 0;

  factory InventoryProduct.fromJson(Map<String, dynamic> j) => InventoryProduct(
        id: j['id']?.toString() ?? '',
        name: (j['name'] ?? '').toString(),
        category: (j['category'] ?? '').toString(),
        unit: (j['unit'] ?? '').toString(),
        rate: _n(j['rate']),
        taxPercent: _n(j['tax_percent']),
        hsn: (j['hsn_code'] ?? '').toString(),
        quantity: _n(j['quantity']),
        minStock: _n(j['min_stock']),
        trackStock: j['track_stock'] != false,
      );
}

class InventoryService {
  InventoryService._();

  /// all products of the signed-in company, in the web portal's order
  static Future<List<InventoryProduct>> products() async {
    final rows = await Supabase.instance.client
        .from('inventory')
        .select('id, name, category, unit, rate, tax_percent, hsn_code, quantity, min_stock, track_stock, order_no')
        .order('order_no', ascending: true)
        .order('name', ascending: true) as List<dynamic>;
    return rows.map((r) => InventoryProduct.fromJson(Map<String, dynamic>.from(r as Map))).toList();
  }
}
