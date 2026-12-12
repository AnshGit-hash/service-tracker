import 'dart:async';
import 'dart:convert';
import 'dart:io' show HandshakeException, SocketException;

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/server_connect.dart';

import '../support/fake_ed25519.dart';
import '../support/instance_cert_fixtures.dart';

void main() {
  final keys = {kTestKid: kTestPublicKeyPem};
  late ServerConnector connector;
  final requested = <Uri>[];
  late http.Response Function(http.Request) answer;

  Map<String, dynamic> instance({String? cert, Map<String, dynamic> extra = const {}}) => {
    'edition': 'single-firm',
    'firmName': 'Totally Different Name',
    'logoUrl': 'https://service.acme.example/logo.png',
    'poweredBy': true,
    'customerSignup': true,
    'publicUrl': 'https://service.acme.example',
    'setupComplete': true,
    'contact': {'email': 'office@acme.example', 'phone': '9822222222'},
    'instanceCert': cert ?? kCertFixtures['valid'],
    'apiVersion': 1,
    ...extra,
  };

  http.Response json(int status, Object body) => http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

  Future<T> withApi<T>(Future<T> Function() body) => http.runWithClient(body, () => MockClient((req) async {
    requested.add(req.url);
    return answer(req);
  }));

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    requested.clear();
    answer = (_) => json(200, instance());
    connector = ServerConnector(verifier: FixtureEd25519Verifier(), keys: keys, now: () => DateTime.utc(2026, 12, 11));
  });

  Future<ServerConnectException> failure(Future<Object?> f) async {
    try {
      await f;
    } on ServerConnectException catch (e) {
      return e;
    }
    fail('expected a ServerConnectException');
  }

  group('addresses', () {
    test('a typed address becomes an https origin', () {
      expect(normalizeServerInput('service.acme.example'), 'https://service.acme.example');
      expect(normalizeServerInput('  HTTPS://Service.Acme.Example/some/path?x=1 '), 'https://service.acme.example');
      expect(normalizeServerInput('https://service.acme.example:8443/'), 'https://service.acme.example:8443');
      expect(normalizeServerInput('https://service.acme.example:443'), 'https://service.acme.example');
    });

    test('http, user info, IP addresses, single labels and blanks are refused', () {
      for (final bad in ['http://service.acme.example', 'ftp://x.example', 'https://user:pw@service.acme.example', 'https://10.0.0.5', 'https://localhost', '', '   ', 'not a url']) {
        expect(() => normalizeServerInput(bad), throwsA(isA<ServerConnectException>()), reason: bad);
      }
      expect(() => normalizeServerInput('http://service.acme.example'), throwsA(isA<ServerConnectException>().having((e) => e.problem, 'problem', ConnectProblem.notHttps)));
    });

    test('QR text: the server comes from `s`, not from the host that carries the QR', () {
      final qr = parseConnectQr('https://service.acme.example/connect?s=https%3A%2F%2Fservice.acme.example&c=ACME7Q');
      expect(qr.origin, 'https://service.acme.example');
      expect(qr.code, 'ACME7Q');
      expect(parseConnectQr('https://front.example/connect?s=https%3A%2F%2Fother.example').origin, 'https://other.example');
      expect(parseConnectQr('https://service.acme.example').origin, 'https://service.acme.example');
    });

    test('QR text that is not a company code is refused', () {
      for (final bad in ['hello', 'WIFI:S:x;;', 'http://service.acme.example/connect?s=http%3A%2F%2Fx.example', 'https://service.acme.example/connect']) {
        expect(() => parseConnectQr(bad), throwsA(isA<ServerConnectException>()), reason: bad);
      }
    });

    test('the default server is recognised', () {
      expect(isDefaultOrigin('https://smarttcare.com'), isTrue);
      expect(isDefaultOrigin('https://smarttcare.com/'), isTrue);
      expect(isDefaultOrigin('https://service.acme.example'), isFalse);
    });
  });

  group('company code', () {
    test('is looked up on SaaS and returns the server origin', () async {
      answer = (_) => json(200, {'serverUrl': 'https://service.acme.example', 'firmName': 'Acme'});
      final origin = await withApi(() => connector.resolveCode(' acme-7q '));
      expect(origin, 'https://service.acme.example');
      expect(requested.single.toString(), 'https://smarttcare.com/api/directory/ACME7Q');
    });

    test('an unknown code, a bad code and a plain-http answer are clear errors', () async {
      answer = (_) => json(404, {'error': 'Unknown company code.'});
      expect((await withApi(() => failure(connector.resolveCode('NOPE12')))).problem, ConnectProblem.unknownCode);
      expect((await failure(connector.resolveCode('!!'))).problem, ConnectProblem.unknownCode);
      answer = (_) => json(200, {'serverUrl': 'http://service.acme.example', 'firmName': 'Acme'});
      expect((await withApi(() => failure(connector.resolveCode('ACME7Q')))).problem, ConnectProblem.notHttps);
      answer = (_) => json(429, {'error': 'Too many'});
      expect((await withApi(() => failure(connector.resolveCode('ACME7Q')))).problem, ConnectProblem.rateLimited);
    });
  });

  group('connect (certificate verification)', () {
    test('a valid certificate for the host connects, with the name from the signed certificate', () async {
      final s = await withApi(() => connector.connect('https://service.acme.example'));
      expect(requested.single.toString(), 'https://service.acme.example/api/instance');
      expect(s.serverUrl, 'https://service.acme.example');
      expect(s.firmName, 'Acme Electronics', reason: 'the signed name, not the unsigned response field');
      expect(s.lid, 'LIC-2026-0007');
      expect(s.isSingleFirm, isTrue);
      expect(s.logoUrl, 'https://service.acme.example/logo.png');
      expect(s.publicUrl, 'https://service.acme.example');
      expect(s.customerSignup, isTrue);
      expect(s.poweredBy, isTrue);
      expect(s.contact!['email'], 'office@acme.example');
      expect(s.verifiedAt, DateTime.utc(2026, 12, 11));
    });

    test('the server host must be in the certificate domains (a copy on another domain is refused)', () async {
      final e = await withApi(() => failure(connector.connect('https://pirate.example')));
      expect(e.problem, ConnectProblem.wrongServer);
    });

    test('a tampered certificate is refused', () async {
      for (final name in ['tamperedPayload', 'tamperedSignature', 'otherKeySigned', 'wrongTyp', 'unknownKid', 'nonCanonicalSig']) {
        answer = (_) => json(200, instance(cert: kCertFixtures[name]));
        final e = await withApi(() => failure(connector.connect('https://service.acme.example')));
        expect(e.problem, ConnectProblem.badCertificate, reason: name);
      }
    });

    test('a server without a certificate (no license yet) cannot be connected', () async {
      answer = (_) => json(200, instance(extra: {'instanceCert': null}));
      expect((await withApi(() => failure(connector.connect('https://service.acme.example')))).problem, ConnectProblem.noCertificate);
    });

    test('the response edition must agree with the signed edition', () async {
      answer = (_) => json(200, instance(extra: {'edition': 'saas'}));
      expect((await withApi(() => failure(connector.connect('https://service.acme.example')))).problem, ConnectProblem.badCertificate);
    });

    test('a server that has not finished setup is not connected', () async {
      answer = (_) => json(200, instance(extra: {'setupComplete': false}));
      expect((await withApi(() => failure(connector.connect('https://service.acme.example')))).problem, ConnectProblem.notSetUp);
    });

    test('http is refused before any request is made', () async {
      final e = await withApi(() => failure(connector.connect('http://service.acme.example')));
      expect(e.problem, ConnectProblem.notHttps);
      expect(requested, isEmpty);
    });

    test('an invalid TLS certificate stops with a clear message', () async {
      final tls = ServerConnector(verifier: FixtureEd25519Verifier(), keys: keys);
      final e = await http.runWithClient(() => failure(tls.connect('https://service.acme.example')), () => MockClient((_) async => throw const HandshakeException('CERTIFICATE_VERIFY_FAILED')));
      expect(e.problem, ConnectProblem.tls);
      expect(e.message, contains('TLS'));
    });

    test('no network, timeouts, HTML pages, 404 and 429 each get their own message', () async {
      Future<ConnectProblem> run(Future<http.Response> Function(http.Request) h) => http.runWithClient(
        () async => (await failure(connector.connect('https://service.acme.example'))).problem,
        () => MockClient(h),
      );
      expect(await run((_) async => throw const SocketException('Failed host lookup')), ConnectProblem.unreachable);
      expect(await run((_) async => throw TimeoutException('slow')), ConnectProblem.unreachable);
      expect(await run((_) async => http.Response('<html>hi</html>', 200)), ConnectProblem.notSmartCare);
      expect(await run((_) async => http.Response('nope', 404)), ConnectProblem.notSmartCare);
      expect(await run((_) async => json(429, {'error': 'slow down'})), ConnectProblem.rateLimited);
      expect(await run((_) async => http.Response('', 503)), ConnectProblem.unreachable);
    });

    test('a logo or public URL that is not https on a licensed host is not trusted', () async {
      answer = (_) => json(200, instance(extra: {'logoUrl': 'http://service.acme.example/logo.png', 'publicUrl': 'https://evil.example'}));
      final s = await withApi(() => connector.connect('https://service.acme.example'));
      expect(s.logoUrl, isNull);
      expect(s.publicUrl, 'https://service.acme.example', reason: 'falls back to the connected origin');
      answer = (_) => json(200, instance(extra: {'logoUrl': '/branding/logo.png'}));
      expect((await withApi(() => connector.connect('https://service.acme.example'))).logoUrl, 'https://service.acme.example/branding/logo.png');
    });

    test('a logo is loaded only from the connected origin or a host in the certificate (L14)', () async {
      for (final logo in ['https://tracker.thirdparty.example/pixel.png', 'https://files.acme.example/logo.png']) {
        answer = (_) => json(200, instance(extra: {'logoUrl': logo}));
        final s = await withApi(() => connector.connect('https://service.acme.example'));
        expect(s.logoUrl, isNull, reason: logo);
      }
      answer = (_) => json(200, instance(extra: {'logoUrl': 'https://service.acme.example/logo.png'}));
      expect((await withApi(() => connector.connect('https://service.acme.example'))).logoUrl, 'https://service.acme.example/logo.png');
      answer = (_) => json(200, instance(cert: kCertFixtures['multiDomain'], extra: {'logoUrl': 'https://a.acme.example/logo.png'}));
      expect((await withApi(() => connector.connect('https://service.acme.example'))).logoUrl, 'https://a.acme.example/logo.png');
    });

    test('whiteLabel from the certificate hides "powered by"', () async {
      answer = (_) => json(200, instance(cert: kCertFixtures['whiteLabel']));
      final s = await withApi(() => connector.connect('https://service.acme.example'));
      expect(s.whiteLabel, isTrue);
      expect(s.poweredBy, isFalse);
    });

    test('with the production placeholder keys (empty) and the real default verifier nothing connects', () async {
      final prod = ServerConnector();
      final e = await withApi(() => failure(prod.connect('https://service.acme.example')));
      expect(e.problem, ConnectProblem.badCertificate);
    });
  });

  group('remembering the server', () {
    test('stores and loads a connected server', () async {
      final s = await withApi(() => connector.connect('https://service.acme.example'));
      await ServerStore.save(s);
      final back = (await ServerStore.load())!;
      expect(back.serverUrl, s.serverUrl);
      expect(back.certJws, s.certJws);
      expect(back.contact, s.contact);
      expect(back.verifiedAt, s.verifiedAt);
      await ServerStore.clear();
      expect(await ServerStore.load(), isNull);
      expect(await ServerStore.exists(), isFalse);
    });

    test('reverify works offline from the stored certificate', () async {
      final s = await withApi(() => connector.connect('https://service.acme.example'));
      requested.clear();
      final again = await connector.reverify(s);
      expect(again, isNotNull);
      expect(again!.firmName, 'Acme Electronics');
      expect(again.verifiedAt, s.verifiedAt, reason: 'the original verification time is kept');
      expect(requested, isEmpty);
    });

    test('reverify refuses a record whose certificate no longer verifies or no longer matches', () async {
      final s = await withApi(() => connector.connect('https://service.acme.example'));
      // A build that no longer trusts the key.
      expect(await ServerConnector(verifier: FixtureEd25519Verifier(), keys: const {}).reverify(s), isNull);
      // The record points at another host than the certificate covers.
      final moved = ConnectedServer.fromJson({...s.toJson(), 'serverUrl': 'https://pirate.example'})!;
      expect(await connector.reverify(moved), isNull);
      // A changed certificate in storage.
      final forged = ConnectedServer.fromJson({...s.toJson(), 'certJws': kCertFixtures['tamperedPayload']})!;
      expect(await connector.reverify(forged), isNull);
      // A record that was not stored as https.
      final plain = ConnectedServer.fromJson({...s.toJson(), 'serverUrl': 'http://service.acme.example'})!;
      expect(await connector.reverify(plain), isNull);
    });

    test('refresh never downgrades to an older certificate or another license', () async {
      final seq2 = await withApi(() => connector.connect('https://service.acme.example'));
      answer = (_) => json(200, instance(cert: kCertFixtures['validSeq1']));
      expect((await withApi(() => connector.refresh(seq2))).seq, 2);
    });

    test('refresh on a live answer that no longer fits throws ServerChangedException (L16)', () async {
      final stored = await withApi(() => connector.connect('https://service.acme.example'));
      // Another license (lid) on the same host.
      answer = (_) => json(200, instance(cert: kCertFixtures['otherLid']));
      await expectLater(withApi(() => connector.refresh(stored)), throwsA(isA<ServerChangedException>()));
      // A certificate whose hosts exclude this origin.
      final moved = ConnectedServer.fromJson({...stored.toJson(), 'serverUrl': 'https://a.acme.example'})!;
      answer = (_) => json(200, instance(cert: kCertFixtures['valid']));
      await expectLater(withApi(() => connector.refresh(moved)), throwsA(isA<ServerChangedException>()));
      // A bad certificate (changed); no certificate at all is a license problem, not a change (N5).
      answer = (_) => json(200, instance(cert: kCertFixtures['tamperedPayload']));
      await expectLater(withApi(() => connector.refresh(stored)), throwsA(isA<ServerChangedException>()));
      answer = (_) => json(200, instance(extra: {'instanceCert': null}));
      await expectLater(withApi(() => connector.refresh(stored)), throwsA(isA<ServerLicenseProblemException>()));
    });

    test('refresh on a network failure is an ordinary error, not "changed" (offline grace)', () async {
      final stored = await withApi(() => connector.connect('https://service.acme.example'));
      final e = await http.runWithClient(() => failure(connector.refresh(stored)), () => MockClient((_) async => throw const SocketException('offline')));
      expect(e, isNot(isA<ServerChangedException>()));
      answer = (_) => http.Response('', 503);
      expect(await withApi(() => failure(connector.refresh(stored))), isNot(isA<ServerChangedException>()));
    });

    test('a damaged stored record reads as nothing', () async {
      SharedPreferences.setMockInitialValues({'connected_server_v1': '{not json'});
      expect(await ServerStore.load(), isNull);
      expect(await ServerStore.exists(), isTrue);
    });
  });
}
