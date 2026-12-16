import 'dart:typed_data';

import 'package:smart_care_flutter/core/instance_cert.dart';

/// The REAL Ed25519 verifier (the `cryptography` package), counting calls so tests can show a
/// check was refused before any signature work. Tokens in `instance_cert_fixtures.dart` were
/// signed by Node's crypto with the repo's test keys.
class FixtureEd25519Verifier implements Ed25519Verifier {
  final _real = const CryptographyEd25519Verifier();
  int calls = 0;

  @override
  Future<bool> verify({required Uint8List message, required Uint8List signature, required Uint8List publicKey}) {
    calls++;
    return _real.verify(message: message, signature: signature, publicKey: publicKey);
  }
}
