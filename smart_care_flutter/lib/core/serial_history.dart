// What the server knows about a serial number typed on a call (GET /api/on-site/serial-history).

import 'serial_anchor.dart';

const kSerialRecordStatusLabels = {
  'open': 'Open',
  'assigned': 'Assigned',
  'engineer_en_route': 'Engineer en route',
  'work_in_progress': 'In progress',
  'on_hold': 'On hold',
  'awaiting_part': 'Awaiting part',
  'doa': 'DOA',
  'closed': 'Closed',
  'cancelled': 'Cancelled',
};

class SerialHistory {
  const SerialHistory({this.records = const [], this.replacement, this.carryOver, this.anchor});

  /// Earlier RMA and on-site jobs for this serial (and the units it replaced), newest first.
  final List<Map<String, dynamic>> records;

  /// Set when this unit was issued as a replacement for another one.
  final Map<String, dynamic>? replacement;

  /// Set when the customer asking owned the unit this one replaced: warranty counts from that purchase.
  final Map<String, dynamic>? carryOver;

  /// The serial's purchase-date anchor (`history.anchor`); absent when the firm has the anchor off or on an older server.
  final SerialAnchor? anchor;

  factory SerialHistory.fromJson(Object? json) {
    if (json is! Map) return const SerialHistory();
    Map<String, dynamic>? asMap(Object? v) => v is Map ? Map<String, dynamic>.from(v) : null;
    final raw = json['records'];
    return SerialHistory(
      records: raw is List ? [for (final r in raw.whereType<Map>()) Map<String, dynamic>.from(r)] : const [],
      replacement: asMap(json['replacement']),
      carryOver: asMap(json['carryOver']),
      anchor: json['anchor'] is Map ? SerialAnchor.fromJson(json['anchor']) : null,
    );
  }

  /// Nothing earlier is known about the serial.
  bool get isEmpty => records.isEmpty && replacement == null;

  /// The original purchase date the warranty counts from, as a UTC calendar day.
  DateTime? get carryOverDate => dayOf(carryOver?['originalPurchaseDate']);

  /// Whether the replaced unit's serial is known (for "this unit replaced X").
  String get replacedSerial => '${carryOver?['replacedSerialNumber'] ?? replacement?['replacedSerial'] ?? ''}'.trim();
}

/// A server date as a UTC calendar day (purchase dates are stored as UTC midnight), or null.
DateTime? dayOf(Object? value) {
  final parsed = DateTime.tryParse('${value ?? ''}');
  return parsed == null ? null : DateTime.utc(parsed.year, parsed.month, parsed.day);
}
