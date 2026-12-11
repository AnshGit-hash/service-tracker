import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';

/// Public keys the app trusts to verify an instance certificate
/// (docs/ARCHITECTURE.md P2.10.2). `kid -> SPKI PEM`, mirroring
/// `lib/license/trusted-keys.ts`. Only PUBLIC keys live here.
///
/// PLACEHOLDER: intentionally empty until the Founder runs the key ceremony
/// (PLAN T-186). Two slots (current + next) let the key be rotated. Add entries like:
///   'sc-lic-2026-1': '-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n',
/// Until then no company server can be verified in a release build, which is the
/// safe default. The SaaS default (https://smarttcare.com) needs no certificate.
///
/// No test key material lives in `lib/`: tests register theirs with
/// [registerTestPublicKey], which refuses to run outside `flutter test`.
const Map<String, String> kProductionPublicKeys = <String, String>{};

final Map<String, String> _testKeys = <String, String>{};

void _assertTestEnv() {
  // `FLUTTER_TEST` is set by the flutter test runner only; a release build is refused outright as well.
  if (kReleaseMode || !Platform.environment.containsKey('FLUTTER_TEST')) {
    throw StateError('Test public keys can only be registered by flutter test.');
  }
}

/// Test setup only: trust a test public key. Throws outside `flutter test`.
@visibleForTesting
void registerTestPublicKey(String kid, String pem) {
  _assertTestEnv();
  _testKeys[kid] = pem;
}

/// Test teardown only: forget every registered test key.
@visibleForTesting
void clearTestPublicKeys() {
  _assertTestEnv();
  _testKeys.clear();
}

/// The trusted `kid -> SPKI PEM` map right now: the production keys, plus any test keys under `flutter test`.
Map<String, String> trustedPublicKeys() => <String, String>{...kProductionPublicKeys, ..._testKeys};
