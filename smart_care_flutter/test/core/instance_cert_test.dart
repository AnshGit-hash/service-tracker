import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/instance_cert.dart';
import 'package:smart_care_flutter/core/trusted_keys.dart';

import '../support/fake_ed25519.dart';
import '../support/instance_cert_fixtures.dart';

void main() {
  final keys = {kTestKid: kTestPublicKeyPem};
  late FixtureEd25519Verifier verifier;
  setUp(() => verifier = FixtureEd25519Verifier());

  Future<CertVerification> check(String name, {Map<String, String>? withKeys}) =>
      verifyInstanceCertToken(kCertFixtures[name]!, verifier: verifier, keys: withKeys ?? keys);

  group('verifyInstanceCertToken', () {
    test('accepts a genuine single-firm certificate and reads its payload', () async {
      final r = await check('valid');
      expect(r.ok, isTrue);
      expect(r.kid, kTestKid);
      expect(r.cert!.lid, 'LIC-2026-0007');
      expect(r.cert!.seq, 2);
      expect(r.cert!.isSingleFirm, isTrue);
      expect(r.cert!.firmName, 'Acme Electronics');
      expect(r.cert!.domains, ['service.acme.example']);
      expect(r.cert!.whiteLabel, isFalse);
    });

    test('accepts the SaaS certificate', () async {
      final r = await check('saas');
      expect(r.cert!.edition, 'saas');
      expect(r.cert!.coversHost('smarttcare.com'), isTrue);
    });

    test('the host must be listed exactly in domains', () async {
      final cert = (await check('multiDomain')).cert!;
      expect(cert.coversHost('service.acme.example'), isTrue);
      expect(cert.coversHost('SERVICE.ACME.EXAMPLE'), isTrue);
      expect(cert.coversHost('evil.example'), isFalse);
      expect(cert.coversHost('acme.example'), isFalse, reason: 'no parent-domain or wildcard matching');
      expect(cert.coversHost('x.service.acme.example'), isFalse);
    });

    test('a changed payload is a bad signature', () async {
      final r = await check('tamperedPayload');
      expect(r.failure, CertFailure.badSignature);
    });

    test('a changed signature is a bad signature', () async {
      expect((await check('tamperedSignature')).failure, CertFailure.badSignature);
    });

    test('every single-byte change to the signature is rejected', () async {
      final parts = kCertFixtures['valid']!.split('.');
      final sig = base64Url.decode(base64Url.normalize(parts[2]));
      for (final i in [0, 17, 31, 32, 63]) {
        final bad = [...sig]..[i] ^= 1;
        final token = '${parts[0]}.${parts[1]}.${base64Url.encode(bad).replaceAll('=', '')}';
        final r = await verifyInstanceCertToken(token, verifier: verifier, keys: keys);
        expect(r.failure, CertFailure.badSignature, reason: 'byte $i');
      }
    });

    test('the genuine token under a different (wrong) public key is rejected', () async {
      final r = await check('valid', withKeys: {kTestKid: kOtherPublicKeyPem});
      expect(r.failure, CertFailure.badSignature);
    });

    test('a token signed by another key is a bad signature', () async {
      expect((await check('otherKeySigned')).failure, CertFailure.badSignature);
    });

    test('a non-canonical base64url signature is refused before any signature check', () async {
      final r = await check('nonCanonicalSig');
      expect(r.failure, CertFailure.malformed);
      expect(verifier.calls, 0);
    });

    test('an untrusted kid is an unknown key, and the signature is never checked', () async {
      final r = await check('unknownKid');
      expect(r.failure, CertFailure.unknownKey);
      expect(verifier.calls, 0);
    });

    test('with no trusted keys (the production placeholder) nothing verifies', () async {
      final r = await check('valid', withKeys: const {});
      expect(r.failure, CertFailure.unknownKey);
    });

    test('a license token is not an instance certificate (typ)', () async {
      final r = await check('wrongTyp');
      expect(r.failure, CertFailure.malformed);
      expect(r.detail, contains('type'));
      expect(verifier.calls, 0);
    });

    test('alg other than EdDSA is refused', () async {
      expect((await check('algNone')).failure, CertFailure.malformed);
    });

    test('an extra header field is refused', () async {
      expect((await check('extraHeader')).failure, CertFailure.malformed);
    });

    test('a payload with an unknown field is refused even with a valid signature', () async {
      expect((await check('extraPayloadField')).failure, CertFailure.malformed);
    });

    test('a payload with an upper-case domain is refused', () async {
      expect((await check('badPayloadDomain')).failure, CertFailure.malformed);
    });

    test('garbage and oversized tokens are malformed', () async {
      for (final t in ['', 'abc', 'a.b', 'a.b.c.d', '${'a' * 20000}.b.c', 'a b.c.d']) {
        final r = await verifyInstanceCertToken(t, verifier: verifier, keys: keys);
        expect(r.failure, CertFailure.malformed, reason: t.length > 20 ? 'oversized' : t);
      }
    });

    test('the default verifier is the real one', () async {
      final r = await verifyInstanceCertToken(kCertFixtures['valid']!, keys: keys);
      expect(r.ok, isTrue);
    });

    test('the unavailable verifier rejects everything', () async {
      final r = await verifyInstanceCertToken(kCertFixtures['valid']!, verifier: const UnavailableEd25519Verifier(), keys: keys);
      expect(r.failure, CertFailure.badSignature);
    });

    test('a verifier that throws counts as a bad signature', () async {
      final r = await verifyInstanceCertToken(kCertFixtures['valid']!, verifier: _Throwing(), keys: keys);
      expect(r.failure, CertFailure.badSignature);
    });
  });

  group('keys', () {
    test('the production key list is empty until the key ceremony (T-186)', () {
      expect(kProductionPublicKeys, isEmpty);
      expect(trustedPublicKeys(), isEmpty);
    });

    test('a test key can be registered only under flutter test, and is cleared again', () {
      registerTestPublicKey(kTestKid, kTestPublicKeyPem);
      expect(trustedPublicKeys().keys, [kTestKid]);
      clearTestPublicKeys();
      expect(trustedPublicKeys(), isEmpty);
    });

    test('an SPKI PEM yields the raw 32-byte Ed25519 key', () {
      final raw = ed25519KeyFromPem(kTestPublicKeyPem)!;
      expect(raw.length, 32);
      expect(raw.first, 0xd4); // base64 "1FftK..." after the 12-byte SPKI prefix
      expect(ed25519KeyFromPem('-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----'), isNull);
      expect(ed25519KeyFromPem('not a key'), isNull);
    });

    test('no test key or kid is reachable from lib/ (it would ship in a release build)', () {
      final body = kTestPublicKeyPem.split('\n').where((l) => l.isNotEmpty && !l.startsWith('-----')).join();
      final hits = <String>[];
      for (final f in Directory('lib').listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart'))) {
        final text = f.readAsStringSync();
        if (text.contains(body) || text.contains(kTestKid) || text.contains('test-private')) hits.add(f.path);
      }
      expect(hits, isEmpty);
    });

    test('segments decode strictly', () {
      final ok = base64Url.encode(utf8.encode('hello')).replaceAll('=', '');
      expect(decodeSegment(ok), isNotNull);
      expect(decodeSegment('aGVsbG9'.replaceRange(6, 7, 'P')), isNull, reason: 'changed unused trailing bits');
      expect(decodeSegment('a'), isNull);
    });
  });
}

class _Throwing implements Ed25519Verifier {
  @override
  Future<bool> verify({required dynamic message, required dynamic signature, required dynamic publicKey}) async => throw StateError('boom');
}
