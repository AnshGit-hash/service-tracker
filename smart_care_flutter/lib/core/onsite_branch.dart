// On-site service centers ("branches"): who a job belongs to, how the office groups jobs by
// center and engineer, and how stock and transfer rows read. Mirrors lib/utils/on-site.ts.

const kFirmGroupKey = 'firm';
const kUnroutedGroupKey = 'unrouted';
const kNoEngineerKey = 'none';

/// Filter values for the center dropdown on the jobs list.
const kAllCenters = 'all';
const kFirmOnly = 'firm';

bool _isDone(String status) => status == 'closed' || status == 'cancelled';

String? _text(Object? v) {
  final s = v?.toString().trim() ?? '';
  return s.isEmpty ? null : s;
}

/// Who a job belongs to for grouping. A closed job stays with whoever fulfilled it (the
/// `fulfilledBy` snapshot), even if that engineer or center was removed later; any other job
/// follows its current center and engineer.
class TicketOwner {
  const TicketOwner({this.branchId, this.branchName, this.engineerId, this.engineerName});
  final String? branchId;
  final String? branchName;
  final String? engineerId;
  final String? engineerName;
}

TicketOwner ticketOwnerOf(Map<String, dynamic> job) {
  final f = job['fulfilledBy'];
  if ('${job['status']}' == 'closed' && f is Map) {
    return TicketOwner(
      branchId: _text(f['branchId']),
      branchName: _text(f['branchName']) ?? _text(job['branchName']),
      engineerId: _text(f['engineerId']),
      engineerName: _text(f['engineerName']),
    );
  }
  final name = _text(job['assignedEngineerName']);
  return TicketOwner(
    branchId: _text(job['branchId']),
    branchName: _text(job['branchName']),
    engineerId: _text(job['assignedEngineerId']),
    engineerName: name == null || name == 'Unassigned' ? null : name,
  );
}

class EngineerGroup {
  EngineerGroup(this.key, this.engineerName);
  final String key;
  final String engineerName;
  final List<Map<String, dynamic>> jobs = [];
  int open = 0;
  int closed = 0;
}

enum CenterKind { center, firm, unrouted }

class CenterGroup {
  CenterGroup(this.key, this.name, this.kind);
  final String key;
  final String name;
  final CenterKind kind;
  final List<EngineerGroup> engineers = [];
  int total = 0;
  int open = 0;
  int closed = 0;
}

/// Service center -> engineer grouping of on-site jobs. Centers come first (A-Z), then the firm's
/// own engineers, then jobs not routed anywhere yet. Inside a group the incoming order is kept,
/// so sort before calling.
List<CenterGroup> groupJobsByCenterAndEngineer(List<Map<String, dynamic>> jobs) {
  final centers = <String, CenterGroup>{};

  for (final job in jobs) {
    final owner = ticketOwnerOf(job);
    final status = '${job['status']}';
    final String key;
    final String name;
    final CenterKind kind;
    if (owner.branchId != null) {
      key = owner.branchId!;
      name = owner.branchName ?? 'Service center';
      kind = CenterKind.center;
    } else if (owner.engineerId != null || owner.engineerName != null || _isDone(status)) {
      key = kFirmGroupKey;
      name = 'Firm (own engineers)';
      kind = CenterKind.firm;
    } else {
      key = kUnroutedGroupKey;
      name = 'Not assigned yet';
      kind = CenterKind.unrouted;
    }

    final center = centers.putIfAbsent(key, () => CenterGroup(key, name, kind));
    final engineerKey = owner.engineerId ?? (owner.engineerName != null ? 'name:${owner.engineerName}' : kNoEngineerKey);
    var engineer = center.engineers.where((e) => e.key == engineerKey).firstOrNull;
    if (engineer == null) {
      engineer = EngineerGroup(engineerKey, owner.engineerName ?? 'No engineer yet');
      center.engineers.add(engineer);
    }
    engineer.jobs.add(job);
    center.total++;
    if (status == 'closed') {
      engineer.closed++;
      center.closed++;
    } else if (!_isDone(status)) {
      engineer.open++;
      center.open++;
    }
  }

  int rank(CenterGroup g) => g.kind == CenterKind.center ? 0 : (g.kind == CenterKind.firm ? 1 : 2);
  final groups = centers.values.toList()
    ..sort((a, b) {
      final r = rank(a) - rank(b);
      return r != 0 ? r : a.name.toLowerCase().compareTo(b.name.toLowerCase());
    });
  for (final g in groups) {
    g.engineers.sort((a, b) {
      final aNone = a.key == kNoEngineerKey;
      final bNone = b.key == kNoEngineerKey;
      if (aNone != bNone) return aNone ? 1 : -1;
      return a.engineerName.toLowerCase().compareTo(b.engineerName.toLowerCase());
    });
  }
  return groups;
}

/// The centers that appear on at least one job, for the filter dropdown (A-Z).
List<({String value, String label})> centerOptionsOf(List<Map<String, dynamic>> jobs) {
  final seen = <String, String>{};
  for (final j in jobs) {
    final id = _text(j['branchId']);
    if (id != null) seen.putIfAbsent(id, () => _text(j['branchName']) ?? 'Service center');
  }
  final out = [for (final e in seen.entries) (value: e.key, label: e.value)];
  out.sort((a, b) => a.label.toLowerCase().compareTo(b.label.toLowerCase()));
  return out;
}

bool matchesCenterFilter(Map<String, dynamic> job, String filter) {
  if (filter == kAllCenters) return true;
  final id = _text(job['branchId']);
  if (filter == kFirmOnly) return id == null;
  return id == filter;
}

/// "Lucknow Service Center" or null when the job is with the firm's own team.
String? centerNameOf(Map<String, dynamic> job) =>
    _text(job['branchId']) == null ? null : (_text(job['branchName']) ?? 'Service center');

/// "Ravi Kumar · Lucknow Service Center" for a closed job, null while it is still open.
String? fulfilledByTextOf(Map<String, dynamic> job) {
  final f = job['fulfilledBy'];
  if (f is! Map) return null;
  final engineer = _text(f['engineerName']);
  final center = _text(f['branchName']);
  if (engineer == null && center == null) return null;
  return [?engineer, ?center].join(' · ');
}

/// The firm can send a job to a center (or take it back) only before the engineer starts the visit.
bool canRouteToCenter(Map<String, dynamic> job) {
  final status = '${job['status']}';
  return status == 'open' || status == 'assigned';
}

/// A service center's suggested match for a pincode, as `GET /branches/options` returns it.
class CenterOption {
  const CenterOption({
    required this.id,
    required this.name,
    this.code,
    this.city,
    this.pincode,
    this.suggestedReason,
  });
  final String id;
  final String name;
  final String? code;
  final String? city;
  final String? pincode;
  final String? suggestedReason;

  String get label {
    final extra = [if (city != null) city, if (code != null) code].join(' · ');
    return extra.isEmpty ? name : '$name — $extra';
  }
}

/// Active centers from `/api/on-site/branches/options`, suggested ones first.
List<CenterOption> centerOptionsFromResponse(Object? data) {
  if (data is! Map) return const [];
  final reasons = <String, String>{
    for (final s in (data['suggestions'] is List ? data['suggestions'] as List : const []).whereType<Map>())
      '${s['branchId']}': '${s['reason'] ?? 'Serves this pincode'}',
  };
  final list = <CenterOption>[];
  for (final b in (data['branches'] is List ? data['branches'] as List : const []).whereType<Map>()) {
    if ('${b['status'] ?? 'active'}' != 'active') continue;
    final id = '${b['id'] ?? b['_id'] ?? ''}';
    if (id.isEmpty) continue;
    list.add(CenterOption(
      id: id,
      name: _text(b['name']) ?? 'Service center',
      code: _text(b['code']),
      city: _text(b['city']),
      pincode: _text(b['pincode']),
      suggestedReason: reasons[id],
    ));
  }
  list.sort((a, b) {
    final as = a.suggestedReason != null ? 0 : 1;
    final bs = b.suggestedReason != null ? 0 : 1;
    return as != bs ? as - bs : a.name.toLowerCase().compareTo(b.name.toLowerCase());
  });
  return list;
}

// ---- stock ----

class BranchPart {
  BranchPart(Map<String, dynamic> j)
      : id = '${j['id'] ?? j['_id']}',
        name = '${j['name'] ?? ''}',
        sku = _text(j['sku']),
        goodQty = int.tryParse('${j['goodQty']}') ?? 0,
        faultyQty = int.tryParse('${j['faultyQty']}') ?? 0,
        lowStockAt = int.tryParse('${j['lowStockAt']}') ?? 0,
        lowStock = j['lowStock'] == true;
  final String id;
  final String name;
  final String? sku;
  final int goodQty;
  final int faultyQty;
  final int lowStockAt;
  final bool lowStock;
}

const kBranchUnitStatusLabels = {
  'available': 'In stock',
  'used': 'Used',
  'faulty': 'Faulty',
  'returned': 'Returned to firm',
};

/// What a stock unit's row says beneath its name.
String branchUnitSubtitle(Map<String, dynamic> unit) {
  final parts = <String>[
    if (_text(unit['serialNumber']) != null) 'Serial ${unit['serialNumber']}',
    if (_text(unit['modelNo']) != null) '${unit['modelNo']}',
    if (_text(unit['companyName']) != null) '${unit['companyName']}',
  ];
  return parts.join(' · ');
}

/// Why a unit is in its current state ("Used for BR-0004 · Asha", "Dead unit from ticket …").
String? branchUnitNote(Map<String, dynamic> unit) {
  final status = '${unit['status']}';
  if (status == 'used') {
    final ticket = _text(unit['usedInTicket']);
    final who = _text(unit['usedByCustomerName']);
    if (ticket == null && who == null) return null;
    return 'Handed over${ticket != null ? ' on $ticket' : ''}${who != null ? ' · $who' : ''}';
  }
  if (status == 'faulty') {
    final ticket = _text(unit['faultyFromTicket']);
    return ticket != null ? 'Dead unit from $ticket' : null;
  }
  if (status == 'returned') {
    final t = _text(unit['returnedOnTransfer']);
    return t != null ? 'Sent back on $t' : null;
  }
  return null;
}

/// "+5 good", "−1 good, +1 faulty"
String movementDeltaText(Map<String, dynamic> m) {
  final good = int.tryParse('${m['goodDelta']}') ?? 0;
  final faulty = int.tryParse('${m['faultyDelta']}') ?? 0;
  String signed(int n) => n > 0 ? '+$n' : '−${-n}';
  final bits = [
    if (good != 0) '${signed(good)} good',
    if (faulty != 0) '${signed(faulty)} faulty',
  ];
  return bits.isEmpty ? 'No change' : bits.join(', ');
}

const kMovementTypeLabels = {
  'received_from_firm': 'Received from firm',
  'added': 'Added',
  'adjusted': 'Adjusted',
  'issued': 'Issued to a job',
  'restocked': 'Put back in stock',
  'faulty_collected': 'Faulty part collected',
  'returned_to_firm': 'Sent to firm',
  'transfer_cancelled': 'Transfer cancelled',
  'unit_reserved': 'Reserved for a DOA',
  'unit_released': 'Released from a DOA',
  'unit_faulty': 'Dead unit received',
};

String movementTypeLabel(Object? type) => kMovementTypeLabels['$type'] ?? '$type'.replaceAll('_', ' ');

// ---- transfers ----

const kTransferStatusLabels = {
  'in_transit': 'In transit',
  'received': 'Received',
  'cancelled': 'Cancelled',
};

bool transferToBranch(Map<String, dynamic> t) => '${t['direction']}' == 'to_branch';

/// "Firm → Lucknow Service Center" / "Lucknow Service Center → Firm"
String transferRouteText(Map<String, dynamic> t) {
  final center = _text(t['branchName']) ?? 'Service center';
  return transferToBranch(t) ? 'Firm → $center' : '$center → Firm';
}

/// "2 units, Capacitor ×4" — what is inside a transfer.
String transferItemsSummary(Map<String, dynamic> t) {
  final items = t['items'] is List ? (t['items'] as List).whereType<Map>().toList() : const <Map>[];
  final units = items.where((i) => '${i['kind']}' == 'unit').toList();
  final parts = items.where((i) => '${i['kind']}' != 'unit').toList();
  final bits = <String>[];
  if (units.isNotEmpty) {
    bits.add(units.length == 1
        ? '1 unit (${units.first['name']}${_text(units.first['serialNumber']) != null ? ' · ${units.first['serialNumber']}' : ''})'
        : '${units.length} units');
  }
  for (final p in parts) {
    final q = int.tryParse('${p['quantity']}') ?? 1;
    final cond = '${p['condition']}' == 'faulty' ? ' (faulty)' : '';
    bits.add('${p['name']} ×$q$cond');
  }
  return bits.isEmpty ? 'No items' : bits.join(', ');
}

/// A center confirms only what the firm sent to it; the firm confirms anything in transit
/// (including on a center's behalf).
bool canReceiveTransfer(Map<String, dynamic> t, {required bool isBranchSide}) {
  if ('${t['status']}' != 'in_transit') return false;
  return isBranchSide ? transferToBranch(t) : true;
}

/// A center can call off only what it sent back to the firm; the firm can call off any transfer in transit.
bool canCancelTransfer(Map<String, dynamic> t, {required bool isBranchSide}) {
  if ('${t['status']}' != 'in_transit') return false;
  return isBranchSide ? !transferToBranch(t) : true;
}

// ---- parts issued from a center's stock ----

/// "Capacitor ×2, Fan motor" — what a center issued from its own shelves for a part request.
String? issuedFromStockText(Map<String, dynamic> part) {
  final list = part['issuedFromStock'];
  if (list is! List || list.isEmpty) return null;
  return list.whereType<Map>().map((i) {
    final q = int.tryParse('${i['quantity']}') ?? 1;
    return '${i['name']}${q > 1 ? ' ×$q' : ''}';
  }).join(', ');
}

/// What a part request's service center has on its shelf, and how many of each stocked part the
/// request most likely needs. A ticket with no center (or no parts on hand) isn't usable, and the
/// office just marks the part as sent.
class StockIssueOptions {
  StockIssueOptions({this.branchId, this.branchName, this.parts = const [], this.suggested = const {}});

  factory StockIssueOptions.fromJson(dynamic json) {
    if (json is! Map) return StockIssueOptions();
    final parts = [for (final p in (json['parts'] as List? ?? const []).whereType<Map>()) BranchPart(Map<String, dynamic>.from(p))];
    final suggested = <String, int>{};
    for (final s in (json['suggestions'] as List? ?? const []).whereType<Map>()) {
      final id = s['partId'];
      if (id == null) continue;
      final qty = int.tryParse('${s['quantity']}') ?? 1;
      suggested['$id'] = (suggested['$id'] ?? 0) + (qty < 1 ? 1 : qty);
    }
    final branchId = json['branchId'];
    final branchName = json['branchName'];
    return StockIssueOptions(
      branchId: branchId == null ? null : '$branchId',
      branchName: branchName == null || '$branchName'.isEmpty ? null : '$branchName',
      parts: parts,
      suggested: suggested,
    );
  }

  final String? branchId;
  final String? branchName;
  final List<BranchPart> parts;

  /// partId -> quantity.
  final Map<String, int> suggested;

  List<BranchPart> get onHand => parts.where((p) => p.goodQty > 0).toList();
  bool get usable => branchId != null && onHand.isNotEmpty;

  /// The quantity to start from for a stocked part: the suggestion, never more than is on hand.
  int startingQuantity(BranchPart p) {
    final want = suggested[p.id] ?? 0;
    return want > p.goodQty ? p.goodQty : want;
  }
}

/// "Issued from Pune centre: Capacitor ×2" — null when nothing came off a center's shelf.
String? issuedFromStockLine(Map<String, dynamic> part, {String? centerName}) {
  final what = issuedFromStockText(part);
  if (what == null) return null;
  return 'Issued from ${centerName == null || centerName.isEmpty ? 'the center\'s stock' : '$centerName stock'}: $what';
}

/// "Faulty parts taken back into stock: Capacitor ×2" — set when the job was closed after the swap.
String? faultyCollectedLine(Map<String, dynamic> part) {
  final c = part['faultyCollected'];
  final list = c is Map ? c['items'] : null;
  if (list is! List || list.isEmpty) return null;
  final what = list.whereType<Map>().map((i) {
    final q = int.tryParse('${i['quantity']}') ?? 1;
    return '${i['name']}${q > 1 ? ' ×$q' : ''}';
  }).join(', ');
  return 'Replaced parts added to the center\'s faulty stock: $what';
}

/// Where a DOA's new unit came from, when it came off a center's shelf.
String? doaStockSourceLine(Map<String, dynamic>? replacement, {String? centerName}) {
  if (replacement == null) return null;
  final fromCenter = '${replacement['stockSource']}' == 'branch' || replacement['branchId'] != null;
  if (!fromCenter) return null;
  return centerName == null || centerName.isEmpty ? 'The service center\'s stock' : '$centerName stock';
}

/// Shown once a DOA is handed over and the dead unit was kept at the center.
String? doaFaultyAtCenterLine(Map<String, dynamic> doa, {String? centerName}) {
  if (doa['faultyUnitStockedAtBranch'] != true) return null;
  return 'The dead unit was added to ${centerName == null || centerName.isEmpty ? 'the center\'s' : '$centerName\'s'} faulty stock.';
}

/// "At Pune centre · BT-2026-0003" for a firm replacement-stock unit that was sent to a service center, else null.
String? replacementAtCenterText(Map<String, dynamic> unit) {
  final at = '${unit['atBranch'] ?? ''}'.trim();
  if (at.isEmpty) return null;
  final transfer = '${unit['branchTransferNo'] ?? ''}'.trim();
  return ['At $at', if (transfer.isNotEmpty) transfer].join(' · ');
}
