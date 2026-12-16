import 'dart:async';
import 'dart:convert';
import 'dart:io' show HandshakeException, SocketException, TlsException;

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';
import 'instance_cert.dart';

/// "Connect to your company" (docs/ARCHITECTURE.md P2.12, PRD US-020).
///
/// Three routes end in the same place, a server origin: the text of the QR code
/// ([parseConnectQr]), a company code looked up on SaaS ([ServerConnector.resolveCode]),
/// or a web address typed by hand ([normalizeServerInput]). The origin is then
/// verified ([ServerConnector.connect]) before any firm-branded sign-in is shown.

/// Why connecting stopped. The message is always safe to show to the user.
enum ConnectProblem {
  invalidAddress,
  notHttps,
  tls,
  unreachable,
  notSmartCare,
  noCertificate,
  badCertificate,
  wrongServer,
  notSetUp,
  unknownCode,
  rateLimited,
}

/// Problems that, on a live answer, mean the server is no longer the one that was connected
/// (as opposed to being offline).
/// An invalid or tampered certificate counts as changed: a real firm server never sends one (a
/// lockout sends none at all), so it means another or tampered server, and the safe answer is to refuse.
bool isServerChangedProblem(ConnectProblem p) => p == ConnectProblem.wrongServer || p == ConnectProblem.badCertificate;

/// A live answer with no certificate: the server's license is in a problem state (lockout, file
/// being replaced). This is NOT "server changed": the session and cached certificate stay.
class ServerLicenseProblemException extends ServerConnectException {
  const ServerLicenseProblemException() : super(ConnectProblem.noCertificate, "This company's server has a license problem. Contact your administrator.");
}

/// A connected server answered with a certificate that is not the company's (a different `lid`,
/// a host list that excludes this origin, or a certificate that does not verify).
class ServerChangedException extends ServerConnectException {
  const ServerChangedException(ConnectProblem problem) : super(problem, "This company's server has changed. Reconnect to continue.");
}

class ServerConnectException implements Exception {
  const ServerConnectException(this.problem, this.message);
  final ConnectProblem problem;
  final String message;
  @override
  String toString() => message;
}

final RegExp _hostPattern = RegExp(r'^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$');

/// Turns what a person typed (or a QR carried) into `https://host[:port]`, or throws.
/// A bare host gets `https://`; `http://` is refused; user info, path and query are dropped.
String normalizeServerInput(String raw) {
  var text = raw.trim();
  if (text.isEmpty) throw const ServerConnectException(ConnectProblem.invalidAddress, 'Enter the web address of your company server.');
  if (!text.contains('://')) text = 'https://$text';
  final uri = Uri.tryParse(text);
  if (uri == null || uri.host.isEmpty) {
    throw const ServerConnectException(ConnectProblem.invalidAddress, 'That does not look like a web address.');
  }
  if (!uri.isScheme('https')) {
    throw const ServerConnectException(ConnectProblem.notHttps, 'Only secure (https) company servers can be connected.');
  }
  if (uri.userInfo.isNotEmpty) throw const ServerConnectException(ConnectProblem.invalidAddress, 'That does not look like a web address.');
  final host = uri.host.toLowerCase();
  // A name with a dot whose last label has a letter: no IP addresses, no bare names.
  if (!_hostPattern.hasMatch(host) || !host.contains('.') || RegExp(r'^\d+$').hasMatch(host.split('.').last)) {
    throw const ServerConnectException(ConnectProblem.invalidAddress, 'That does not look like a web address.');
  }
  return uri.hasPort && uri.port != 443 ? 'https://$host:${uri.port}' : 'https://$host';
}

/// True when [origin] is the built-in SaaS server (which needs no certificate).
bool isDefaultOrigin(String origin) => ApiClient.normalizeOrigin(origin) == ApiClient.normalizeOrigin(ApiClient.defaultBaseUrl());

/// Reads the text of a company QR code (`/api/firm-admin/connect-qr`):
/// `https://<firm-domain>/connect?s=<server-origin>&c=<code>`. A bare web address is accepted too.
/// Nothing in it is trusted: the origin still has to pass certificate verification.
({String origin, String? code}) parseConnectQr(String text) {
  final t = text.trim();
  final uri = Uri.tryParse(t);
  if (uri == null || !uri.isScheme('https') || uri.host.isEmpty) {
    throw const ServerConnectException(ConnectProblem.invalidAddress, 'This is not a SmartCare company code.');
  }
  final s = uri.queryParameters['s'];
  final code = uri.queryParameters['c'];
  if (s != null && s.isNotEmpty) return (origin: normalizeServerInput(s), code: code);
  if (uri.path == '/connect') throw const ServerConnectException(ConnectProblem.invalidAddress, 'This is not a SmartCare company code.');
  return (origin: normalizeServerInput(t), code: code);
}

/// A server that passed verification, as remembered between launches.
class ConnectedServer {
  const ConnectedServer({
    required this.serverUrl,
    required this.lid,
    required this.seq,
    required this.edition,
    required this.firmName,
    required this.certJws,
    required this.verifiedAt,
    required this.publicUrl,
    this.logoUrl,
    this.customerSignup = true,
    this.poweredBy = false,
    this.whiteLabel = false,
    this.contact,
  });

  /// `https://host[:port]`, no trailing slash.
  final String serverUrl;
  final String lid;
  final int seq;
  final String edition;

  /// From the signed certificate, so it cannot be changed by the server's own response.
  final String firmName;
  final String certJws;
  final DateTime verifiedAt;

  /// The public site of this server (track links). Always https on a licensed host.
  final String publicUrl;
  final String? logoUrl;
  final bool customerSignup;
  final bool poweredBy;
  final bool whiteLabel;
  final Map<String, String>? contact;

  bool get isSingleFirm => edition == 'single-firm';
  String get host => Uri.parse(serverUrl).host;

  Map<String, dynamic> toJson() => {
    'serverUrl': serverUrl,
    'lid': lid,
    'seq': seq,
    'edition': edition,
    'firmName': firmName,
    'certJws': certJws,
    'verifiedAt': verifiedAt.toUtc().toIso8601String(),
    'publicUrl': publicUrl,
    'logoUrl': logoUrl,
    'customerSignup': customerSignup,
    'poweredBy': poweredBy,
    'whiteLabel': whiteLabel,
    if (contact != null) 'contact': contact,
  };

  static ConnectedServer? fromJson(Object? raw) {
    if (raw is! Map) return null;
    try {
      final contact = raw['contact'];
      return ConnectedServer(
        serverUrl: raw['serverUrl'] as String,
        lid: raw['lid'] as String,
        seq: raw['seq'] as int,
        edition: raw['edition'] as String,
        firmName: raw['firmName'] as String,
        certJws: raw['certJws'] as String,
        verifiedAt: DateTime.parse(raw['verifiedAt'] as String),
        publicUrl: raw['publicUrl'] as String,
        logoUrl: raw['logoUrl'] as String?,
        customerSignup: raw['customerSignup'] != false,
        poweredBy: raw['poweredBy'] == true,
        whiteLabel: raw['whiteLabel'] == true,
        contact: contact is Map ? {for (final e in contact.entries) '${e.key}': '${e.value}'} : null,
      );
    } catch (_) {
      return null;
    }
  }
}

/// Remembers the connected server in plain preferences: it holds no secret (the certificate is public).
class ServerStore {
  static const _key = 'connected_server_v1';

  static Future<ConnectedServer?> load() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    if (raw == null) return null;
    try {
      return ConnectedServer.fromJson(jsonDecode(raw));
    } catch (_) {
      return null;
    }
  }

  /// True when a record exists even if it cannot be read (used to refuse reusing a token with the wrong server).
  static Future<bool> exists() async => (await SharedPreferences.getInstance()).containsKey(_key);

  static const _changedKey = 'connected_server_changed_v1';
  static const _lastLidKey = 'last_connected_lid_v1';

  static Future<void> save(ConnectedServer s) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, jsonEncode(s.toJson()));
    await prefs.setString(_lastLidKey, s.lid);
  }

  /// Forgets the server and its "changed" flag. The last connected `lid` is kept (see [lastLid]).
  static Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
    await prefs.remove(_changedKey);
  }

  /// The `lid` of the company most recently connected, even after its record was dropped. Used to
  /// wipe a stored offline queue before another company is connected.
  static Future<String?> lastLid() async => (await SharedPreferences.getInstance()).getString(_lastLidKey);

  static Future<void> forgetLastLid() async => (await SharedPreferences.getInstance()).remove(_lastLidKey);

  /// "This company's server has changed" survives a restart until the user reconnects.
  static Future<void> markChanged() async => (await SharedPreferences.getInstance()).setString(_changedKey, DateTime.now().toUtc().toIso8601String());
  static Future<bool> isChanged() async => (await SharedPreferences.getInstance()).containsKey(_changedKey);
}

/// Resolves and verifies company servers. All network access goes through [ApiClient].
class ServerConnector {
  ServerConnector({Ed25519Verifier? verifier, Map<String, String>? keys, DateTime Function()? now, ApiClient Function(String origin)? probe})
    : _verifier = verifier ?? const CryptographyEd25519Verifier(),
      _keys = keys,
      _now = now ?? DateTime.now,
      _probe = probe ?? ((origin) => ApiClient.forProbe(origin));

  final Ed25519Verifier _verifier;
  final Map<String, String>? _keys;
  final DateTime Function() _now;
  final ApiClient Function(String origin) _probe;

  static const _timeout = Duration(seconds: 15);

  /// Company code -> server origin, from the directory on SaaS (never the debug override).
  Future<String> resolveCode(String raw) async {
    final code = raw.trim().toUpperCase().replaceAll(RegExp(r'[\s-]'), '');
    if (!RegExp(r'^[A-Z0-9]{4,16}$').hasMatch(code)) {
      throw const ServerConnectException(ConnectProblem.unknownCode, 'Enter the company code exactly as your administrator gave it.');
    }
    final Object? data;
    try {
      data = (await _probe(ApiClient.defaultBaseUrl()).request('GET', '/api/directory/${pathSeg(code)}', timeout: _timeout)).data;
    } on ApiException catch (e) {
      if (e.statusCode == 404) throw const ServerConnectException(ConnectProblem.unknownCode, 'No company was found for that code. Check it and try again.');
      throw _fromApi(e);
    } catch (e) {
      throw _fromTransport(e);
    }
    final url = data is Map ? data['serverUrl'] : null;
    if (url is! String) throw const ServerConnectException(ConnectProblem.notSmartCare, 'The company directory sent an unexpected reply. Try again later.');
    return normalizeServerInput(url);
  }

  /// Fetches `/api/instance` from [origin] and verifies the certificate: https, Ed25519
  /// signature, `typ`, trusted `kid`, and the server's host in `domains`. Throws
  /// [ServerConnectException] with a plain message for anything else.
  Future<ConnectedServer> connect(String origin) async {
    final normalized = normalizeServerInput(origin);
    final host = Uri.parse(normalized).host;
    final Object? data;
    try {
      data = (await _probe(normalized).request('GET', '/api/instance', timeout: _timeout)).data;
    } on ApiException catch (e) {
      throw _fromApi(e);
    } catch (e) {
      throw _fromTransport(e);
    }
    if (data is! Map) throw const ServerConnectException(ConnectProblem.notSmartCare, 'This address does not look like a SmartCare server.');
    final token = data['instanceCert'];
    if (token is! String || token.isEmpty) {
      throw const ServerConnectException(ConnectProblem.noCertificate, 'This server has no valid SmartCare license, so it cannot be connected.');
    }
    final result = await verifyInstanceCertToken(token, verifier: _verifier, keys: _keys);
    final cert = result.cert;
    if (cert == null) {
      throw const ServerConnectException(ConnectProblem.badCertificate, 'This server could not be verified as a genuine SmartCare server, so it was not connected.');
    }
    if (!cert.coversHost(host)) {
      throw const ServerConnectException(ConnectProblem.wrongServer, 'This server is not licensed to run at this address, so it was not connected.');
    }
    if (data['edition'] != null && data['edition'] != cert.edition) {
      throw const ServerConnectException(ConnectProblem.badCertificate, 'This server could not be verified as a genuine SmartCare server, so it was not connected.');
    }
    if (data['setupComplete'] == false) {
      throw const ServerConnectException(ConnectProblem.notSetUp, 'This company server has not finished setting up yet. Ask your administrator.');
    }
    return _build(normalized, host, cert, token, data);
  }

  /// Offline re-check of a remembered server: only the stored certificate is used. Null when it no
  /// longer verifies (for example the key it was signed with is not trusted by this app version).
  Future<ConnectedServer?> reverify(ConnectedServer stored) async {
    final Uri uri;
    try {
      uri = Uri.parse(stored.serverUrl);
      if (!uri.isScheme('https') || normalizeServerInput(stored.serverUrl) != stored.serverUrl) return null;
    } catch (_) {
      return null;
    }
    final result = await verifyInstanceCertToken(stored.certJws, verifier: _verifier, keys: _keys);
    final cert = result.cert;
    if (cert == null || cert.lid != stored.lid || !cert.coversHost(uri.host)) return null;
    return _build(stored.serverUrl, uri.host, cert, stored.certJws, {
      'logoUrl': stored.logoUrl,
      'publicUrl': stored.publicUrl,
      'customerSignup': stored.customerSignup,
      'poweredBy': stored.poweredBy,
      'contact': stored.contact,
    }, verifiedAt: stored.verifiedAt);
  }

  /// Online refresh of a remembered server. Returns the new record, or [stored] when the answer
  /// is an older certificate (never a downgrade). Network errors surface as [ServerConnectException]
  /// (callers keep the cached record). A live answer with no certificate throws
  /// [ServerLicenseProblemException] (keep the session). A certificate that no longer fits (host not
  /// listed, invalid, or another `lid`) throws [ServerChangedException].
  Future<ConnectedServer> refresh(ConnectedServer stored) async {
    final ConnectedServer fresh;
    try {
      fresh = await connect(stored.serverUrl);
    } on ServerConnectException catch (e) {
      if (isServerChangedProblem(e.problem)) throw ServerChangedException(e.problem);
      if (e.problem == ConnectProblem.noCertificate) throw const ServerLicenseProblemException();
      rethrow;
    }
    if (fresh.lid != stored.lid) throw const ServerChangedException(ConnectProblem.wrongServer);
    if (fresh.seq < stored.seq) return stored;
    return fresh;
  }

  ConnectedServer _build(String origin, String host, InstanceCert cert, String token, Map data, {DateTime? verifiedAt}) {
    final contact = data['contact'];
    return ConnectedServer(
      serverUrl: origin,
      lid: cert.lid,
      seq: cert.seq,
      edition: cert.edition,
      firmName: cert.firmName,
      certJws: token,
      verifiedAt: verifiedAt ?? _now(),
      publicUrl: _safePublicUrl(data['publicUrl'], cert, origin),
      logoUrl: _safeLogoUrl(data['logoUrl'], origin, cert),
      customerSignup: data['customerSignup'] != false,
      poweredBy: data['poweredBy'] == true && !cert.whiteLabel,
      whiteLabel: cert.whiteLabel,
      contact: contact is Map ? {for (final e in contact.entries) if (e.value != null) '${e.key}': '${e.value}'} : null,
    );
  }

  /// The server's own public URL, only when it is https on a licensed host; otherwise the connected origin.
  static String _safePublicUrl(Object? value, InstanceCert cert, String origin) {
    if (value is String) {
      final u = Uri.tryParse(value.trim());
      if (u != null && u.isScheme('https') && u.userInfo.isEmpty && cert.coversHost(u.host)) {
        return u.hasPort && u.port != 443 ? 'https://${u.host}:${u.port}' : 'https://${u.host}';
      }
    }
    return origin;
  }

  /// An https image on the connected origin or a host the certificate lists (so no third party can
  /// track the device); anything else is ignored and initials are shown.
  static String? _safeLogoUrl(Object? value, String origin, InstanceCert cert) {
    if (value is! String || value.trim().isEmpty) return null;
    final base = Uri.parse(origin);
    final u = base.resolve(value.trim());
    final ok = u.isScheme('https') && u.userInfo.isEmpty && u.host.isNotEmpty && (u.host == base.host || cert.coversHost(u.host));
    return ok ? u.toString() : null;
  }

  ServerConnectException _fromApi(ApiException e) {
    if (e.nonJson || (e.statusCode >= 200 && e.statusCode < 300)) {
      return const ServerConnectException(ConnectProblem.notSmartCare, 'This address does not look like a SmartCare server.');
    }
    if (e.statusCode == 429) return const ServerConnectException(ConnectProblem.rateLimited, 'Too many tries. Wait a minute and try again.');
    if (e.statusCode == 404 || e.statusCode == 401 || e.statusCode == 403) {
      return const ServerConnectException(ConnectProblem.notSmartCare, 'This address does not look like a SmartCare server.');
    }
    return const ServerConnectException(ConnectProblem.unreachable, 'The server could not answer. Try again in a moment.');
  }

  ServerConnectException _fromTransport(Object e) {
    final text = '$e'.toLowerCase();
    if (e is HandshakeException || e is TlsException || text.contains('certificate') || text.contains('handshake')) {
      return const ServerConnectException(ConnectProblem.tls, "This server's secure (TLS) certificate is not valid, so the connection was stopped. Ask your administrator to fix it.");
    }
    if (e is TimeoutException || e is SocketException || e is http.ClientException) {
      return const ServerConnectException(ConnectProblem.unreachable, "Couldn't reach the server. Check the address and your connection.");
    }
    if (kDebugMode) debugPrint('connect failed: $e');
    return const ServerConnectException(ConnectProblem.unreachable, "Couldn't reach the server. Check the address and your connection.");
  }
}
