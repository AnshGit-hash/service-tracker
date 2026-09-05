import 'package:flutter/material.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';

/// Fetches and holds every list the firmAdmin/employee dashboard needs.
/// The original app consumed a `Future.wait` by positional index — fragile,
/// since reordering the request list without touching the consumption code
/// silently misassigns data (flagged in CURRENT_ARCHITECTURE.md §6). This
/// version fetches each endpoint by name instead.
class FirmData extends ChangeNotifier {
  FirmData(this.session, {required this.employeeMode});
  final AppSession session;
  final bool employeeMode;

  bool loading = true;
  String? error;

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

  Future<void> fetchAll() async {
    loading = true;
    error = null;
    notifyListeners();
    final api = session.api;
    final firmId = session.user?.firmId;
    try {
      final jobs = <String, Future<dynamic>>{
        'engineers': api.request('GET', '/api/firm-admin/engineers'),
        'onSite': api.request('GET', '/api/on-site/requests'),
        'products': api.request('GET', '/api/firm-admin/products'),
        'companies': api.request('GET', '/api/firm-admin/companies'),
        'contacts': api.request('GET', '/api/firm-admin/contacts'),
        'requests': api.request('GET', '/api/employee/service-requests'),
        if (!employeeMode) 'employees': api.request('GET', '/api/firm-admin/employees'),
        if (!employeeMode) 'deleted': api.request('GET', '/api/firm-admin/deleted-logs'),
        if (!employeeMode) 'transactions': api.request('GET', '/api/firm-admin/transactions'),
        if (!employeeMode) 'notifications': api.request('GET', '/api/firm-admin/notifications'),
        if (firmId != null) 'firm': api.request('GET', '/api/firms/$firmId'),
      };
      final results = <String, dynamic>{};
      for (final entry in jobs.entries) {
        results[entry.key] = await entry.value;
      }
      engineers = normalizeItems(results['engineers']?.data);
      onSiteRequests = normalizeItems(results['onSite']?.data);
      products = normalizeItems(results['products']?.data);
      companies = normalizeItems(results['companies']?.data);
      contacts = normalizeItems(results['contacts']?.data);
      serviceRequests = normalizeItems(results['requests']?.data)
        ..sort((a, b) => '${b['updatedAt']}'.compareTo('${a['updatedAt']}'));
      employees = employeeMode ? [] : normalizeItems(results['employees']?.data);
      deletionLogs = employeeMode ? [] : normalizeItems(results['deleted']?.data);
      transactions = employeeMode ? [] : normalizeItems(results['transactions']?.data);
      notifications = employeeMode ? [] : normalizeItems(results['notifications']?.data);
      firm = results['firm']?.data is Map ? Map<String, dynamic>.from(results['firm'].data as Map) : null;
    } catch (e) {
      error = e.toString();
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// Generic authenticated mutation + single refresh (replaces the
  /// original's per-mutation full refetch that fired after *every* PUT in
  /// a multi-step edit — see CURRENT_ARCHITECTURE.md §6).
  Future<bool> send(String method, String path, {Object? body, String? success, bool refresh = true}) async {
    try {
      await session.api.request(method, path, body: body);
      if (success != null) session.showToast(success);
      if (refresh) await fetchAll();
      return true;
    } catch (e) {
      session.showToast(e.toString(), error: true);
      return false;
    }
  }
}
