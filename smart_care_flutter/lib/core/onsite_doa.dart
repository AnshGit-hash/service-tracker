// Reading an on-site job's DOA ("dead on arrival") requests, as the API returns them.

/// What the engineer sees for each stage.
const kDoaStatusLabels = {
  'requested': 'Waiting for approval',
  'approved': 'Approved',
  'rejected': 'Rejected',
  'cancelled': 'Cancelled',
  'delivered': 'Replacement handed over',
};

/// The office's view of the same stages.
const kDoaStatusLabelsOffice = {
  'requested': 'Needs a decision',
  'approved': 'Approved',
  'rejected': 'Rejected',
  'cancelled': 'Cancelled',
  'delivered': 'Replacement handed over',
};

const _activeDoa = ['requested', 'approved'];

List<Map<String, dynamic>> doaRequestsOf(Map<String, dynamic> job) {
  final raw = job['doaRequests'];
  return raw is List ? [for (final d in raw.whereType<Map>()) Map<String, dynamic>.from(d)] : const [];
}

/// The DOA request still open: waiting for approval, or approved and not yet handed over.
Map<String, dynamic>? activeDoaOf(Map<String, dynamic> job) {
  for (final d in doaRequestsOf(job)) {
    if (_activeDoa.contains('${d['status']}')) return d;
  }
  return null;
}

/// The approved DOA whose replacement unit the engineer is about to hand over.
Map<String, dynamic>? approvedDoaOf(Map<String, dynamic> job) {
  for (final d in doaRequestsOf(job)) {
    if ('${d['status']}' == 'approved') return d;
  }
  return null;
}

/// The DOA that finished the job, if any.
Map<String, dynamic>? deliveredDoaOf(Map<String, dynamic> job) {
  for (final d in doaRequestsOf(job)) {
    if ('${d['status']}' == 'delivered') return d;
  }
  return null;
}

/// True when a DOA request is waiting for the office to approve or reject it.
bool needsDoaDecision(Map<String, dynamic> job) => '${activeDoaOf(job)?['status']}' == 'requested';

/// "Serial · Product (Model)" for a replacement unit the office picked.
String doaReplacementLine(Map<String, dynamic>? replacement) {
  if (replacement == null) return '';
  final serial = '${replacement['serialNumber'] ?? ''}'.trim();
  final name = '${replacement['productName'] ?? ''}'.trim();
  final model = '${replacement['modelNo'] ?? ''}'.trim();
  final what = [name, if (model.isNotEmpty) '($model)'].where((s) => s.isNotEmpty).join(' ');
  return [serial, what].where((s) => s.isNotEmpty).join(' · ');
}
