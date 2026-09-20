import 'alerts.dart';
import 'helpers.dart';

/// What's worth an alert, per role. Each function takes the freshly loaded
/// list and lets [AlertsStore.observe] work out what changed since last time.

String _s(dynamic v) => '${v ?? ''}'.trim();

String _firstProduct(Map r) {
  final products = (r['servicedProducts'] as List? ?? const []).cast<Map>();
  return products.isEmpty ? '' : _s(products.first['productName'] ?? products.first['name']);
}

/// Plain-language line for a repair reaching [status], written to the customer.
String customerRepairTitle(String status) {
  switch (status) {
    case 'back_from_service':
      return 'Your repair is ready for pickup';
    case 'gone_for_service':
      return 'Your item was sent to the service centre';
    case 'in_house_repair':
      return 'Repair work has started';
    case 'closed':
      return 'Your repair was delivered';
    case 'rejected_for_service':
      return 'Your repair was rejected';
    case 'same_day_replacement':
      return 'A replacement was issued';
    case 'in_for_service':
      return 'Your repair was logged';
    default:
      return 'Your repair was updated';
  }
}

/// Customer: any repair that's new or changed status.
void observeCustomerRepairs(AlertsStore store, List<Map<String, dynamic>> requests) {
  final byCode = {for (final r in requests) _s(r['rmaCode']): r};
  store.observe(
    source: 'rma',
    states: {for (final e in byCode.entries) if (e.key.isNotEmpty) e.key: _s(e.value['status'])},
    bulkTitle: (n) => '$n of your repairs were updated',
    build: (code, before, now) {
      final r = byCode[code]!;
      final product = _firstProduct(r);
      return AppAlert(
        id: 'rma:$code:${before == null ? 'new' : now}',
        kind: AlertKind.rma,
        title: before == null ? 'A new repair was logged' : customerRepairTitle(now),
        sub: [code, if (product.isNotEmpty) product].join(' · '),
        at: DateTime.now(),
        ref: recordId(r),
      );
    },
  );
}

/// Engineer: a job newly assigned to them. (Their own status changes aren't
/// alerts — they just made them.)
void observeEngineerJobs(AlertsStore store, List<Map<String, dynamic>> jobs) {
  final byId = {for (final j in jobs) recordId(j): j};
  store.observe(
    source: 'jobs',
    states: {for (final e in byId.entries) if (e.key.isNotEmpty) e.key: _s(e.value['status'])},
    bulkTitle: (n) => '$n new jobs were assigned to you',
    build: (id, before, now) {
      if (before != null) return null;
      final j = byId[id]!;
      final customer = (j['customerDetails'] as Map?) ?? const {};
      return AppAlert(
        id: 'job:$id:new',
        kind: AlertKind.onsite,
        title: 'New job assigned to you',
        sub: [_s(j['ticketId']), _s(customer['name'])].where((e) => e.isNotEmpty).join(' · '),
        at: DateTime.now(),
        ref: id,
      );
    },
  );
}

/// Firm staff: a repair coming back from service means "call the customer".
void observeFirmRepairs(AlertsStore store, List<Map<String, dynamic>> requests) {
  final byId = {for (final r in requests) recordId(r): r};
  store.observe(
    source: 'rma',
    states: {for (final e in byId.entries) if (e.key.isNotEmpty) e.key: _s(e.value['status'])},
    bulkTitle: (n) => '$n repairs are ready for pickup',
    build: (id, before, now) {
      if (now != 'back_from_service') return null;
      final r = byId[id]!;
      final requester = (r['requesterInfo'] as Map?) ?? const {};
      return AppAlert(
        id: 'rma:$id:ready',
        kind: AlertKind.rma,
        title: 'Ready for pickup — call the customer',
        sub: [_s(r['rmaCode']), _s(requester['name'])].where((e) => e.isNotEmpty).join(' · '),
        at: DateTime.now(),
        ref: id,
      );
    },
  );
}

/// Firm staff: new on-site tickets, and any that get escalated.
void observeFirmOnSite(AlertsStore store, List<Map<String, dynamic>> jobs) {
  final byId = {for (final j in jobs) recordId(j): j};
  store.observe(
    source: 'onsite',
    states: {for (final e in byId.entries) if (e.key.isNotEmpty) e.key: _s(e.value['status'])},
    bulkTitle: (n) => '$n on-site tickets changed',
    build: (id, before, now) {
      final j = byId[id]!;
      final customer = (j['customerDetails'] as Map?) ?? const {};
      final who = [_s(j['ticketId']), _s(customer['name'])].where((e) => e.isNotEmpty).join(' · ');
      if (before == null) {
        return AppAlert(id: 'onsite:$id:new', kind: AlertKind.onsite, title: 'New on-site ticket', sub: who, at: DateTime.now(), ref: id);
      }
      if (now == 'escalated') {
        return AppAlert(id: 'onsite:$id:escalated', kind: AlertKind.onsite, title: 'An engineer escalated a ticket', sub: who, at: DateTime.now(), ref: id);
      }
      return null;
    },
  );
}

/// Firm admin: the firm's server-side notifications (payment reminders, on-site events).
/// Messages that name an on-site ticket ("On-site ticket OS-2026-0001 assigned…")
/// become on-site alerts that open that ticket.
void mergeFirmNotifications(AlertsStore store, List<Map<String, dynamic>> notifications) {
  final ticket = RegExp(r'OS-\d{4}-\d+', caseSensitive: false);
  store.mergeServer([
    for (final n in notifications)
      if (recordId(n).isNotEmpty)
        () {
          final message = _s(n['message']);
          final ticketId = ticket.firstMatch(message)?.group(0);
          return AppAlert(
            id: 'srv:${recordId(n)}',
            serverId: recordId(n),
            kind: ticketId != null || message.toLowerCase().contains('on-site') ? AlertKind.onsite : AlertKind.system,
            title: message.isEmpty ? 'Notification' : message,
            at: DateTime.tryParse(_s(n['createdAt'])) ?? DateTime.now(),
            ref: ticketId,
            read: n['isRead'] == true,
          );
        }(),
  ]);
}

/// Master admin: a registration inquiry that arrives (or reopens) as pending.
void observeInquiries(AlertsStore store, List<Map<String, dynamic>> inquiries) {
  final byId = {for (final i in inquiries) recordId(i): i};
  store.observe(
    source: 'inquiries',
    states: {for (final e in byId.entries) if (e.key.isNotEmpty) e.key: _s(e.value['status'])},
    bulkTitle: (n) => '$n new inquiries',
    build: (id, before, now) {
      if (before != null || now != 'pending') return null;
      final i = byId[id]!;
      final name = _s(i['adminName'] ?? i['name']);
      final firm = _s(i['firmName']);
      return AppAlert(
        id: 'inq:$id:new',
        kind: AlertKind.inquiry,
        title: 'New registration inquiry',
        sub: [name, firm].where((e) => e.isNotEmpty).join(' · '),
        at: DateTime.now(),
        ref: id,
      );
    },
  );
}

/// Service centre: a repair that newly shows up in its list.
void observeCentreRepairs(AlertsStore store, List<Map<String, dynamic>> requests) {
  final byCode = {for (final r in requests) _s(r['rmaCode']): r};
  store.observe(
    source: 'centre',
    states: {for (final e in byCode.entries) if (e.key.isNotEmpty) e.key: _s(e.value['status'])},
    bulkTitle: (n) => '$n repairs arrived at your centre',
    build: (code, before, now) {
      if (before != null) return null;
      final products = (byCode[code]!['servicedProducts'] as List? ?? const []).cast<Map>();
      final items = products.fold<int>(0, (a, p) => a + ((p['items'] as List?)?.length ?? 0));
      return AppAlert(
        id: 'centre:$code:new',
        kind: AlertKind.rma,
        title: 'A repair arrived at your centre',
        sub: [code, if (items > 0) '$items ${items == 1 ? 'item' : 'items'}'].join(' · '),
        at: DateTime.now(),
        ref: recordId(byCode[code]!),
      );
    },
  );
}
