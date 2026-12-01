import 'package:equatable/equatable.dart';

enum OrderStatus {
  open,
  pending,
  cancelled,
  deliveryDone,
  converted;

  String get displayName {
    switch (this) {
      case OrderStatus.open:
        return 'Open';
      case OrderStatus.pending:
        return 'Pending';
      case OrderStatus.cancelled:
        return 'Cancelled';
      case OrderStatus.deliveryDone:
        return 'Delivery done';
      case OrderStatus.converted:
        return 'Converted';
    }
  }
}

class OrderPayment extends Equatable {
  final String id;
  final String orderId;
  final double amount;
  final String mode; // 'Online' or 'Cash'
  final DateTime date;
  final DateTime createdAt;

  const OrderPayment({
    required this.id,
    required this.orderId,
    required this.amount,
    required this.mode,
    required this.date,
    required this.createdAt,
  });

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'order_id': orderId,
      'amount': amount,
      'mode': mode,
      'date': date.toIso8601String().split('T')[0],
      'created_at': createdAt.toUtc().toIso8601String(),
    };
  }

  factory OrderPayment.fromJson(Map<String, dynamic> json) {
    return OrderPayment(
      id: json['id']?.toString() ?? '',
      orderId: json['order_id']?.toString() ?? '',
      amount: (json['amount'] as num?)?.toDouble() ?? 0.0,
      mode: json['mode']?.toString() ?? 'Online',
      date: json['date'] != null
          ? DateTime.tryParse(json['date'].toString())?.toLocal() ?? DateTime.now()
          : DateTime.now(),
      createdAt: json['created_at'] != null
          ? DateTime.tryParse(json['created_at'].toString())?.toLocal() ?? DateTime.now()
          : DateTime.now(),
    );
  }

  @override
  List<Object?> get props => [id, orderId, amount, mode, date, createdAt];
}

class OrderItem extends Equatable {
  final String id;
  final String product;
  final double rate;
  final double quantity;
  /// % when [isPercentageDiscount], else \u20b9 off per unit (web portal rule: discount_type 1 = %, 0 = \u20b9 per unit)
  final double discount;
  final bool isPercentageDiscount;
  final double taxPercent;
  final String description;
  /// the Inventory product (lets stock and reports match the product exactly)
  final String productId;
  final String hsn;
  final String unit;

  const OrderItem({
    required this.id,
    required this.product,
    required this.rate,
    required this.quantity,
    this.discount = 0.0,
    this.isPercentageDiscount = false,
    this.taxPercent = 0.0,
    this.description = '',
    this.productId = '',
    this.hsn = '',
    this.unit = '',
  });

  static double _r2(double v) => (v * 100).roundToDouble() / 100;

  double get subtotal => rate * quantity;

  /// same as the web portal's calcLine
  double get discountAmount => _r2(isPercentageDiscount ? (subtotal * discount) / 100.0 : quantity * discount);

  double get taxableAmount {
    final amt = _r2(subtotal - discountAmount);
    return amt > 0 ? amt : 0.0;
  }

  double get taxAmount => _r2((taxableAmount * taxPercent) / 100.0);

  double get total => _r2(taxableAmount + taxAmount);

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'product': product,
      'rate': rate,
      'quantity': quantity,
      'discount': discount,
      'discount_type': isPercentageDiscount ? 1 : 0,
      'tax_percent': taxPercent,
      'description': description,
      if (productId.isNotEmpty) 'product_id': productId,
      if (hsn.isNotEmpty) 'hsn': hsn,
      if (unit.isNotEmpty) 'unit': unit,
    };
  }

  factory OrderItem.fromJson(Map<String, dynamic> json) {
    // web portal: discount_type 0 = \u20b9 per unit, anything else = %; older app items used is_percentage_discount
    final dt = json['discount_type'];
    final isPct = dt != null
        ? (num.tryParse(dt.toString()) ?? 1) != 0
        : (json['is_percentage_discount'] is bool ? json['is_percentage_discount'] as bool : true);
    return OrderItem(
      id: json['id']?.toString() ?? '',
      product: json['product']?.toString() ?? '',
      rate: (json['rate'] as num?)?.toDouble() ?? double.tryParse(json['rate']?.toString() ?? '') ?? 0.0,
      quantity: (json['quantity'] as num?)?.toDouble() ?? double.tryParse(json['quantity']?.toString() ?? '') ?? 1.0,
      discount: (json['discount'] as num?)?.toDouble() ?? double.tryParse(json['discount']?.toString() ?? '') ?? 0.0,
      isPercentageDiscount: isPct,
      taxPercent: (json['tax_percent'] as num?)?.toDouble() ?? double.tryParse(json['tax_percent']?.toString() ?? '') ?? 0.0,
      description: json['description']?.toString() ?? '',
      productId: json['product_id']?.toString() ?? '',
      hsn: json['hsn']?.toString() ?? '',
      unit: json['unit']?.toString() ?? '',
    );
  }

  @override
  List<Object?> get props => [
        id,
        product,
        rate,
        quantity,
        discount,
        isPercentageDiscount,
        taxPercent,
        description,
        productId,
        hsn,
        unit,
      ];
}

class LeadOrder extends Equatable {
  final String id;
  final String leadId;
  final String orderNumber;
  final String staffName;
  final DateTime date;
  final DateTime? dueDate;
  final OrderStatus status;
  final double taxableAmount;
  /// 'fixed' (₹) or 'percentage' (%), same values as the web portal
  final String discountType;
  final double discountValue;
  final double totalDiscount;
  final bool roundOff;
  final double totalAmount;
  final List<OrderItem> items;
  final List<OrderPayment> payments;
  final DateTime createdAt;
  /// 'order' | 'invoice' | 'proforma_invoice'
  final String type;
  /// set when the document was made for a customer (web style); leadId is then empty
  final String customerId;
  /// party name saved on the document itself (shown when no lead / customer can be read)
  final String referenceName;
  /// 'INV-', 'PFI-', 'ORD-' as given by the database
  final String idPrefix;
  /// GST total of all lines
  final double totalTax;
  /// the company's sales fields (web: Settings > Custom Fields > Sales) plus doc_notes / doc_terms
  final Map<String, dynamic> customFields;
  /// web: `notes` column = the NOTE sales field
  final String notes;
  /// difference added by Round Off (web: round_off_amount)
  final double roundOffAmount;
  /// invoice dispatch info (web: Send to Dispatch / Self Dispatch Done); null = not tracked
  final Map<String, dynamic>? dispatch;
  /// warehouse an invoice is dispatched from (only companies with several warehouses)
  final String warehouseId;
  final String createdByName;

  const LeadOrder({
    required this.id,
    required this.leadId,
    required this.orderNumber,
    required this.staffName,
    required this.date,
    this.dueDate,
    this.status = OrderStatus.open,
    this.taxableAmount = 0.0,
    this.discountType = 'fixed',
    this.discountValue = 0.0,
    this.totalDiscount = 0.0,
    this.roundOff = false,
    this.totalAmount = 0.0,
    this.items = const [],
    this.payments = const [],
    required this.createdAt,
    this.type = 'order',
    this.customerId = '',
    this.referenceName = '',
    this.idPrefix = '',
    this.totalTax = 0.0,
    this.customFields = const {},
    this.notes = '',
    this.roundOffAmount = 0.0,
    this.dispatch,
    this.warehouseId = '',
    this.createdByName = '',
  });

  /// Notes printed on the document (web: custom_fields.doc_notes)
  String get docNotes => (customFields['doc_notes'] ?? '').toString();

  /// Terms and Conditions printed on the document (web: custom_fields.doc_terms)
  String get docTerms => (customFields['doc_terms'] ?? '').toString();

  /// e.g. "INV-150", same as the web portal
  String get docNumber {
    final pre = idPrefix.isNotEmpty ? idPrefix : '$typeLabel-';
    return orderNumber.isEmpty ? pre.replaceAll('-', '') : '$pre$orderNumber';
  }

  String get typeLabel {
    switch (type) {
      case 'invoice':
        return 'INV';
      case 'proforma_invoice':
        return 'PFI';
      default:
        return 'ORD';
    }
  }

  double get paidAmount {
    return payments.fold(0.0, (sum, p) => sum + p.amount);
  }

  double get dueBalance {
    final bal = totalAmount - paidAmount;
    return bal > 0 ? bal : 0.0;
  }

  bool get isPaid => paidAmount >= totalAmount && totalAmount > 0;

  LeadOrder copyWith({
    String? id,
    String? leadId,
    String? orderNumber,
    String? staffName,
    DateTime? date,
    DateTime? dueDate,
    OrderStatus? status,
    double? taxableAmount,
    String? discountType,
    double? discountValue,
    double? totalDiscount,
    bool? roundOff,
    double? totalAmount,
    List<OrderItem>? items,
    List<OrderPayment>? payments,
    DateTime? createdAt,
    String? type,
    String? customerId,
    String? referenceName,
    String? idPrefix,
    double? totalTax,
    Map<String, dynamic>? customFields,
    String? notes,
    double? roundOffAmount,
    Map<String, dynamic>? dispatch,
    bool clearDispatch = false,
    String? warehouseId,
    String? createdByName,
  }) {
    return LeadOrder(
      id: id ?? this.id,
      leadId: leadId ?? this.leadId,
      orderNumber: orderNumber ?? this.orderNumber,
      staffName: staffName ?? this.staffName,
      date: date ?? this.date,
      dueDate: dueDate ?? this.dueDate,
      status: status ?? this.status,
      taxableAmount: taxableAmount ?? this.taxableAmount,
      discountType: discountType ?? this.discountType,
      discountValue: discountValue ?? this.discountValue,
      totalDiscount: totalDiscount ?? this.totalDiscount,
      roundOff: roundOff ?? this.roundOff,
      totalAmount: totalAmount ?? this.totalAmount,
      items: items ?? this.items,
      payments: payments ?? this.payments,
      createdAt: createdAt ?? this.createdAt,
      type: type ?? this.type,
      customerId: customerId ?? this.customerId,
      referenceName: referenceName ?? this.referenceName,
      idPrefix: idPrefix ?? this.idPrefix,
      totalTax: totalTax ?? this.totalTax,
      customFields: customFields ?? this.customFields,
      notes: notes ?? this.notes,
      roundOffAmount: roundOffAmount ?? this.roundOffAmount,
      dispatch: clearDispatch ? null : (dispatch ?? this.dispatch),
      warehouseId: warehouseId ?? this.warehouseId,
      createdByName: createdByName ?? this.createdByName,
    );
  }

  @override
  List<Object?> get props => [
        id,
        leadId,
        orderNumber,
        staffName,
        date,
        dueDate,
        status,
        taxableAmount,
        discountType,
        discountValue,
        totalDiscount,
        roundOff,
        totalAmount,
        items,
        payments,
        createdAt,
        type,
        customerId,
        referenceName,
        idPrefix,
        totalTax,
        customFields,
        notes,
        roundOffAmount,
        dispatch,
        warehouseId,
        createdByName,
      ];
}

