import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart' show MediaType;
import 'package:shared_preferences/shared_preferences.dart';

import 'entitlements.dart' show isEntitlementStateCode, neutralMessageForCode;
import 'secure_store.dart';

/// Persists the session across app restarts. The bearer token and the decoded
/// user live in the platform keystore (Keychain / Android Keystore) via
/// [SecureStore]; they used to sit in plaintext SharedPreferences, so [load]
/// migrates any such copy once and deletes it.
class SessionStore {
  static const _tokenKey = 'auth_token';
  static const _userKey = 'user_data';
  static const _baseUrlKey = 'api_base_url';

  static Future<void> save({
    required String token,
    required Map<String, dynamic> user,
    required String baseUrl,
    bool allowBaseUrlOverride = kDebugMode,
  }) async {
    await SecureStore.write(_tokenKey, token);
    await SecureStore.write(_userKey, jsonEncode(user));
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_firstRunKey, true);
    // Never leave a plaintext copy behind.
    await prefs.remove(_tokenKey);
    await prefs.remove(_userKey);
    // A server override only exists in debug builds; release always uses the
    // production URL and forgets any override saved by an older version.
    if (allowBaseUrlOverride && baseUrl != ApiClient.defaultBaseUrl()) {
      await prefs.setString(_baseUrlKey, baseUrl);
    } else {
      await prefs.remove(_baseUrlKey);
    }
  }

  static Future<({String? token, Map<String, dynamic>? user, String? baseUrl})>
  load({bool allowBaseUrlOverride = kDebugMode}) async {
    final prefs = await SharedPreferences.getInstance();
    // Keychain items survive an uninstall but SharedPreferences does not: no marker + no
    // plaintext legacy token means a fresh install, so drop any stale Keychain session.
    if (!(prefs.getBool(_firstRunKey) ?? false)) {
      if (prefs.getString(_tokenKey) == null) {
        await SecureStore.delete(_tokenKey);
        await SecureStore.delete(_userKey);
      }
      await prefs.setBool(_firstRunKey, true);
    }
    var token = await SecureStore.read(_tokenKey);
    var rawUser = await SecureStore.read(_userKey);

    // One-time migration from the old plaintext storage.
    final legacyToken = prefs.getString(_tokenKey);
    final legacyUser = prefs.getString(_userKey);
    if (legacyToken != null || legacyUser != null) {
      if ((token == null || token.isEmpty) && legacyToken != null && legacyToken.isNotEmpty) {
        token = legacyToken;
        rawUser = legacyUser;
        await SecureStore.write(_tokenKey, legacyToken);
        if (legacyUser != null) await SecureStore.write(_userKey, legacyUser);
      }
      await prefs.remove(_tokenKey);
      await prefs.remove(_userKey);
    }

    // Release builds ignore (and delete) any saved server override.
    String? baseUrl;
    if (allowBaseUrlOverride) {
      baseUrl = prefs.getString(_baseUrlKey);
    } else {
      await prefs.remove(_baseUrlKey);
    }

    Map<String, dynamic>? user;
    if (rawUser != null && rawUser.isNotEmpty) {
      try {
        final decoded = jsonDecode(rawUser);
        if (decoded is Map) user = Map<String, dynamic>.from(decoded);
      } catch (_) {
        // Corrupt saved user: start signed out rather than hang on the splash.
        await clear();
        return (token: null, user: null, baseUrl: baseUrl);
      }
    }
    return (token: token, user: user, baseUrl: baseUrl);
  }

  static Future<void> clear() async {
    await SecureStore.delete(_tokenKey);
    await SecureStore.delete(_userKey);
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_tokenKey);
    await prefs.remove(_userKey);
    if (!kDebugMode) await prefs.remove(_baseUrlKey); // debug keeps the chosen test server
  }

  static Future<void> saveBaseUrl(String url) async {
    final prefs = await SharedPreferences.getInstance();
    if (url == ApiClient.defaultBaseUrl()) {
      await prefs.remove(_baseUrlKey);
    } else {
      await prefs.setString(_baseUrlKey, url);
    }
  }

  static const _firstRunKey = 'first_run_done';
}

/// Server messages the auth middleware uses when the bearer token itself is
/// the problem (missing / invalid / expired / account gone). A 401 with any
/// other message (a wrong OTP or password reported as 401 by an older
/// server, say) is an ordinary error, not a dead session.
bool isSessionExpiredMessage(String message) {
  final m = message.toLowerCase();
  return m.contains('authorization token not provided') ||
      m.contains('invalid or expired token') ||
      m.contains('invalid token') ||
      m.contains('account no longer exists');
}

/// Endpoints where a 401 can only mean "those credentials are wrong", never
/// "your session died", so it must not sign the user out.
bool isCredentialPath(String path) {
  final p = path.toLowerCase();
  return p.startsWith('/api/auth/') || p.startsWith('/api/profile/delete-account');
}

/// Sent as `X-SC-Client: mobile/<version>` on every request so the server can
/// tell this app from the website (for example to refuse early when mobile
/// access is off). Must equal the version in pubspec.yaml; a test checks it.
const String kAppVersion = '1.0.0';

/// The `X-SC-Client` header value.
const String kClientHeaderValue = 'mobile/$kAppVersion';

/// Response header carrying the firm's entitlements version (LIC API L1).
const String kEntitlementsVersionHeader = 'x-sc-entitlements-version';

/// Encodes one user-supplied value for use as a URL path segment.
String pathSeg(Object? value) => Uri.encodeComponent('$value');

/// Talks to the live Next.js API at smarttcare.com. Auth is Bearer-JWT
/// (see API_REFERENCE.md §1) — the login/register cookie the web app relies
/// on is irrelevant here, we always send `Authorization: Bearer <token>`.
class ApiClient {
  ApiClient({http.Client? client}) : _client = client;

  /// A throwaway client aimed at [origin] for the connect flow's unauthenticated lookups
  /// (`/api/instance`, the company-code directory). It is never the session's client, so it
  /// may talk to a server that has not been verified yet.
  ApiClient.forProbe(String origin, {http.Client? client})
    : _client = client,
      _baseUrl = origin,
      allowUnverifiedServers = true;

  /// Injected in tests. Otherwise a client is created per call (like the
  /// top-level `http.get`), so it follows `http.runWithClient` zones and is
  /// always closed, which also abandons the socket of a request that timed out.
  final http.Client? _client;

  /// Runs [f] with a client. On timeout the client is closed, which really aborts the socket
  /// (so the request cannot land later unseen), and a [TimeoutException] is thrown.
  Future<T> _use<T>(Future<T> Function(http.Client c) f, Duration timeout) async {
    final c = _client ?? http.Client();
    final timer = Completer<T>();
    final t = Timer(timeout, () {
      if (!timer.isCompleted) {
        if (_client == null) c.close();
        timer.completeError(TimeoutException('Request timed out', timeout));
      }
    });
    try {
      return await Future.any([f(c), timer.future]);
    } finally {
      t.cancel();
      if (_client == null) c.close();
    }
  }

  static String defaultBaseUrl() => 'https://smarttcare.com';

  /// Ordinary requests give up after this; uploads and PDF/file work get longer.
  static const defaultTimeout = Duration(seconds: 30);
  static const uploadTimeout = Duration(seconds: 120);

  String _baseUrl = defaultBaseUrl();

  /// Debug builds may point at any server (the existing "Server settings" override). Release
  /// builds accept only the SaaS default or an origin passed to [useVerifiedServer] (T-220).
  bool allowUnverifiedServers = kDebugMode;
  final Set<String> _verifiedOrigins = <String>{};

  String get baseUrl => _baseUrl;
  set baseUrl(String value) {
    final v = normalizeOrigin(value);
    if (!allowUnverifiedServers && v != defaultBaseUrl() && !_verifiedOrigins.contains(v)) {
      throw StateError('This build only connects to a verified SmartCare server.');
    }
    _baseUrl = value;
  }

  /// Points the client at [origin], which the caller has already verified (instance certificate).
  void useVerifiedServer(String origin) {
    _verifiedOrigins.add(normalizeOrigin(origin));
    _baseUrl = origin;
  }

  /// `scheme://host[:port]` in lower case, no trailing slash.
  static String normalizeOrigin(String url) => url.trim().replaceAll(RegExp(r'/+$'), '').toLowerCase();

  String? token;

  /// Fired when an authenticated request comes back 401 *because the token
  /// itself was rejected* (see [isSessionExpiredMessage]) on a non-credential
  /// endpoint. Set by AppSession to force a clean logout. A 403 permission
  /// denial, a wrong OTP/password, or a login attempt never fires this.
  void Function()? onUnauthorized;

  /// Called before any write sent with `guard: true` (the default). AppSession
  /// uses it to flush offline-queued steps for the same record first, so a
  /// direct action never jumps ahead of steps still waiting to be sent. May
  /// throw to stop the write.
  Future<void> Function(String method, String path)? beforeWrite;

  /// Fired when the server says this account is deactivated (403): the user must be
  /// signed out and the cached data removed.
  void Function()? onAccountInactive;

  /// Fired with the `X-SC-Entitlements-Version` of any authenticated response
  /// (except the entitlements fetch itself), so the session can refetch when it changes.
  void Function(String version)? onEntitlementsVersion;

  /// Fired with the error `code` of a failed authenticated request, so the
  /// session can refetch after `FEATURE_DISABLED` / read-only / blocked answers.
  void Function(String code)? onEntitlementError;

  /// The `entitlements` object of the last successful login response, kept
  /// until [takeLoginEntitlements] so the login screens need no change.
  Map<String, dynamic>? _loginEntitlements;

  /// Returns (and forgets) the entitlements from the login response just received, if any.
  Map<String, dynamic>? takeLoginEntitlements() {
    final e = _loginEntitlements;
    _loginEntitlements = null;
    return e;
  }

  static bool _isLoginPath(String path) {
    final p = path.toLowerCase().split('?').first;
    return p == '/api/auth/login' || p == '/api/auth/login-otp/verify';
  }

  void _noteEntitlementsVersion(http.Response response, String path) {
    if (token == null || path.split('?').first == '/api/me/entitlements') return;
    final v = response.headers[kEntitlementsVersionHeader]?.trim();
    if (v != null && v.isNotEmpty) onEntitlementsVersion?.call(v);
  }

  bool _checkInactive(int statusCode, String message) {
    final inactive = statusCode == 403 && token != null && message.toLowerCase().contains('account is inactive');
    if (inactive) onAccountInactive?.call();
    return inactive;
  }

  bool _checkUnauthorized(int statusCode, String path, String message) {
    final expired = statusCode == 401 && token != null && !isCredentialPath(path) && isSessionExpiredMessage(message);
    if (expired) onUnauthorized?.call();
    return expired;
  }

  Map<String, String> get headers => {
    'Content-Type': 'application/json',
    'X-SC-Client': kClientHeaderValue,
    if (token != null) 'Authorization': 'Bearer $token',
  };

  Uri uri(String path, [Map<String, dynamic>? query]) {
    final normalizedBase = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    final base = Uri.parse('$normalizedBase$normalizedPath');
    if (query == null || query.isEmpty) return base;
    return base.replace(queryParameters: {
      ...base.queryParameters,
      for (final e in query.entries)
        if (e.value != null) e.key: '${e.value}',
    });
  }

  /// [idempotencyKey] is sent as an `Idempotency-Key` header so a server that
  /// supports it can drop a replay of a request that already landed (the
  /// current server ignores unknown headers, so this is harmless today).
  Future<ApiResult> request(
    String method,
    String path, {
    Object? body,
    Map<String, dynamic>? query,
    Duration? timeout,
    String? idempotencyKey,
    bool guard = true,
  }) async {
    if (guard && method.toUpperCase() != 'GET' && beforeWrite != null) await beforeWrite!(method, path);
    final url = uri(path, query);
    final encoded = body == null ? null : jsonEncode(body);
    final h = {...headers, 'Idempotency-Key': ?idempotencyKey};
    final Future<http.Response> Function(http.Client c) call;
    switch (method.toUpperCase()) {
      case 'GET':
        call = (c) => c.get(url, headers: h);
        break;
      case 'POST':
        call = (c) => c.post(url, headers: h, body: encoded);
        break;
      case 'PUT':
        call = (c) => c.put(url, headers: h, body: encoded);
        break;
      case 'PATCH':
        call = (c) => c.patch(url, headers: h, body: encoded);
        break;
      case 'DELETE':
        call = (c) => c.delete(url, headers: h, body: encoded);
        break;
      default:
        throw Exception('Unsupported method: $method');
    }
    final response = await _use(call, timeout ?? defaultTimeout);
    return handleResponse(response, path);
  }

  /// Turns a raw response into a result or a typed [ApiException]. The status
  /// is judged first and the body decoded defensively, so an HTML 502/504
  /// page from a proxy becomes a retryable error instead of a FormatException.
  @visibleForTesting
  ApiResult handleResponse(http.Response response, String path) {
    final status = response.statusCode;
    final text = response.body.trim();
    dynamic data;
    var decoded = true;
    if (text.isNotEmpty) {
      try {
        data = jsonDecode(text);
      } on FormatException {
        decoded = false;
      }
    }
    final ok = status >= 200 && status < 300;
    _noteEntitlementsVersion(response, path);
    if (ok) {
      if (!decoded) {
        // e.g. a captive-portal or proxy page answering 200: the write most
        // likely never reached the app, so treat it as a transient failure.
        throw ApiException('The server sent an unexpected reply. Please try again.', status, retryable: true);
      }
      if (_isLoginPath(path)) {
        final e = data is Map ? data['entitlements'] : null;
        _loginEntitlements = e is Map ? Map<String, dynamic>.from(e) : null;
      }
      return ApiResult(status, data);
    }
    String message;
    if (decoded && data is Map && (data['error'] ?? data['message']) != null) {
      message = '${data['error'] ?? data['message']}';
    } else if (decoded && data is String && data.trim().isNotEmpty) {
      message = data;
    } else {
      message = genericStatusMessage(status);
    }
    final code = data is Map && data['code'] != null ? '${data['code']}' : null;
    // Access and module errors use one neutral wording on both platforms, whatever
    // an older or newer server says (and never "account is inactive", a forced sign-out).
    message = neutralMessageForCode(code, serverMessage: message) ?? message;
    int? retryAfter;
    if (data is Map && data['retryAfterSeconds'] is num) retryAfter = (data['retryAfterSeconds'] as num).ceil();
    retryAfter ??= int.tryParse(response.headers['retry-after'] ?? '');
    final expired = _checkUnauthorized(status, path, message);
    final inactive = _checkInactive(status, message);
    if (code != null && token != null && isEntitlementStateCode(code) && path.split('?').first != '/api/me/entitlements') {
      onEntitlementError?.call(code);
    }
    throw ApiException(message, status, retryAfterSeconds: retryAfter, sessionExpired: expired,
      accountInactive: inactive,
      nonJson: !decoded,
      code: code,
      details: data is Map ? Map<String, dynamic>.from(data) : null,
    );
  }

  static String genericStatusMessage(int status) {
    if (status == 429) return 'Too many attempts. Please wait a moment and try again.';
    if (status == 502 || status == 503 || status == 504) return 'The server is temporarily unavailable. Please try again shortly.';
    if (status >= 500) return 'Something went wrong on the server. Please try again.';
    if (status == 401) return 'Please sign in again.';
    if (status == 403) return "You don't have permission to do that.";
    if (status == 404) return 'Not found.';
    return 'The request could not be completed (error $status).';
  }

  Future<ApiResult> uploadBytes({
    required String path,
    required String fieldName,
    required String fileName,
    required List<int> bytes,
    required Map<String, String> fields,
    String? contentType,
    Duration? timeout,
  }) async {
    final request = http.MultipartRequest('POST', uri(path));
    request.headers['X-SC-Client'] = kClientHeaderValue;
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    request.fields.addAll(fields);
    request.files.add(
      http.MultipartFile.fromBytes(fieldName, bytes, filename: fileName, contentType: contentType == null ? null : MediaType.parse(contentType)),
    );
    final t = timeout ?? uploadTimeout;
    final response = await _use((c) => c.send(request).then(http.Response.fromStream), t);
    return handleResponse(response, path);
  }
}

class ApiResult {
  ApiResult(this.statusCode, this.data);
  final int statusCode;
  final dynamic data;
}

class ApiException implements Exception {
  ApiException(
    this.message,
    this.statusCode, {
    this.retryAfterSeconds,
    bool? retryable,
    this.sessionExpired = false,
    this.accountInactive = false,
    this.nonJson = false,
    this.code,
    this.details,
  }) : _retryable = retryable;
  final String message;
  final int statusCode;

  /// Seconds the server asked us to wait (429 `Retry-After` / `retryAfterSeconds`).
  final int? retryAfterSeconds;

  /// True when this was a 401 caused by a dead token (the client signs out).
  final bool sessionExpired;

  /// A 403 "account is inactive": the client is signing out and wiping local data.
  final bool accountInactive;

  /// The server answered with something that was not JSON (usually a proxy page).
  final bool nonJson;

  /// The machine-readable `code` the server sent with the error (e.g. PURCHASE_DATE_REQUIRED), if any.
  final String? code;

  /// The rest of the error body (e.g. `serial`, `rootSerial`, `version`), if it was a JSON object.
  final Map<String, dynamic>? details;
  final bool? _retryable;

  bool get isRateLimited => statusCode == 429;

  /// The module an off-module answer is about (`FEATURE_DISABLED { module }`).
  String? get module => details?['module']?.toString();

  /// The firm does not have this feature (403 FEATURE_DISABLED).
  bool get isFeatureDisabled => code == 'FEATURE_DISABLED';

  /// A limit was reached (403 LIMIT_REACHED); [message] already names the resource.
  bool get isLimitReached => code == 'LIMIT_REACHED';

  /// The firm is in its view-only period (403 ACCESS_READ_ONLY).
  bool get isReadOnly => code == 'ACCESS_READ_ONLY';

  /// The firm's access has ended (403 ACCESS_BLOCKED).
  bool get isBlocked => code == 'ACCESS_BLOCKED';

  /// Worth trying again later with the same request: rate limits, request
  /// timeouts, and server/proxy trouble. Everything else (4xx) is a real
  /// answer that retrying will not change.
  bool get isRetryable => _retryable ?? (statusCode == 408 || statusCode == 429 || statusCode >= 500);

  @override
  String toString() => message;
}

/// Decoded JWT payload (also the exact `user` object returned by login) —
/// see API_REFERENCE.md §1. Role strings are verbatim from the backend:
/// masterAdmin, firmAdmin, employee, customer, service-center, engineer,
/// branchManager (an on-site service center's manager).
class UserSession {
  UserSession({
    required this.id,
    required this.name,
    required this.role,
    this.email,
    this.phone,
    this.firmId,
    this.firmName,
    this.branchId,
    this.branchName,
    this.masterOverride = false,
    this.impersonatedByName,
    this.isGracePeriod = false,
    this.gracePeriodEndDate,
    this.permissions,
    this.isOwner = false,
  });

  final String id;
  final String name;
  final String role;
  final String? email;
  final String? phone;
  final String? firmId;
  final String? firmName;

  /// The on-site service center this user belongs to — set for a center's manager
  /// and for engineers on a center's team; null for the firm's own staff.
  final String? branchId;
  final String? branchName;
  final bool masterOverride;
  final String? impersonatedByName;
  final bool isGracePeriod;
  final String? gracePeriodEndDate;

  /// An employee's module access, from `lib/permissions.ts` EMPLOYEE_MODULE_PERMISSIONS
  /// on the server. Null means unrestricted (legacy account, or any role other than
  /// 'employee' — firmAdmin/engineer/etc. aren't gated by this list at all).
  final List<String>? permissions;

  /// The single-firm edition's owner. The server role `owner` (accepted
  /// wherever `firmAdmin` is) is mapped to [role] `firmAdmin`, so every
  /// firm-admin screen and role check works unchanged, and this flag marks the owner.
  final bool isOwner;

  /// The role as the server knows it (`owner` for the owner).
  String get serverRole => isOwner ? 'owner' : role;

  factory UserSession.fromJson(Map<String, dynamic> json) {
    final impersonatedBy = json['impersonatedBy'];
    final permissions = json['permissions'];
    final rawRole = '${json['role'] ?? 'customer'}';
    final owner = rawRole == 'owner' || json['isOwner'] == true;
    return UserSession(
      id: '${json['id'] ?? json['_id'] ?? ''}',
      name: '${json['name'] ?? 'SmartCare User'}',
      role: rawRole == 'owner' ? 'firmAdmin' : rawRole,
      isOwner: owner && (rawRole == 'owner' || rawRole == 'firmAdmin'),
      email: json['email']?.toString(),
      phone: json['phone']?.toString(),
      firmId: json['firmId']?.toString(),
      firmName: json['firmName']?.toString(),
      branchId: json['branchId']?.toString(),
      branchName: json['branchName']?.toString(),
      masterOverride: json['masterOverride'] == true,
      impersonatedByName: impersonatedBy is Map
          ? impersonatedBy['name']?.toString()
          : null,
      isGracePeriod: json['isGracePeriod'] == true,
      gracePeriodEndDate: json['gracePeriodEndDate']?.toString(),
      permissions: permissions is List ? permissions.map((p) => '$p').toList() : null,
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'role': role,
    'email': email,
    'phone': phone,
    'firmId': firmId,
    'firmName': firmName,
    if (branchId != null) 'branchId': branchId,
    if (branchName != null) 'branchName': branchName,
    'masterOverride': masterOverride,
    if (impersonatedByName != null) 'impersonatedBy': {'name': impersonatedByName},
    'isGracePeriod': isGracePeriod,
    'gracePeriodEndDate': gracePeriodEndDate,
    if (permissions != null) 'permissions': permissions,
    if (isOwner) 'isOwner': true,
  };

  /// A copy with a few profile fields changed and everything else (branch,
  /// permissions, override flags...) kept as it was.
  UserSession copyWith({String? name, String? email, String? phone, String? firmName}) => UserSession(
    id: id,
    name: name ?? this.name,
    role: role,
    email: email ?? this.email,
    phone: phone ?? this.phone,
    firmId: firmId,
    firmName: firmName ?? this.firmName,
    branchId: branchId,
    branchName: branchName,
    masterOverride: masterOverride,
    impersonatedByName: impersonatedByName,
    isGracePeriod: isGracePeriod,
    gracePeriodEndDate: gracePeriodEndDate,
    permissions: permissions,
    isOwner: isOwner,
  );

  /// True when this user can see/use module [key] — mirrors the website's
  /// `hasModuleAccess` (lib/permissions.ts): no restriction list at all means
  /// full (legacy) access.
  bool hasModuleAccess(String key) => permissions == null || permissions!.contains(key);
}
