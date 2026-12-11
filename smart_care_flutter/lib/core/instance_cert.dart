import 'dart:convert';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart' as crypto;

import 'trusted_keys.dart';

/// Instance-certificate verification, mirroring `lib/license/format.ts`,
/// `verify-token.ts` and `instance-cert.ts` (docs/ARCHITECTURE.md P2.10.1).
///
/// A certificate is a compact JWS (`header.payload.signature`, base64url)
/// signed with Ed25519. Order of checks, as on the server: structure and
/// canonical base64url, header (exactly `alg`, `kid`, `typ`; `alg` EdDSA; `typ`
/// `smartcare-instance+jws`), trusted `kid`, signature, and only then the
/// payload is parsed and validated (strictly: no unknown or missing field).

/// The only token type this app accepts.
const String kInstanceCertTyp = 'smartcare-instance+jws';

/// Upper bound for one token (the server uses the same).
const int kMaxTokenLength = 16384;

/// Verifies one Ed25519 signature. The curve maths is behind this interface so
/// the rest of the verification (parsing, header, `typ`, key lookup, host check)
/// is plain Dart that is tested directly.
///
abstract interface class Ed25519Verifier {
  Future<bool> verify({required Uint8List message, required Uint8List signature, required Uint8List publicKey});
}

/// The production verifier: Ed25519 from the `cryptography` package (pure Dart).
class CryptographyEd25519Verifier implements Ed25519Verifier {
  const CryptographyEd25519Verifier();
  @override
  Future<bool> verify({required Uint8List message, required Uint8List signature, required Uint8List publicKey}) {
    return crypto.Ed25519().verify(
      message,
      signature: crypto.Signature(signature, publicKey: crypto.SimplePublicKey(publicKey, type: crypto.KeyPairType.ed25519)),
    );
  }
}

/// Rejects every signature. Only for tests that need a verifier that never accepts.
class UnavailableEd25519Verifier implements Ed25519Verifier {
  const UnavailableEd25519Verifier();
  @override
  Future<bool> verify({required Uint8List message, required Uint8List signature, required Uint8List publicKey}) async => false;
}

/// Why a certificate was refused.
enum CertFailure {
  /// Not a certificate of this kind: bad structure, wrong `typ`/`alg`, extra header field, bad payload.
  malformed,

  /// The `kid` is not one of the keys embedded in this app.
  unknownKey,

  /// The signature does not match (changed token, or signed by another key).
  badSignature,
}

/// The public, signed subset of a license (`instance-cert.ts`).
class InstanceCert {
  const InstanceCert({
    required this.lid,
    required this.seq,
    required this.edition,
    required this.domains,
    required this.firmName,
    required this.whiteLabel,
    required this.issuedAt,
  });

  final String lid;
  final int seq;
  final String edition; // 'saas' | 'single-firm'
  final List<String> domains;
  final String firmName;
  final bool whiteLabel;
  final String issuedAt;

  bool get isSingleFirm => edition == 'single-firm';

  /// Exact match on the lower-case host name (no wildcards, as on the server).
  bool coversHost(String host) => domains.contains(host.toLowerCase());
}

/// The outcome of [verifyInstanceCertToken]: [cert] is set only when everything passed.
class CertVerification {
  const CertVerification.ok(InstanceCert this.cert, String this.kid) : failure = null, detail = null;
  const CertVerification.fail(CertFailure this.failure, [this.detail]) : cert = null, kid = null;
  final InstanceCert? cert;
  final String? kid;
  final CertFailure? failure;
  final String? detail;
  bool get ok => cert != null;
}

final RegExp _compactJws = RegExp(r'^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
final RegExp _lid = RegExp(r'^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$');
final RegExp _host = RegExp(r'^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$');
final RegExp _date = RegExp(r'^\d{4}-\d{2}-\d{2}$');

/// Decodes one base64url segment strictly: it must re-encode to itself, so a token with a
/// changed trailing character (unused bits) is refused rather than silently accepted.
Uint8List? decodeSegment(String segment) {
  try {
    final bytes = base64Url.decode(base64Url.normalize(segment));
    final again = base64Url.encode(bytes).replaceAll('=', '');
    return again == segment ? Uint8List.fromList(bytes) : null;
  } on FormatException {
    return null;
  }
}

/// The 32-byte Ed25519 key inside an SPKI PEM (`302a300506032b6570032100` + key), or null.
Uint8List? ed25519KeyFromPem(String pem) {
  final body = pem.replaceAll(RegExp(r'-----(BEGIN|END) PUBLIC KEY-----'), '').replaceAll(RegExp(r'\s+'), '');
  Uint8List der;
  try {
    der = Uint8List.fromList(base64.decode(body));
  } on FormatException {
    return null;
  }
  const prefix = <int>[0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];
  if (der.length != prefix.length + 32) return null;
  for (var i = 0; i < prefix.length; i++) {
    if (der[i] != prefix[i]) return null;
  }
  return Uint8List.sublistView(der, prefix.length);
}

/// Verifies an instance-certificate token. [keys] defaults to [trustedPublicKeys].
Future<CertVerification> verifyInstanceCertToken(
  String token, {
  Ed25519Verifier verifier = const CryptographyEd25519Verifier(),
  Map<String, String>? keys,
}) async {
  if (token.length > kMaxTokenLength || !_compactJws.hasMatch(token)) {
    return const CertVerification.fail(CertFailure.malformed, 'not a compact JWS');
  }
  final parts = token.split('.');
  final headerBytes = decodeSegment(parts[0]);
  final payloadBytes = decodeSegment(parts[1]);
  final signature = decodeSegment(parts[2]);
  if (headerBytes == null || payloadBytes == null || signature == null || signature.length != 64) {
    return const CertVerification.fail(CertFailure.malformed, 'bad encoding');
  }

  Object? header;
  try {
    header = jsonDecode(utf8.decode(headerBytes));
  } on FormatException {
    return const CertVerification.fail(CertFailure.malformed, 'bad header');
  }
  if (header is! Map) return const CertVerification.fail(CertFailure.malformed, 'bad header');
  if (header.keys.any((k) => k != 'alg' && k != 'kid' && k != 'typ')) {
    return const CertVerification.fail(CertFailure.malformed, 'unexpected header field');
  }
  if (header['alg'] != 'EdDSA') return const CertVerification.fail(CertFailure.malformed, 'alg must be EdDSA');
  if (header['typ'] != kInstanceCertTyp) return const CertVerification.fail(CertFailure.malformed, 'wrong token type');
  final kid = header['kid'];
  if (kid is! String || kid.isEmpty || kid.length > 64) return const CertVerification.fail(CertFailure.malformed, 'bad kid');

  final pem = (keys ?? trustedPublicKeys())[kid];
  if (pem == null) return const CertVerification.fail(CertFailure.unknownKey, 'kid is not trusted by this app');
  final publicKey = ed25519KeyFromPem(pem);
  if (publicKey == null) return const CertVerification.fail(CertFailure.unknownKey, 'trusted key could not be loaded');

  final signingInput = Uint8List.fromList(ascii.encode('${parts[0]}.${parts[1]}'));
  bool valid;
  try {
    valid = await verifier.verify(message: signingInput, signature: signature, publicKey: publicKey);
  } catch (_) {
    valid = false;
  }
  if (!valid) return const CertVerification.fail(CertFailure.badSignature);

  // Only now is the payload interpreted.
  Object? json;
  try {
    json = jsonDecode(utf8.decode(payloadBytes));
  } on FormatException {
    return const CertVerification.fail(CertFailure.malformed, 'payload is not JSON');
  }
  final cert = _parsePayload(json);
  if (cert == null) return const CertVerification.fail(CertFailure.malformed, 'payload does not match the certificate schema');
  return CertVerification.ok(cert, kid);
}

/// Strict, like the server's zod `.strict()` schema: every field present, no extra field.
InstanceCert? _parsePayload(Object? json) {
  if (json is! Map) return null;
  const fields = {'v', 'lid', 'seq', 'edition', 'domains', 'firmName', 'whiteLabel', 'issuedAt'};
  if (json.length != fields.length || !json.keys.every(fields.contains)) return null;
  final v = json['v'], lid = json['lid'], seq = json['seq'], edition = json['edition'];
  final domains = json['domains'], firmName = json['firmName'], whiteLabel = json['whiteLabel'], issuedAt = json['issuedAt'];
  if (v is! int || v != 1) return null;
  if (lid is! String || !_lid.hasMatch(lid)) return null;
  if (seq is! int || seq < 1) return null;
  if (edition != 'saas' && edition != 'single-firm') return null;
  if (domains is! List || domains.isEmpty || domains.length > 20) return null;
  final hosts = <String>[];
  for (final d in domains) {
    if (d is! String || d.length > 253 || !_host.hasMatch(d)) return null;
    hosts.add(d);
  }
  if (hosts.toSet().length != hosts.length) return null;
  if (firmName is! String || firmName.isEmpty || firmName.length > 200) return null;
  if (whiteLabel is! bool) return null;
  if (issuedAt is! String || !_isRealDate(issuedAt)) return null;
  return InstanceCert(
    lid: lid,
    seq: seq,
    edition: edition as String,
    domains: List.unmodifiable(hosts),
    firmName: firmName,
    whiteLabel: whiteLabel,
    issuedAt: issuedAt,
  );
}

bool _isRealDate(String s) {
  if (!_date.hasMatch(s)) return false;
  final y = int.parse(s.substring(0, 4)), m = int.parse(s.substring(5, 7)), d = int.parse(s.substring(8, 10));
  final dt = DateTime.utc(y, m, d);
  return dt.year == y && dt.month == m && dt.day == d;
}
