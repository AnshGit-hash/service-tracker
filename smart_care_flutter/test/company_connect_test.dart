import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/auth/connect_screen.dart';
import 'package:smart_care_flutter/auth/login_screen.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/secure_store.dart';
import 'package:smart_care_flutter/core/server_connect.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/core/whatsapp.dart';
import 'package:smart_care_flutter/dashboard/customer/new_prerma_screen.dart';
import 'package:smart_care_flutter/dashboard/dashboard_shell.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_shell.dart';
import 'package:smart_care_flutter/dashboard/shared/profile_screen.dart';
import 'package:smart_care_flutter/public/register_screen.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';

import 'support/fake_ed25519.dart';
import 'support/instance_cert_fixtures.dart';

/// T-220 / T-221: connecting to a company server, switching company, and the single-firm UI rules.
void main() {
  final keys = {kTestKid: kTestPublicKeyPem};
  final requested = <Uri>[];
  final posted = <Map<String, dynamic>>[];
  late http.Response Function(http.Request) answer;

  http.Response json(int status, Object body) => http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

  Map<String, dynamic> instance({Map<String, dynamic> extra = const {}}) => {
    'edition': 'single-firm',
    'firmName': 'Acme Electronics',
    'logoUrl': null,
    'poweredBy': true,
    'customerSignup': true,
    'publicUrl': 'https://service.acme.example',
    'setupComplete': true,
    'instanceCert': kCertFixtures['valid'],
    ...extra,
  };

  Future<T> withApi<T>(Future<T> Function() body) => http.runWithClient(body, () => MockClient((req) async {
    requested.add(req.url);
    if (req.method == 'POST' && req.body.isNotEmpty) posted.add(Map<String, dynamic>.from(jsonDecode(req.body) as Map));
    return answer(req);
  }));

  ServerConnector connector() => ServerConnector(verifier: FixtureEd25519Verifier(), keys: keys, now: () => DateTime.utc(2026, 12, 11));

  AppSession newSession() => AppSession()..connector = connector();

  Future<ConnectedServer> verified({Map<String, dynamic> extra = const {}}) async {
    answer = (_) => json(200, instance(extra: extra));
    return withApi(() => connector().connect('https://service.acme.example'));
  }

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    SecureStore.resetForTests();
    requested.clear();
    posted.clear();
    answer = (_) => json(200, instance());
  });

  group('session', () {
    test('with nothing entered the app uses SaaS exactly as before', () async {
      final s = newSession();
      await withApi(s.restore);
      expect(s.server, isNull);
      expect(s.isSingleFirm, isFalse);
      expect(s.customerSignupOpen, isTrue);
      expect(s.api.baseUrl, 'https://smarttcare.com');
      expect(s.trackUrl, 'https://smarttcare.com/track');
      expect(requested, isEmpty, reason: 'no probe, no directory call');
    });

    test('connecting remembers the server, and a restart re-verifies it offline', () async {
      final server = await verified();
      final first = newSession();
      await first.connectServer(server);
      expect(first.api.baseUrl, 'https://service.acme.example');
      expect(first.isSingleFirm, isTrue);
      await first.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});

      requested.clear();
      answer = (_) => http.Response('', 503); // the server cannot be reached at launch
      final second = newSession();
      await withApi(second.restore);
      expect(second.server?.firmName, 'Acme Electronics');
      expect(second.api.baseUrl, 'https://service.acme.example');
      expect(second.signedIn, isTrue);
      expect(second.user!.isOwner, isTrue);
      expect(second.trackUrl, 'https://service.acme.example/track');
    });

    test('a remembered server that no longer verifies is dropped together with its sign-in', () async {
      final server = await verified();
      final first = newSession();
      await first.connectServer(server);
      await first.saveSession('tok-for-acme', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});

      final strict = AppSession()..connector = ServerConnector(verifier: FixtureEd25519Verifier(), keys: const {});
      await withApi(strict.restore);
      expect(strict.server, isNull);
      expect(strict.signedIn, isFalse, reason: 'the token must never be sent to another server');
      expect(strict.api.token, isNull);
      expect(strict.api.baseUrl, 'https://smarttcare.com');
      expect(await ServerStore.load(), isNull);
    });

    test('cannot connect to another company while signed in', () async {
      final server = await verified();
      final s = newSession()..user = UserSession(id: 'u1', name: 'A', role: 'customer');
      await expectLater(s.connectServer(server), throwsStateError);
    });

    test('switch company signs out, wipes the queue and every cache, and goes back to SaaS', () async {
      final server = await verified();
      final s = newSession();
      await s.connectServer(server);
      await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('offline_queue_u1', '[]');
      await prefs.setString('offline_queue_u2', '[]'); // left over from another user
      await prefs.setString('entitlements_v1_u1', '{}');
      await prefs.setString('entitlements_v1_u2', '{}');

      await s.switchCompany();

      expect(s.signedIn, isFalse);
      expect(s.api.token, isNull);
      expect(s.server, isNull);
      expect(s.api.baseUrl, 'https://smarttcare.com');
      expect(await ServerStore.load(), isNull);
      expect(prefs.getKeys().where((k) => k.startsWith('offline_queue_')), isEmpty);
      expect(prefs.getKeys().where((k) => k.startsWith('entitlements_v1_')), isEmpty);
      expect(await SecureStore.read('auth_token'), isNull);
      // And a fresh start is plain SaaS.
      final next = newSession();
      await withApi(next.restore);
      expect(next.server, isNull);
      expect(next.signedIn, isFalse);
    });

    test('a live answer from a changed server signs out and flags a reconnect; offline keeps working (L16)', () async {
      final server = await verified();
      final s = newSession();
      await s.connectServer(server);
      await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
      // Offline: nothing changes.
      await http.runWithClient(() => s.refreshServerForTest(), () => MockClient((_) async => throw Exception('SocketException')));
      expect(s.signedIn, isTrue);
      expect(s.serverChanged, isFalse);
      // Online, but the certificate no longer lists this host / is another license.
      answer = (_) => json(200, instance(extra: {'instanceCert': kCertFixtures['otherLid']}));
      await withApi(s.refreshServerForTest);
      expect(s.serverChanged, isTrue);
      expect(s.signedIn, isFalse);
      expect(s.api.token, isNull);
    });

    test('N4: the changed state survives a restart and nothing signs in until the user reconnects', () async {
      final s = newSession();
      await s.connectServer(await verified());
      await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
      answer = (_) => json(200, instance(extra: {'instanceCert': kCertFixtures['otherLid']}));
      await withApi(s.refreshServerForTest);
      expect(await ServerStore.isChanged(), isTrue);

      requested.clear();
      answer = (_) => json(200, instance()); // even if the host now looks fine, only a reconnect clears it
      final again = newSession();
      await withApi(again.restore);
      expect(again.serverChanged, isTrue);
      expect(again.signedIn, isFalse);
      expect(again.api.token, isNull);
      expect(again.api.baseUrl, 'https://smarttcare.com', reason: 'nothing is sent to the changed host');
      expect(requested, isEmpty, reason: 'no refresh while flagged');

      await again.switchCompany(); // what Reconnect does
      expect(await ServerStore.isChanged(), isFalse);
      await again.connectServer(await verified());
      expect(again.serverChanged, isFalse);
    });

    test('N5: no certificate (license lockout) is not "changed": session and cached cert are kept', () async {
      final s = newSession();
      await s.connectServer(await verified());
      await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
      answer = (_) => json(200, instance(extra: {'instanceCert': null}));
      await withApi(s.refreshServerForTest);
      expect(s.serverLicenseProblem, isTrue);
      expect(s.serverChanged, isFalse);
      expect(s.signedIn, isTrue);
      expect(s.server, isNotNull);
      expect(await ServerStore.isChanged(), isFalse);
      // The license comes back: the notice clears.
      answer = (_) => json(200, instance());
      await withApi(s.refreshServerForTest);
      expect(s.serverLicenseProblem, isFalse);
    });

    test('N5: an invalid or tampered certificate IS treated as changed (refused)', () async {
      final s = newSession();
      await s.connectServer(await verified());
      await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
      answer = (_) => json(200, instance(extra: {'instanceCert': kCertFixtures['tamperedPayload']}));
      await withApi(s.refreshServerForTest);
      expect(s.serverChanged, isTrue);
      expect(s.signedIn, isFalse);
    });

    test('R6: Reconnect keeps unsent work for the same company, and a different company must be confirmed', () async {
      final s = newSession();
      await s.connectServer(await verified());
      await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('offline_queue_u1', jsonEncode([{'a': 1}]));
      answer = (_) => json(200, instance(extra: {'instanceCert': kCertFixtures['otherLid']}));
      await withApi(s.refreshServerForTest);
      expect(s.serverChanged, isTrue);

      await s.beginReconnect(); // what the Reconnect button does
      expect(s.serverChanged, isFalse);
      expect(s.server, isNull);
      expect(await ServerStore.isChanged(), isFalse);
      expect(prefs.containsKey('offline_queue_u1'), isTrue, reason: 'nothing wiped by Reconnect');

      final same = await verified();
      expect(await s.unsentLostByConnecting(same), 0);
      await s.connectServer(same);
      expect(prefs.containsKey('offline_queue_u1'), isTrue);

      await s.beginReconnect();
      final other = ConnectedServer.fromJson({...same.toJson(), 'lid': 'LIC-2026-0099'})!;
      expect(await s.unsentLostByConnecting(other), 1, reason: 'the confirmation dialog is shown for another company');
      await s.connectServer(other);
      expect(prefs.containsKey('offline_queue_u1'), isFalse);
    });

    test('BUG-R3-005: connecting a different company wipes the old queue; the same company keeps it', () async {
      final s = newSession();
      await s.connectServer(await verified());
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('offline_queue_u1', '[]');
      await s.connectServer(await verified()); // same lid: kept
      expect(prefs.containsKey('offline_queue_u1'), isTrue);
      final other = ConnectedServer.fromJson({...(await verified()).toJson(), 'lid': 'LIC-2026-0099'})!;
      await s.connectServer(other);
      expect(prefs.containsKey('offline_queue_u1'), isFalse);
    });

    test('an ordinary sign-out keeps the company', () async {
      final server = await verified();
      final s = newSession();
      await s.connectServer(server);
      await s.saveSession('tok', {'id': 'u1', 'name': 'Sunil', 'role': 'owner'});
      await s.logout();
      expect(s.server, isNotNull);
      expect(s.api.baseUrl, 'https://service.acme.example');
      expect(await ServerStore.load(), isNotNull);
    });

    test('the track link uses the connected server and the message carries it', () async {
      final s = newSession();
      await s.connectServer(await verified());
      final msg = rmaStatusMessage({'rmaCode': '2026-ABC123', 'status': 'in_for_service'}, trackUrl: s.trackUrl);
      expect(msg, contains('https://service.acme.example/track'));
      expect(msg, isNot(contains('smarttcare.com')));
      expect(rmaStatusMessage({'rmaCode': 'X', 'status': 'in_for_service'}), contains('https://smarttcare.com/track'));
    });
  });

  group('release builds accept only verified servers', () {
    test('an unverified origin is refused, the SaaS default and a verified origin are accepted', () {
      final api = ApiClient()..allowUnverifiedServers = false; // what kDebugMode is in a release build
      expect(() => api.baseUrl = 'https://evil.example', throwsStateError);
      expect(api.baseUrl, 'https://smarttcare.com');
      api.baseUrl = 'https://smarttcare.com';
      api.useVerifiedServer('https://service.acme.example');
      expect(api.baseUrl, 'https://service.acme.example');
      api.baseUrl = 'https://smarttcare.com';
      api.baseUrl = 'https://service.acme.example/'; // verified earlier this run
      expect(() => api.baseUrl = 'https://other.example', throwsStateError);
    });

    test('the debug override is kept in debug builds', () {
      expect(kDebugMode, isTrue);
      final api = ApiClient();
      api.baseUrl = 'http://10.0.2.2:3000';
      expect(api.baseUrl, 'http://10.0.2.2:3000');
    });
  });

  Future<AppSession> pump(WidgetTester tester, Widget home, {ConnectedServer? server, Map<String, dynamic>? user}) async {
    tester.view.physicalSize = const Size(1600, 3200); // wide: the test font is wider than the real one
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final session = newSession();
    if (server != null) await session.connectServer(server);
    if (user != null) {
      session.api.token = 't';
      session.user = UserSession.fromJson(user);
    }
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider<AppSession>.value(value: session),
          ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
          ChangeNotifierProvider<AlertsStore>.value(value: session.alerts),
        ],
        child: MaterialApp(theme: AppTheme.dark, home: home),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
    return session;
  }

  group('sign-in screen', () {
    testWidgets('SaaS: SmartCare branding, sign-up, and a link to connect a company', (tester) async {
      await withApi(() async {
        await pump(tester, const LoginScreen());
        expect(find.text('SmartCare'), findsOneWidget);
        expect(find.text('Create an account'), findsOneWidget);
        expect(find.text('Using a company server?'), findsOneWidget);
        await tester.tap(find.text('Using a company server?'));
        await tester.pumpAndSettle();
        expect(find.text('Connect to your company'), findsOneWidget);
      });
    });

    testWidgets('company: the firm name replaces SmartCare, with switch company instead of connect', (tester) async {
      final server = await verified();
      await withApi(() async {
        await pump(tester, const LoginScreen(), server: server);
        expect(find.text('Acme Electronics'), findsOneWidget);
        expect(find.text('SmartCare'), findsNothing);
        expect(find.text('Powered by SmartCare'), findsOneWidget);
        expect(find.text('Using a company server?'), findsNothing);
        expect(find.text('Not Acme Electronics? Switch company'), findsOneWidget);
        expect(find.text('Create an account'), findsOneWidget);
      });
    });

    testWidgets('company without the customer portal: no sign-up link', (tester) async {
      final server = await verified(extra: {'customerSignup': false});
      await withApi(() async {
        await pump(tester, const LoginScreen(), server: server);
        expect(find.text('Create an account'), findsNothing);
      });
    });

    testWidgets('switch company asks first, then returns to the SmartCare sign-in', (tester) async {
      final server = await verified();
      await withApi(() async {
        final s = await pump(tester, const LoginScreen(), server: server);
        await tester.tap(find.text('Not Acme Electronics? Switch company'));
        await tester.pumpAndSettle();
        expect(find.text('Switch company?'), findsOneWidget);
        await tester.tap(find.text('Cancel'));
        await tester.pumpAndSettle();
        expect(s.server, isNotNull);
        await tester.tap(find.text('Not Acme Electronics? Switch company'));
        await tester.pumpAndSettle();
        // The wipe itself (storage, files) is covered by the session test above; here only that confirming starts it.
        s.api.token = 't';
        s.user = UserSession(id: 'u1', name: 'Sunil', role: 'owner');
        await tester.tap(find.widgetWithText(TextButton, 'Switch company'));
        await tester.pump();
        expect(s.signedIn, isFalse);
        expect(s.api.token, isNull);
      });
    });
  });

  group('connect screen', () {
    testWidgets('a typed address is verified, shown for confirmation, then connected', (tester) async {
      await withApi(() async {
        final s = await pump(tester, Builder(builder: (c) => Scaffold(body: TextButton(onPressed: () => Navigator.of(c).push(MaterialPageRoute(builder: (_) => const ConnectScreen())), child: const Text('open')))));
        await tester.tap(find.text('open'));
        await tester.pumpAndSettle();
        await tester.enterText(find.widgetWithText(TextField, 'service.yourfirm.com'), 'service.acme.example');
        await tester.tap(find.text('Connect'));
        await tester.pumpAndSettle();
        expect(requested.last.toString(), 'https://service.acme.example/api/instance');
        expect(find.text('Acme Electronics'), findsOneWidget);
        expect(find.textContaining('Verified as a genuine SmartCare server'), findsOneWidget);
        expect(s.server, isNull, reason: 'nothing is connected until the user confirms');
        await tester.tap(find.text('Connect to Acme Electronics'));
        await tester.pumpAndSettle();
        expect(s.server?.host, 'service.acme.example');
        expect(s.api.baseUrl, 'https://service.acme.example');
        expect(find.text('open'), findsOneWidget, reason: 'back on the previous screen');
      });
    });

    testWidgets('unsent changes are confirmed before a different company is connected; Cancel changes nothing', (tester) async {
      await withApi(() async {
        final s = await pump(tester, const ConnectScreen());
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString('offline_queue_u9', jsonEncode([{'a': 1}, {'a': 2}]));
        await tester.enterText(find.widgetWithText(TextField, 'service.yourfirm.com'), 'service.acme.example');
        await tester.tap(find.text('Connect'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Connect to Acme Electronics'));
        await tester.pumpAndSettle();
        expect(find.textContaining('You have 2 unsent changes for SmartCare'), findsOneWidget);
        await tester.tap(find.text('Cancel').last);
        await tester.pumpAndSettle();
        expect(s.server, isNull);
        expect(prefs.containsKey('offline_queue_u9'), isTrue);
        await tester.tap(find.text('Connect to Acme Electronics'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Continue'));
        await tester.pumpAndSettle();
        expect(s.server, isNotNull);
        expect(prefs.containsKey('offline_queue_u9'), isFalse);
      });
    });

    testWidgets('a company code is looked up on SaaS first', (tester) async {
      answer = (req) => req.url.path.startsWith('/api/directory/') ? json(200, {'serverUrl': 'https://service.acme.example', 'firmName': 'Acme'}) : json(200, instance());
      await withApi(() async {
        await pump(tester, const ConnectScreen());
        await tester.enterText(find.widgetWithText(TextField, 'e.g. ACME7Q'), 'acme7q');
        await tester.tap(find.text('Find company'));
        await tester.pumpAndSettle();
        expect(requested.map((u) => u.toString()), ['https://smarttcare.com/api/directory/ACME7Q', 'https://service.acme.example/api/instance']);
        expect(find.text('Connect to Acme Electronics'), findsOneWidget);
      });
    });

    testWidgets('a server that fails verification stops with a clear message and connects nothing', (tester) async {
      answer = (_) => json(200, instance(extra: {'instanceCert': kCertFixtures['tamperedPayload']}));
      await withApi(() async {
        final s = await pump(tester, const ConnectScreen());
        await tester.enterText(find.widgetWithText(TextField, 'service.yourfirm.com'), 'service.acme.example');
        await tester.tap(find.text('Connect'));
        await tester.pumpAndSettle();
        expect(find.textContaining('could not be verified as a genuine SmartCare server'), findsOneWidget);
        expect(find.textContaining('Connect to Acme'), findsNothing);
        expect(s.server, isNull);
      });
    });

    testWidgets('http and an unlicensed address are refused', (tester) async {
      await withApi(() async {
        await pump(tester, const ConnectScreen());
        await tester.enterText(find.widgetWithText(TextField, 'service.yourfirm.com'), 'http://service.acme.example');
        await tester.tap(find.text('Connect'));
        await tester.pumpAndSettle();
        expect(find.textContaining('secure (https)'), findsOneWidget);
        expect(requested, isEmpty);
        await tester.enterText(find.widgetWithText(TextField, 'service.yourfirm.com'), 'pirate.example');
        await tester.tap(find.text('Connect'));
        await tester.pumpAndSettle();
        expect(find.textContaining('not licensed to run at this address'), findsOneWidget);
      });
    });
  });

  group('single-firm UI rules (T-221)', () {
    testWidgets('register offers only customer sign-up on a company server', (tester) async {
      final server = await verified();
      await withApi(() async {
        await pump(tester, const RegisterScreen(), server: server);
        expect(find.text('I AM A'), findsNothing);
        expect(find.text('Distributor / Firm'), findsNothing);
        expect(find.text('Service centre'), findsNothing);
        expect(find.text('Customer'), findsNothing);
        expect(find.text('Full name'), findsOneWidget);
        expect(find.text('Create account'), findsOneWidget);
      });
    });

    testWidgets('register shows no form when the license has no customer portal', (tester) async {
      final server = await verified(extra: {'customerSignup': false});
      await withApi(() async {
        await pump(tester, const RegisterScreen(), server: server);
        expect(find.text('Full name'), findsNothing);
        expect(find.textContaining('Sign-up is not open for Acme Electronics'), findsOneWidget);
      });
    });

    testWidgets('register on SaaS is unchanged (customer, firm, service centre)', (tester) async {
      await withApi(() async {
        await pump(tester, const RegisterScreen());
        expect(find.text('Full name'), findsOneWidget);
        expect(find.text('I AM A'), findsOneWidget);
      });
    });

    testWidgets('pre-RMA hides the firm picker and sends the single firm', (tester) async {
      final server = await verified();
      answer = (req) {
        if (req.url.path == '/api/public/firms') return json(200, [{'_id': 'f-only', 'name': 'Acme Electronics'}]);
        return json(200, {'preRmaCode': 'PR-1', 'expiresIn': '5 days'});
      };
      await withApi(() async {
        await pump(tester, const NewPreRmaScreen(), server: server, user: {'id': 'c1', 'name': 'Cust', 'role': 'customer'});
        await tester.pump(const Duration(milliseconds: 200));
        expect(find.text('SERVICE CENTRE'), findsNothing);
        expect(find.text('Acme Electronics'), findsNothing);
        await tester.enterText(find.widgetWithText(TextField, 'e.g. Hikvision DS-2CD1043G0'), 'Cam');
        await tester.ensureVisible(find.text('Raise the pre-RMA'));
        await tester.tap(find.text('Raise the pre-RMA'));
        await tester.pumpAndSettle();
        expect(posted.single['firmId'], 'f-only');
      });
    });

    testWidgets('pre-RMA on SaaS still shows the firm picker', (tester) async {
      answer = (_) => json(200, [{'_id': 'f1', 'name': 'Firm One'}, {'_id': 'f2', 'name': 'Firm Two'}]);
      await withApi(() async {
        await pump(tester, const NewPreRmaScreen(), user: {'id': 'c1', 'name': 'Cust', 'role': 'customer'});
        await tester.pump(const Duration(milliseconds: 200));
        expect(find.text('SERVICE CENTRE'), findsOneWidget);
        expect(find.text('Firm One'), findsOneWidget);
      });
    });

    testWidgets('the owner gets the firm-admin shell; the profile offers Switch company', (tester) async {
      final server = await verified();
      await withApi(() async {
        await pump(tester, const DashboardShell(), server: server, user: {'id': 'o1', 'name': 'Sunil', 'role': 'owner'});
        await tester.pump(const Duration(milliseconds: 400));
        expect(find.byType(FirmShell), findsOneWidget);
      });
      await withApi(() async {
        await pump(tester, const ProfileScreen(), server: server, user: {'id': 'o1', 'name': 'Sunil', 'role': 'owner'});
        expect(find.text('Switch company'), findsOneWidget);
        expect(find.text('service.acme.example'), findsOneWidget);
      });
    });

    testWidgets('the profile of a SaaS user has no Switch company row', (tester) async {
      await withApi(() async {
        await pump(tester, const ProfileScreen(), user: {'id': 'c1', 'name': 'Cust', 'role': 'customer'});
        expect(find.text('Switch company'), findsNothing);
      });
    });
  });
}
