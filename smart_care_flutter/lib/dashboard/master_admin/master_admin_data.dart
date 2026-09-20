import 'package:flutter/material.dart';

import '../../core/alert_rules.dart';
import '../../core/helpers.dart';
import '../../core/session.dart';

/// Fetches and holds every list the masterAdmin dashboard needs. Same
/// named-fetch pattern as `FirmData` (see its doc comment) instead of the
/// original's positional `Future.wait` index.
class MasterAdminData extends ChangeNotifier {
  MasterAdminData(this.session);
  final AppSession session;

  bool loading = true;
  String? error;

  List<Map<String, dynamic>> inquiries = [];
  List<Map<String, dynamic>> firms = [];
  List<Map<String, dynamic>> serviceCenters = [];
  List<Map<String, dynamic>> admins = [];
  List<Map<String, dynamic>> customers = [];

  Future<void> fetchAll() async {
    loading = true;
    error = null;
    notifyListeners();
    final api = session.api;
    try {
      final results = await Future.wait([
        api.request('GET', '/api/master-admin/inquiries'),
        api.request('GET', '/api/master-admin/firms'),
        api.request('GET', '/api/master-admin/service-centers'),
        api.request('GET', '/api/master-admin/admins'),
        api.request('GET', '/api/master-admin/customers'),
      ]);
      inquiries = normalizeItems(results[0].data)..sort((a, b) => '${b['createdAt']}'.compareTo('${a['createdAt']}'));
      firms = normalizeItems(results[1].data);
      serviceCenters = normalizeItems(results[2].data);
      admins = normalizeItems(results[3].data);
      customers = normalizeItems(results[4].data);
      observeInquiries(session.alerts, inquiries);
    } catch (e) {
      error = friendlyError(e);
    } finally {
      loading = false;
      notifyListeners();
    }
  }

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
