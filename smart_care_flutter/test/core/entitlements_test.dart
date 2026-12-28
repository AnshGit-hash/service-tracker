import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/entitlements.dart';
import 'package:smart_care_flutter/core/modules.dart';
import 'package:smart_care_flutter/core/secure_store.dart';
import 'package:smart_care_flutter/core/session.dart';

http.Response jsonRes(int status, Object body, {Map<String, String> headers = const {}}) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json', ...headers});

/// The L1 example: a Legacy Basic firm in its grace period.
Map<String, dynamic> sample({String version = '3.1', Map<String, bool> modules = const {}, Map<String, dynamic>? access}) => {
  'edition': 'saas',
  'firmId': '65f0c2a9e4b0a1b2c3d4e5f6',
  'version': version,
  'source': 'plan',
  'plan': {'templateKey': 'pro', 'name': 'Pro', 'overridden': false},
  'modules': {
    for (final k in kModuleKeys) k: true,
    'whatsapp-notifications': false,
    ...modules,
  },
  'limits': {'employees': 2, 'engineers': null, 'monthlyServiceRequests': 100, 'products': null, 'storageGb': null, 'branches': null},
  'access': access ?? {'state': 'grace', 'expiresOn': '2026-12-05', 'graceEndsOn': '2026-12-10', 'readOnlyEndsOn': '2027-01-09'},
  'setupNeeded': [],
  'branding': {'firmName': 'Acme Electronics', 'logoUrl': null, 'poweredBy': true},
};

Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 20));

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    SecureStore.resetForTests();
  });

  group('parsing', () {
    test('reads the L1 example and ignores plan and unknown keys', () {
      final json = sample()..['modules'] = {...(sample()['modules'] as Map), 'future-module': false};
      final e = Entitlements.fromJson(json);
      expect(e.version, '3.1');
      expect(e.isModuleOn('whatsapp-notifications'), false);
      expect(e.isModuleOn('transport-challans'), true);
      expect(e.modules.containsKey('future-module'), false);
      expect(e.limitOf('employees'), 2);
      expect(e.limitOf('products'), isNull);
      expect(e.access.state, AccessState.grace);
      expect(e.access.graceEndsOn, '2026-12-10');
      expect(e.branding.firmName, 'Acme Electronics');
      expect(jsonEncode(e.toJson()), isNot(contains('Pro')));
    });

    test('a missing module map or a missing key means on, except an opt-in module', () {
      final e = Entitlements.fromJson({'edition': 'saas', 'branding': {'firmName': 'X'}});
      for (final k in kModuleKeys) {
        expect(e.isModuleOn(k), !kOptInModules.contains(k), reason: k);
      }
      expect(e.access.state, AccessState.active);
    });

    test('an unknown access state never locks anyone out', () {
      expect(Entitlements.fromJson(sample(access: {'state': 'quarantined'})).access.state, AccessState.active);
    });

    test('reads usage.monthlyServiceRequests as a number or {used}, and tolerates its absence', () {
      expect(Entitlements.fromJson({...sample(), 'usage': {'monthlyServiceRequests': 81}}).monthlyRequestsUsed, 81);
      expect(Entitlements.fromJson({...sample(), 'usage': {'monthlyServiceRequests': {'used': 7, 'limit': 100}}}).monthlyRequestsUsed, 7);
      expect(Entitlements.fromJson(sample()).monthlyRequestsUsed, isNull);
    });

    test('toJson round-trips through fromJson', () {
      final e = Entitlements.fromJson(sample());
      expect(jsonEncode(Entitlements.fromJson(e.toJson()).toJson()), jsonEncode(e.toJson()));
    });
  });

  group('neutral wording', () {
    const banned = ['plan', 'price', 'upgrade', 'purchase', 'subscri', 'renew', 'billing', 'pay'];
    final all = <String>[
      EntitlementMessages.featureDisabled,
      EntitlementMessages.limitReached,
      EntitlementMessages.readOnly,
      EntitlementMessages.blocked,
      EntitlementMessages.setupRequired,
      EntitlementMessages.licenseProblem,
      EntitlementMessages.graceTitle,
      EntitlementMessages.readOnlyTitle,
      EntitlementMessages.readOnlyBanner,
      EntitlementMessages.readOnlyAction,
      EntitlementMessages.blockedTitle,
      EntitlementMessages.graceBanner,
    ];

    test('no plan, price, upgrade or purchase words, and never "account is inactive"', () {
      for (final m in all) {
        for (final w in banned) {
          expect(m.toLowerCase(), isNot(contains(w)), reason: m);
        }
        expect(m.toLowerCase(), isNot(contains('account is inactive')));
      }
    });

    test('FEATURE_DISABLED has the exact PRD text', () {
      expect(EntitlementMessages.featureDisabled, 'This feature is not available for your organization. Please contact your administrator.');
    });

    test('grace banner shows no date on mobile; notices follow the state', () {
      expect(EntitlementMessages.graceBanner, 'Some features may become view-only soon. Please contact your administrator.');
      expect(Entitlements.fromJson(sample()).notice!.message, EntitlementMessages.graceBanner);
      expect(Entitlements.fromJson(sample(access: {'state': 'active'})).notice, isNull);
      expect(Entitlements.fromJson(sample(access: {'state': 'readOnly'})).notice!.title, 'View only');
      expect(Entitlements.fromJson(sample(access: {'state': 'blocked'})).notice!.title, 'Access has ended');
    });

    test('the API client rewrites access and module errors to one wording', () {
      final api = ApiClient()..token = 't';
      ApiException thrownBy(int status, Map<String, Object?> body) {
        try {
          api.handleResponse(jsonRes(status, body), '/api/stock');
        } on ApiException catch (e) {
          return e;
        }
        throw StateError('did not throw');
      }

      final off = thrownBy(403, {'error': 'Account is inactive. Not included in your plan.', 'code': 'FEATURE_DISABLED', 'module': 'stock'});
      expect(off.message, EntitlementMessages.featureDisabled);
      expect(off.isFeatureDisabled, true);
      expect(off.module, 'stock');
      expect(off.accountInactive, false); // must not sign the user out

      expect(thrownBy(403, {'error': 'x', 'code': 'ACCESS_READ_ONLY'}).message, EntitlementMessages.readOnly);
      expect(thrownBy(403, {'error': 'x', 'code': 'ACCESS_READ_ONLY'}).isReadOnly, true);
      expect(thrownBy(403, {'error': 'x', 'code': 'ACCESS_BLOCKED'}).message, EntitlementMessages.blocked);
      expect(thrownBy(503, {'error': 'x', 'code': 'LICENSE_INVALID', 'reason': 'LIC-DOMAIN'}).message, EntitlementMessages.licenseProblem);
      const limitText = 'Your organization has reached its limit of 2 employees. Ask your administrator to contact the provider.';
      final limit = thrownBy(403, {'error': limitText, 'code': 'LIMIT_REACHED', 'resource': 'employees', 'limit': 2, 'usage': 2});
      expect(limit.message, limitText);
      expect(limit.isLimitReached, true);
      // A plain 403 without a code is untouched.
      expect(thrownBy(403, {'error': 'Not allowed here.'}).message, 'Not allowed here.');
    });
  });

  group('request headers', () {
    test('every request sends X-SC-Client: mobile/<version>', () async {
      late http.Request seen;
      final api = ApiClient(client: MockClient((r) async {
        seen = r;
        return jsonRes(200, {'ok': true});
      }))..token = 't';
      await api.request('GET', '/api/x');
      expect(seen.headers['X-SC-Client'], 'mobile/$kAppVersion');
      await api.request('POST', '/api/x', body: {'a': 1});
      expect(seen.headers['X-SC-Client'], startsWith('mobile/'));
    });

    test('the app version constant matches pubspec.yaml', () {
      final pubspec = File('pubspec.yaml').readAsStringSync();
      final m = RegExp(r'^version:\s*([0-9]+\.[0-9]+\.[0-9]+)', multiLine: true).firstMatch(pubspec);
      expect(m, isNotNull);
      expect(kAppVersion, m!.group(1), reason: 'update kAppVersion in core/api_client.dart when pubspec.yaml changes');
    });
  });

  group('UserSession owner', () {
    test('role owner maps to the firm-admin UI with isOwner', () {
      final u = UserSession.fromJson({'id': 'o1', 'name': 'Owner', 'role': 'owner', 'firmId': 'f1'});
      expect(u.role, 'firmAdmin');
      expect(u.isOwner, true);
      expect(u.serverRole, 'owner');
    });

    test('survives a save and restore, and copyWith', () {
      final u = UserSession.fromJson({'id': 'o1', 'name': 'Owner', 'role': 'owner'});
      final back = UserSession.fromJson(Map<String, dynamic>.from(jsonDecode(jsonEncode(u.toJson())) as Map));
      expect(back.isOwner, true);
      expect(back.role, 'firmAdmin');
      expect(back.copyWith(name: 'New').isOwner, true);
    });

    test('an ordinary firm admin is not an owner', () {
      final u = UserSession.fromJson({'id': 'a', 'name': 'A', 'role': 'firmAdmin'});
      expect(u.isOwner, false);
      expect(u.serverRole, 'firmAdmin');
      expect(u.toJson().containsKey('isOwner'), false);
    });

    test('isOwner in a stored copy cannot promote another role', () {
      expect(UserSession.fromJson({'id': 'e', 'name': 'E', 'role': 'employee', 'isOwner': true}).isOwner, false);
    });
  });

  group('AppSession.canUse', () {
    AppSession sessionFor(UserSession u, {Map<String, dynamic>? ent}) {
      final s = AppSession()..user = u;
      if (ent != null) s.entitlementsStore.applyLogin(u.id, ent);
      return s;
    }

    UserSession user(String role, {List<String>? permissions}) => UserSession(id: 'u', name: 'U', role: role, permissions: permissions);

    test('with no entitlements every module is on (older server), except an opt-in module', () {
      final s = sessionFor(user('firmAdmin'));
      expect(s.entitlements, isNull);
      for (final k in kModuleKeys) {
        expect(s.canUse(k), !kOptInModules.contains(k), reason: k);
      }
      expect(s.accessState, AccessState.active);
      expect(s.isReadOnly, false);
    });

    test('firm module off hides it for everyone', () async {
      final ent = sample(modules: {'stock': false});
      for (final role in ['firmAdmin', 'employee', 'engineer']) {
        final s = sessionFor(user(role), ent: ent);
        await settle();
        expect(s.canUse('stock'), false, reason: role);
        expect(s.canUse('contacts'), true, reason: role);
      }
    });

    test('employee permissions are combined with the firm modules', () async {
      final s = sessionFor(user('employee', permissions: ['contacts', 'stock']), ent: sample(modules: {'stock': false}));
      await settle();
      expect(s.canUse('contacts'), true); // on and granted
      expect(s.canUse('stock'), false); // granted but off
      expect(s.canUse('products'), false); // on but not granted
      expect(s.canUse('reports'), false); // admin only
      expect(s.canUse('engineers'), true); // no permission key: not gated by the list
    });

    test('an employee with no permission list (legacy) gets every firm-enabled module they could', () async {
      final s = sessionFor(user('employee'), ent: sample(modules: {'products': false}));
      await settle();
      expect(s.canUse('stock'), true);
      expect(s.canUse('products'), false);
      expect(s.canUse('reports'), false);
    });

    test('firm admins are not gated by a permission list', () async {
      final s = sessionFor(user('firmAdmin', permissions: ['contacts']), ent: sample());
      await settle();
      expect(s.canUse('reports'), true);
    });

    test('exposes access state, notice and limits', () async {
      final s = sessionFor(user('firmAdmin'), ent: sample(access: {'state': 'readOnly', 'readOnlyEndsOn': '2027-01-09'}));
      await settle();
      expect(s.isReadOnly, true);
      expect(s.isBlocked, false);
      expect(s.accessNotice!.title, 'View only');
      expect(s.limitOf('employees'), 2);
      expect(s.limitOf('products'), isNull);
    });
  });

  group('store: cache and refresh', () {
    late ApiClient api;
    late EntitlementsStore store;
    late List<http.Request> calls;
    late http.Response Function(http.Request) answer;

    setUp(() {
      calls = [];
      answer = (_) => jsonRes(200, sample(version: '3.2', modules: {'stock': false}));
      api = ApiClient(client: MockClient((r) async {
        calls.add(r);
        return answer(r);
      }))..token = 't';
      store = EntitlementsStore(api);
    });

    test('login entitlements are applied and cached per user, then work offline', () async {
      await store.applyLogin('u1', sample());
      expect(store.value!.version, '3.1');

      final other = EntitlementsStore(ApiClient());
      await other.load('u1'); // a cold start with no network
      expect(other.value!.version, '3.1');
      expect(other.value!.isModuleOn('whatsapp-notifications'), false);

      final stranger = EntitlementsStore(ApiClient());
      await stranger.load('u2');
      expect(stranger.value, isNull);
    });

    test('refresh fetches /api/me/entitlements and updates the cache', () async {
      await store.applyLogin('u1', sample());
      await store.refresh();
      expect(calls.single.url.path, '/api/me/entitlements');
      expect(store.value!.version, '3.2');
      expect(store.value!.isModuleOn('stock'), false);
      final reloaded = EntitlementsStore(ApiClient());
      await reloaded.load('u1');
      expect(reloaded.value!.version, '3.2');
    });

    test('concurrent refreshes share one request', () async {
      await store.applyLogin('u1', sample());
      await Future.wait([store.refresh(), store.refresh(), store.refresh()]);
      expect(calls.length, 1);
    });

    test('ifOlderThan skips a fresh copy', () async {
      await store.applyLogin('u1', sample());
      await store.refresh(ifOlderThan: const Duration(seconds: 10));
      expect(calls, isEmpty);
    });

    test('offline keeps the cached copy', () async {
      final offline = ApiClient(client: MockClient((_) async => throw const SocketException('no route')))..token = 't';
      final s = EntitlementsStore(offline);
      await s.applyLogin('u1', sample());
      await s.refresh();
      expect(s.value!.version, '3.1');
    });

    test('a 404 (older server) turns everything on and stops asking', () async {
      answer = (_) => jsonRes(404, {'error': 'Not found'});
      await store.applyLogin('u1', sample());
      await store.refresh();
      expect(store.value, isNull);
      await store.refresh();
      expect(calls.length, 1);
      final reloaded = EntitlementsStore(ApiClient());
      await reloaded.load('u1');
      expect(reloaded.value, isNull);
    });

    test('a login without entitlements clears a stale copy', () async {
      await store.applyLogin('u1', sample());
      await store.applyLogin('u1', null);
      expect(store.value, isNull);
      final reloaded = EntitlementsStore(ApiClient());
      await reloaded.load('u1');
      expect(reloaded.value, isNull);
    });

    test('does nothing when signed out', () async {
      api.token = null;
      await store.refresh();
      expect(calls, isEmpty);
    });

    test('a refresh that lands after sign-out is discarded', () async {
      await store.applyLogin('u1', sample());
      final f = store.refresh();
      store.reset();
      await f;
      expect(store.value, isNull);
    });

    test('reset(wipeCache) removes the stored copy; a plain reset keeps it', () async {
      await store.applyLogin('u1', sample());
      store.reset();
      await settle();
      var reloaded = EntitlementsStore(ApiClient());
      await reloaded.load('u1');
      expect(reloaded.value, isNotNull);

      await store.applyLogin('u1', sample());
      store.reset(wipeCache: true);
      await settle();
      reloaded = EntitlementsStore(ApiClient());
      await reloaded.load('u1');
      expect(reloaded.value, isNull);
    });
  });

  group('refresh triggers through the API client', () {
    late List<String> paths;
    late http.Response Function(http.Request) answer;

    setUp(() async {
      paths = [];
      answer = (r) => r.url.path == '/api/me/entitlements' ? jsonRes(200, sample(version: '3.2', modules: {'stock': false}), headers: {'x-sc-entitlements-version': '3.2'}) : jsonRes(200, {'ok': true}, headers: {'x-sc-entitlements-version': '3.2'});
      final api = ApiClient(client: MockClient((r) async {
        paths.add(r.url.path);
        return answer(r);
      }))..token = 't';
      // Wired the way AppSession wires its own client.
      final store = EntitlementsStore(api);
      api.onEntitlementsVersion = store.noteServerVersion;
      api.onEntitlementError = store.noteErrorCode;
      _store = store;
      _api = api;
      await store.applyLogin('u1', sample());
    });

    test('a changed version header refetches once, then stays quiet', () async {
      await _api.request('GET', '/api/stock');
      await settle();
      expect(paths, ['/api/stock', '/api/me/entitlements']);
      expect(_store.value!.version, '3.2');
      await _api.request('GET', '/api/stock');
      await settle();
      expect(paths.where((p) => p == '/api/me/entitlements').length, 1);
    });

    test('an unchanged header does not refetch', () async {
      answer = (_) => jsonRes(200, {'ok': true}, headers: {'x-sc-entitlements-version': '3.1'});
      await _api.request('GET', '/api/stock');
      await settle();
      expect(paths, ['/api/stock']);
    });

    test('a header that never matches the body cannot cause a loop', () async {
      answer = (r) => r.url.path == '/api/me/entitlements' ? jsonRes(200, sample(version: '3.1'), headers: {'x-sc-entitlements-version': '9.9'}) : jsonRes(200, {'ok': true}, headers: {'x-sc-entitlements-version': '9.9'});
      for (var i = 0; i < 5; i++) {
        await _api.request('GET', '/api/stock');
        await settle();
      }
      expect(paths.where((p) => p == '/api/me/entitlements').length, 1);
    });

    test('FEATURE_DISABLED refetches the entitlements', () async {
      answer = (r) => r.url.path == '/api/me/entitlements'
          ? jsonRes(200, sample(version: '3.2', modules: {'stock': false}))
          : jsonRes(403, {'error': 'x', 'code': 'FEATURE_DISABLED', 'module': 'stock'});
      await expectLater(_api.request('GET', '/api/stock'), throwsA(isA<ApiException>().having((e) => e.isFeatureDisabled, 'isFeatureDisabled', true)));
      await settle();
      expect(paths, ['/api/stock', '/api/me/entitlements']);
      expect(_store.value!.isModuleOn('stock'), false);
    });

    test('an ordinary 403 does not refetch', () async {
      answer = (_) => jsonRes(403, {'error': 'Not allowed'});
      await expectLater(_api.request('GET', '/api/stock'), throwsA(isA<ApiException>()));
      await settle();
      expect(paths, ['/api/stock']);
    });
  });

  group('login response', () {
    test('saveSession picks up the entitlements of the login call', () async {
      final session = AppSession();
      session.api.token = null;
      // handleResponse is what request() runs on a login answer.
      session.api.handleResponse(jsonRes(200, {'token': 'tok', 'user': {'id': 'u1'}, 'entitlements': sample()}), '/api/auth/login');
      await session.saveSession('tok', {'id': 'u1', 'name': 'U', 'role': 'firmAdmin', 'firmId': 'f1'});
      expect(session.entitlements!.version, '3.1');
      expect(session.canUse('whatsapp-notifications'), false);
      expect(session.canUse('stock'), true);
    });

    test('a login with no entitlements leaves every module on, except an opt-in one', () async {
      final session = AppSession();
      session.api.handleResponse(jsonRes(200, {'token': 'tok', 'user': {'id': 'u1'}}), '/api/auth/login');
      await session.saveSession('tok', {'id': 'u1', 'name': 'U', 'role': 'firmAdmin'});
      expect(session.entitlements, isNull);
      for (final k in kModuleKeys) {
        expect(session.canUse(k), !kOptInModules.contains(k), reason: k);
      }
    });

    test('the OTP login path is read too, and the stash is used once', () async {
      final session = AppSession();
      session.api.handleResponse(jsonRes(200, {'token': 'tok', 'user': {'id': 'u1'}, 'entitlements': sample(version: '7.1')}), '/api/auth/login-otp/verify');
      expect(session.api.takeLoginEntitlements()!['version'], '7.1');
      expect(session.api.takeLoginEntitlements(), isNull);
    });

    test('explicit entitlements win over the stash', () async {
      final session = AppSession();
      session.api.handleResponse(jsonRes(200, {'token': 't', 'user': {'id': 'u1'}, 'entitlements': sample(version: '1.1')}), '/api/auth/login');
      await session.saveSession('t', {'id': 'u1', 'name': 'U', 'role': 'firmAdmin'}, entitlements: sample(version: '2.1'));
      expect(session.entitlements!.version, '2.1');
    });

    test('sign-out clears the in-memory entitlements', () async {
      final session = AppSession();
      await session.saveSession('t', {'id': 'u1', 'name': 'U', 'role': 'firmAdmin'}, entitlements: sample());
      await session.logout();
      expect(session.entitlements, isNull);
      expect(session.canUse('stock'), true); // nobody is signed in: nothing to hide
    });
  });

  group('modules.dart', () {
    test('has the 21 registry keys and 6 limits', () {
      expect(kModuleKeys.length, 21);
      expect(kModuleKeys.toSet().length, 21);
      expect(kLimitKeys.length, 6);
      expect(kModuleNames.keys.toSet(), kModuleKeys.toSet());
    });

    test('the ten employee permission keys are modules and match the server list', () {
      expect(kEmployeePermissionKeys.length, 10);
      for (final k in kEmployeePermissionKeys) {
        expect(isKnownModule(k), true, reason: k);
      }
      expect(kAdminOnlyModules.every(isKnownModule), true);
      final f = File('../lib/permissions.ts');
      if (f.existsSync()) {
        final keys = RegExp(r'key:\s*"([a-z-]+)"').allMatches(f.readAsStringSync()).map((m) => m.group(1)!).toList();
        expect(kEmployeePermissionKeys, keys);
      }
    });

    test('matches the server registry when it is in the checkout', () {
      final f = File('../lib/modules/registry.ts');
      if (!f.existsSync()) return;
      final src = f.readAsStringSync();
      List<String> union(String name) {
        final m = RegExp('export type $name =([^;]+);').firstMatch(src);
        return RegExp(r'"([A-Za-z-]+)"').allMatches(m!.group(1)!).map((x) => x.group(1)!).toList();
      }

      expect(kModuleKeys, union('ModuleKey'));
      expect(kLimitKeys, union('LimitKey'));
    });
  });
}

// State shared by the "refresh triggers" group (kept at file level so setUp can fill it).
late EntitlementsStore _store;
late ApiClient _api;
