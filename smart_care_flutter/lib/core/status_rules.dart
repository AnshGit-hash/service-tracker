/// Which status a unit on an RMA may get next, who may undo it, and how its history reads.
///
/// The server decides: every change is checked there again. This is the same set of rules as the
/// website (`lib/utils/service-status-rules.ts`, `lib/utils/status-details.ts`), so the app only
/// offers what the server accepts. `tests/unit/mobile-status-forms.test.ts` writes the examples in
/// `test/fixtures/status_forms.json` from the website's code; both sides are tested against them.
library;

const kServiceStatuses = [
  'in_for_service',
  'gone_for_service',
  'in_house_repair',
  'back_from_service',
  'same_day_replacement',
  'rejected_for_service',
  'closed',
];

const _finalStatuses = {'closed', 'rejected_for_service', 'same_day_replacement'};

/// The unit has left the job. Reaching one of these needs the customer's OTP.
bool isFinalStatus(Object? status) => _finalStatuses.contains(status);

const Map<String, List<String>> _transitions = {
  'in_for_service': ['in_house_repair', 'gone_for_service', 'same_day_replacement', 'rejected_for_service'],
  'in_house_repair': ['gone_for_service', 'closed', 'same_day_replacement', 'rejected_for_service'],
  'gone_for_service': ['back_from_service', 'same_day_replacement'],
  'back_from_service': ['closed', 'gone_for_service', 'in_house_repair', 'same_day_replacement', 'rejected_for_service'],
  'same_day_replacement': [],
  'rejected_for_service': [],
  'closed': [],
};

const Map<String, String> _statusNames = {
  'in_for_service': 'In for Service',
  'in_house_repair': 'In House Repair',
  'gone_for_service': 'Gone for Service',
  'back_from_service': 'Back from Service',
  'same_day_replacement': 'Same Day Replacement',
  'rejected_for_service': 'Rejected for Service',
  'closed': 'Closed',
  'informationUpdated': 'Information Updated',
};

/// The name of an RMA status, as the website and the server's messages write it.
String rmaStatusName(Object? status) => _statusNames[status] ?? '${status ?? ''}';

/// What staff may pick for a unit right now. A unit on a transport challan ([onChallan]) is moved by the
/// challan; the one thing that can still be done here is to give the customer a replacement.
List<String> nextStatusesFor(Object? current, {Object? onChallan}) {
  final next = _transitions[current] ?? const <String>[];
  return onChallan == null ? next : next.where((s) => s == 'same_day_replacement').toList();
}

/// The line under a unit that is listed on a transport challan, or null.
String? challanNote(Map item) {
  final lock = item['onChallan'];
  if (lock is! Map) return null;
  final number = '${lock['challanNumber'] ?? ''}';
  final sent = lock['sent'] == true;
  final status = item['status'];
  if (status == 'same_day_replacement') return 'The faulty unit is on transport challan $number${sent ? '' : ', not sent yet'}.';
  if (isFinalStatus(status)) return 'Still listed on transport challan $number.';
  final first = sent
      ? 'Out on transport challan $number. Receive it on the challan first, then update it here.'
      : 'On transport challan $number, not sent yet. Send the challan or remove the unit from it first.';
  return nextStatusesFor(status, onChallan: lock).isEmpty ? first : '$first Until then, only Same Day Replacement can be chosen here.';
}

// --- Reading stored values ---------------------------------------------------

/// Serials are compared trimmed, as on the server.
String serialOf(Object? value) => '${value ?? ''}'.trim();

/// The history form saves ticks back as text, so "true" means true as well.
bool isFlagSet(Object? value) => value == true || (value is String && value.trim().toLowerCase() == 'true');

/// Whole amounts without a decimal point, as JavaScript writes them.
String numberText(num value) => value.isFinite && value == value.truncateToDouble() && value.abs() < 1e15 ? value.toInt().toString() : value.toString();

/// Amounts are kept as whole numbers where they are whole.
num roundToPaise(num amount) {
  final rounded = (amount * 100).round() / 100;
  return rounded == rounded.truncateToDouble() ? rounded.toInt() : rounded;
}

/// An amount from a stored value. Anything that is not a plain amount is 0: a value with a letter in it is a note.
num parseAmount(Object? value) {
  if (value == null || value == '') return 0;
  if (value is num) return value.isFinite ? value : 0;
  final text = '$value'.trim();
  if (RegExp('[a-zA-Z]').hasMatch(text)) return 0;
  final plain = text.replaceAll(RegExp(r'[^\d.-]'), '');
  final parsed = num.tryParse(plain.endsWith('.') ? plain.substring(0, plain.length - 1) : plain);
  return parsed != null && parsed.isFinite ? parsed : 0;
}

/// A reversed or cancelled history row no longer counts.
bool isLiveUpdate(Map update) {
  final details = update['details'];
  return details is! Map || (!isFlagSet(details['reversed']) && !isFlagSet(details['voided']));
}

int timeOf(Object? value) => DateTime.tryParse('${value ?? ''}')?.millisecondsSinceEpoch ?? 0;

/// "customer" or "company" when the stored value is exactly one of them.
String? readChargeTo(Object? value) => value == 'customer' || value == 'company' ? value as String : null;

/// "Water damage", "Physical damage", "Water and physical damage" or "".
String damageLabel(Map? unit) {
  final water = isFlagSet(unit?['waterDamage']);
  final physical = isFlagSet(unit?['physicalDamage']);
  if (water && physical) return 'Water and physical damage';
  if (water) return 'Water damage';
  return physical ? 'Physical damage' : '';
}

/// Repair lines with a name or a cost. Anything that is not a list gives none.
List<({String name, num cost})> readRepairLines(Object? value) {
  if (value is! List) return const [];
  final lines = <({String name, num cost})>[];
  for (final row in value) {
    if (row is! Map) continue;
    final rawName = row['name'];
    final name = rawName is num ? numberText(rawName) : (rawName is String ? rawName.trim() : '');
    final amount = roundToPaise(parseAmount(row['cost']));
    final cost = amount < 0 ? 0 : amount;
    if (name.isEmpty && cost == 0) continue;
    lines.add((name: name, cost: cost));
  }
  return lines;
}

// --- Undo, Reopen and Edit ---------------------------------------------------

/// The firm's admin or owner.
bool isFirmAdminRole(String? role) => role == 'firmAdmin' || role == 'owner';

/// Whether Undo (Reopen, for a final unit) is offered. Reopen is not for employees.
bool canUndoUnit(Map item, String? role) {
  final isFinal = isFinalStatus(item['status']);
  return serialOf(item['serialNumber']).isNotEmpty &&
      item['status'] != 'in_for_service' &&
      // A unit on a transport challan is moved by the challan; a final unit can still be reopened.
      (item['onChallan'] == null || isFinal) &&
      (!isFinal || role != 'employee');
}

/// Whether a history row can be corrected: a status that still stands. Notes and undone rows cannot.
bool canEditEntry(Map? update, String? role) {
  if (update == null || '${update['id'] ?? ''}'.isEmpty || update['status'] == 'informationUpdated' || !isLiveUpdate(update)) return false;
  final details = update['details'];
  if (details is! Map) return false;
  // Written when a transport challan receive was reversed: it is not the dispatch, and nothing typed on it would be billed.
  if (update['status'] == 'gone_for_service' && details.containsKey('reversalOfReceiveAt')) return false;
  return isFirmAdminRole(role) || role == 'employee';
}

/// The entry "Update repair" opens: the newest repair entry of a unit that is in In House Repair now.
Map? currentRepairEntry(Map item, List<Map> statusUpdates, String? role) {
  final serial = serialOf(item['serialNumber']);
  if (serial.isEmpty || item['status'] != 'in_house_repair') return null;
  final entries = <({Map update, int index, int time})>[
    for (var i = 0; i < statusUpdates.length; i++)
      if (statusUpdates[i]['status'] == 'in_house_repair' && canEditEntry(statusUpdates[i], role) && serialOf((statusUpdates[i]['details'] as Map)['item']) == serial)
        (update: statusUpdates[i], index: i, time: timeOf(statusUpdates[i]['updatedAt'])),
  ]..sort((a, b) => b.time != a.time ? b.time.compareTo(a.time) : b.index.compareTo(a.index));
  if (entries.isEmpty) return null;
  // A row that only records a reversed receive has no engineer or parts: the repair itself is the one before it.
  return entries.map((e) => e.update).firstWhere((u) => !(u['details'] as Map).containsKey('reversalOfReceiveAt'), orElse: () => entries.first.update);
}

/// The statuses this RMA has reached. A row that was undone does not count.
Set<String> reachedLiveStatuses(List<Map> statusUpdates) => {for (final u in statusUpdates.where(isLiveUpdate)) '${u['status'] ?? ''}'}..remove('');

// --- History rows in plain words ---------------------------------------------

const Map<String, String> _detailLabels = {
  'chargeTo': 'Who pays',
  'chargeToReason': 'Reason for who pays',
  'serviceCenterName': 'Service center',
  'serviceCenterPhone': 'Service center phone',
  'serviceCenterAddress': 'Service center address',
  'serviceCenterAction': 'Service center action',
  'serviceCenterRemarks': 'Service center remarks',
  'engineerName': 'Engineer',
  'address': 'Address',
  'dispatchMode': 'Sent by',
  'receiveMode': 'Came back by',
  'courierName': 'Courier',
  'personName': 'Carried by',
  'docketNumber': 'Docket number',
  'trackingNumber': 'Docket number',
  'inboundDocketNumber': 'Return docket number',
  'outboundCourierCharge': 'Courier / carrying charge',
  'inboundCourierCharge': 'Return courier charge',
  'courierCharge': 'Return courier charge',
  'challanNumber': 'Transport challan',
  'batchTotalCourierCharge': 'Courier charge for the whole challan',
  'batchItemCount': 'Units on the challan',
  'takenOffChallanNumber': 'Taken off transport challan',
  'partsAndServices': 'Parts and service',
  'repairCharge': 'Repair charge',
  'serviceChargeOnReturn': 'Service center charge',
  'repairCost': 'Repair cost',
  'billDetails': 'Service center bill',
  'finalEstimate': 'Final estimate note',
  'informCustomer': 'Charges in the WhatsApp message',
  'waterDamage': 'Water damage found',
  'physicalDamage': 'Physical damage found',
  'notes': 'Note',
  'remarks': 'Remarks',
  'resolution': 'Resolution',
  'handoverNotes': 'Handover note',
  'replacements': 'Replaced',
  'customerPayableCharge': 'Replacement charge',
  'chargeNotes': 'Note on the charge',
  'totalAmount': 'Parts and service at close',
  'otherCharges': 'Other charges',
  'amountCollectedNow': 'Amount collected',
  'paymentMode': 'Payment mode',
  'paymentReference': 'Payment reference',
  'handoverMode': 'Product given to',
  'receivedByName': 'Taken by',
  'receivedByPhone': 'Phone of the person who took it',
  'handoverCourierName': 'Sent to customer by',
  'handoverDocketNumber': 'Docket number to customer',
  'reason': 'Reason',
  'reversed': 'Undone',
  'voided': 'Cancelled',
  'reversedAt': 'Undone on',
  'reversalReason': 'Reason for undo',
};

/// The plain name of a detail, or null for one that staff named themselves.
String? detailKeyLabel(String key) => _detailLabels[key];

const _internalKeys = [
  'item', 'from', 'to', 'requestedStatus', 'serviceCenterSource', 'serviceCenterId', 'replacementStockId', //
  'stockRecordId', 'approvalOtp', 'chargeSource', 'carriedFromUpdateId', 'undoOfUpdateId', 'reversedByUserId',
];

bool _sameStored(Object? a, Object? b) => a != null && b != null && _plain(a).trim() == _plain(b).trim();

String _plain(Object? value) => value is num ? numberText(value) : '$value';

/// Internal marks, and second copies of a value while the row has the first one.
Set<String> _hiddenKeys(Map d) => {
      ..._internalKeys,
      if (d['inboundCourierCharge'] != null) 'courierCharge',
      if (d['serviceChargeOnReturn'] != null || d['totalAmount'] != null || d['customerPayableCharge'] != null) 'repairCost',
      if (_sameStored(d['trackingNumber'], d['docketNumber'])) 'trackingNumber',
      if (_sameStored(d['docketNumber'], d['inboundDocketNumber'])) 'docketNumber',
      if (_sameStored(d['engineerName'], d['serviceCenterName'])) 'engineerName',
      if (_sameStored(d['address'], d['serviceCenterAddress'])) 'address',
      if (_sameStored(d['remarks'], d['notes'])) 'remarks',
    };

const _modeText = {
  'dispatchMode': {'courier': 'Courier', 'hand_carry': 'Hand carry'},
  'receiveMode': {'courier': 'Courier', 'hand_carry': 'Hand carry'},
  'handoverMode': {'person': 'Person', 'courier': 'Courier'},
};
const _flagKeys = {'informCustomer', 'waterDamage', 'physicalDamage', 'reversed', 'voided'};

String? _valueLabel(String key, Object? value) {
  if (key == 'chargeTo') return const {'customer': 'Customer', 'company': 'Company (no charge)'}[value];
  if (_modeText.containsKey(key)) return _modeText[key]![value];
  if (_flagKeys.contains(key)) {
    final text = '$value'.trim().toLowerCase();
    if (value is bool || value is String) return text == 'true' ? 'Yes' : (text == 'false' ? 'No' : null);
  }
  return null;
}

String _linesText(Object? value) =>
    readRepairLines(value).map((l) => '${l.name.isEmpty ? 'Item' : l.name} Rs. ${l.cost == l.cost.truncateToDouble() ? l.cost.toInt() : l.cost.toStringAsFixed(2)}').join(', ');

bool _isRepairLine(Object? value) => value is Map && value.length == 2 && value.containsKey('name') && value.containsKey('cost');

String _valueText(Object? value) {
  if (value == null || value == '') return 'none';
  if (value is List) {
    if (value.isNotEmpty && value.every(_isRepairLine)) {
      final text = _linesText(value);
      return text.isEmpty ? 'none' : text;
    }
    return value.map(_valueText).join(', ');
  }
  if (value is Map) {
    if (value.containsKey('from') || value.containsKey('to')) return '${_valueText(value['from'])} → ${_valueText(value['to'])}';
    return value.entries.map((e) => '${e.key}: ${_valueText(e.value)}').join('; ');
  }
  return _plain(value);
}

/// What the history shows for one row, in plain words. Internal marks, second copies and empty values are left out.
List<({String label, String text, String? href})> historyDetailRows(Object? details) {
  if (details is! Map) return const [];
  final shown = Map<String, dynamic>.from(details);
  // A note stored letter by letter under 0, 1, 2, ... by an old version.
  final letters = shown.keys.where((k) => num.tryParse(k) != null).toList();
  if (letters.length > 5) {
    letters.sort((a, b) => num.parse(a).compareTo(num.parse(b)));
    final note = letters.map((k) => '${shown[k]}').join();
    letters.forEach(shown.remove);
    shown['reconstructedNote'] = note;
  }
  final hidden = {..._hiddenKeys(shown), 'changes', if (shown['changes'] is String) 'serialCorrection'};
  final rows = <({String label, String text, String? href})>[];
  shown.forEach((key, value) {
    if (hidden.contains(key) || value == null || (value is List && value.isEmpty)) return;
    // An older version of this app saved an empty value back as the word "null".
    if (value is String && (value.trim().isEmpty || value.trim() == 'null')) return;
    if (key == 'challanUrl') {
      rows.add((label: 'Challan', text: 'View Document', href: '$value'));
    } else if (key == 'replacements' && value is List) {
      String serial(Object? rep, String k) {
        final s = rep is Map ? '${rep[k] ?? ''}' : '';
        return s.isEmpty ? '-' : s;
      }

      for (final rep in value) {
        rows.add((label: 'Replaced', text: '${serial(rep, 'oldSerial')} → ${serial(rep, 'newSerial')}', href: null));
      }
    } else if (key == 'reconstructedNote') {
      rows.add((label: 'Details', text: '$value', href: null));
    } else {
      final text = key == 'partsAndServices' ? _linesText(value) : _valueLabel(key, value) ?? _valueText(value);
      if (text.isEmpty) return;
      final split = key.replaceAllMapped(RegExp('[A-Z]'), (m) => ' ${m[0]}');
      rows.add((label: detailKeyLabel(key) ?? (split.isEmpty ? split : split[0].toUpperCase() + split.substring(1)), text: text, href: null));
    }
  });
  return rows;
}

/// What an "Information Updated" row says was changed: a sentence, or from and to per field.
List<({String label, String text, String? href})> historyChangeRows(Object? details) {
  final changes = details is Map ? details['changes'] : null;
  if (changes is String) {
    final text = changes.trim();
    // An undo stores its sentence twice.
    return text.isEmpty || text == '${(details as Map)['note'] ?? ''}'.trim() ? const [] : [(label: 'Changes', text: text, href: null)];
  }
  if (changes is! Map) return const [];
  return [
    for (final e in changes.entries)
      () {
        final value = e.value;
        final name = value is Map && '${value['name'] ?? ''}'.isNotEmpty ? '${value['name']}' : '${e.key}'.replaceAllMapped(RegExp('([A-Z])'), (m) => ' ${m[1]}').replaceFirstMapped(RegExp('^.'), (m) => m[0]!.toUpperCase());
        return (label: name, text: _valueText(value is Map && !value.containsKey('from') && value['changes'] is List ? value['changes'] : value), href: null);
      }(),
  ];
}
