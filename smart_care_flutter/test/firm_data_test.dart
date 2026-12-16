import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';

/// Runs FirmData against a real local HTTP server so the per-section loading is
/// exercised end to end (no mocking of the http layer).
void main() {
  late HttpServer server;
  late AppSession session;

  /// path -> status code for the next request (default 200 with a one-item list).
  final overrides = <String, int>{};
  final hits = <String, int>{};

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    overrides.clear();
    hits.clear();
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((req) async {
      final path = req.uri.path;
      hits[path] = (hits[path] ?? 0) + 1;
      final status = overrides[path] ?? 200;
      req.response.statusCode = status;
      req.response.headers.contentType = ContentType.json;
      req.response.write(status == 200 ? jsonEncode([{'id': path, 'status': 'ok'}]) : jsonEncode({'error': status == 401 ? 'Invalid or expired token.' : 'boom $status'}));
      await req.response.close();
    });
    session = AppSession()
      ..api.baseUrl = 'http://127.0.0.1:${server.port}'
      ..api.token = 'tok'
      ..user = UserSession(id: 'u1', name: 'Firm Admin', role: 'firmAdmin');
  });

  tearDown(() => server.close(force: true));

  test('one failing endpoint does not blank the other lists', () async {
    overrides['/api/firm-admin/products'] = 500;
    final data = FirmData(session, employeeMode: false);

    await data.fetchAll();

    expect(data.loading, isFalse);
    expect(data.errors.keys, ['products'], reason: 'only the failing section is reported');
    expect(data.errorSummary, "Couldn't load products.");
    expect(data.products, isEmpty);
    // every other list still loaded
    expect(data.serviceRequests, hasLength(1));
    expect(data.contacts, hasLength(1));
    expect(data.engineers, hasLength(1));
    expect(data.employees, hasLength(1));
    expect(hits.containsKey('/api/firm-admin/transactions'), isFalse, reason: 'billing history is not shown to firm users');
  });

  test('retryFailed re-runs only the failed sections and clears the error', () async {
    overrides['/api/firm-admin/products'] = 500;
    overrides['/api/firm-admin/contacts'] = 403;
    final data = FirmData(session, employeeMode: false);
    await data.fetchAll();
    expect(data.errors.keys.toSet(), {'products', 'contacts'});
    final requestsHitsBefore = hits['/api/employee/service-requests'];

    overrides.clear();
    await data.retryFailed();

    expect(data.errors, isEmpty);
    expect(data.errorSummary, isNull);
    expect(data.products, hasLength(1));
    expect(data.contacts, hasLength(1));
    expect(hits['/api/employee/service-requests'], requestsHitsBefore, reason: 'healthy sections are not refetched');
  });

  test('reload refreshes just the named sections', () async {
    final data = FirmData(session, employeeMode: false);
    await data.fetchAll();
    final before = Map<String, int>.from(hits);

    await data.reload(['engineers']);

    expect(hits['/api/firm-admin/engineers'], before['/api/firm-admin/engineers']! + 1);
    expect(hits['/api/employee/service-requests'], before['/api/employee/service-requests']);
  });

  test('an expired token (401) signs the user out with a message', () async {
    overrides['/api/employee/service-requests'] = 401;
    final data = FirmData(session, employeeMode: false);

    await data.fetchAll();

    expect(session.user, isNull, reason: '401 means the session is dead');
    expect(session.toast.value?.error, isTrue);
    expect(session.toast.value?.message, contains('expired'));
  });

  test('a 403 (no permission) is reported but does not sign out', () async {
    overrides['/api/firm-admin/engineers'] = 403;
    final data = FirmData(session, employeeMode: false);

    await data.fetchAll();

    expect(session.user, isNotNull);
    expect(data.errors.keys, ['engineers']);
  });

  test('employee mode skips the firm-admin-only sections', () async {
    final data = FirmData(session, employeeMode: true);

    await data.fetchAll();

    expect(hits.containsKey('/api/firm-admin/employees'), isFalse);
    expect(hits.containsKey('/api/firm-admin/transactions'), isFalse);
    expect(data.errors, isEmpty);
  });
}
