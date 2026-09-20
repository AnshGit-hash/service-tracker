import 'package:flutter/material.dart';

import '../../core/alert_rules.dart';
import '../../core/api_client.dart';
import '../../core/helpers.dart';
import '../../core/session.dart';

/// Fetches and holds every list the firmAdmin/employee dashboard needs.
///
/// Each list is its own section that loads and fails independently: one
/// endpoint erroring (a permission change, a slow query) no longer blanks every
/// other list. Failures are recorded per section in [errors] so the UI can say
/// what didn't load and retry just that, instead of showing empty lists that
/// look like "no data". An expired token (HTTP 401) signs the user out.
class FirmData extends ChangeNotifier {
  FirmData(this.session, {required this.employeeMode});
  final AppSession session;
  final bool employeeMode;

  /// True until the first load finishes (used only to show the initial spinner).
  bool loading = true;

  /// Sections that failed on their last attempt, by key → message.
  final Map<String, String> errors = {};
  bool _signedOutForExpiry = false;
  bool _disposed = false;

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  @override
  void notifyListeners() {
    // Requests can still be in flight when the user signs out or leaves.
    if (!_disposed) super.notifyListeners();
  }

  Map<String, dynamic>? firm;
  List<Map<String, dynamic>> employees = [];
  List<Map<String, dynamic>> engineers = [];
  List<Map<String, dynamic>> onSiteRequests = [];
  List<Map<String, dynamic>> products = [];
  List<Map<String, dynamic>> companies = [];
  List<Map<String, dynamic>> contacts = [];
  List<Map<String, dynamic>> serviceRequests = [];
  List<Map<String, dynamic>> deletionLogs = [];
  List<Map<String, dynamic>> transactions = [];
  List<Map<String, dynamic>> notifications = [];

  /// Readable names for the banner.
  static const sectionLabels = {
    'requests': 'RMAs',
    'onSite': 'on-site tickets',
    'engineers': 'engineers',
    'employees': 'team',
    'products': 'products',
    'companies': 'companies',
    'contacts': 'contacts',
    'deleted': 'deletion log',
    'transactions': 'billing',
    'notifications': 'notifications',
    'firm': 'firm details',
  };

  /// endpoint + assignment for every section this role can see.
  Map<String, ({String path, void Function(dynamic data) assign})> get _sections {
    final firmId = session.user?.firmId;
    return {
      'requests': (
        path: '/api/employee/service-requests',
        assign: (d) => serviceRequests = normalizeItems(d)..sort((a, b) => '${b['updatedAt']}'.compareTo('${a['updatedAt']}')),
      ),
      'onSite': (path: '/api/on-site/requests', assign: (d) => onSiteRequests = normalizeItems(d)),
      'engineers': (path: '/api/firm-admin/engineers', assign: (d) => engineers = normalizeItems(d)),
      'products': (path: '/api/firm-admin/products', assign: (d) => products = normalizeItems(d)),
      'companies': (path: '/api/firm-admin/companies', assign: (d) => companies = normalizeItems(d)),
      'contacts': (path: '/api/firm-admin/contacts', assign: (d) => contacts = normalizeItems(d)),
      if (!employeeMode) ...{
        'employees': (path: '/api/firm-admin/employees', assign: (d) => employees = normalizeItems(d)),
        'deleted': (path: '/api/firm-admin/deleted-logs', assign: (d) => deletionLogs = normalizeItems(d)),
        'transactions': (path: '/api/firm-admin/transactions', assign: (d) => transactions = normalizeItems(d)),
        'notifications': (path: '/api/firm-admin/notifications', assign: (d) => notifications = normalizeItems(d)),
      },
      if (firmId != null) 'firm': (path: '/api/firms/$firmId', assign: (d) => firm = d is Map ? Map<String, dynamic>.from(d) : null),
    };
  }

  /// A short message for the banner, or null when everything loaded.
  String? get errorSummary {
    if (errors.isEmpty) return null;
    final names = errors.keys.map((k) => sectionLabels[k] ?? k).join(', ');
    return "Couldn't load $names.";
  }

  /// Loads every section in parallel. Sections fill in as they arrive.
  Future<void> fetchAll() => _load(_sections.keys);

  /// Re-runs only the sections that failed last time.
  Future<void> retryFailed() => _load(errors.keys.toList());

  /// Refreshes just [keys] (e.g. after a mutation that only touches engineers).
  Future<void> reload(Iterable<String> keys) => _load(keys);

  Future<void> _load(Iterable<String> keys) async {
    final sections = _sections;
    final wanted = keys.where(sections.containsKey).toList();
    if (wanted.isEmpty) return;
    final loaded = <String>{};
    await Future.wait(wanted.map((key) async {
      final section = sections[key]!;
      try {
        final res = await session.api.request('GET', section.path);
        section.assign(res.data);
        errors.remove(key);
        loaded.add(key);
      } catch (e) {
        errors[key] = friendlyError(e);
        if (e is ApiException && e.statusCode == 401) _expireSession();
      }
      notifyListeners();
    }));
    loading = false;
    // Alerts are worked out only from lists that loaded fine this time — a failed
    // fetch must never look like "everything was deleted, then re-added".
    if (loaded.contains('requests')) observeFirmRepairs(session.alerts, serviceRequests);
    if (loaded.contains('onSite')) observeFirmOnSite(session.alerts, onSiteRequests);
    if (loaded.contains('notifications')) mergeFirmNotifications(session.alerts, notifications);
    notifyListeners();
  }

  void _expireSession() {
    if (_signedOutForExpiry) return;
    _signedOutForExpiry = true;
    session.showToast('Your session has expired. Please sign in again.', error: true);
    session.logout();
  }

  /// Generic authenticated mutation, then a refresh of only the affected
  /// sections ([reloadKeys], default: everything) — not a full refetch after
  /// every step of a multi-step edit (see CURRENT_ARCHITECTURE.md §6).
  Future<bool> send(String method, String path, {Object? body, String? success, bool refresh = true, Iterable<String>? reloadKeys}) async {
    try {
      await session.api.request(method, path, body: body);
      if (success != null) session.showToast(success);
      if (refresh) await (reloadKeys == null ? fetchAll() : reload(reloadKeys));
      return true;
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
      return false;
    }
  }
}
