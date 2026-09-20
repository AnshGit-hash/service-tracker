// Reading an on-site job's warranty and part requests (as the API returns them).

const kPartStatusLabels = {
  'requested': 'Waiting for the office',
  'quoted': 'Approved',
  'sent': 'Sent to you',
  'received': 'Received',
  'cancelled': 'Cancelled',
};

/// The office's view of the same stages.
const kPartStatusLabelsOffice = {
  'requested': 'Needs pricing',
  'quoted': 'Priced',
  'sent': 'Sent',
  'received': 'Received',
  'cancelled': 'Cancelled',
};

const _activeParts = ['requested', 'quoted', 'sent'];

List<Map<String, dynamic>> partRequestsOf(Map<String, dynamic> job) {
  final raw = job['partRequests'];
  return raw is List ? [for (final p in raw.whereType<Map>()) Map<String, dynamic>.from(p)] : const [];
}

/// The part request still being sorted out (there is at most one).
Map<String, dynamic>? activePartOf(Map<String, dynamic> job) {
  for (final p in partRequestsOf(job)) {
    if (_activeParts.contains('${p['status']}')) return p;
  }
  return null;
}

/// Whether the engineer has checked the warranty for this job.
bool warrantyCheckedOf(Map<String, dynamic> job) => job['warranty'] is Map;

/// The warranty decision that counts: the office's override if any, else the engineer's.
/// `'in_warranty'`, `'out_of_warranty'`, or null when not checked yet.
String? effectiveWarrantyOf(Map<String, dynamic> job) {
  final w = job['warranty'];
  if (w is! Map) return null;
  final override = w['override'];
  if (override is Map && override['decision'] != null) return '${override['decision']}';
  return '${w['decision']}';
}

/// True when a part request is waiting for the office to price it.
bool needsPricing(Map<String, dynamic> job) => '${activePartOf(job)?['status']}' == 'requested';

/// "Compressor, Capacitor ×2"
String partItemsSummary(Map<String, dynamic> part) {
  final items = part['items'] is List ? (part['items'] as List).whereType<Map>() : const <Map>[];
  return items.map((i) {
    final q = int.tryParse('${i['quantity']}') ?? 1;
    return '${i['name']}${q > 1 ? ' ×$q' : ''}';
  }).join(', ');
}

/// The amount the engineer should collect for the open part request, if it has been priced.
num? collectAmountOf(Map<String, dynamic> job) {
  final q = activePartOf(job)?['quote'];
  return q is Map ? (q['collectFromCustomer'] as num?) : null;
}
