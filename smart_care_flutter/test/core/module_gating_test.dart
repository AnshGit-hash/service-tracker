import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/modules.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/secure_store.dart';
import 'package:smart_care_flutter/core/serial_anchor.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/dashboard_shell.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_shell.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/employees_tab.dart';
import 'package:smart_care_flutter/dashboard/master_admin/subscription_sheets.dart';
import 'package:smart_care_flutter/dashboard/master_admin/master_admin_data.dart';
import 'package:smart_care_flutter/dashboard/branch/branch_shell.dart';
import 'package:smart_care_flutter/dashboard/shared/access_notice.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';

typedef Call = ({String method, String path, String query, Map<String, dynamic> body, Map<String, String> headers});

class FakeApi {
  final calls = <Call>[];
  final _routes = <String, ({int status, Object body})>{};

  void on(String path, Object body, {int status = 200}) => _routes[path] = (status: status, body: body);
  Iterable<Call> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
  bool hit(String path) => calls.any((c) => c.path == path);

  Future<http.Response> handle(http.Request req) async {
    calls.add((method: req.method, path: req.url.path, query: req.url.query, body: req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map), headers: req.headers));
    final route = _routes[req.url.path];
    return http.Response(jsonEncode(route?.body ?? <dynamic>[]), route?.status ?? 200, headers: {'content-type': 'application/json'});
  }

  Future<T> run<T>(Future<T> Function() body) => http.runWithClient(body, () => MockClient(handle));
}

/// Entitlements as the server sends them; [off] switches modules off.
Map<String, dynamic> ent({List<String> off = const [], String state = 'active'}) => {
  'edition': 'saas',
  'firmId': 'f1',
  'version': '1.1',
  'modules': {for (final k in kModuleKeys) k: !off.contains(k)},
  'limits': {for (final k in kLimitKeys) k: null},
  'access': {'state': state},
  'setupNeeded': <String>[],
  'branding': {'firmName': 'Acme', 'logoUrl': null, 'poweredBy': true},
};

AppSession sessionFor(String role, {List<String>? permissions, Map<String, dynamic>? entitlements}) {
  final s = AppSession()
    ..api.token = 't'
    ..user = UserSession(id: 'u1', name: 'Test user', role: role, permissions: permissions);
  return s;
}

Future<void> settle(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 50));
  await tester.pump(const Duration(milliseconds: 400));
}

Future<void> pumpApp(WidgetTester tester, AppSession session, Widget home) async {
  tester.view.physicalSize = const Size(1000, 4000);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await session.queue.load('u1');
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
  await settle(tester);
}

/// The labels of the bottom bar, in order.
List<String> navLabels(WidgetTester tester) {
  const all = ['Dash', 'Today', 'RMAs', 'Team', 'Billing', 'Stock', 'Challans', 'Tickets', 'More'];
  final found = <(double, String)>[];
  for (final l in all) {
    for (final e in find.text(l).evaluate()) {
      final box = e.renderObject as RenderBox;
      // The bottom bar sits at the bottom of the window.
      if (box.localToGlobal(Offset.zero).dy > 1850) found.add((box.localToGlobal(Offset.zero).dx, l));
    }
  }
  found.sort((a, b) => a.$1.compareTo(b.$1));
  return [for (final f in found) f.$2];
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    SecureStore.resetForTests();
  });

  group('firm shells keep today\'s tabs when nothing is switched off', () {
    for (final entitled in [false, true]) {
      final mode = entitled ? 'with Legacy entitlements (everything on)' : 'against a server that sends no entitlements';

      testWidgets('firm admin $mode: Dash, RMAs, Team, More (no Billing on either store)', (tester) async {
        final session = sessionFor('firmAdmin');
        if (entitled) await session.entitlementsStore.applyLogin('u1', ent());
        await FakeApi().run(() async {
          await pumpApp(tester, session, const FirmShell(employeeMode: false));
          expect(navLabels(tester), ['Dash', 'RMAs', 'Team', 'More']);
          expect(find.text('Billing'), findsNothing);
        });
      });

      testWidgets('employee with no permission list $mode: Today, RMAs, Stock, Challans, More', (tester) async {
        final session = sessionFor('employee');
        if (entitled) await session.entitlementsStore.applyLogin('u1', ent());
        await FakeApi().run(() async {
          await pumpApp(tester, session, const FirmShell(employeeMode: true));
          expect(navLabels(tester), ['Today', 'RMAs', 'Stock', 'Challans', 'More']);
        });
      });

      testWidgets('service center manager $mode: Today, Tickets, Team, Stock, More', (tester) async {
        final session = AppSession()
          ..api.token = 't'
          ..user = UserSession(id: 'u1', name: 'M', role: 'branchManager', branchId: 'b1', branchName: 'Lucknow');
        if (entitled) await session.entitlementsStore.applyLogin('u1', ent());
        await FakeApi().run(() async {
          await pumpApp(tester, session, const BranchShell());
          expect(navLabels(tester), ['Today', 'Tickets', 'Team', 'Stock', 'More']);
        });
      });
    }
  });

  group('off modules are absent', () {
    testWidgets('RMAs and Stock off: the tabs are gone, not greyed', (tester) async {
      final session = sessionFor('employee');
      await session.entitlementsStore.applyLogin('u1', ent(off: ['stock', 'service-requests']));
      await FakeApi().run(() async {
        await pumpApp(tester, session, const FirmShell(employeeMode: true));
        expect(navLabels(tester), ['Today', 'Challans', 'More']);
      });
    });

    testWidgets('an employee\'s own permissions still narrow the tabs', (tester) async {
      final session = sessionFor('employee', permissions: ['stock']);
      await session.entitlementsStore.applyLogin('u1', ent(off: ['transport-challans']));
      await FakeApi().run(() async {
        await pumpApp(tester, session, const FirmShell(employeeMode: true));
        expect(navLabels(tester), ['Today', 'Stock', 'More']);
      });
    });

    testWidgets('Team stays while only one of employees and engineers is on', (tester) async {
      final one = sessionFor('firmAdmin');
      await one.entitlementsStore.applyLogin('u1', ent(off: ['employees']));
      await FakeApi().run(() async {
        await pumpApp(tester, one, const FirmShell(employeeMode: false));
        expect(navLabels(tester), ['Dash', 'RMAs', 'Team', 'More']);
      });
    });

    testWidgets('Team goes when both are off', (tester) async {
      final none = sessionFor('firmAdmin');
      await none.entitlementsStore.applyLogin('u1', ent(off: ['employees', 'engineers']));
      await FakeApi().run(() async {
        await pumpApp(tester, none, const FirmShell(employeeMode: false));
        expect(navLabels(tester), ['Dash', 'RMAs', 'More']);
      });
    });

    testWidgets('the More menu lists only what exists', (tester) async {
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent(off: ['tally-billing', 'contacts', 'installation', 'deleted-logs', 'transport-challans']));
      await FakeApi().run(() async {
        await pumpApp(tester, session, const FirmShell(employeeMode: false));
        await tester.tap(find.text('More'));
        await settle(tester);
        expect(find.text('Tally billing search'), findsNothing);
        expect(find.text('Contacts'), findsNothing);
        expect(find.text('Installation'), findsNothing);
        expect(find.text('Deletion log'), findsNothing);
        expect(find.text('Transport challans'), findsNothing);
        // What stays: footer rows and the modules that are on.
        expect(find.text('Products'), findsOneWidget);
        expect(find.text('Offline queue'), findsOneWidget);
        expect(find.text('Sign out'), findsOneWidget);
      });
    });

    testWidgets('with everything on the More menu is unchanged', (tester) async {
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent());
      await FakeApi().run(() async {
        await pumpApp(tester, session, const FirmShell(employeeMode: false));
        await tester.tap(find.text('More'));
        await settle(tester);
        for (final l in ['On-site service', 'Installation', 'Contacts', 'Products', 'Companies', 'Transport challans', 'Tally billing search', 'Deletion log']) {
          expect(find.text(l), findsOneWidget, reason: l);
        }
      });
    });

    test('FirmData only fetches lists of modules that are on (no 403 banner)', () async {
      final api = FakeApi();
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent(off: ['products', 'contacts', 'deleted-logs', 'employees', 'service-requests']));
      await api.run(() async {
        final data = FirmData(session, employeeMode: false);
        await data.fetchAll();
        expect(api.hit('/api/firm-admin/products'), isFalse);
        expect(api.hit('/api/firm-admin/contacts'), isFalse);
        expect(api.hit('/api/firm-admin/deleted-logs'), isFalse);
        expect(api.hit('/api/firm-admin/employees'), isFalse);
        expect(api.hit('/api/employee/service-requests'), isFalse);
        expect(api.hit('/api/firm-admin/transactions'), isFalse);
        expect(api.hit('/api/firm-admin/companies'), isTrue);
        expect(api.hit('/api/on-site/requests'), isTrue);
        expect(data.errors, isEmpty);
        expect(data.loading, isFalse);
      });
    });

    test('centers are only asked for when Branches is on', () async {
      final api = FakeApi();
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent(off: ['branches']));
      await api.run(() async {
        await FirmData(session, employeeMode: false).fetchAll();
        expect(api.hit('/api/on-site/branches/options'), isFalse);
      });
    });
  });

  group('serial purchase-date lookup', () {
    test('is skipped when Serial Tracking is off, asked for when on', () async {
      final api = FakeApi();
      await api.run(() async {
        final client = ApiClient()..token = 't';
        expect(await fetchSerialAnchor(client, serial: 'SN1', enabled: false), isNull);
        expect(api.hit('/api/serial-anchors'), isFalse);
        await fetchSerialAnchor(client, serial: 'SN1');
        expect(api.hit('/api/serial-anchors'), isTrue);
      });
    });
  });

  group('permission picker', () {
    testWidgets('offers only modules the firm has on, from core/modules.dart', (tester) async {
      final api = FakeApi()
        ..on('/api/firm-admin/employees', [
          {'_id': 'e1', 'name': 'Asha', 'email': 'asha@x.in', 'status': 'active', 'permissions': ['stock', 'tally-billing', 'contacts']},
        ]);
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent(off: ['tally-billing', 'stock']));
      await api.run(() async {
        final data = FirmData(session, employeeMode: false);
        await data.fetchAll();
        tester.view.physicalSize = const Size(1000, 4000);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        await session.queue.load('u1');
        await tester.pumpWidget(MultiProvider(
          providers: [
            ChangeNotifierProvider<AppSession>.value(value: session),
            ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
            ChangeNotifierProvider<AlertsStore>.value(value: session.alerts),
            ChangeNotifierProvider<FirmData>.value(value: data),
          ],
          child: MaterialApp(theme: AppTheme.dark, home: const EmployeesTab()),
        ));
        await settle(tester);
        await tester.tap(find.text('Asha'));
        await settle(tester);
        await tester.tap(find.text('Save'));
        await settle(tester);
        expect(find.text('Module access'), findsOneWidget);
        for (final m in kEmployeePermissionModules) {
          final on = !{'tally-billing', 'stock'}.contains(m.$1);
          expect(find.text(m.$2), on ? findsOneWidget : findsNothing, reason: m.$1);
        }
        // Saving sends only keys of modules that are on; the server keeps the stored rest.
        await tester.tap(find.text('Save').last);
        await settle(tester);
        final put = api.to('PUT', '/api/firm-admin/employees/e1').single;
        expect(put.body['permissions'], ['contacts']);
      });
    });
  });

  group('view-only access', () {
    testWidgets('shows the neutral banner and keeps create buttons, explaining why when tapped', (tester) async {
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent(state: 'readOnly'));
      await FakeApi().run(() async {
        await pumpApp(tester, session, const FirmShell(employeeMode: false));
        expect(find.text('View only'), findsOneWidget);
        expect(find.textContaining('limited right now'), findsOneWidget);
        // The create button is still there but greyed; tapping it explains instead of opening a form.
        final fab = find.byType(FloatingActionButton);
        expect(fab, findsOneWidget);
        await tester.tap(fab);
        await tester.pump();
        expect(session.toast.value?.message, 'View only. This action is not available right now.');
        expect(find.text('New service request'), findsNothing);
      });
    });

    testWidgets('grace shows a neutral reminder with no date, price or payment words', (tester) async {
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent(state: 'grace'));
      await FakeApi().run(() async {
        await pumpApp(tester, session, const FirmShell(employeeMode: false));
        expect(find.text('Access ends soon'), findsOneWidget);
        expect(find.textContaining('view-only soon'), findsOneWidget);
        for (final w in ['plan', 'renew', 'payment', 'subscription', 'price', 'upgrade']) {
          expect(find.textContaining(RegExp(w, caseSensitive: false)), findsNothing, reason: w);
        }
      });
    });

    testWidgets('an active firm shows no banner', (tester) async {
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent());
      await FakeApi().run(() async {
        await pumpApp(tester, session, const FirmShell(employeeMode: false));
        expect(find.byType(AccessBanner), findsNothing);
        expect(find.text('View only'), findsNothing);
        expect(find.text('Access ends soon'), findsNothing);
      });
    });

    testWidgets('a signed-in firm whose access ended goes to the blocked screen', (tester) async {
      final session = sessionFor('firmAdmin');
      await session.entitlementsStore.applyLogin('u1', ent(state: 'blocked'));
      await FakeApi().run(() async {
        await pumpApp(tester, session, const DashboardShell());
        expect(find.byType(BlockedAccessScreen), findsOneWidget);
        expect(find.text('Access has ended'), findsOneWidget);
        expect(find.textContaining('contact your administrator'), findsOneWidget);
        expect(find.text('Try again'), findsOneWidget);
      });
    });

    test('the offline queue holds writes while view-only and sends them when access is back', () async {
      SharedPreferences.setMockInitialValues({});
      final api = FakeApi();
      final session = sessionFor('engineer');
      await session.queue.load('u1');
      await session.entitlementsStore.applyLogin('u1', ent(state: 'readOnly'));
      await api.run(() async {
        final r = await session.queue.perform(label: 'Start work', method: 'PUT', path: '/api/on-site/requests/j1/status', body: {'status': 'in_progress'}, key: 'j1');
        expect(r.outcome, QueueOutcome.queued);
        expect(api.hit('/api/on-site/requests/j1/status'), isFalse, reason: 'nothing is sent while view-only');
        await session.queue.sync(force: true);
        expect(api.hit('/api/on-site/requests/j1/status'), isFalse);
        expect(session.queue.pendingCount, 1);

        await session.entitlementsStore.applyLogin('u1', ent());
        await Future<void>.delayed(const Duration(milliseconds: 50));
        expect(api.hit('/api/on-site/requests/j1/status'), isTrue, reason: 'resumes by itself when access is active again');
        expect(session.queue.count, 0);
      });
    });

    test('a replay that answers ACCESS_READ_ONLY keeps the item queued and uncounted', () async {
      SharedPreferences.setMockInitialValues({});
      final api = FakeApi()..on('/api/on-site/requests/j1/status', {'error': 'x', 'code': 'ACCESS_READ_ONLY'}, status: 403);
      final session = sessionFor('engineer');
      await session.queue.load('u1');
      await api.run(() async {
        final r = await session.queue.perform(label: 'Start work', method: 'PUT', path: '/api/on-site/requests/j1/status', body: {'status': 'in_progress'}, key: 'j1');
        expect(r.outcome, QueueOutcome.queued, reason: 'not rejected, not lost');
        await session.queue.sync(force: true);
        expect(session.queue.items.single.state, QueuedState.pending);
        expect(session.queue.items.single.attempts, 0);
        expect(session.queue.failedCount, 0);
      });
    });
  });

  group('limit alerts', () {
    test('80% and 100% become neutral alerts, lower usage and unlimited resources do not', () {
      final alerts = AlertsStore.usageAlertsFrom([
        {'resource': 'employees', 'limit': 2, 'used': 2, 'percent': 100},
        {'resource': 'monthlyServiceRequests', 'limit': 100, 'used': 81, 'period': '2026-12', 'percent': 81},
        {'resource': 'products', 'limit': 50, 'used': 10, 'percent': 20},
        {'resource': 'storageGb', 'limit': null, 'used': 3.4, 'percent': null},
      ], now: DateTime(2026, 12, 11));
      expect(alerts.map((a) => a.id), ['usage-employees-100', 'usage-monthlyServiceRequests-80']);
      expect(alerts[0].sub, 'Your organization has reached its limit of 2 employees. Existing records can still be updated. Please ask your administrator.');
      expect(alerts[1].sub, 'Your organization has used 81% of its service requests this month.');
      for (final a in alerts) {
        expect('${a.title} ${a.sub}'.toLowerCase(), isNot(anyOf(contains('upgrade'), contains('plan'), contains('buy'), contains('price'))));
        expect(a.read, isTrue, reason: 'informational: never an unread count');
      }
    });

    test('only firm admins fetch usage, and it fills the Alerts list', () async {
      final api = FakeApi()
        ..on('/api/notifications', {'notifications': [], 'unread': 0})
        ..on('/api/me/usage', {
          'usage': [
            {'resource': 'employees', 'limit': 2, 'used': 2, 'percent': 100},
          ],
        });
      await api.run(() async {
        final admin = sessionFor('firmAdmin');
        await admin.alerts.load('u1');
        expect(api.hit('/api/me/usage'), isTrue);
        expect(admin.alerts.alerts.single.id, 'usage-employees-100');
        api.calls.clear();
        final employee = sessionFor('employee');
        await employee.alerts.load('u1');
        expect(api.hit('/api/me/usage'), isFalse);
      });
    });

    test('payment reminder notices are hidden from firm users on every store', () {
      expect(AppAlert.visibleOnThisPlatform({'title': 'Payment reminder'}), isFalse);
      expect(AppAlert.visibleOnThisPlatform({'title': 'New RMA'}), isTrue);
    });
  });

  group('master admin: access endpoint', () {
    test('the expiry body is a date or null, never a tier', () {
      expect(accessUpdateBody('2027-03-31'), {'expiryDate': '2027-03-31'});
      expect(accessUpdateBody(' '), {'expiryDate': null});
      expect(accessUpdateBody('2027-02-30'), isNull);
      expect(accessUpdateBody('31/03/2027'), isNull);
      expect(accessUpdateBody('2027-03-31', note: 'Paid')!['note'], 'Paid');
      expect(accessUpdateBody('2027-03-31')!.containsKey('subscriptionTier'), isFalse);
    });

    test('firm rows show template and access state', () {
      final firm = {'plan': {'templateKey': 'pro', 'name': 'Pro'}, 'overridden': true, 'modulesOn': 14, 'modulesTotal': 20, 'access': {'state': 'readOnly'}};
      expect(firmTemplateLabel(firm), 'Pro (customized)');
      expect(firmModulesLabel(firm), '14 of 20 modules on');
      expect(accessStateLabel('readOnly'), 'View only');
      expect(accessStateLabel('grace'), 'Grace period');
      expect(firmTemplateLabel({}), '—');
    });

    testWidgets('saving a new expiry calls PUT /access, with no tier and no /subscription call', (tester) async {
      final api = FakeApi()
        ..on('/api/master-admin/tally-collections', <dynamic>[])
        ..on('/api/master-admin/firms/f1/access', {'access': {'state': 'active'}, 'reactivated': 0});
      final session = sessionFor('masterAdmin');
      final data = MasterAdminData(session);
      final firm = {'_id': 'f1', 'name': 'Acme', 'plan': {'name': 'Pro'}, 'access': {'state': 'grace', 'expiresOn': '2026-12-05'}, 'modulesOn': 12, 'modulesTotal': 20};
      await api.run(() async {
        tester.view.physicalSize = const Size(1000, 4000);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(MaterialApp(
          theme: AppTheme.dark,
          home: Builder(builder: (context) => Scaffold(body: ScButton(label: 'Open', onTap: () => showSubscriptionSheet(context, data, firm)))),
        ));
        await tester.tap(find.text('Open'));
        await settle(tester);
        expect(find.text('Pro'), findsOneWidget);
        expect(find.text('Grace period'), findsOneWidget);
        expect(find.textContaining('edited on the web'), findsOneWidget);
        expect(find.text('Plan'), findsNothing);
        await tester.tap(find.text('Change expiry date'));
        await settle(tester);
        expect(find.text('Basic'), findsNothing, reason: 'the tier control is gone');
        expect(find.text('Advanced'), findsNothing);
        await tester.enterText(find.byType(TextField).first, '2027-03-31');
        await tester.tap(find.text('Save'));
        await settle(tester);
        final put = api.to('PUT', '/api/master-admin/firms/f1/access').single;
        expect(put.body, {'expiryDate': '2027-03-31'});
        expect(api.hit('/api/master-admin/firms/f1/subscription'), isFalse);
      });
    });
  });
}
