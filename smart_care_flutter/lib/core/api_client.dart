part of '../main.dart';

class ApiClient {
  static String defaultBaseUrl() => 'https://smarttcare.com';

  String baseUrl = defaultBaseUrl();
  String? token;

  Map<String, String> get headers => {
    'Content-Type': 'application/json',
    if (token != null) 'Authorization': 'Bearer $token',
  };

  Uri uri(String path) {
    final normalizedBase = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    return Uri.parse('$normalizedBase$normalizedPath');
  }

  Future<ApiResult> request(String method, String path, {Object? body}) async {
    final url = uri(path);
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
          ? data['error'] ?? data['message'] ?? text
          : text;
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
  }) async {
    final request = http.MultipartRequest('POST', uri(path));
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    request.fields.addAll(fields);
    request.files.add(
      http.MultipartFile.fromBytes(fieldName, bytes, filename: fileName),
    );
    final streamed = await request.send();
    final response = await http.Response.fromStream(streamed);
    final text = response.body.trim();
    final data = text.isEmpty ? null : jsonDecode(text);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = data is Map
          ? data['error'] ?? data['message'] ?? text
          : text;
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

class UserSession {
  UserSession({
    required this.id,
    required this.name,
    required this.role,
    this.email,
    this.phone,
    this.firmId,
    this.firmName,
  });

  final String id;
  final String name;
  final String role;
  final String? email;
  final String? phone;
  final String? firmId;
  final String? firmName;

  factory UserSession.fromJson(Map<String, dynamic> json) => UserSession(
    id: '${json['id'] ?? json['_id'] ?? ''}',
    name: '${json['name'] ?? 'SmartCare User'}',
    role: '${json['role'] ?? 'customer'}',
    email: json['email']?.toString(),
    phone: json['phone']?.toString(),
    firmId: json['firmId']?.toString(),
    firmName: json['firmName']?.toString(),
  );
}
