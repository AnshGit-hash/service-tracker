/// What a transport challan says about each unit on it, worked out from the challan record the same way
/// the web's challan details do: where the unit stands (not sent yet, out at the service centre, back),
/// what was done to it, and how it travelled.
library;

import 'package:intl/intl.dart';

/// Where a unit on a challan stands.
enum ChallanItemPhase {
  /// The challan is still open: nothing has left yet.
  notSent,

  /// Sent to the service centre, not received back.
  awaiting,

  /// Received back from the service centre.
  received,
}

ChallanItemPhase challanItemPhase(String challanStatus, Map item) {
  if (item['received'] == true) return ChallanItemPhase.received;
  return challanStatus == 'open' ? ChallanItemPhase.notSent : ChallanItemPhase.awaiting;
}

String phaseLabel(ChallanItemPhase p) => switch (p) {
      ChallanItemPhase.notSent => 'Not sent yet',
      ChallanItemPhase.awaiting => 'Awaiting return',
      ChallanItemPhase.received => 'Received back',
    };

/// What the service centre did to a unit, as the receive form records it.
String receiveActionLabel(dynamic action) => switch ('$action') {
      'repaired' => 'Repaired',
      'replaced' => 'Replaced',
      'returned_unrepaired' => 'Returned unrepaired',
      '' || 'null' => 'Received',
      final other => other.replaceAll('_', ' ').replaceRange(0, 1, other[0].toUpperCase()),
    };

/// The units with those already received first, keeping the order they were added in otherwise
/// (the web lists them the same way).
List<Map> itemsReceivedFirst(List items) {
  final list = items.whereType<Map>().toList();
  final received = list.where((i) => i['received'] == true);
  final others = list.where((i) => i['received'] != true);
  return [...received, ...others];
}

int receivedCount(List items) => items.whereType<Map>().where((i) => i['received'] == true).length;

/// A date and time as `21/09/2026, 3:05 pm`, in the phone's time zone. Empty or unreadable values read `—`.
String formatDateTime(dynamic value) {
  if (value == null || '$value'.isEmpty) return '—';
  final parsed = DateTime.tryParse('$value');
  if (parsed == null) return '$value';
  return DateFormat('dd/MM/yyyy, h:mm a').format(parsed.toLocal()).replaceAll('AM', 'am').replaceAll('PM', 'pm');
}

/// A money amount for a challan line: `Rs. 250` (paise only when there are some), or `Rs. 0` for nothing.
String rupees(dynamic value) {
  final n = value is num ? value : (num.tryParse('$value') ?? 0);
  return 'Rs. ${n % 1 == 0 ? n.toInt() : n.toStringAsFixed(2)}';
}

/// How the challan left in a line: `Courier · BlueDart · D123` or `Hand carry · Ravi`. Null until it is sent.
String? dispatchSummary(Map challan) {
  final d = challan['dispatchDetails'];
  if (d is! Map) return null;
  String part(dynamic v) => '${v ?? ''}'.trim();
  final parts = d['mode'] == 'hand_carry'
      ? ['Hand carry', part(d['personName'])]
      : ['Courier', part(d['courierName']), part(d['docketNumber'])];
  return parts.where((p) => p.isNotEmpty).join(' · ');
}

/// The rest of what is known about the dispatch: what it cost and when it went. Empty until it is sent.
List<({String k, String v})> dispatchExtraRows(Map challan) {
  final d = challan['dispatchDetails'];
  if (d is! Map) return const [];
  return [
    (k: 'Courier charge', v: rupees(d['totalCourierCharge'])),
    if (d['sentAt'] != null) (k: 'Sent on', v: formatDateTime(d['sentAt'])),
  ];
}

/// How a unit came back: hand carry by someone, or courier with a docket. Null when nothing is recorded.
String? returnLogistics(Map receive) {
  final any = receive['inboundCourierCharge'] != null || '${receive['courierName'] ?? ''}'.isNotEmpty || '${receive['personName'] ?? ''}'.isNotEmpty;
  if (!any) return null;
  if (receive['receiveMode'] == 'hand_carry') return 'Hand carry by ${orDash(receive['personName'], 'N/A')}';
  final courier = '${receive['courierName'] ?? ''}'.trim();
  final docket = '${receive['docketNumber'] ?? ''}'.trim();
  return '${courier.isEmpty ? 'Courier' : courier} / ${docket.isEmpty ? 'No docket' : docket}';
}

String orDash(dynamic value, [String dash = '—']) => '${value ?? ''}'.trim().isEmpty ? dash : '$value'.trim();

/// Every unit still out at a service centre, across [challans] (only those already sent), each with the
/// challan it is on: `originChallanId`, `challanNumber` and `serviceCenterName`. Challan order is kept.
List<Map<String, dynamic>> receivableUnits(Iterable<Map> challans) {
  final units = <Map<String, dynamic>>[];
  for (final c in challans) {
    if (!const ['sent', 'partially_received'].contains('${c['status']}')) continue;
    final items = c['items'];
    if (items is! List) continue;
    for (final item in items) {
      if (item is Map && item['received'] != true) {
        units.add({
          ...Map<String, dynamic>.from(item),
          'originChallanId': '${c['id'] ?? c['_id'] ?? ''}',
          'challanNumber': c['challanNumber'],
          'serviceCenterName': c['serviceCenterName'],
        });
      }
    }
  }
  return units;
}

/// A unit's identity across challans: the same serial can be on more than one challan over its life.
String receivableKey(Map unit) => '${unit['originChallanId']}::${unit['serialNumber']}';

/// Whether [unit] answers a search: every word typed must be found (any case) in its challan number,
/// serial number, product, model, RMA code, customer or service centre. An empty search matches all.
bool unitMatchesSearch(Map unit, String query) {
  final words = query.toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty);
  if (words.isEmpty) return true;
  final haystack = [for (final k in const ['challanNumber', 'serialNumber', 'productName', 'modelNo', 'rmaCode', 'customerName', 'serviceCenterName']) '${unit[k] ?? ''}'].join(' ').toLowerCase();
  return words.every(haystack.contains);
}

/// A unit row's identifying line: product, customer, RMA code, and — if this same-day
/// replacement already has one — the customer's new unit. Shared by every screen that
/// lists challan stock, so two units with the same product/serial across different RMAs
/// are never shown identically.
///
/// A standalone replacement-stock item being re-sent for repair (`source ==
/// 'replacement_stock'` from a stock search, or a challan's own item carrying
/// `replacementStockId`) has no RMA at all, so it gets its own line instead.
String unitLine(Map item) {
  if (item['source'] == 'replacement_stock' || item['replacementStockId'] != null) {
    final parts = [
      '${item['productName'] ?? ''}',
      item['status'] == 'unrepaired' ? 'Replacement stock · unrepaired' : 'Replacement stock',
    ];
    return parts.where((p) => p.trim().isNotEmpty).join(' · ');
  }
  final parts = [
    '${item['productName'] ?? ''}',
    '${item['customerName'] ?? ''}',
    '${item['rmaCode'] ?? ''}',
    if ('${item['customerNewSerial'] ?? ''}'.isNotEmpty) 'customer\'s new unit ${item['customerNewSerial']}',
  ];
  return parts.where((p) => p.trim().isNotEmpty).join(' · ');
}
