import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart' show MediaType;
import 'package:shared_preferences/shared_preferences.dart';

/// Persists the session (token, decoded user, and optional custom API base
/// URL) across app restarts. Logic ported unchanged from the original
/// hand-built client — this piece was already correct.
class SessionStore {
  static const _tokenKey = 'auth_token';
  static const _userKey = 'user_data';
  static const _baseUrlKey = 'api_base_url';

  static Future<void> save({
    required String token,
    required Map<String, dynamic> user,
    required String baseUrl,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_tokenKey, token);
    await prefs.setString(_userKey, jsonEncode(user));
    await prefs.setString(_baseUrlKey, baseUrl);
  }

  static Future<({String? token, Map<String, dynamic>? user, String? baseUrl})>
  load() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString(_tokenKey);
    final rawUser = prefs.getString(_userKey);
    final baseUrl = prefs.getString(_baseUrlKey);
    Map<String, dynamic>? user;
    if (rawUser != null && rawUser.isNotEmpty) {
      final decoded = jsonDecode(rawUser);
      if (decoded is Map) {
        user = Map<String, dynamic>.from(decoded);
      }
    }
    return (token: token, user: user, baseUrl: baseUrl);
  }

  static Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_tokenKey);
    await prefs.remove(_userKey);
  }
}

/// Talks to the live Next.js API at smarttcare.com. Auth is Bearer-JWT
/// (see API_REFERENCE.md §1) — the login/register cookie the web app relies
/// on is irrelevant here, we always send `Authorization: Bearer <token>`.
class ApiClient {
  static String defaultBaseUrl() => 'https://smarttcare.com';

  String baseUrl = defaultBaseUrl();
  String? token;

  /// Fired when an authenticated request (one that had a token attached)
  /// comes back 401 — the server rejected the token itself as missing,
  /// invalid or expired, not a login attempt (no token yet) and not a 403
  /// permission denial (a different, legitimate error the caller should
  /// just show, not treat as a dead session). Set by AppSession to force a
  /// clean logout instead of leaving the raw "Invalid or expired token."
  /// message stuck on screen for whichever screen happened to be calling.
  void Function()? onUnauthorized;

  void _checkUnauthorized(int statusCode) {
    if (statusCode == 401 && token != null) onUnauthorized?.call();
  }

  Map<String, String> get headers => {
    'Content-Type': 'application/json',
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

  Future<ApiResult> request(
    String method,
    String path, {
    Object? body,
    Map<String, dynamic>? query,
  }) async {
    final url = uri(path, query);
    late http.Response response;
    final encoded = body == null ? null : jsonEncode(body);
    switch (method.toUpperCase()) {
      case 'GET':
        response = await http.get(url, headers: headers);
        break;
      case 'POST':
        response = await http.post(url, headers: headers, body: encoded);
        break;
      case 'PUT':
        response = await http.put(url, headers: headers, body: encoded);
        break;
      case 'PATCH':
        response = await http.patch(url, headers: headers, body: encoded);
        break;
      case 'DELETE':
        response = await http.delete(url, headers: headers, body: encoded);
        break;
      default:
        throw Exception('Unsupported method: $method');
    }
    final text = response.body.trim();
    final data = text.isEmpty ? null : jsonDecode(text);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = data is Map
          ? (data['error'] ?? data['message'] ?? text)
          : text;
      _checkUnauthorized(response.statusCode);
      throw ApiException(message.toString(), response.statusCode);
    }
    return ApiResult(response.statusCode, data);
  }

  Future<ApiResult> uploadBytes({
    required String path,
    required String fieldName,
    required String fileName,
    required List<int> bytes,
    required Map<String, String> fields,
    String? contentType,
  }) async {
    final request = http.MultipartRequest('POST', uri(path));
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    request.fields.addAll(fields);
    request.files.add(
      http.MultipartFile.fromBytes(fieldName, bytes, filename: fileName, contentType: contentType == null ? null : MediaType.parse(contentType)),
    );
    final streamed = await request.send();
    final response = await http.Response.fromStream(streamed);
    final text = response.body.trim();
    final data = text.isEmpty ? null : jsonDecode(text);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = data is Map
          ? (data['error'] ?? data['message'] ?? text)
          : text;
      _checkUnauthorized(response.statusCode);
      throw ApiException(message.toString(), response.statusCode);
    }
    return ApiResult(response.statusCode, data);
  }
}

class ApiResult {
  ApiResult(this.statusCode, this.data);
  final int statusCode;
  final dynamic data;
}

class ApiException implements Exception {
  ApiException(this.message, this.statusCode);
  final String message;
  final int statusCode;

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

  factory UserSession.fromJson(Map<String, dynamic> json) {
    final impersonatedBy = json['impersonatedBy'];
    final permissions = json['permissions'];
    return UserSession(
      id: '${json['id'] ?? json['_id'] ?? ''}',
      name: '${json['name'] ?? 'SmartCare User'}',
      role: '${json['role'] ?? 'customer'}',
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
  };

  /// True when this user can see/use module [key] — mirrors the website's
  /// `hasModuleAccess` (lib/permissions.ts): no restriction list at all means
  /// full (legacy) access.
  bool hasModuleAccess(String key) => permissions == null || permissions!.contains(key);
}
