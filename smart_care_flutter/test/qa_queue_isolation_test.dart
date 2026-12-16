// QA (R3 fix round): an unsent offline queue of one company must never be sent to another company's server.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/secure_store.dart';
import 'package:smart_care_flutter/core/server_connect.dart';
import 'package:smart_care_flutter/core/session.dart';

import 'support/fake_ed25519.dart';
import 'support/instance_cert_fixtures.dart';

void main() {
  final keys = {kTestKid: kTestPublicKeyPem};
  late http.Response Function(http.Request) answer;
  final seen = <Uri>[];
  http.Response json(int s, Object b) => http.Response(jsonEncode(b), s, headers: {'content-type': 'application/json'});
  Map<String, dynamic> instance({String? cert}) => {'edition': 'single-firm', 'firmName': 'Acme Electronics', 'publicUrl': 'https://service.acme.example', 'setupComplete': true, 'instanceCert': cert ?? kCertFixtures['valid']};
  Future<T> withApi<T>(Future<T> Function() body) => http.runWithClient(body, () => MockClient((req) async { seen.add(req.url); return answer(req); }));
  ServerConnector connector() => ServerConnector(verifier: FixtureEd25519Verifier(), keys: keys, now: () => DateTime.utc(2026, 12, 11));
  AppSession newSession() => AppSession()..connector = connector();
  Future<ConnectedServer> acme() async { answer = (_) => json(200, instance()); return withApi(() => connector().connect('https://service.acme.example')); }
  ConnectedServer other() => ConnectedServer(serverUrl: 'https://other.example', lid: 'LIC-2026-0099', seq: 1, edition: 'single-firm', firmName: 'Other Co', certJws: 'x.y.z', verifiedAt: DateTime.utc(2026, 12, 11), publicUrl: 'https://other.example');
  String queued() => jsonEncode([QueuedAction(id: '1', label: 'Ticket OS-1 · Start work', method: 'POST', path: '/api/on-site/requests/abc/start', createdAt: DateTime.utc(2026, 12, 10)).toJson()]);

  setUp(() { SharedPreferences.setMockInitialValues({}); SecureStore.resetForTests(); seen.clear(); });

  test('server changed (live answer) then Reconnect -> switchCompany: queue is wiped, so nothing reaches a different company', () async {
    final s = newSession();
    await s.connectServer(await acme());
    await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('offline_queue_u1', queued());
    answer = (_) => json(200, instance(cert: kCertFixtures['otherLid']));
    await withApi(s.refreshServerForTest);
    expect(s.serverChanged, isTrue);
    expect(s.signedIn, isFalse);
    expect(prefs.getString('offline_queue_u1'), isNotNull, reason: 'kept on purpose until the user decides');
    await s.switchCompany(); // what the "Reconnect" button does
    expect(prefs.getKeys().where((k) => k.startsWith('offline_queue_')), isEmpty);
    await s.connectServer(other());
    await s.saveSession('tok2', {'id': 'u1', 'name': 'Same Id', 'role': 'owner'});
    expect(s.queue.items, isEmpty);
  });

  // BUG-R3-005 (fixed): restore() wipes the queue when it drops a remembered server, and connectServer wipes it for another lid.
  test('server changed, app restarted (flag is memory only), connect to a DIFFERENT company: the old queue must not load for a user with the same id', () async {
    final s = newSession();
    await s.connectServer(await acme());
    await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('offline_queue_u1', queued());
    answer = (_) => json(200, instance(cert: kCertFixtures['otherLid']));
    await withApi(s.refreshServerForTest); // signed out, queue kept, server record kept
    // New app start where the remembered certificate no longer verifies (for example a key rotation): drops the server and the sign-in, not the queue.
    final restarted = AppSession()..connector = ServerConnector(verifier: FixtureEd25519Verifier(), keys: const {});
    await withApi(restarted.restore);
    expect(restarted.server, isNull);
    await restarted.connectServer(other()); // a different company (another lid)
    await restarted.saveSession('tok2', {'id': 'u1', 'name': 'Same Id On Other Server', 'role': 'owner'}); // ids are kept by a SaaS -> lifetime import
    expect(restarted.queue.items, isEmpty, reason: 'LEAK: company A\'s unsent actions were loaded for company B and would be replayed to https://other.example');
  });
}
