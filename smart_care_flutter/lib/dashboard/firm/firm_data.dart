import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/helpers.dart';
import '../../core/session.dart';

/// Fetches and holds every list the firmAdmin/employee dashboard needs.
///
/// A service center's manager ([branchMode]) uses the same holder with only the on-site
/// jobs and the center's own engineers; the server already scopes both to their center.
///
/// Each list is its own section that loads and fails independently: one
/// endpoint erroring (a permission change, a slow query) no longer blanks every
/// other list. Failures are recorded per section in [errors] so the UI can say
/// what didn't load and retry just that, instead of showing empty lists that
/// look like "no data". An expired token (HTTP 401) signs the user out.
class FirmData extends ChangeNotifier {
  FirmData(this.session, {required this.employeeMode, this.branchMode = false});
  final AppSession session;
  final bool employeeMode;
  final bool branchMode;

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

  /// The firm's active on-site service centers (id, name, code, city, pincode), for routing a job.
  List<Map<String, dynamic>> branches = [];

  /// Readable names for the banner.
  static const sectionLabels = {
    'requests': 'RMAs',
    'onSite': 'on-site tickets',
    'branches': 'service centers',
    'engineers': 'engineers',
    'employees': 'team',
    'products': 'products',
    'companies': 'companies',
    'contacts': 'contacts',
    'deleted': 'deletion log',
    'firm': 'firm details',
  };

  /// endpoint + assignment for every section this role can see.
  Map<String, ({String path, void Function(dynamic data) assign})> get _sections {
    final firmId = session.user?.firmId;
    if (branchMode) {
      return {
        if (session.moduleOn('on-site')) 'onSite': (path: '/api/on-site/requests', assign: (d) => onSiteRequests = normalizeItems(d)),
        if (session.moduleOn('engineers')) 'engineers': (path: '/api/firm-admin/engineers', assign: (d) => engineers = normalizeItems(d)),
      };
    }
    // A list is only fetched when the firm has its module on: the server answers 403 FEATURE_DISABLED
    // otherwise, and that would put a load-error banner on every screen. (Firm-level switch only; an
    // employee's own permissions never changed what is fetched.)
    bool on(String module) => session.moduleOn(module);
    return {
      if (on('service-requests'))
        'requests': (
          path: '/api/employee/service-requests',
          assign: (d) => serviceRequests = normalizeItems(d)..sort((a, b) => '${b['updatedAt']}'.compareTo('${a['updatedAt']}')),
        ),
      if (on('on-site')) 'onSite': (path: '/api/on-site/requests', assign: (d) => onSiteRequests = normalizeItems(d)),
      if (on('engineers')) 'engineers': (path: '/api/firm-admin/engineers', assign: (d) => engineers = normalizeItems(d)),
      if (session.canUse('on-site') && on('branches'))
        'branches': (
          path: '/api/on-site/branches/options',
          assign: (d) => branches = d is Map && d['branches'] is List ? normalizeItems(d['branches']) : [],
        ),
      if (on('products')) 'products': (path: '/api/firm-admin/products', assign: (d) => products = normalizeItems(d)),
      if (on('companies')) 'companies': (path: '/api/firm-admin/companies', assign: (d) => companies = normalizeItems(d)),
      if (on('contacts')) 'contacts': (path: '/api/firm-admin/contacts', assign: (d) => contacts = normalizeItems(d)),
      if (!employeeMode) ...{
        if (on('employees')) 'employees': (path: '/api/firm-admin/employees', assign: (d) => employees = normalizeItems(d)),
        if (on('deleted-logs')) 'deleted': (path: '/api/firm-admin/deleted-logs', assign: (d) => deletionLogs = normalizeItems(d)),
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
    if (wanted.isEmpty) {
      if (loading) {
        loading = false;
        notifyListeners();
      }
      return;
    }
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
        if (e is ApiException && e.sessionExpired) _expireSession();
      }
      notifyListeners();
    }));
    loading = false;
    notifyListeners();
  }

  void _expireSession() {
    if (_signedOutForExpiry) return;
    _signedOutForExpiry = true;
    session.showToast('Your session has expired. Please sign in again.', error: true);
    session.logout(wipeQueue: false);
  }

  /// Generic authenticated mutation, then a refresh of only the affected
  /// sections ([reloadKeys], default: everything) — not a full refetch after
  /// every step of a multi-step edit (see CURRENT_ARCHITECTURE.md §6).
  /// True when the last [send] failed by timing out: the server may have saved it.
  bool lastSendTimedOut = false;

  Future<bool> send(String method, String path, {Object? body, String? success, bool refresh = true, Iterable<String>? reloadKeys}) async {
    lastSendTimedOut = false;
    try {
      await session.api.request(method, path, body: body);
      if (success != null) session.showToast(success);
      if (refresh) await (reloadKeys == null ? fetchAll() : reload(reloadKeys));
      return true;
    } catch (e) {
      lastSendTimedOut = e is TimeoutException;
      session.showToast(friendlyError(e), error: true);
      return false;
    }
  }
}
