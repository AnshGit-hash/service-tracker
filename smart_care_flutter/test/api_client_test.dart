import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/helpers.dart';
import 'package:smart_care_flutter/core/secure_store.dart';

http.Response json(int status, Object body, {Map<String, String> headers = const {}}) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json', ...headers});

void main() {
  group('401 handling', () {
    late ApiClient api;
    late int logouts;

    ApiClient clientAnswering(http.Response Function(http.Request) answer, {String? token = 'tok'}) {
      final c = ApiClient(client: MockClient((req) async => answer(req)))
        ..token = token
        ..onUnauthorized = () => logouts++;
      return c;
    }

    setUp(() => logouts = 0);

    test('a dead token on an ordinary request signs out', () async {
      api = clientAnswering((_) => json(401, {'error': 'Invalid or expired token.'}));
      await expectLater(api.request('GET', '/api/employee/service-requests'), throwsA(isA<ApiException>().having((e) => e.sessionExpired, 'sessionExpired', true)));
      expect(logouts, 1);
    });

    for (final m in ['Authorization token not provided.', 'Invalid token.', 'Account no longer exists.']) {
      test('"$m" counts as an expired session', () async {
        api = clientAnswering((_) => json(401, {'error': m}));
        await expectLater(api.request('GET', '/api/x'), throwsA(isA<ApiException>()));
        expect(logouts, 1);
      });
    }

    test('a wrong OTP reported as 401 does not sign out', () async {
      api = clientAnswering((_) => json(401, {'error': 'Invalid or expired OTP.'}));
      await expectLater(api.request('PATCH', '/api/employee/service-requests/1/items/SN1/status', body: {}), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'Invalid or expired OTP.')));
      expect(logouts, 0);
    });

    test('a wrong password on delete-account does not sign out, even with a token-like message', () async {
      api = clientAnswering((_) => json(401, {'error': 'Invalid or expired token.'}));
      await expectLater(api.request('POST', '/api/profile/delete-account', body: {}), throwsA(isA<ApiException>()));
      expect(logouts, 0);
    });

    test('login, login-OTP and password-reset endpoints never sign out', () async {
      api = clientAnswering((_) => json(401, {'error': 'Invalid token.'}));
      for (final p in ['/api/auth/login', '/api/auth/login-otp/verify', '/api/auth/forgot-password/reset', '/api/profile/delete-account']) {
        await expectLater(api.request('POST', p, body: {}), throwsA(isA<ApiException>()));
      }
      expect(logouts, 0);
    });

    test('no token attached (a login attempt) never signs out', () async {
      api = clientAnswering((_) => json(401, {'error': 'Invalid or expired token.'}), token: null);
      await expectLater(api.request('GET', '/api/x'), throwsA(isA<ApiException>()));
      expect(logouts, 0);
    });

    test('a real expired token on profile edit / phone OTP does sign out', () async {
      api = clientAnswering((_) => json(401, {'error': 'Invalid or expired token.'}));
      await expectLater(api.request('PUT', '/api/profile/update', body: {}), throwsA(isA<ApiException>()));
      await expectLater(api.request('POST', '/api/profile/phone-otp', body: {}), throwsA(isA<ApiException>()));
      expect(logouts, 2);
    });

    test('403 "Your account is inactive" ends the session (own callback), other 403s do not', () async {
      var inactive = 0;
      api = clientAnswering((_) => json(403, {'error': 'Your account is inactive.'}))..onAccountInactive = () => inactive++;
      await expectLater(api.request('GET', '/api/x'), throwsA(isA<ApiException>().having((e) => e.accountInactive, 'accountInactive', true)));
      expect(inactive, 1);
      expect(logouts, 0);
      api = clientAnswering((_) => json(403, {'error': 'Forbidden'}))..onAccountInactive = () => inactive++;
      await expectLater(api.request('GET', '/api/x'), throwsA(isA<ApiException>()));
      expect(inactive, 1);
    });

    test('403 is a plain error, not a sign-out', () async {
      api = clientAnswering((_) => json(403, {'error': 'Forbidden'}));
      await expectLater(api.request('GET', '/api/x'), throwsA(isA<ApiException>()));
      expect(logouts, 0);
    });
  });

  group('non-JSON and error bodies', () {
    final api = ApiClient(client: MockClient((_) async => http.Response('', 200)));

    test('an HTML 502 page becomes a retryable ApiException, not a FormatException', () {
      final r = http.Response('<html><body>502 Bad Gateway</body></html>', 502, headers: {'content-type': 'text/html'});
      expect(
        () => api.handleResponse(r, '/api/x'),
        throwsA(isA<ApiException>()
            .having((e) => e.statusCode, 'status', 502)
            .having((e) => e.isRetryable, 'retryable', true)
            .having((e) => e.nonJson, 'nonJson', true)
            .having((e) => e.message, 'message', isNot(contains('<html')))),
      );
    });

    test('an HTML 504 and an empty 503 are retryable too', () {
      for (final status in [503, 504]) {
        expect(() => api.handleResponse(http.Response('<h1>x</h1>', status), '/api/x'), throwsA(isA<ApiException>().having((e) => e.isRetryable, 'retryable', true)));
      }
      expect(() => api.handleResponse(http.Response('', 503), '/api/x'), throwsA(isA<ApiException>().having((e) => e.message, 'message', contains('temporarily unavailable'))));
    });

    test('a 400 with a JSON error stays a permanent error with the server message', () {
      expect(
        () => api.handleResponse(json(400, {'error': 'Wrong OTP.'}), '/api/x'),
        throwsA(isA<ApiException>().having((e) => e.isRetryable, 'retryable', false).having((e) => e.message, 'message', 'Wrong OTP.')),
      );
    });

    test('a 200 with an HTML body (captive portal) is a retryable error', () {
      expect(() => api.handleResponse(http.Response('<html>login to wifi</html>', 200), '/api/x'), throwsA(isA<ApiException>().having((e) => e.isRetryable, 'retryable', true)));
    });

    test('an empty 200/204 is fine', () {
      expect(api.handleResponse(http.Response('', 204), '/api/x').data, isNull);
      expect(api.handleResponse(json(200, {'ok': true}), '/api/x').data, {'ok': true});
    });

    test('429 carries retryAfterSeconds from the body or the Retry-After header, and is retryable', () {
      expect(
        () => api.handleResponse(json(429, {'error': 'Too many attempts.', 'retryAfterSeconds': 42}), '/api/x'),
        throwsA(isA<ApiException>().having((e) => e.retryAfterSeconds, 'secs', 42).having((e) => e.isRateLimited, 'limited', true).having((e) => e.isRetryable, 'retryable', true)),
      );
      expect(
        () => api.handleResponse(http.Response('slow down', 429, headers: {'retry-after': '90'}), '/api/x'),
        throwsA(isA<ApiException>().having((e) => e.retryAfterSeconds, 'secs', 90)),
      );
    });

    test('friendlyError appends the wait for a 429 that does not state one', () {
      expect(friendlyError(ApiException('Too many attempts.', 429, retryAfterSeconds: 30)), 'Too many attempts. Try again in 30 seconds.');
      expect(friendlyError(ApiException('Try again in 2 minutes.', 429, retryAfterSeconds: 120)), 'Try again in 2 minutes.');
    });
  });

  group('requests', () {
    test('a request that outlasts its timeout throws TimeoutException', () async {
      final api = ApiClient(client: MockClient((_) => Completer<http.Response>().future));
      await expectLater(api.request('GET', '/api/x', timeout: const Duration(milliseconds: 50)), throwsA(isA<TimeoutException>()));
    });

    test('uploads get a longer default timeout than ordinary calls', () {
      expect(ApiClient.uploadTimeout, greaterThan(ApiClient.defaultTimeout));
    });

    test('the idempotency key goes out as a header and the bearer token is attached', () async {
      late http.BaseRequest seen;
      final api = ApiClient(client: MockClient((req) async {
        seen = req;
        return json(200, {});
      }))
        ..token = 't0k';
      await api.request('POST', '/api/x', body: {}, idempotencyKey: 'abc');
      expect(seen.headers['Idempotency-Key'], 'abc');
      expect(seen.headers['Authorization'], 'Bearer t0k');
    });

    test('serial numbers with / # ? % and spaces are encoded into one path segment', () {
      final api = ApiClient();
      final u = api.uri('/api/employee/service-requests/1/items/${pathSeg('A/B#C?D%E F')}/status');
      expect(u.pathSegments, ['api', 'employee', 'service-requests', '1', 'items', 'A/B#C?D%E F', 'status']);
      expect(u.hasFragment, isFalse);
      expect(u.hasQuery, isFalse);
    });
  });

  group('timeouts', () {
    test('a timeout is not reported as "No connection": the change may have been saved', () {
      final m = friendlyError(TimeoutException('x'));
      expect(m, isNot(contains('No connection')));
      expect(m, contains('may have been saved'));
    });

    test('a timed-out request really closes the connection', () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final aborted = Completer<void>();
      server.listen((req) {
        // Never finish the reply; keep writing, and a dropped socket makes the response fail.
        req.response.bufferOutput = false;
        req.response.contentLength = 1000000;
        req.response.done.then((_) => aborted.isCompleted ? null : aborted.complete(), onError: (_) => aborted.isCompleted ? null : aborted.complete());
        Timer.periodic(const Duration(milliseconds: 50), (t) {
          try {
            req.response.write('x');
          } catch (_) {
            t.cancel();
            if (!aborted.isCompleted) aborted.complete();
          }
        });
      });
      final api = ApiClient()..baseUrl = 'http://127.0.0.1:${server.port}';
      await expectLater(api.request('GET', '/x', timeout: const Duration(milliseconds: 100)), throwsA(isA<TimeoutException>()));
      await aborted.future.timeout(const Duration(seconds: 3), onTimeout: () => fail('socket stayed open after the timeout'));
      await server.close(force: true);
    });
  });

  group('phone numbers', () {
    test('the same number in another format is not a change', () {
      expect(normalizePhone('+91 98765-43210'), '9876543210');
      expect(normalizePhone('098765 43210'), '9876543210');
      expect(normalizePhone('9876543210'), normalizePhone(' 91 9876543210'));
      expect(normalizePhone('9123456780'), isNot(normalizePhone('9876543210')));
    });
  });

  group('session storage', () {
    setUp(() {
      SecureStore.resetForTests();
      SharedPreferences.setMockInitialValues({});
    });

    test('a plaintext token from an older version is moved to secure storage and deleted', () async {
      SharedPreferences.setMockInitialValues({'auth_token': 'old-token', 'user_data': jsonEncode({'id': 'u1', 'name': 'A', 'role': 'employee'}), 'api_base_url': 'https://evil.example'});

      final loaded = await SessionStore.load(allowBaseUrlOverride: false); // what a release build does

      expect(loaded.token, 'old-token');
      expect(loaded.user?['id'], 'u1');
      expect(loaded.baseUrl, isNull, reason: 'release ignores the saved server override');
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('api_base_url'), isNull, reason: '...and deletes it');
      expect(prefs.getString('auth_token'), isNull);
      expect(prefs.getString('user_data'), isNull);
      expect(await SecureStore.read('auth_token'), 'old-token');
      // a second load reads from secure storage
      expect((await SessionStore.load()).token, 'old-token');
    });

    test('save never writes the token to SharedPreferences; clear removes everything', () async {
      await SessionStore.save(token: 'secret', user: {'id': 'u1'}, baseUrl: ApiClient.defaultBaseUrl());
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getKeys().where((k) => k == 'auth_token' || k == 'user_data'), isEmpty);
      expect((await SessionStore.load()).token, 'secret');

      await SessionStore.clear();
      expect((await SessionStore.load()).token, isNull);
    });

    test('a stale Keychain session left by an earlier install is dropped on first run', () async {
      await SecureStore.write('auth_token', 'stale');
      await SecureStore.write('user_data', jsonEncode({'id': 'old'}));
      final loaded = await SessionStore.load(); // no first-run marker, no plaintext legacy token
      expect(loaded.token, isNull);
      // once the marker exists the Keychain session is trusted again
      await SessionStore.save(token: 'fresh', user: {'id': 'u'}, baseUrl: ApiClient.defaultBaseUrl());
      expect((await SessionStore.load()).token, 'fresh');
    });

    test('debug server override persists across sign-out, release forgets it', () async {
      await SessionStore.save(token: 't', user: {'id': 'u'}, baseUrl: 'http://127.0.0.1:3100', allowBaseUrlOverride: true);
      await SessionStore.clear();
      expect((await SessionStore.load(allowBaseUrlOverride: true)).baseUrl, 'http://127.0.0.1:3100');
    });

    test('corrupt saved user data signs out cleanly instead of crashing', () async {
      await SecureStore.write('auth_token', 'tok');
      await SecureStore.write('user_data', '{not json');
      final loaded = await SessionStore.load();
      expect(loaded.token, isNull);
      expect(loaded.user, isNull);
    });
  });
}
