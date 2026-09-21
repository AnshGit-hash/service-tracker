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
